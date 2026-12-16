/**
 * Shared backup selection + layout planning (used by preview and run).
 */

import fs from 'fs';
import path from 'path';
import type { BackupConfig } from './backupConfig';
import { effectiveMaxPerCluster } from './backupConfig';
import {
    applyCrossDayDedup,
    backupDateKey,
    backupYearFromDateKey,
    deduplicateByDateGroups,
} from './backupSelection';
import type { BackupPlannedItem } from './backupSpace';
import { computeBackupUsableBytes, xmpSidecarPath } from './backupSpace';
import {
    placementTier,
    SOLO_FLEET,
    type FleetIdentity,
    type PlacementTier,
} from './backupDistribution';
import * as db from './db';
import { createStageLog } from './stageLog';
import type { BackupRejectReason, ScoredImageForBackup } from './types';
import { assignDestinationPaths, type FleetPhoto } from './backupFleetPlan';

export type BackupPlanBuildResult = {
    allScored: ScoredImageForBackup[];
    toBackup: ScoredImageForBackup[];
    planned: BackupPlannedItem[];
    rejectedCount: number;
    warnings: string[];
    roughFillRatio: number;
    maxPerCluster: number;
    skippedLayout: number;
    rejectReasons: Partial<Record<BackupRejectReason, number>>;
    /** Fleet identity the plan was built for (echoed for preview / logging). */
    fleet: FleetIdentity;
    /** How many planned items landed in each placement tier on this drive. */
    tierCounts: Record<PlacementTier, number>;
};

export type BackupPlanBuildOptions = {
    targetPath: string;
    backupConfig: BackupConfig;
    freeBytes: number;
    capacityBytes: number;
    normalizeCameraModel: (model?: string | null) => string;
    normalizeLensFolderName: (lens?: string | null) => string;
    isUnresolvedSyncLayout: (camera: string, lens: string) => boolean;
    toWindowsLocalFsPath: (p: string) => string;
    /** Progress callback for the (potentially long) embedding-dedup pass. */
    onDedupProgress?: (current: number, total: number, detail: string) => void;
    /**
     * Image ids already recorded in the destination manifest (adopted `id: 0` rows excluded).
     * Used to exclude already-present candidates from the fill-ratio denominator.
     *
     * Ids rather than paths: the layout (`camera/lens/year/date`) is not known this early, so
     * matching on filename collides across cameras and dates. A basename heuristic here once
     * reported 45,339 candidates "already at destination" against a destination holding only
     * 31,746 files, inflating `roughFillRatio` and hence `maxPerCluster`.
     */
    presentImageIds?: ReadonlySet<number>;
    /**
     * Fleet identity of this destination (from its manifest). Defaults to standalone.
     * When the fleet has more than one drive, cluster keeper counts are sized against the
     * *aggregate* fleet capacity so there are enough survivors left to divide between drives.
     */
    fleet?: FleetIdentity;
    /** Bytes already tracked in the destination manifest (reserves capacity for existing backup). */
    manifestBytes?: number;
};

const FLEET_DETAILS_BATCH = 5000;
const FLEET_STAT_CONCURRENCY = 32;

/**
 * Every library photo with its destination path, for a fleet destination. Unlike
 * {@link buildBackupPlan} there is no score floor and no similarity dedup: the fleet's burst
 * ranking decides where each photo goes, so nothing is dropped for resembling another.
 */
export async function buildFleetPhotos(
    options: Pick<BackupPlanBuildOptions, 'normalizeCameraModel' | 'normalizeLensFolderName' | 'isUnresolvedSyncLayout' | 'toWindowsLocalFsPath'> & {
        onProgress?: (current: number, total: number) => void;
    },
): Promise<{ photos: FleetPhoto[]; skippedLayout: number; missingSource: number }> {
    const log = createStageLog('Backup:fleet');
    const images = await db.getAllScoredImagesForBackup(0, { includeCurated: true });
    const layout = new Map<number, string>();
    for (let i = 0; i < images.length; i += FLEET_DETAILS_BATCH) {
        const batch = images.slice(i, i + FLEET_DETAILS_BATCH).map((img) => img.id);
        for (const [id, details] of await db.getImageDetailsBatch(batch)) {
            const camera = options.normalizeCameraModel(details.exif_model);
            const lens = options.normalizeLensFolderName(details.exif_lens_model);
            if (!options.isUnresolvedSyncLayout(camera, lens)) layout.set(id, path.join(camera, lens));
        }
    }
    log.stage('library loaded', { images: images.length, withLayout: layout.size });

    const photos: FleetPhoto[] = [];
    let skippedLayout = 0;
    let missingSource = 0;
    for (let i = 0; i < images.length; i += FLEET_STAT_CONCURRENCY) {
        await Promise.all(images.slice(i, i + FLEET_STAT_CONCURRENCY).map(async (img) => {
            const dir = layout.get(img.id);
            if (dir === undefined) {
                skippedLayout++;
                return;
            }
            const sourcePath = options.toWindowsLocalFsPath(img.path);
            const source = await fs.promises.stat(sourcePath).catch(() => null);
            if (!source) {
                missingSource++;
                return;
            }
            const xmp = await fs.promises.stat(xmpSidecarPath(sourcePath)).catch(() => null);
            const date = backupDateKey(img);
            photos.push({
                id: img.id,
                relPath: path.join(dir, backupYearFromDateKey(date), date, path.basename(img.path)),
                sourcePath,
                score: img.composite_score || 0,
                stackId: img.stack_id,
                rejected: img.is_rejected === true,
                hash: img.image_hash || '',
                sourceSize: source.size,
                sourceXmpSize: xmp?.size ?? 0,
                sourceXmpMtime: xmp ? Math.floor(xmp.mtimeMs) : undefined,
            });
        }));
        options.onProgress?.(Math.min(i + FLEET_STAT_CONCURRENCY, images.length), images.length);
    }
    log.stage('library files checked', { photos: photos.length, skippedLayout, missingSource });
    return { photos: assignDestinationPaths(photos), skippedLayout, missingSource };
}

const AVG_RAW_BYTES_FALLBACK = 30 * 1024 * 1024;
const SAMPLE_SIZE = 200;

/** Sample mean source file size for fill-ratio estimation. */
export async function sampleMeanSourceBytes(
    paths: string[],
    sampleSize = SAMPLE_SIZE,
): Promise<number> {
    if (paths.length === 0) return AVG_RAW_BYTES_FALLBACK;
    const n = Math.min(sampleSize, paths.length);
    const indices = new Set<number>();
    while (indices.size < n) {
        indices.add(Math.floor(Math.random() * paths.length));
    }
    let sum = 0;
    let counted = 0;
    for (const i of indices) {
        try {
            const st = await fs.promises.stat(paths[i]);
            if (st.size > 0) {
                sum += st.size;
                counted++;
            }
        } catch {
            /* skip */
        }
    }
    return counted > 0 ? sum / counted : AVG_RAW_BYTES_FALLBACK;
}

export async function buildBackupPlan(options: BackupPlanBuildOptions): Promise<BackupPlanBuildResult> {
    const {
        targetPath,
        backupConfig,
        freeBytes,
        capacityBytes,
        normalizeCameraModel,
        normalizeLensFolderName,
        isUnresolvedSyncLayout,
        toWindowsLocalFsPath,
        onDedupProgress,
        presentImageIds,
        manifestBytes = 0,
    } = options;
    const fleet = options.fleet ?? SOLO_FLEET;

    const log = createStageLog('BackupPlan');
    log.stage('querying scored images', { minScore: backupConfig.minScore });

    const warnings: string[] = [];
    const allScored = await db.getAllScoredImagesForBackup(
        backupConfig.minScore,
        { includeCurated: backupConfig.includeCurated },
    );
    const totalImages = allScored.length;
    log.stage('scored images loaded', { images: totalImages });

    const { usableBytes: usableEstimate, reserveFraction, freeBufferBytes } = computeBackupUsableBytes(
        freeBytes,
        capacityBytes,
        manifestBytes,
        backupConfig.reserveFraction,
    );

    const samplePaths = allScored.map((img) => toWindowsLocalFsPath(img.path));
    const meanBytes = await sampleMeanSourceBytes(samplePaths);
    log.stage('sampled mean source size', { meanMiB: (meanBytes / 1024 ** 2).toFixed(1) });

    // Candidates already at destination consume no budget. Exact: a scored image is present
    // iff the manifest tracks it by id. Adopted rows (`id: 0`) are deliberately excluded —
    // they are untracked files on disk, not candidates competing for this run's budget.
    let presentCount = 0;
    if (presentImageIds && presentImageIds.size > 0) {
        for (const img of allScored) {
            if (presentImageIds.has(img.id)) presentCount++;
        }
    }
    const budgetCandidates = Math.max(1, totalImages - presentCount);
    const roughFillRatio = totalImages > 0
        ? Math.min(1, usableEstimate / (budgetCandidates * meanBytes))
        : 1;

    // Cluster keeper counts are a *fleet* decision, not a per-drive one. Sizing them against
    // one small drive collapses every cluster to a single keeper (effectiveMaxPerCluster
    // returns 1 below a 0.5 fill ratio), which leaves nothing for the other drives to take —
    // the fleet would then store three copies of the same subset. Sizing against the combined
    // capacity keeps enough burst frames alive to spread out.
    const fleetFillRatio = totalImages > 0
        ? Math.min(1, (usableEstimate * fleet.size) / (budgetCandidates * meanBytes))
        : 1;
    const maxPerCluster = effectiveMaxPerCluster(
        backupConfig.maxPerCluster * fleet.size,
        fleetFillRatio,
    );
    log.stage('budget estimated', {
        alreadyAtDestination: presentCount,
        budgetCandidates,
        manifestReserveFraction: reserveFraction.toFixed(3),
        freeBufferGiB: (freeBufferBytes / 1024 ** 3).toFixed(1),
        roughFillRatio: roughFillRatio.toFixed(3),
        fleetFillRatio: fleetFillRatio.toFixed(3),
        fleet: `${fleet.ordinal}/${fleet.size}`,
        maxPerCluster,
    });

    const groups = new Map<string, ScoredImageForBackup[]>();
    for (const img of allScored) {
        const date = backupDateKey(img);
        if (!groups.has(date)) groups.set(date, []);
        groups.get(date)!.push(img);
    }
    log.stage('grouped by date', { dateGroups: groups.size });

    const dedupDeps = {
        fetchPairs: (ids: number[], threshold: number) => db.getSimilarPairsInGroup(ids, threshold),
        fetchEmbeddings: (ids: number[]) => db.getEmbeddingsBatch(ids),
    };

    const dedupResult = await deduplicateByDateGroups(
        groups,
        fleetFillRatio,
        maxPerCluster,
        backupConfig.diversityLambda,
        backupConfig.pairBatchSize,
        dedupDeps,
        onDedupProgress,
    );
    warnings.push(...dedupResult.warnings);
    log.stage('date-group dedup', {
        selected: dedupResult.selectedIds.size,
        rejected: dedupResult.rejectedCount,
        byStack: dedupResult.rejectReasons.stack ?? 0,
        byCluster: dedupResult.rejectReasons.cluster ?? 0,
        warnings: dedupResult.warnings.length,
    });

    let selectedImages = dedupResult.selectedIds;
    let clusterRanks = dedupResult.clusterRanks;
    let rejectedCount = dedupResult.rejectedCount;
    let toBackup = allScored.filter((img) => selectedImages.has(img.id));
    const rejectReasons: Partial<Record<BackupRejectReason, number>> = {
        stack: dedupResult.rejectReasons.stack,
        cluster: dedupResult.rejectReasons.cluster,
    };

    if (backupConfig.crossDayDedup && toBackup.length > 1) {
        const layoutDetailsCross = await db.getImageDetailsBatch(toBackup.map((img) => img.id));
        const layoutById = new Map<number, { camera: string; lens: string }>();
        for (const img of toBackup) {
            const details = layoutDetailsCross.get(img.id);
            layoutById.set(img.id, {
                camera: normalizeCameraModel(details?.exif_model),
                lens: normalizeLensFolderName(details?.exif_lens_model),
            });
        }

        const crossResult = await applyCrossDayDedup(
            toBackup,
            layoutById,
            maxPerCluster,
            backupConfig.diversityLambda,
            backupConfig.pairBatchSize,
            dedupDeps,
        );
        warnings.push(...crossResult.warnings);
        selectedImages = crossResult.selectedIds;
        // Cross-day re-clusters across date boundaries, so its ranks supersede the per-date ones.
        clusterRanks = crossResult.clusterRanks;
        rejectedCount += crossResult.rejectedCount;
        toBackup = toBackup.filter((img) => selectedImages.has(img.id));
        log.stage('cross-day dedup', {
            remaining: toBackup.length,
            rejected: crossResult.rejectedCount,
        });
    }

    const layoutDetails = await db.getImageDetailsBatch(toBackup.map((img) => img.id));
    const embeddingMap = await db.getEmbeddingsBatch(toBackup.map((img) => img.id));
    log.stage('layout metadata fetched', {
        images: toBackup.length,
        withExif: layoutDetails.size,
        withEmbedding: embeddingMap.size,
    });

    const planned: BackupPlannedItem[] = [];
    const tierCounts: Record<PlacementTier, number> = { mirror: 0, shard: 0, offshard: 0 };
    let skippedLayout = 0;
    let missingSource = 0;

    for (const img of toBackup) {
        const fileName = path.basename(img.path);
        const details = layoutDetails.get(img.id);
        const camera = normalizeCameraModel(details?.exif_model);
        const lens = normalizeLensFolderName(details?.exif_lens_model);
        if (isUnresolvedSyncLayout(camera, lens)) {
            skippedLayout++;
            continue;
        }
        const dateStr = backupDateKey(img);
        const year = backupYearFromDateKey(dateStr);
        const relDir = path.join(camera, lens, year, dateStr);
        const relPath = path.join(relDir, fileName);
        const destPath = path.join(targetPath, relPath);
        const sourcePath = toWindowsLocalFsPath(img.path);

        let stats;
        try {
            stats = await fs.promises.stat(sourcePath);
        } catch {
            skippedLayout++;
            missingSource++;
            continue;
        }

        let sourceXmpSize = 0;
        try {
            const xmpStats = await fs.promises.stat(xmpSidecarPath(sourcePath));
            sourceXmpSize = xmpStats.size;
        } catch { /* no sidecar */ }

        // An image with no recorded rank never went through clustering (it can only reach
        // here via a fail-open path); treat it as its own cluster so it mirrors everywhere.
        const clusterRank = clusterRanks.get(img.id) ?? { groupKey: `cluster:${img.id}`, rank: 0 };
        const tier = placementTier(
            { isPick: img.is_pick === true, rank: clusterRank.rank, groupKey: clusterRank.groupKey },
            fleet,
        );
        tierCounts[tier]++;

        planned.push({
            img,
            sourcePath,
            relPath,
            destPath,
            fileName,
            score: img.composite_score || 0,
            sourceSize: stats.size,
            sourceXmpSize,
            skipCopy: false,
            skipCopyXmp: sourceXmpSize === 0,
            leafFolder: dateStr,
            embedding: embeddingMap.get(img.id),
            tier,
            groupKey: clusterRank.groupKey,
            rank: clusterRank.rank,
        });
    }

    // Two photos that map to one name: only the first keeps it (the others would overwrite it).
    const takenPaths = new Set<string>();
    const plannedIds = new Set<number>();
    const unique = planned.filter((p) => {
        const key = p.relPath.toLowerCase();
        if (takenPaths.has(key) || plannedIds.has(p.img.id)) {
            tierCounts[p.tier]--;
            if (!plannedIds.has(p.img.id)) warnings.push(`Not backed up: ${p.sourcePath} has the same destination name as another photo.`);
            return false;
        }
        takenPaths.add(key);
        plannedIds.add(p.img.id);
        return true;
    });

    rejectReasons.layout = skippedLayout - missingSource;
    rejectReasons['missing-source'] = missingSource;
    log.stage('plan ready', {
        planned: planned.length,
        skippedLayout: skippedLayout - missingSource,
        missingSource,
        mirror: tierCounts.mirror,
        shard: tierCounts.shard,
        offshard: tierCounts.offshard,
        totalSec: (log.totalMs() / 1000).toFixed(1),
    });

    return {
        allScored,
        toBackup,
        planned: unique,
        rejectedCount,
        warnings,
        roughFillRatio,
        maxPerCluster,
        skippedLayout,
        rejectReasons,
        fleet,
        tierCounts,
    };
}

import fs from 'fs';
import path from 'path';
import { app } from 'electron';
import type { BrowserWindow, IpcMain } from 'electron';
import { getConfigPath, loadAppConfig } from '../config';
import { resolveConfigPath } from '../e2eHooks';
import { copyFileVerified } from '../atomicCopy';
import { buildBackupPlan, buildFleetPhotos } from '../backupPipeline';
import {
    fleetPlanCsv,
    parseFleetDrive,
    placeFleetPhotos,
    planFleetDrive,
    usesFleetPlan,
    type FleetDrive,
    type FleetPlan,
    type PlacedPhoto,
} from '../backupFleetPlan';
import { runFleetPlan } from '../backupFleetRun';
import { applyScan, parseManifest, scanFleetDestination, type FleetScanResult } from '../backupManifest';
import {
    reconcileManifestWithDiskReport,
    reconcileHasSignificantDrift,
} from '../backupAudit';
import {
    analyzeStaleManifestEntries,
    computeBackupUsableBytes,
    getVolumeCapacityBytes,
    getVolumeClusterBytes,
    getVolumeFreeBytes,
    pruneEmptyDirs,
    reconcileManifestWithDisk,
    scanBackupDestination,
    selectPlanProportional,
    sumManifestBytes,
    syncStaleBackupEntries,
    xmpSidecarPath,
    type DestinationScanResult,
} from '../backupSpace';
import { planRotation } from '../backupRotation';
import {
    loadBackupConfig,
    type BackupConfig,
    requiresStaleDeleteConfirmation,
} from '../backupConfig';
import {
    isDistributed,
    MAX_FLEET_SIZE,
    parseFleetIdentity,
    SOLO_FLEET,
    type FleetIdentity,
} from '../backupDistribution';
import { resolveDriveId } from '../driveIdentity';
import { getDriveSessionStore } from '../driveSessionStore';
import { toWindowsLocalFsPath } from '../pathWinWsl';
import { createStageLog } from '../stageLog';
import { normalizeLensFolderName } from '../lensFolderName';
import type {
    BackupFleetOptions,
    BackupFleetSummary,
    BackupManifest,
    BackupManifestEntry,
    BackupPreviewInfo,
    BackupProgress,
    BackupRejectReason,
    BackupResult,
    BackupRunOptions,
    BackupTargetInfo,
    BackupVerifyReport,
} from '../types';
import * as db from '../db';
import { wrapIpcHandler } from './wrapIpcHandler';
import type { SyncGuards } from '../main.handlers';

export type BackupHandlersDeps = {
    ipcMain: IpcMain;
    syncGuards: SyncGuards;
    getMainWindow: () => BrowserWindow | null;
    getIsBackupRunning: () => boolean;
    setIsBackupRunning: (v: boolean) => void;
    rebuildApplicationMenu: () => void;
    electronDirname: string;
    normalizeCameraModel: (raw: string | undefined | null) => string;
    isUnresolvedSyncLayout: (camera: string, lens: string) => boolean;
};

const MANIFEST_CHECKPOINT_INTERVAL = 250;

function normalizeRelKey(relPath: string): string {
    return relPath.replace(/\\/g, '/').toLowerCase();
}

/**
 * Image ids the manifest already tracks at the destination. Adopted rows carry `id: 0`
 * (see `reconcileManifestWithDisk`) and are excluded — they are untracked files on disk,
 * not scored candidates competing for this run's budget.
 */
export function manifestTrackedIds(manifest: BackupManifest): Set<number> {
    const ids = new Set<number>();
    for (const entry of manifest.images) {
        if (entry.id !== 0) ids.add(entry.id);
    }
    return ids;
}


export function registerBackupHandlers(deps: BackupHandlersDeps): void {
    const {
        ipcMain,
        getMainWindow,
        syncGuards,
        getIsBackupRunning,
        setIsBackupRunning,
        rebuildApplicationMenu,
        electronDirname,
        normalizeCameraModel,
        isUnresolvedSyncLayout,
    } = deps;

    async function loadBackupManifest(targetPath: string): Promise<{ manifest: BackupManifest; manifestPath: string }> {
        const manifestPath = path.join(targetPath, 'manifest.json');
        let manifest: BackupManifest = { updatedAt: new Date().toISOString(), images: [] };
        if (fs.existsSync(manifestPath)) {
            const content = await fs.promises.readFile(manifestPath, 'utf-8');
            // Large manifests: yield before sync JSON.parse so the UI can paint.
            await new Promise<void>((r) => setImmediate(r));
            manifest = parseManifest(content);
            await new Promise<void>((r) => setImmediate(r));
        }
        return { manifest, manifestPath };
    }

    /**
     * Atomically persist the manifest: write to a temp file, fsync, optionally rotate the
     * previous manifest to `.bak`, then rename into place.
     * Compact JSON (no pretty-print) — a 35k-row pretty stringify blocks Electron for seconds.
     */
    async function writeManifestAtomic(
        manifestPath: string,
        manifest: BackupManifest,
        rotateBak = true,
    ): Promise<void> {
        const tmpPath = `${manifestPath}.tmp`;
        // Yield so the UI can paint before a large sync stringify.
        await new Promise<void>((r) => setImmediate(r));
        const data = JSON.stringify(manifest);
        await new Promise<void>((r) => setImmediate(r));
        const handle = await fs.promises.open(tmpPath, 'w');
        try {
            await handle.writeFile(data, 'utf-8');
            await handle.sync();
        } finally {
            await handle.close();
        }
        if (rotateBak && fs.existsSync(manifestPath)) {
            await fs.promises.copyFile(manifestPath, `${manifestPath}.bak`).catch(() => {});
        }
        await fs.promises.rename(tmpPath, manifestPath);
    }

    /** Fleet identity for a destination, honouring the `distributionEnabled` escape hatch. */
    function resolveFleet(manifest: BackupManifest, distributionEnabled: boolean): FleetIdentity {
        return distributionEnabled ? parseFleetIdentity(manifest) : { ...SOLO_FLEET };
    }

    async function resolveBackupVolumeStats(targetPath: string): Promise<{ freeBytes: number; capacityBytes: number }> {
        let freeBytes = await getVolumeFreeBytes(targetPath);
        let capacityBytes = await getVolumeCapacityBytes(targetPath);
        if (freeBytes === null || capacityBytes === null) {
            console.warn('[Main] Backup: could not read disk space; using unlimited budget.');
            freeBytes = freeBytes ?? Number.MAX_SAFE_INTEGER;
            capacityBytes = capacityBytes ?? Number.MAX_SAFE_INTEGER;
        }
        return { freeBytes, capacityBytes };
    }

    function computeUsableBytes(
        freeBytes: number,
        capacityBytes: number,
        manifestBytes: number,
    ): { usableBytes: number; freeBufferBytes: number } {
        const appConfig = loadAppConfig(resolveConfigPath(getConfigPath(electronDirname)));
        const backupConfig = loadBackupConfig(appConfig.backup as Record<string, unknown> | undefined);
        const { usableBytes, freeBufferBytes } = computeBackupUsableBytes(
            freeBytes,
            capacityBytes,
            manifestBytes,
            backupConfig.reserveFraction,
        );
        return { usableBytes, freeBufferBytes };
    }

    function buildManifestIndex(manifest: BackupManifest): Map<string, number> {
        const index = new Map<string, number>();
        for (let i = 0; i < manifest.images.length; i++) {
            index.set(normalizeRelKey(manifest.images[i].relPath), i);
        }
        return index;
    }

    function buildDiskLookup(
        diskMap: Map<string, number>,
    ): Map<string, { relPath: string; size: number }> {
        const lookup = new Map<string, { relPath: string; size: number }>();
        for (const [relPath, size] of diskMap) {
            lookup.set(normalizeRelKey(relPath), { relPath, size });
        }
        return lookup;
    }

    async function resolveLastBackupSessionAt(targetPath: string): Promise<string | null | undefined> {
        try {
            const identity = await resolveDriveId(targetPath);
            const store = getDriveSessionStore(app.getPath('userData'));
            const session = await store.read(identity.driveId);
            return session?.backup?.lastBackupAt ?? null;
        } catch {
            return undefined;
        }
    }

    async function recordDriveSession(targetPath: string): Promise<void> {
        try {
            const identity = await resolveDriveId(targetPath);
            const store = getDriveSessionStore(app.getPath('userData'));
            const existing = await store.read(identity.driveId);
            await store.write({
                driveId: identity.driveId,
                label: existing?.label,
                updatedAt: new Date().toISOString(),
                sync: existing?.sync,
                backup: {
                    lastTargetRoot: targetPath,
                    lastBackupAt: new Date().toISOString(),
                },
            });
        } catch (e) {
            console.warn('[Backup] Could not update drive session:', e);
        }
    }

    async function computeFleetPlan(
        targetPath: string,
        drive: FleetDrive,
        backupConfig: BackupConfig,
        scan: FleetScanResult,
        onProgress?: (current: number, total: number) => void,
    ): Promise<{ plan: FleetPlan; placed: PlacedPhoto[]; skippedLayout: number; missingSource: number }> {
        const freeBytes = await getVolumeFreeBytes(targetPath);
        const capacityBytes = await getVolumeCapacityBytes(targetPath);
        if (freeBytes === null || capacityBytes === null) {
            throw new Error('Could not read the free space on this drive, so its backup cannot be planned.');
        }
        const { photos, skippedLayout, missingSource } = await buildFleetPhotos({
            normalizeCameraModel,
            normalizeLensFolderName,
            isUnresolvedSyncLayout,
            toWindowsLocalFsPath,
            onProgress,
        });
        const placed = placeFleetPhotos(photos, drive, backupConfig.mirrorTopN);
        const plan = planFleetDrive({
            placed,
            residents: scan.residents,
            drive,
            freeBytes,
            capacityBytes,
            freeBufferFraction: backupConfig.reserveFraction,
            clusterBytes: await getVolumeClusterBytes(targetPath),
        });
        return { plan, placed, skippedLayout, missingSource };
    }

    function summarizeFleetPlan(plan: FleetPlan): BackupFleetSummary {
        const removals = plan.copies.flatMap((c) => c.evict);
        return {
            copies: plan.copies.length,
            copyBytes: plan.copies.reduce((sum, c) => sum + c.placed.photo.sourceSize, 0),
            removals: removals.length,
            removalBytes: removals.reduce((sum, r) => sum + r.resident.size, 0),
            present: plan.present.length,
            changedKept: plan.changed.length,
            unknownKept: plan.unknown.length,
            omitted: plan.omitted.length,
            sidecars: plan.sidecars.length,
        };
    }

    /** Save the plan where it can be opened in a spreadsheet; the backup works without it. */
    async function writePlanList(targetPath: string, drive: FleetDrive, plan: FleetPlan): Promise<string | undefined> {
        const folder = targetPath.replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-|-$/g, '');
        const position = drive.size > 1 ? `-drive-${drive.ordinal}-of-${drive.size}` : '';
        const listPath = path.join(app.getPath('userData'), 'backup-plans', `${folder}${position}.csv`);
        try {
            await fs.promises.mkdir(path.dirname(listPath), { recursive: true });
            // The byte order mark makes Excel read file names as UTF-8.
            await fs.promises.writeFile(listPath, String.fromCharCode(0xfeff) + fleetPlanCsv(plan), 'utf8');
            return listPath;
        } catch (e) {
            console.warn('[Backup] Could not write the plan list:', e);
            return undefined;
        }
    }

    const countTier = (placed: readonly PlacedPhoto[], tier: PlacedPhoto['tier']): number =>
        placed.filter((p) => p.tier === tier).length;

    async function computeFleetPreview(
        targetPath: string,
        manifest: BackupManifest,
        drive: FleetDrive,
        backupConfig: BackupConfig,
        request: number,
    ): Promise<BackupPreviewInfo> {
        const scan = await scanFleetDestination(targetPath, manifest, {
            onProgress: (current, detail) => {
                // A preview that was replaced, or that overlaps a run, must not report over the newer work.
                if (request !== previewRequests || getIsBackupRunning()) return;
                getMainWindow()?.webContents.send('backup:progress', { phase: 'scanning', current, total: 0, detail } satisfies BackupProgress);
            },
        });
        const { plan, placed } = await computeFleetPlan(targetPath, drive, backupConfig, scan);
        const fleetPlan = { ...summarizeFleetPlan(plan), listPath: await writePlanList(targetPath, drive, plan) };
        return {
            minScore: 0,
            candidateCount: placed.length,
            plannedCount: fleetPlan.copies,
            plannedComputed: true,
            manifestCount: manifest.images.length,
            pruneStaleFiles: false,
            pruneDroppedForSpace: false,
            wouldDeleteFiles: 0,
            wouldDeleteDroppedForSpace: 0,
            wouldRotateOut: fleetPlan.removals,
            prebuildProtectedCount: 0,
            requiresConfirm: fleetPlan.removals > 0,
            manifestPrunedCount: 0,
            driveOrdinal: drive.ordinal,
            fleetSize: drive.size,
            mirrorCount: countTier(placed, 'mirror'),
            shardCount: countTier(placed, 'shard'),
            offshardCount: countTier(placed, 'offshard'),
            fleetPlan,
        };
    }

    let previewRequests = 0;

    async function computeBackupPreview(targetPath: string): Promise<BackupPreviewInfo> {
        const request = ++previewRequests;
        const appConfig = loadAppConfig(resolveConfigPath(getConfigPath(electronDirname)));
        const backupConfig = loadBackupConfig(appConfig.backup as Record<string, unknown> | undefined);
        const { manifest } = await loadBackupManifest(targetPath);
        const drive = parseFleetDrive(manifest, backupConfig.distributionEnabled);
        if (usesFleetPlan(drive)) return computeFleetPreview(targetPath, manifest, drive, backupConfig, request);
        const fleet = resolveFleet(manifest, backupConfig.distributionEnabled);
        const { freeBytes, capacityBytes } = await resolveBackupVolumeStats(targetPath);

        // Fleet membership deliberately does NOT force the slow path. Building the real plan
        // just to show a tier split costs a destination scan plus pgvector dedup over every
        // date group — minutes during which the modal's Start button stays disabled. The
        // fleet position is free to report; the tier counts arrive with BackupResult instead.
        const fastPath = !backupConfig.pruneStaleFiles
            && !backupConfig.pruneDroppedForSpace
            && !backupConfig.rotateLowScores;

        if (fastPath) {
            return {
                minScore: backupConfig.minScore,
                candidateCount: await db.countScoredImagesForBackup(backupConfig.minScore, {
                    includeCurated: backupConfig.includeCurated,
                }),
                plannedCount: 0,
                plannedComputed: false,
                manifestCount: manifest.images.length,
                driveOrdinal: fleet.ordinal,
                fleetSize: fleet.size,
                pruneStaleFiles: false,
                pruneDroppedForSpace: false,
                wouldDeleteFiles: 0,
                wouldDeleteDroppedForSpace: 0,
                prebuildProtectedCount: 0,
                requiresConfirm: false,
                manifestPrunedCount: 0,
                roughFillRatio: 0,
                wouldRotateOut: 0,
            };
        }

        const scan = await scanBackupDestination(targetPath);
        const manifestBytes = sumManifestBytes(manifest.images);
        const planBuild = await buildBackupPlan({
            targetPath,
            backupConfig,
            freeBytes,
            capacityBytes,
            normalizeCameraModel,
            normalizeLensFolderName,
            isUnresolvedSyncLayout,
            toWindowsLocalFsPath,
            presentImageIds: manifestTrackedIds(manifest),
            manifestBytes,
            fleet,
        });

        const desiredRelPaths = new Set(planBuild.planned.map((p) => p.relPath));
        const staleStats = analyzeStaleManifestEntries(manifest, desiredRelPaths, {
            allowPrebuildDelete: false,
        });
        const wouldDeleteFiles = backupConfig.pruneStaleFiles ? staleStats.wouldDeleteFiles : 0;

        const plannedWithSkip = planBuild.planned.map((p) => ({ ...p }));
        const diskLookup = buildDiskLookup(scan.diskMap);
        for (const p of plannedWithSkip) {
            const onDisk = diskLookup.get(normalizeRelKey(p.relPath));
            if (onDisk && onDisk.size > 0) {
                p.skipCopy = onDisk.size === p.sourceSize || !backupConfig.replaceChanged;
            }
            if (p.sourceXmpSize > 0) {
                try {
                    const st = await fs.promises.stat(xmpSidecarPath(p.destPath));
                    p.skipCopyXmp = st.size === p.sourceXmpSize;
                } catch {
                    p.skipCopyXmp = false;
                }
            } else {
                p.skipCopyXmp = true;
            }
        }

        const currentFreeBytes = await getVolumeFreeBytes(targetPath) ?? freeBytes;
        const { droppedRelPaths } = await selectPlanProportional(
            plannedWithSkip,
            currentFreeBytes,
            capacityBytes,
            {
                diversityLambda: backupConfig.diversityLambda,
                manifestBytes,
                freeBufferFraction: backupConfig.reserveFraction,
            },
        );

        const onDiskKeys = scan.diskKeys;
        const onDiskRelPaths = new Set(
            manifest.images
                .filter((m) => onDiskKeys.has(normalizeRelKey(m.relPath)))
                .map((m) => m.relPath),
        );
        let wouldDeleteDroppedForSpace = 0;
        if (backupConfig.pruneDroppedForSpace) {
            wouldDeleteDroppedForSpace = droppedRelPaths.filter((rel) => onDiskRelPaths.has(rel)).length;
        }

        let wouldRotateOut = 0;
        if (backupConfig.rotateLowScores) {
            const desiredKeys = new Set(planBuild.planned.map((p) => normalizeRelKey(p.relPath)));
            const droppedSet = new Set(droppedRelPaths);
            const droppedItems = planBuild.planned.filter((p) => droppedSet.has(p.relPath));
            const residents = manifest.images
                .filter((entry) => entry.id !== 0
                    && !desiredKeys.has(normalizeRelKey(entry.relPath))
                    && onDiskKeys.has(normalizeRelKey(entry.relPath)))
                .map((entry) => ({ entry, size: entry.size }));
            const rotation = planRotation(
                droppedItems,
                residents,
                { scoreMargin: backupConfig.rotateScoreMargin },
            );
            wouldRotateOut = rotation.evict.length;
        }

        const staleNeedsConfirm = backupConfig.pruneStaleFiles
            && requiresStaleDeleteConfirmation(wouldDeleteFiles, manifest.images.length);
        const droppedNeedsConfirm = backupConfig.pruneDroppedForSpace
            && requiresStaleDeleteConfirmation(wouldDeleteDroppedForSpace, manifest.images.length);
        const rotateNeedsConfirm = backupConfig.rotateLowScores
            && requiresStaleDeleteConfirmation(wouldRotateOut, manifest.images.length);

        return {
            minScore: backupConfig.minScore,
            candidateCount: planBuild.allScored.length,
            plannedCount: planBuild.planned.length,
            plannedComputed: true,
            manifestCount: manifest.images.length,
            pruneStaleFiles: backupConfig.pruneStaleFiles,
            pruneDroppedForSpace: backupConfig.pruneDroppedForSpace,
            wouldDeleteFiles,
            wouldDeleteDroppedForSpace,
            prebuildProtectedCount: staleStats.prebuildProtectedCount,
            requiresConfirm: staleNeedsConfirm || droppedNeedsConfirm || rotateNeedsConfirm,
            manifestPrunedCount: staleStats.staleManifestCount,
            roughFillRatio: planBuild.roughFillRatio,
            effectiveMaxPerCluster: planBuild.maxPerCluster,
            wouldRotateOut,
            driveOrdinal: fleet.ordinal,
            fleetSize: fleet.size,
            mirrorCount: planBuild.tierCounts.mirror,
            shardCount: planBuild.tierCounts.shard,
            offshardCount: planBuild.tierCounts.offshard,
        };
    }

    ipcMain.handle('backup:check-target', wrapIpcHandler(async (_, targetPath: string): Promise<BackupTargetInfo | null> => {
        if (!targetPath) return null;

        const { freeBytes, capacityBytes } = await resolveBackupVolumeStats(targetPath);
        const lastBackupSessionAt = await resolveLastBackupSessionAt(targetPath);

        const manifestPath = path.join(targetPath, 'manifest.json');
        if (!fs.existsSync(manifestPath)) {
            const { usableBytes, freeBufferBytes } = computeUsableBytes(freeBytes, capacityBytes, 0);
            return {
                exists: false,
                imageCount: 0,
                lastBackup: null,
                bytes: 0,
                freeBytes,
                capacityBytes,
                usableBytes,
                freeBufferBytes,
                lastBackupSessionAt,
                driveOrdinal: null,
                fleetSize: null,
            };
        }

        try {
            const content = await fs.promises.readFile(manifestPath, 'utf8');
            const manifest = parseManifest(content);
            const manifestBytes = sumManifestBytes(manifest.images);
            const { usableBytes, freeBufferBytes } = computeUsableBytes(freeBytes, capacityBytes, manifestBytes);
            // Raw declared values, not `resolveFleet`: the modal edits what is on the drive,
            // so it must show what the manifest actually says even if config disables sharding.
            return {
                exists: true,
                imageCount: manifest.images.length,
                lastBackup: manifest.updatedAt,
                bytes: manifestBytes,
                freeBytes,
                capacityBytes,
                usableBytes,
                freeBufferBytes,
                lastBackupSessionAt,
                driveOrdinal: manifest.driveOrdinal ?? null,
                fleetSize: manifest.fleetSize ?? null,
                fleetOptions: {
                    mirrorOnly: manifest.mirrorOnly === true,
                    archiveRejected: manifest.archiveRejected === true,
                    capacityLimitBytes: manifest.capacityLimitBytes ?? null,
                },
            };
        } catch (e) {
            console.error('[Main] Backup: failed to read manifest:', e);
            return null;
        }
    }));

    /**
     * Declare (or clear) this destination's position in a multi-drive backup fleet.
     *
     * Writes into the destination's own `manifest.json` so the drive is self-describing —
     * plug it into another machine and it still knows it is drive 2 of 3. Editing by hand is
     * not an option: the manifest is compact single-line JSON with tens of thousands of rows.
     *
     * Pass `fleetSize: 1` (or 0/null) to return the drive to standalone selection.
     */
    ipcMain.handle('backup:set-fleet-identity', wrapIpcHandler(async (
        _,
        targetPath: string,
        driveOrdinal: number,
        fleetSize: number,
        options?: BackupFleetOptions,
    ): Promise<FleetIdentity> => {
        if (!targetPath || typeof targetPath !== 'string') {
            throw new Error('Backup target path is required');
        }
        if (getIsBackupRunning()) {
            throw new Error('Cannot change the fleet identity while a backup is running.');
        }

        const size = Math.floor(Number(fleetSize));
        const ordinal = Math.floor(Number(driveOrdinal));
        if (!Number.isFinite(size) || size < 1 || size > MAX_FLEET_SIZE) {
            throw new Error(`Fleet size must be between 1 and ${MAX_FLEET_SIZE}.`);
        }
        if (!Number.isFinite(ordinal) || ordinal < 1 || ordinal > size) {
            throw new Error(`Drive number must be between 1 and ${size}.`);
        }

        const { manifest, manifestPath } = await loadBackupManifest(targetPath);
        if (size === 1) {
            delete manifest.driveOrdinal;
            delete manifest.fleetSize;
        } else {
            manifest.driveOrdinal = ordinal;
            manifest.fleetSize = size;
        }
        if (options) {
            const limit = Number(options.capacityLimitBytes ?? 0);
            if (!Number.isFinite(limit) || limit < 0) throw new Error('The size limit must be a positive number.');
            if (options.mirrorOnly) manifest.mirrorOnly = true;
            else delete manifest.mirrorOnly;
            if (options.archiveRejected) manifest.archiveRejected = true;
            else delete manifest.archiveRejected;
            if (limit > 0) manifest.capacityLimitBytes = limit;
            else delete manifest.capacityLimitBytes;
        }
        manifest.updatedAt = new Date().toISOString();
        await fs.promises.mkdir(targetPath, { recursive: true });
        await writeManifestAtomic(manifestPath, manifest);

        console.log(`[Main] Backup: ${targetPath} is now drive ${ordinal} of ${size}.`);
        return parseFleetIdentity(manifest);
    }));

    ipcMain.handle('backup:verify-target', wrapIpcHandler(async (_, targetPath: string): Promise<BackupVerifyReport | null> => {
        if (!targetPath) return null;
        const log = createStageLog('Backup:verify');
        log.stage('started', { target: targetPath });
        try {
            const { manifest } = await loadBackupManifest(targetPath);
            log.stage('manifest loaded', { rows: manifest.images.length });
            const scan = await scanBackupDestination(targetPath);
            log.stage('destination scanned', { files: scan.diskMap.size });
            const report = reconcileManifestWithDiskReport(manifest, scan.diskKeys, {
                xmpOnlyDirs: scan.xmpOnlyDirs,
            });
            log.stage('complete', {
                manifestRows: report.manifestRows,
                presentOnDisk: report.presentOnDisk,
                missingOnDisk: report.missingOnDisk,
                orphanFiles: report.orphanFiles,
                xmpOnlyDirs: report.xmpOnlyDirs,
            });
            return report;
        } catch (e) {
            console.error('[Main] Backup verify-target failed:', e);
            return null;
        }
    }));

    ipcMain.handle('backup:preview', wrapIpcHandler(async (_, targetPath: string): Promise<BackupPreviewInfo | null> => {
        if (!targetPath) return null;
        const log = createStageLog('Backup:preview');
        log.stage('started', { target: targetPath });
        try {
            const preview = await computeBackupPreview(targetPath);
            log.stage('complete', {
                candidates: preview.candidateCount,
                planned: preview.plannedCount,
                plannedComputed: preview.plannedComputed,
                manifestRows: preview.manifestCount,
            });
            return preview;
        } catch (e) {
            console.error('[Main] Backup preview failed:', e);
            throw e;
        }
    }));

    ipcMain.handle('backup:run', wrapIpcHandler(async (_event, arg1) => {
        const runOptions: BackupRunOptions =
            arg1 && typeof arg1 === 'object' && 'targetPath' in (arg1 as object)
                ? (arg1 as BackupRunOptions)
                : { targetPath: arg1 as string };

        const targetPath = runOptions.targetPath;
        const confirmMassDelete = runOptions.confirmMassDelete === true;

        if (!targetPath || typeof targetPath !== 'string') {
            throw new Error('Backup target path is required');
        }

        if (getIsBackupRunning()) {
            throw new Error('Another backup is already in progress.');
        }
        if (syncGuards.isSyncRunInProgress() || syncGuards.activeSyncPreviewCount() > 0) {
            throw new Error('A sync operation is in progress. Finish sync before running backup.');
        }

        setIsBackupRunning(true);
        rebuildApplicationMenu();

        // Resolve the window per send: handlers are registered before createWindow(),
        // so capturing it once at registration time yields a permanent null.
        const sendProgress = (progress: BackupProgress) => {
            getMainWindow()?.webContents.send('backup:progress', progress);
        };

        const emptyResult = (errors: string[] = [], warnings: string[] = []): BackupResult => ({
            copied: 0,
            skipped: 0,
            deduplicated: 0,
            errors,
            staleRemoved: 0,
            manifestPruned: 0,
            prebuildProtected: 0,
            droppedForSpace: 0,
            warnings: warnings.length > 0 ? warnings : undefined,
            reconcileDroppedMissing: 0,
            reconcileAdopted: 0,
            rotatedOut: 0,
            rejectReasons: undefined,
            emptyDirsPruned: 0,
        });

        const log = createStageLog('Backup');
        log.stage('run started', { target: targetPath, confirmMassDelete });

        try {
            const { freeBytes, capacityBytes } = await resolveBackupVolumeStats(targetPath);
            log.stage('volume stats', {
                freeGiB: (freeBytes / 1024 ** 3).toFixed(1),
                capacityGiB: (capacityBytes / 1024 ** 3).toFixed(1),
            });

            sendProgress({
                phase: 'scanning',
                current: 0,
                total: 0,
                detail: 'Loading manifest…',
            });
            await new Promise<void>((r) => setImmediate(r));

            const appConfig = loadAppConfig(resolveConfigPath(getConfigPath(electronDirname)));
            const backupConfig = loadBackupConfig(
                appConfig.backup as Record<string, unknown> | undefined,
            );
            log.stage('config loaded', {
                minScore: backupConfig.minScore,
                includeCurated: backupConfig.includeCurated,
                pruneStaleFiles: backupConfig.pruneStaleFiles,
                pruneDroppedForSpace: backupConfig.pruneDroppedForSpace,
                rotateLowScores: backupConfig.rotateLowScores,
            });

            const { manifest, manifestPath } = await loadBackupManifest(targetPath);
            const fleet = resolveFleet(manifest, backupConfig.distributionEnabled);
            log.stage('manifest loaded', {
                rows: manifest.images.length,
                fleet: `${fleet.ordinal}/${fleet.size}`,
            });

            sendProgress({
                phase: 'scanning',
                current: 0,
                total: 0,
                detail: 'Scanning destination…',
            });

            const drive = parseFleetDrive(manifest, backupConfig.distributionEnabled);
            const onScanProgress = (found: number, detail: string) => {
                sendProgress({
                    phase: 'scanning',
                    current: found,
                    total: Math.max(found, 1),
                    detail,
                });
            };
            const fleetScan = usesFleetPlan(drive)
                ? await scanFleetDestination(targetPath, manifest, { onProgress: onScanProgress })
                : null;
            const scan: DestinationScanResult = fleetScan
                ?? await scanBackupDestination(targetPath, { onProgress: onScanProgress });
            log.stage('destination scanned', {
                files: scan.diskMap.size,
                measured: fleetScan?.full ?? true,
                xmpOnlyDirs: scan.xmpOnlyDirs,
            });

            sendProgress({
                phase: 'scanning',
                current: scan.diskMap.size,
                total: Math.max(scan.diskMap.size, 1),
                detail: `Reconciling manifest (${manifest.images.length.toLocaleString()} rows)…`,
            });
            await new Promise<void>((r) => setImmediate(r));

            const preReconcileReport = reconcileManifestWithDiskReport(manifest, scan.diskKeys, {
                xmpOnlyDirs: scan.xmpOnlyDirs,
            });
            const reconcileResult = reconcileManifestWithDisk(manifest, scan.diskMap);
            if (fleetScan) applyScan(manifest, fleetScan);
            log.stage('manifest reconciled', {
                adopted: reconcileResult.adopted,
                droppedMissing: reconcileResult.droppedMissing,
                unchanged: reconcileResult.unchanged,
            });
            let manifestIndexByKey = buildManifestIndex(manifest);
            let manifestDirty = reconcileResult.adopted > 0 || reconcileResult.droppedMissing > 0;
            let firstManifestWrite = true;

            const persistManifest = async () => {
                manifest.updatedAt = new Date().toISOString();
                const rotateBak = firstManifestWrite;
                firstManifestWrite = false;
                sendProgress({
                    phase: 'cleaning',
                    current: 0,
                    total: 1,
                    detail: `Writing manifest (${manifest.images.length.toLocaleString()} entries)…`,
                });
                await writeManifestAtomic(manifestPath, manifest, rotateBak);
                manifestDirty = false;
            };

            if (manifestDirty) {
                await persistManifest();
            }

            if (fleetScan) {
                const { plan, skippedLayout, missingSource } = await computeFleetPlan(
                    targetPath, drive, backupConfig, fleetScan,
                    (current, total) => sendProgress({
                        phase: 'calculating', current, total, detail: 'Checking library files…',
                    }),
                );
                const summary = summarizeFleetPlan(plan);
                log.stage('fleet plan', { ...summary });
                if (summary.removals > 0 && !confirmMassDelete) {
                    throw new Error(
                        `This backup would remove ${summary.removals} photos from the drive to make room. `
                        + 'Open the backup again and confirm the removal.',
                    );
                }
                // Cleared while copying: after an interrupted run the next one measures every file.
                const { lastFullScanAt } = manifest;
                delete manifest.lastFullScanAt;
                await persistManifest();
                const run = await runFleetPlan({
                    targetPath,
                    plan,
                    manifest,
                    persistManifest,
                    checkpointEvery: MANIFEST_CHECKPOINT_INTERVAL,
                    onProgress: (current, total, detail) => sendProgress({ phase: 'copying', current, total, detail }),
                });
                if (!run.stoppedEarly) {
                    manifest.lastFullScanAt = lastFullScanAt;
                    await persistManifest();
                }
                const emptyDirsPruned = run.removedRelPaths.length > 0
                    ? await pruneEmptyDirs(targetPath, run.removedRelPaths)
                    : 0;
                await recordDriveSession(targetPath);
                const planned = plan.copies.map((c) => c.placed);
                sendProgress({
                    phase: 'done',
                    current: run.copied,
                    total: Math.max(1, plan.copies.length),
                    detail: `Backup ${run.stoppedEarly ? 'stopped' : 'complete'}: ${run.copied} copied, ${run.removed} removed to make room.`,
                });
                log.stage('run complete', { copied: run.copied, removed: run.removed, errors: run.errors.length });
                return {
                    ...emptyResult(run.errors, run.warnings),
                    copied: run.copied,
                    skipped: plan.present.length + plan.changed.length,
                    droppedForSpace: plan.omitted.length,
                    rotatedOut: run.removed,
                    changedKept: plan.changed.length,
                    reconcileAdopted: reconcileResult.adopted,
                    reconcileDroppedMissing: reconcileResult.droppedMissing,
                    rejectReasons: { layout: skippedLayout, 'missing-source': missingSource, space: plan.omitted.length },
                    emptyDirsPruned,
                    distribution: {
                        ordinal: drive.ordinal,
                        size: drive.size,
                        mirrored: countTier(planned, 'mirror'),
                        sharded: countTier(planned, 'shard') + countTier(planned, 'archive'),
                        offshardBackfilled: countTier(planned, 'offshard'),
                    },
                };
            }

            // A standalone run does not keep the version 2 sidecar facts, so a later fleet run measures again.
            delete manifest.lastFullScanAt;
            sendProgress({
                phase: 'scanning',
                current: 0,
                total: 0,
                detail: `Querying scored images (min score ${backupConfig.minScore})…`,
            });

            const manifestBytes = sumManifestBytes(manifest.images);
            let planBuild;
            try {
                planBuild = await buildBackupPlan({
                    targetPath,
                    backupConfig,
                    freeBytes,
                    capacityBytes,
                    normalizeCameraModel,
                    normalizeLensFolderName,
                    isUnresolvedSyncLayout,
                    toWindowsLocalFsPath,
                    presentImageIds: manifestTrackedIds(manifest),
                    manifestBytes,
                    fleet,
                    onDedupProgress: (current, total, detail) =>
                        sendProgress({ phase: 'deduplicating', current, total, detail }),
                });
            } catch (e) {
                console.error('[Main] Backup: failed to build plan:', e);
                return emptyResult([String(e)]);
            }
            log.stage('plan built', {
                scored: planBuild.allScored.length,
                planned: planBuild.planned.length,
                rejected: planBuild.rejectedCount,
                skippedLayout: planBuild.skippedLayout,
                roughFillRatio: planBuild.roughFillRatio.toFixed(3),
                maxPerCluster: planBuild.maxPerCluster,
            });
            for (const w of planBuild.warnings) console.warn('[Backup] plan warning:', w);

            const warnings = [...planBuild.warnings];
            if (planBuild.allScored.length === 0) {
                sendProgress({ phase: 'done', current: 0, total: 0, detail: 'No scored images found' });
                return {
                    ...emptyResult([], warnings),
                    reconcileAdopted: reconcileResult.adopted,
                    reconcileDroppedMissing: reconcileResult.droppedMissing,
                    rejectReasons: planBuild.rejectReasons,
                };
            }

            sendProgress({
                phase: 'calculating',
                current: 0,
                total: Math.max(1, planBuild.planned.length),
                detail: `Preparing ${planBuild.planned.length} files (layout + disk budget)...`,
            });

            const planned = planBuild.planned;
            const errors: string[] = [];
            let skipped = planBuild.skippedLayout;
            let changedKept = 0;

            const desiredRelPaths = new Set(planned.map((p) => p.relPath));
            const desiredRelKeys = new Set(planned.map((p) => normalizeRelKey(p.relPath)));

            const stalePreview = analyzeStaleManifestEntries(manifest, desiredRelPaths, {
                allowPrebuildDelete: backupConfig.pruneStaleFiles && confirmMassDelete,
            });
            const wouldDeleteFiles = backupConfig.pruneStaleFiles ? stalePreview.wouldDeleteFiles : 0;

            const diskLookup = buildDiskLookup(scan.diskMap);
            for (const p of planned) {
                const key = normalizeRelKey(p.relPath);
                const onDisk = diskLookup.get(key);

                if (onDisk) {
                    if (onDisk.size > 0) {
                        p.skipCopy = onDisk.size === p.sourceSize;
                        if (!p.skipCopy && !backupConfig.replaceChanged) {
                            p.skipCopy = true;
                            changedKept++;
                        }
                    } else {
                        p.skipCopy = true;
                    }

                    const existingIdx = manifestIndexByKey.get(key);
                    const item: BackupManifestEntry = {
                        id: existingIdx !== undefined ? manifest.images[existingIdx].id : p.img.id,
                        relPath: onDisk.relPath,
                        score: p.score,
                        size: onDisk.size > 0 ? onDisk.size : p.sourceSize,
                        hash: p.img.image_hash || '',
                    };
                    if (existingIdx !== undefined) {
                        manifest.images[existingIdx] = item;
                    } else {
                        manifestIndexByKey.set(key, manifest.images.length);
                        manifest.images.push(item);
                    }
                    manifestDirty = true;
                } else {
                    p.skipCopy = false;
                }

                if (p.sourceXmpSize > 0) {
                    const destXmp = xmpSidecarPath(p.destPath);
                    try {
                        const st = await fs.promises.stat(destXmp);
                        p.skipCopyXmp = st.size === p.sourceXmpSize;
                    } catch {
                        p.skipCopyXmp = false;
                    }
                } else {
                    p.skipCopyXmp = true;
                }
            }

            log.stage('skip-copy analysis', {
                planned: planned.length,
                alreadyOnDisk: planned.filter((p) => p.skipCopy).length,
                staleManifestRows: stalePreview.staleManifestCount,
                wouldDeleteFiles,
            });

            const currentFreeBytes = await getVolumeFreeBytes(targetPath) ?? freeBytes;

            const { selected: selectedPlan, droppedRelPaths } = await selectPlanProportional(
                planned,
                currentFreeBytes,
                capacityBytes,
                {
                    diversityLambda: backupConfig.diversityLambda,
                    manifestBytes,
                    freeBufferFraction: backupConfig.reserveFraction,
                    onMmrProgress: (picked, candidates) => sendProgress({
                        phase: 'calculating',
                        current: picked,
                        total: candidates,
                        detail: `Selecting for diversity (${picked.toLocaleString()} of ${candidates.toLocaleString()} candidates)…`,
                    }),
                },
            );
            log.stage('budget selection', {
                selected: selectedPlan.length,
                droppedForSpace: droppedRelPaths.length,
                freeGiB: (currentFreeBytes / 1024 ** 3).toFixed(1),
            });

            const countTiers = (items: readonly { tier: string }[]) => ({
                mirrored: items.filter((p) => p.tier === 'mirror').length,
                sharded: items.filter((p) => p.tier === 'shard').length,
                offshardBackfilled: items.filter((p) => p.tier === 'offshard').length,
            });

            const finalPlan = selectedPlan;
            const droppedSet = new Set(droppedRelPaths);
            const droppedItems = planned.filter((p) => droppedSet.has(p.relPath));

            const onDiskRelPaths = new Set(
                manifest.images
                    .filter((m) => scan.diskKeys.has(normalizeRelKey(m.relPath)))
                    .map((m) => m.relPath),
            );
            const droppedOnDisk = backupConfig.pruneDroppedForSpace
                ? droppedRelPaths.filter((rel) => onDiskRelPaths.has(rel))
                : [];

            let wouldRotateOut = 0;
            let rotationEvict: ReturnType<typeof planRotation>['evict'] = [];
            let rotationAdmit: ReturnType<typeof planRotation>['admit'] = [];

            if (backupConfig.rotateLowScores) {
                if (reconcileHasSignificantDrift(preReconcileReport)) {
                    throw new Error(
                        'Backup rotation refused: manifest drift from disk is too large. '
                        + 'Use Verify destination, run a reconcile pass (normal backup), then retry with rotateLowScores.',
                    );
                }

                const residents = manifest.images
                    .filter((entry) => entry.id !== 0
                        && !desiredRelKeys.has(normalizeRelKey(entry.relPath))
                        && scan.diskKeys.has(normalizeRelKey(entry.relPath)))
                    .map((entry) => ({ entry, size: entry.size }));

                const rotation = planRotation(
                    droppedItems,
                    residents,
                    { scoreMargin: backupConfig.rotateScoreMargin },
                );
                rotationEvict = rotation.evict;
                rotationAdmit = rotation.admit;
                wouldRotateOut = rotation.evict.length;
            }

            if (
                backupConfig.pruneStaleFiles
                && requiresStaleDeleteConfirmation(wouldDeleteFiles, manifest.images.length)
                && !confirmMassDelete
            ) {
                throw new Error(
                    `Backup would permanently delete ${wouldDeleteFiles} files from the destination. `
                    + 'Re-run with confirmation or set backup.pruneStaleFiles to false in config.json.',
                );
            }
            if (
                backupConfig.pruneDroppedForSpace
                && requiresStaleDeleteConfirmation(droppedOnDisk.length, manifest.images.length)
                && !confirmMassDelete
            ) {
                throw new Error(
                    `Backup would permanently delete ${droppedOnDisk.length} existing destination files `
                    + 'dropped for insufficient disk space. Re-run with confirmation or set '
                    + 'backup.pruneDroppedForSpace to false in config.json.',
                );
            }
            if (
                backupConfig.rotateLowScores
                && requiresStaleDeleteConfirmation(wouldRotateOut, manifest.images.length)
                && !confirmMassDelete
            ) {
                throw new Error(
                    `Backup would permanently rotate out ${wouldRotateOut} lower-scoring resident files. `
                    + 'Re-run with confirmation or set backup.rotateLowScores to false in config.json.',
                );
            }

            const removedRelPaths: string[] = [];

            const { manifestPruned, filesRemoved, prebuildProtectedCount } = await syncStaleBackupEntries(
                targetPath,
                manifest,
                desiredRelPaths,
                backupConfig.pruneStaleFiles,
                confirmMassDelete,
            );
            if (filesRemoved > 0) {
                for (const entry of stalePreview.staleEntries) {
                    if (backupConfig.pruneStaleFiles && (confirmMassDelete || entry.id !== 0)) {
                        removedRelPaths.push(entry.relPath);
                    }
                }
            }
            if (manifestPruned > 0 || filesRemoved > 0) manifestDirty = true;
            manifestIndexByKey = buildManifestIndex(manifest);

            const droppedForSpace = droppedRelPaths.length;
            if (backupConfig.pruneDroppedForSpace) {
                for (const rel of droppedOnDisk) {
                    const abs = path.join(targetPath, rel);
                    await fs.promises.unlink(abs).catch(() => {});
                    await fs.promises.unlink(xmpSidecarPath(abs)).catch(() => {});
                    manifest.images = manifest.images.filter((m: BackupManifestEntry) => m.relPath !== rel);
                    removedRelPaths.push(rel);
                }
                if (droppedOnDisk.length > 0) manifestDirty = true;
            }
            manifestIndexByKey = buildManifestIndex(manifest);

            let rotatedOut = 0;
            if (backupConfig.rotateLowScores && rotationEvict.length > 0) {
                for (const res of rotationEvict) {
                    const abs = path.join(targetPath, res.entry.relPath);
                    await fs.promises.unlink(abs).catch(() => {});
                    await fs.promises.unlink(xmpSidecarPath(abs)).catch(() => {});
                    removedRelPaths.push(res.entry.relPath);
                    const key = normalizeRelKey(res.entry.relPath);
                    const idx = manifestIndexByKey.get(key);
                    if (idx !== undefined) {
                        manifest.images.splice(idx, 1);
                        manifestIndexByKey = buildManifestIndex(manifest);
                    } else {
                        manifest.images = manifest.images.filter(
                            (m) => normalizeRelKey(m.relPath) !== key,
                        );
                    }
                    rotatedOut++;
                }
                manifestDirty = true;
            }

            if (backupConfig.rotateLowScores && rotationAdmit.length > 0) {
                const finalKeys = new Set(finalPlan.map((p) => normalizeRelKey(p.relPath)));
                for (const admit of rotationAdmit) {
                    const key = normalizeRelKey(admit.relPath);
                    if (!finalKeys.has(key)) {
                        finalPlan.push(admit);
                        finalKeys.add(key);
                    }
                }
            }

            log.stage('destination cleanup', {
                manifestPruned,
                filesRemoved,
                prebuildProtected: prebuildProtectedCount,
                droppedDeleted: droppedOnDisk.length,
                rotatedOut,
            });

            const emptyDirsPruned = removedRelPaths.length > 0
                ? await pruneEmptyDirs(targetPath, removedRelPaths)
                : 0;
            if (removedRelPaths.length > 0) {
                log.stage('empty dirs pruned', { dirs: emptyDirsPruned });
            }

            sendProgress({ phase: 'copying', current: 0, total: finalPlan.length, detail: 'Starting file transfer...' });
            log.stage('copy phase starting', { files: finalPlan.length });

            let copied = 0;
            let copiesSinceCheckpoint = 0;
            const copyStartedAt = Date.now();

            try {
                for (let i = 0; i < finalPlan.length; i++) {
                    const p = finalPlan[i];
                    const { img, fileName, relPath, destPath } = p;
                    const relDir = path.dirname(relPath);
                    const relKey = normalizeRelKey(relPath);

                    sendProgress({ phase: 'copying', current: i + 1, total: finalPlan.length, detail: fileName });

                    if (p.skipCopy && p.skipCopyXmp) {
                        skipped++;
                        continue;
                    }

                    try {
                        await fs.promises.mkdir(path.join(targetPath, relDir), { recursive: true });

                        if (!p.skipCopy) {
                            const stats = await fs.promises.stat(p.sourcePath);
                            const sha256 = await copyFileVerified(p.sourcePath, destPath);

                            const item: BackupManifestEntry = {
                                id: img.id,
                                relPath,
                                score: img.composite_score || 0,
                                size: stats.size,
                                hash: img.image_hash || '',
                                sha256,
                            };
                            const manifestIdx = manifestIndexByKey.get(relKey);
                            if (manifestIdx !== undefined) {
                                manifest.images[manifestIdx] = item;
                            } else {
                                manifestIndexByKey.set(relKey, manifest.images.length);
                                manifest.images.push(item);
                            }

                            copied++;
                        } else {
                            skipped++;
                        }

                        if (p.sourceXmpSize > 0 && !p.skipCopyXmp) {
                            const srcXmp = xmpSidecarPath(p.sourcePath);
                            const dstXmp = xmpSidecarPath(destPath);
                            await copyFileVerified(srcXmp, dstXmp).catch((e) => {
                                console.warn(`[Backup] Could not copy sidecar ${srcXmp}: ${e}`);
                            });
                        }

                        if (p.sourceXmpSize === 0) {
                            await fs.promises.unlink(xmpSidecarPath(destPath)).catch(() => {});
                        }

                        manifestDirty = true;
                        copiesSinceCheckpoint++;
                        if (copiesSinceCheckpoint >= MANIFEST_CHECKPOINT_INTERVAL) {
                            const elapsedSec = (Date.now() - copyStartedAt) / 1000;
                            log.stage('copy checkpoint', {
                                progress: `${i + 1}/${finalPlan.length}`,
                                copied,
                                skipped,
                                errors: errors.length,
                                filesPerSec: elapsedSec > 0 ? (copied / elapsedSec).toFixed(1) : 'n/a',
                            });
                            sendProgress({
                                phase: 'cleaning',
                                current: copied,
                                total: finalPlan.length,
                                detail: 'Checkpointing manifest...',
                            });
                            await persistManifest();
                            copiesSinceCheckpoint = 0;
                        }
                    } catch (e) {
                        console.warn(`[Backup] copy failed for ${relPath}:`, e);
                        errors.push(`${fileName}: ${e instanceof Error ? e.message : String(e)}`);
                    }
                }
            } finally {
                log.stage('copy phase finished', {
                    copied,
                    skipped,
                    errors: errors.length,
                });
                if (manifestDirty) {
                    sendProgress({ phase: 'cleaning', current: 1, total: 1, detail: 'Writing manifest...' });
                    await persistManifest();
                }
            }

            await recordDriveSession(targetPath);

            const rejectReasons: Partial<Record<BackupRejectReason, number>> = {
                ...planBuild.rejectReasons,
            };
            if (droppedForSpace > 0) {
                rejectReasons.space = (rejectReasons.space ?? 0) + droppedForSpace;
            }

            const finalTiers = countTiers(finalPlan);
            const detailParts = [`Backup complete: ${copied} copied, ${skipped} skipped.`];
            if (isDistributed(fleet)) {
                detailParts.push(
                    `Drive ${fleet.ordinal} of ${fleet.size}: ${finalTiers.mirrored} mirrored, `
                    + `${finalTiers.sharded} own slice, ${finalTiers.offshardBackfilled} backfill.`,
                );
            }
            if (reconcileResult.adopted > 0) {
                detailParts.push(`${reconcileResult.adopted} orphan(s) adopted into manifest.`);
            }
            if (reconcileResult.droppedMissing > 0) {
                detailParts.push(`${reconcileResult.droppedMissing} phantom manifest row(s) dropped.`);
            }
            if (manifestPruned > 0) detailParts.push(`${manifestPruned} manifest entries updated.`);
            if (filesRemoved > 0) detailParts.push(`${filesRemoved} files deleted (mirror prune).`);
            if (prebuildProtectedCount > 0) {
                detailParts.push(`${prebuildProtectedCount} prebuild files kept on disk.`);
            }
            if (rotatedOut > 0) {
                detailParts.push(`${rotatedOut} lower-scoring file(s) rotated out.`);
            }
            if (emptyDirsPruned > 0) {
                detailParts.push(`${emptyDirsPruned} empty director(ies) pruned.`);
            }
            if (droppedForSpace > 0) {
                detailParts.push(
                    backupConfig.pruneDroppedForSpace
                        ? `${droppedForSpace} dropped for insufficient space (deleted from destination).`
                        : `${droppedForSpace} not copied (insufficient space; existing files kept).`,
                );
            }
            sendProgress({
                phase: 'done',
                current: finalPlan.length,
                total: Math.max(1, finalPlan.length),
                detail: detailParts.join(' '),
            });
            log.stage('run complete', {
                copied,
                skipped,
                errors: errors.length,
                staleRemoved: filesRemoved,
                rotatedOut,
                droppedForSpace,
                fleet: `${fleet.ordinal}/${fleet.size}`,
                ...finalTiers,
                totalSec: (log.totalMs() / 1000).toFixed(1),
            });

            return {
                copied,
                skipped,
                deduplicated: planBuild.rejectedCount,
                errors,
                staleRemoved: filesRemoved,
                manifestPruned,
                prebuildProtected: prebuildProtectedCount,
                droppedForSpace,
                warnings: warnings.length > 0 ? warnings : undefined,
                reconcileDroppedMissing: reconcileResult.droppedMissing,
                reconcileAdopted: reconcileResult.adopted,
                rotatedOut,
                rejectReasons,
                emptyDirsPruned,
                changedKept,
                distribution: isDistributed(fleet)
                    ? { ordinal: fleet.ordinal, size: fleet.size, ...finalTiers }
                    : undefined,
            };
        } catch (e) {
            console.error(`[Backup] run failed after ${(log.totalMs() / 1000).toFixed(1)}s:`, e);
            throw e;
        } finally {
            setIsBackupRunning(false);
            rebuildApplicationMenu();
        }
    }));
}

/**
 * Backup destination space: volume stats, XMP sidecar helpers, stale cleanup,
 * destination scan/reconcile, and proportional per-folder selection.
 */

import fs from 'fs';
import path from 'path';
import type { BackupManifest, BackupManifestEntry, ScoredImageForBackup } from './types';
import { selectWithMmrBudget, type MmrItem } from './backupDiversity';
import type { PlacementTier } from './backupDistribution';

/** Default fraction of volume capacity kept free on a backup destination (`backup.reserveFraction`). */
export const BACKUP_BUFFER_FRACTION = 0.02;

/** Clamp a keep-free fraction to [0, 0.5]. */
export function clampFreeBufferFraction(value: number): number {
    if (!Number.isFinite(value)) return 0;
    return Math.min(0.5, Math.max(0, value));
}

/** Sum of `size` fields across manifest rows. */
export function sumManifestBytes(images: readonly { size?: number }[]): number {
    return images.reduce((sum, img) => sum + (img.size || 0), 0);
}

/**
 * Fraction of volume capacity already committed by the destination manifest.
 * Existing backup bytes are treated as reserved; only the remainder is available for growth.
 */
export function computeManifestReserveFraction(
    manifestBytes: number,
    capacityBytes: number,
): number {
    if (!Number.isFinite(manifestBytes) || manifestBytes <= 0) return 0;
    if (!Number.isFinite(capacityBytes) || capacityBytes <= 0 || capacityBytes >= Number.MAX_SAFE_INTEGER) {
        return 0;
    }
    return Math.min(1, manifestBytes / capacityBytes);
}

/**
 * Byte budget for new backup copies after honoring manifest-committed space.
 * Capped by actual free space on the volume minus a keep-free buffer
 * (`freeBufferFraction` of capacity). Items fully on the destination (image + XMP)
 * never consume this budget. Partially present items (image without XMP) compete for it,
 * so with `pruneDroppedForSpace` / `rotateLowScores` on, a larger buffer can drop them.
 * Unknown capacity → no buffer.
 */
export function computeBackupUsableBytes(
    freeBytes: number,
    capacityBytes: number,
    manifestBytes: number,
    freeBufferFraction = 0,
): { usableBytes: number; reserveFraction: number; freeBufferBytes: number } {
    const reserveFraction = computeManifestReserveFraction(manifestBytes, capacityBytes);
    if (!Number.isFinite(capacityBytes) || capacityBytes <= 0 || capacityBytes >= Number.MAX_SAFE_INTEGER) {
        return { usableBytes: Math.max(0, freeBytes), reserveFraction: 0, freeBufferBytes: 0 };
    }
    const freeBufferBytes = capacityBytes * clampFreeBufferFraction(freeBufferFraction);
    const reservedBytes = capacityBytes * reserveFraction;
    const remainingCapacity = Math.max(0, capacityBytes - reservedBytes);
    const usableBytes = Math.max(0, Math.min(freeBytes - freeBufferBytes, remainingCapacity));
    return { usableBytes, reserveFraction, freeBufferBytes };
}

/** Image extensions recognized by backup destination scans (shared with prebuild script). */
export const BACKUP_IMAGE_EXTENSIONS = new Set([
    '.jpg',
    '.jpeg',
    '.png',
    '.nef',
    '.arw',
    '.cr2',
    '.dng',
    '.heic',
    '.webp',
    '.tiff',
    '.tif',
    '.raw',
    '.orf',
    '.rw2',
]);

function normalizeRelKey(relPath: string): string {
    return relPath.replace(/\\/g, '/').toLowerCase();
}

export type BackupPlannedItem = {
    img: ScoredImageForBackup;
    /** Normalized path for fs.stat / copyFile (repairs WSL and D:\\mnt\\d\\... shapes on Windows). */
    sourcePath: string;
    relPath: string;
    destPath: string;
    fileName: string;
    score: number;
    sourceSize: number;
    /** Size of the source .xmp sidecar (0 when absent). */
    sourceXmpSize: number;
    /** After comparing manifest + on-disk size */
    skipCopy: boolean;
    /** Whether the destination .xmp sidecar already matches the source. */
    skipCopyXmp: boolean;
    /** Date-group key (e.g. "2024-03-15") used for proportional per-folder selection. */
    leafFolder: string;
    /** Optional embedding for MMR space selection. */
    embedding?: Float32Array;
    /**
     * Fleet placement for *this* destination. `shard` for every item on a standalone drive.
     * `offshard` items are another drive's slice and only fill leftover space here.
     */
    tier: PlacementTier;
    /** Stable cluster identity this item was ranked within (diagnostics / shard assignment). */
    groupKey: string;
    /** 0-based rank among its cluster's keepers. */
    rank: number;
};

/**
 * Derive the XMP sidecar path for a given image path.
 * Convention: same directory, same basename, `.xmp` extension.
 */
export function xmpSidecarPath(filePath: string): string {
    const dir = path.dirname(filePath);
    const base = path.basename(filePath, path.extname(filePath));
    return path.join(dir, `${base}.xmp`);
}

/**
 * Free space on the volume containing `targetDir` (Node `fs.statfs`).
 * Returns null if unavailable (very old Node / unexpected FS).
 */
export async function getVolumeFreeBytes(targetDir: string): Promise<number | null> {
    try {
        const s = await fs.promises.statfs(targetDir);
        const free = Number(s.bavail) * Number(s.bsize);
        return Number.isFinite(free) && free >= 0 ? free : null;
    } catch {
        return null;
    }
}

/**
 * Total capacity of the volume containing `targetDir`.
 * Returns null if unavailable.
 */
export async function getVolumeCapacityBytes(targetDir: string): Promise<number | null> {
    try {
        const s = await fs.promises.statfs(targetDir);
        const total = Number(s.blocks) * Number(s.bsize);
        return Number.isFinite(total) && total > 0 ? total : null;
    } catch {
        return null;
    }
}

/**
 * Manifest rows no longer in the current plan (does not touch files on disk).
 */
export function pruneStaleManifestEntries(
    manifest: BackupManifest,
    desiredRelPaths: Set<string>,
): number {
    const before = manifest.images.length;
    manifest.images = manifest.images.filter((entry) => desiredRelPaths.has(entry.relPath));
    return before - manifest.images.length;
}

export type StaleRemovalOptions = {
    /** When false, prebuild entries (id === 0) are never unlinked. */
    allowPrebuildDelete: boolean;
};

export type StaleRemovalStats = {
    /** Manifest rows not in the current plan. */
    staleManifestCount: number;
    /** Files that would be or were unlinked from disk. */
    wouldDeleteFiles: number;
    /** Stale entries protected because id === 0 and prebuild delete disallowed. */
    prebuildProtectedCount: number;
    staleEntries: BackupManifestEntry[];
};

/** Analyze manifest entries absent from the current plan. */
export function analyzeStaleManifestEntries(
    manifest: BackupManifest,
    desiredRelPaths: Set<string>,
    options: StaleRemovalOptions,
): StaleRemovalStats {
    const staleEntries: BackupManifestEntry[] = [];
    let prebuildProtectedCount = 0;

    for (const entry of manifest.images) {
        if (desiredRelPaths.has(entry.relPath)) continue;
        staleEntries.push(entry);
        if (entry.id === 0 && !options.allowPrebuildDelete) {
            prebuildProtectedCount++;
        }
    }

    const wouldDeleteFiles = staleEntries.filter(
        (entry) => options.allowPrebuildDelete || entry.id !== 0,
    ).length;

    return {
        staleManifestCount: staleEntries.length,
        wouldDeleteFiles,
        prebuildProtectedCount,
        staleEntries,
    };
}

/**
 * Unlink stale backup files from disk (optional; use after analyzeStaleManifestEntries).
 */
export async function unlinkStaleBackupFiles(
    targetPath: string,
    staleEntries: BackupManifestEntry[],
    options: StaleRemovalOptions,
): Promise<number> {
    let removed = 0;
    for (const entry of staleEntries) {
        if (entry.id === 0 && !options.allowPrebuildDelete) continue;
        const abs = path.join(targetPath, entry.relPath);
        await fs.promises.unlink(abs).catch(() => {});
        await fs.promises.unlink(xmpSidecarPath(abs)).catch(() => {});
        removed++;
    }
    return removed;
}

export type DestinationScanResult = {
    /** relPath → size (case-preserving first-seen path). */
    diskMap: Map<string, number>;
    /** Lowercased relPath keys for case-insensitive lookup. */
    diskKeys: Set<string>;
    /** Directories that contain only .xmp sidecars. */
    xmpOnlyDirs: number;
    /** Lowercased relPath of each .xmp → size; filled only with `withXmpSizes`. */
    xmpSizes?: Map<string, number>;
};

/**
 * Recursive walk of a backup destination → relPath → size.
 * Skips manifest.json and non-image files; counts xmp-only directories.
 * Yields to the event loop periodically so Electron's UI stays responsive.
 */
export async function scanBackupDestination(
    targetPath: string,
    options?: {
        onProgress?: (found: number, detail: string) => void;
        /** Yield after this many files (default 64). */
        yieldEvery?: number;
        withXmpSizes?: boolean;
    },
): Promise<DestinationScanResult> {
    const xmpSizes = options?.withXmpSizes ? new Map<string, number>() : undefined;
    const diskMap = new Map<string, number>();
    const diskKeys = new Set<string>();
    let xmpOnlyDirs = 0;
    let found = 0;
    let sinceYield = 0;
    const yieldEvery = Math.max(1, options?.yieldEvery ?? 64);
    const onProgress = options?.onProgress;

    const yieldEventLoop = (): Promise<void> =>
        new Promise((resolve) => setImmediate(resolve));

    async function walk(dir: string): Promise<{ images: number; xmpOnly: boolean }> {
        let entries: fs.Dirent[];
        try {
            entries = await fs.promises.readdir(dir, { withFileTypes: true });
        } catch {
            return { images: 0, xmpOnly: false };
        }

        let images = 0;
        let hasXmp = false;
        let hasOther = false;

        for (const ent of entries) {
            const full = path.join(dir, ent.name);
            if (ent.isDirectory()) {
                const child = await walk(full);
                images += child.images;
                continue;
            }
            if (!ent.isFile()) continue;
            const base = ent.name;
            const lower = base.toLowerCase();
            if (lower === 'manifest.json' || lower.startsWith('manifest.json.')) continue;
            const ext = path.extname(base).toLowerCase();
            if (ext === '.xmp') {
                hasXmp = true;
                if (xmpSizes) {
                    const st = await fs.promises.stat(full).catch(() => null);
                    if (st) xmpSizes.set(normalizeRelKey(path.relative(targetPath, full)), st.size);
                }
                continue;
            }
            if (!BACKUP_IMAGE_EXTENSIONS.has(ext)) {
                hasOther = true;
                continue;
            }
            const rel = path.relative(targetPath, full);
            if (rel.startsWith('..')) continue;
            try {
                const st = await fs.promises.stat(full);
                const key = normalizeRelKey(rel);
                if (!diskKeys.has(key)) {
                    diskMap.set(rel, st.size);
                    diskKeys.add(key);
                }
                images++;
                found++;
                sinceYield++;
                if (sinceYield >= yieldEvery) {
                    sinceYield = 0;
                    onProgress?.(found, `Scanned ${found.toLocaleString()} files on destination…`);
                    await yieldEventLoop();
                }
            } catch {
                /* skip unreadable */
            }
        }

        if (images === 0 && hasXmp && !hasOther && dir !== targetPath) {
            xmpOnlyDirs++;
        }
        return { images, xmpOnly: images === 0 && hasXmp && !hasOther };
    }

    await walk(targetPath);
    onProgress?.(found, `Scanned ${found.toLocaleString()} files on destination`);
    return { diskMap, diskKeys, xmpOnlyDirs, ...(xmpSizes ? { xmpSizes } : {}) };
}

/** Allocation unit of the destination volume; 4 KiB when unknown. */
export async function getVolumeClusterBytes(targetDir: string): Promise<number> {
    try {
        const { bsize } = await fs.promises.statfs(targetDir);
        return bsize > 0 ? Number(bsize) : 4096;
    } catch {
        return 4096;
    }
}

export type ReconcileManifestResult = {
    adopted: number;
    droppedMissing: number;
    unchanged: number;
};

/**
 * Mutate manifest to match disk: drop phantom rows, adopt untracked files as id:0.
 * Case-insensitive matching. Returns counts for BackupResult.
 */
export function reconcileManifestWithDisk(
    manifest: BackupManifest,
    diskMap: Map<string, number>,
): ReconcileManifestResult {
    const byKey = new Map<string, BackupManifestEntry>();
    for (const entry of manifest.images) {
        byKey.set(normalizeRelKey(entry.relPath), entry);
    }

    const diskByKey = new Map<string, { relPath: string; size: number }>();
    for (const [relPath, size] of diskMap) {
        diskByKey.set(normalizeRelKey(relPath), { relPath, size });
    }

    let droppedMissing = 0;
    let unchanged = 0;
    const kept: BackupManifestEntry[] = [];

    for (const [key, entry] of byKey) {
        const onDisk = diskByKey.get(key);
        if (!onDisk) {
            droppedMissing++;
            continue;
        }
        kept.push({
            ...entry,
            relPath: onDisk.relPath,
            size: onDisk.size > 0 ? onDisk.size : entry.size,
        });
        unchanged++;
        diskByKey.delete(key);
    }

    let adopted = 0;
    for (const { relPath, size } of diskByKey.values()) {
        kept.push({
            id: 0,
            relPath,
            score: 0,
            size,
            hash: '',
        });
        adopted++;
    }

    manifest.images = kept;
    return { adopted, droppedMissing, unchanged };
}

/**
 * Remove empty ancestor directories of deleted files (up to but excluding rootPath).
 * Non-empty rmdir fails harmlessly. Does not delete xmp-only dirs (caller must not pass those).
 */
export async function pruneEmptyDirs(rootPath: string, removedRelPaths: string[]): Promise<number> {
    const rootResolved = path.resolve(rootPath);
    const dirs = new Set<string>();
    for (const rel of removedRelPaths) {
        let dir = path.dirname(path.join(rootPath, rel));
        while (true) {
            const resolved = path.resolve(dir);
            if (resolved === rootResolved || !resolved.startsWith(rootResolved)) break;
            dirs.add(resolved);
            const parent = path.dirname(resolved);
            if (parent === resolved) break;
            dir = parent;
        }
    }

    // Deepest first
    const ordered = [...dirs].sort((a, b) => b.length - a.length);
    let pruned = 0;
    for (const dir of ordered) {
        try {
            await fs.promises.rmdir(dir);
            pruned++;
        } catch {
            /* not empty or missing */
        }
    }
    return pruned;
}

/**
 * Sync manifest with plan and optionally delete stale files from disk.
 */
export async function syncStaleBackupEntries(
    targetPath: string,
    manifest: BackupManifest,
    desiredRelPaths: Set<string>,
    pruneFiles: boolean,
    confirmMassDelete: boolean,
): Promise<{ manifestPruned: number; filesRemoved: number; prebuildProtectedCount: number }> {
    const allowPrebuildDelete = pruneFiles && confirmMassDelete;
    const stats = analyzeStaleManifestEntries(manifest, desiredRelPaths, { allowPrebuildDelete });

    const manifestPruned = pruneStaleManifestEntries(manifest, desiredRelPaths);

    let filesRemoved = 0;
    if (pruneFiles) {
        filesRemoved = await unlinkStaleBackupFiles(targetPath, stats.staleEntries, { allowPrebuildDelete });
    }

    return {
        manifestPruned,
        filesRemoved,
        prebuildProtectedCount: stats.prebuildProtectedCount,
    };
}

export type SelectPlanOptions = {
    /** When set and < 1, global backfill uses MMR instead of pure score. */
    diversityLambda?: number;
    /** Forwarded to the MMR backfill so long selections can report progress. */
    onMmrProgress?: (picked: number, candidates: number) => void;
};

/** Bytes this item still has to write (already-correct files on disk cost nothing). */
function plannedItemBytes(p: BackupPlannedItem): number {
    let bytes = 0;
    if (!p.skipCopy) bytes += p.sourceSize;
    if (!p.skipCopyXmp && p.sourceXmpSize > 0) bytes += p.sourceXmpSize;
    return bytes;
}

function sumBytes(items: readonly BackupPlannedItem[]): number {
    return items.reduce((sum, p) => sum + plannedItemBytes(p), 0);
}

/**
 * Proportional per-folder selection of one candidate pool under a byte budget.
 *
 * Every leaf-folder (date group) gets `max(1, ceil(count * fillRatio))` of its
 * highest-scoring images. Remaining budget is filled greedily by global score or MMR.
 * If even the minimums exceed the budget the whole pool is re-selected globally.
 *
 * Callers pass only items that still need copying — skip-copy items are free and are
 * added back by {@link selectPlanProportional}.
 */
async function selectWithinBudget(
    needCopy: BackupPlannedItem[],
    usableBytes: number,
    options: SelectPlanOptions,
): Promise<{ selected: BackupPlannedItem[]; usedBytes: number }> {
    if (needCopy.length === 0 || usableBytes <= 0) return { selected: [], usedBytes: 0 };

    const totalNewBytes = sumBytes(needCopy);
    if (totalNewBytes <= usableBytes) {
        return { selected: [...needCopy], usedBytes: totalNewBytes };
    }

    const fillRatio = usableBytes > 0 && totalNewBytes > 0
        ? Math.min(1, usableBytes / totalNewBytes)
        : 0;

    // Group need-copy items by leafFolder, each group sorted by score desc.
    const groups = new Map<string, BackupPlannedItem[]>();
    for (const p of needCopy) {
        const key = p.leafFolder;
        if (!groups.has(key)) groups.set(key, []);
        groups.get(key)!.push(p);
    }
    for (const items of groups.values()) {
        items.sort((a, b) => b.score - a.score);
    }

    // Phase 1: Guaranteed selection — top N per folder.
    const guaranteed: BackupPlannedItem[] = [];
    const unselected: BackupPlannedItem[] = [];
    for (const items of groups.values()) {
        const keep = Math.max(1, Math.ceil(items.length * fillRatio));
        guaranteed.push(...items.slice(0, keep));
        unselected.push(...items.slice(keep));
    }

    let usedBytes = sumBytes(guaranteed);

    // Phase 2: Global backfill — add highest-scoring (or MMR) unselected if space remains.
    const backfilled: BackupPlannedItem[] = [];
    const remainingBudget = Math.max(0, usableBytes - usedBytes);
    if (remainingBudget > 0 && unselected.length > 0) {
        const useMmr =
            options.diversityLambda != null &&
            options.diversityLambda < 1 &&
            unselected.some((p) => p.embedding);

        if (useMmr) {
            type BudgetItem = MmrItem & { bytes: number; plan: BackupPlannedItem };
            const candidates: BudgetItem[] = unselected.map((p) => ({
                id: p.img.id,
                score: p.score,
                embedding: p.embedding,
                bytes: plannedItemBytes(p),
                plan: p,
            }));
            const mmrPicked = await selectWithMmrBudget(
                candidates,
                remainingBudget,
                options.diversityLambda ?? 0.7,
                { onProgress: options.onMmrProgress },
            );
            for (const c of mmrPicked) {
                backfilled.push(c.plan);
                usedBytes += c.bytes;
            }
        } else {
            unselected.sort((a, b) => b.score - a.score);
            for (const p of unselected) {
                const b = plannedItemBytes(p);
                if (usedBytes + b <= usableBytes) {
                    backfilled.push(p);
                    usedBytes += b;
                }
            }
        }
    }

    // Phase 3: Overflow — if guaranteed minimums exceed budget,
    // fall back to global score-based or MMR selection across ALL candidates.
    let selected = [...guaranteed, ...backfilled];
    if (usedBytes > usableBytes) {
        const allCandidates = [...needCopy];
        const useMmr =
            options.diversityLambda != null &&
            options.diversityLambda < 1 &&
            allCandidates.some((p) => p.embedding);

        if (useMmr) {
            type BudgetItem = MmrItem & { bytes: number; plan: BackupPlannedItem };
            const candidates: BudgetItem[] = allCandidates.map((p) => ({
                id: p.img.id,
                score: p.score,
                embedding: p.embedding,
                bytes: plannedItemBytes(p),
                plan: p,
            }));
            const mmrPicked = await selectWithMmrBudget(
                candidates,
                usableBytes,
                options.diversityLambda ?? 0.7,
                { onProgress: options.onMmrProgress },
            );
            selected = mmrPicked.map((c) => c.plan);
        } else {
            allCandidates.sort((a, b) => b.score - a.score);
            let trimmedBytes = 0;
            const trimmed: BackupPlannedItem[] = [];
            for (const p of allCandidates) {
                const b = plannedItemBytes(p);
                if (trimmedBytes + b <= usableBytes) {
                    trimmed.push(p);
                    trimmedBytes += b;
                }
            }
            selected = trimmed;
        }
        usedBytes = sumBytes(selected);
    }

    return { selected, usedBytes };
}

/**
 * Budget-aware plan selection for one destination.
 *
 * Fleet-aware in two passes: this drive's own slice (`mirror` + `shard`) competes for the
 * whole budget first, then any leftover space is backfilled with `offshard` items — another
 * drive's slice — so a large drive is never left half-empty. On a standalone drive every
 * item is `shard`, the second pass is empty, and the result is identical to the previous
 * single-pass behaviour.
 *
 * Skip-copy items are always included and do not consume the free-space budget
 * (they are already on disk).
 */
export async function selectPlanProportional(
    planned: BackupPlannedItem[],
    freeBytes: number,
    capacityBytes: number,
    options: SelectPlanOptions & { manifestBytes?: number; freeBufferFraction?: number } = {},
): Promise<{ selected: BackupPlannedItem[]; droppedRelPaths: string[] }> {
    const manifestBytes = options.manifestBytes ?? 0;
    const { usableBytes } = computeBackupUsableBytes(
        freeBytes,
        capacityBytes,
        manifestBytes,
        options.freeBufferFraction ?? 0,
    );

    // Separate skip-copy (both image + xmp already on disk) from need-copy.
    const skipItems: BackupPlannedItem[] = [];
    const needCopy: BackupPlannedItem[] = [];
    for (const p of planned) {
        if (p.skipCopy && p.skipCopyXmp) {
            skipItems.push(p);
        } else {
            needCopy.push(p);
        }
    }

    // If everything fits, keep it all — tiers never cost coverage when there is room.
    if (sumBytes(needCopy) <= usableBytes) {
        return { selected: [...skipItems, ...needCopy], droppedRelPaths: [] };
    }

    const owned: BackupPlannedItem[] = [];
    const offshard: BackupPlannedItem[] = [];
    for (const p of needCopy) {
        (p.tier === 'offshard' ? offshard : owned).push(p);
    }

    const ownPass = await selectWithinBudget(owned, usableBytes, options);
    const leftover = Math.max(0, usableBytes - ownPass.usedBytes);
    const backfillPass = leftover > 0 && offshard.length > 0
        ? await selectWithinBudget(offshard, leftover, options)
        : { selected: [] as BackupPlannedItem[], usedBytes: 0 };

    const selected = [...ownPass.selected, ...backfillPass.selected];
    const selectedSet = new Set(selected.map((p) => p.relPath));
    const droppedRelPaths = needCopy
        .filter((p) => !selectedSet.has(p.relPath))
        .map((p) => p.relPath);

    return { selected: [...skipItems, ...selected], droppedRelPaths };
}

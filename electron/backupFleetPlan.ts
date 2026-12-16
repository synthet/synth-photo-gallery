/**
 * Placement and space planning for a destination that belongs to a backup fleet.
 *
 * Every photo in the library is ranked inside its burst (stack), best score first:
 *
 *   mirror   - the top `mirrorTopN` of each burst: on every drive.
 *   shard    - later ranks owned by this drive, dealt out one drive at a time.
 *   archive  - rejected photos, on the one drive that declares `archiveRejected`.
 *   offshard - later ranks owned by another drive: uses leftover space only.
 *   excluded - not wanted here (rejected, or beyond the top N on a mirror-only drive).
 *
 * Placement never looks at free space, so a full drive keeps the same split as an empty one.
 * Pure module: no filesystem or database access.
 */

import path from 'path';
import { assignShard, clusterGroupKey, parseFleetIdentity, SOLO_FLEET, type FleetIdentity } from './backupDistribution';
import { clampFreeBufferFraction } from './backupSpace';
import type { BackupManifest } from './types';

export type FleetDrive = FleetIdentity & {
    /** Holds only the top photos of each burst and takes no slice. */
    mirrorOnly: boolean;
    /** This drive also keeps rejected photos. */
    archiveRejected: boolean;
    /** Upper bound on photo bytes here; null = the whole volume. */
    capacityLimitBytes: number | null;
};

export type FleetTier = 'mirror' | 'shard' | 'archive' | 'offshard' | 'excluded';

export type FleetPhoto = {
    id: number;
    relPath: string;
    sourcePath: string;
    score: number;
    stackId: number | null;
    rejected: boolean;
    hash: string;
    sourceSize: number;
    sourceXmpSize: number;
    /** Modification time (ms) of the library sidecar. */
    sourceXmpMtime?: number;
};

export type PlacedPhoto = {
    photo: FleetPhoto;
    tier: FleetTier;
    /** 0-based rank in the burst; -1 for rejected photos. */
    rank: number;
    /** 1-based drive this photo was dealt to; absent when it belongs to every drive or to none. */
    owner?: number;
};

/** A photo file already on the destination. */
export type FleetResident = {
    relPath: string;
    size: number;
    xmpSize: number;
    /** Time of the sidecar that was copied; null or absent when unknown. */
    xmpMtime?: number | null;
};

export type FleetEviction = PlacedPhoto & { resident: FleetResident };
export type FleetCopy = { placed: PlacedPhoto; evict: FleetEviction[] };

export type FleetPlan = {
    copies: FleetCopy[];
    /** Wanted here but there is no room. */
    omitted: PlacedPhoto[];
    /** Already here, identical in size. */
    present: PlacedPhoto[];
    /** Here under the same name but with another size: kept, never overwritten or removed. */
    changed: PlacedPhoto[];
    /** Identical photo whose sidecar is missing or differs. */
    sidecars: PlacedPhoto[];
    /** Files that match no library photo: kept. */
    unknown: FleetResident[];
};

export function relKey(relPath: string): string {
    return relPath.replace(/\\/g, '/').toLowerCase();
}

export function parseFleetDrive(
    manifest: Pick<BackupManifest, 'driveOrdinal' | 'fleetSize' | 'mirrorOnly' | 'archiveRejected' | 'capacityLimitBytes'>,
    distributionEnabled: boolean,
): FleetDrive {
    const limit = manifest.capacityLimitBytes;
    return {
        ...(distributionEnabled ? parseFleetIdentity(manifest) : SOLO_FLEET),
        mirrorOnly: distributionEnabled && manifest.mirrorOnly === true,
        archiveRejected: distributionEnabled && manifest.archiveRejected === true,
        capacityLimitBytes: typeof limit === 'number' && Number.isFinite(limit) && limit > 0 ? limit : null,
    };
}

export function usesFleetPlan(drive: FleetDrive): boolean {
    return drive.size > 1 || drive.mirrorOnly;
}

/**
 * One destination path per photo. The database can list a photo under two paths, and two photos
 * can map to one name; the one already filed under that name in the library keeps it, the others
 * get an id suffix, which is the same on every run and drive.
 */
export function assignDestinationPaths(photos: readonly FleetPhoto[]): FleetPhoto[] {
    const inPlace = (p: FleetPhoto): boolean => relKey(p.sourcePath).endsWith('/' + relKey(p.relPath));
    const ordered = [...photos].sort((a, b) =>
        Number(inPlace(b)) - Number(inPlace(a)) || a.id - b.id || (a.sourcePath < b.sourcePath ? -1 : 1));
    const ids = new Set<number>();
    const taken = new Set<string>();
    const out: FleetPhoto[] = [];
    for (const p of ordered) {
        if (ids.has(p.id)) continue;
        ids.add(p.id);
        let relPath = p.relPath;
        if (taken.has(relKey(relPath))) {
            const ext = path.extname(relPath);
            relPath = `${relPath.slice(0, relPath.length - ext.length)} (id${p.id})${ext}`;
        }
        taken.add(relKey(relPath));
        out.push({ ...p, relPath });
    }
    return out;
}

export function placeFleetPhotos(photos: readonly FleetPhoto[], drive: FleetDrive, mirrorTopN: number): PlacedPhoto[] {
    const bursts = new Map<string, FleetPhoto[]>();
    const placed: PlacedPhoto[] = [];
    for (const photo of photos) {
        if (photo.rejected) {
            placed.push({ photo, rank: -1, tier: drive.archiveRejected ? 'archive' : 'excluded' });
            continue;
        }
        const key = photo.stackId === null ? `photo:${photo.id}` : `stack:${photo.stackId}`;
        const burst = bursts.get(key);
        if (burst) burst.push(photo);
        else bursts.set(key, [photo]);
    }
    for (const burst of bursts.values()) {
        burst.sort((a, b) => b.score - a.score || a.id - b.id);
        const groupKey = clusterGroupKey(burst.map((p) => p.id));
        burst.forEach((photo, rank) => {
            if (rank < mirrorTopN) placed.push({ photo, rank, tier: 'mirror' });
            else if (drive.mirrorOnly) placed.push({ photo, rank, tier: 'excluded' });
            else {
                const owner = assignShard(rank - mirrorTopN, groupKey, drive.size) + 1;
                placed.push({ photo, rank, owner, tier: owner === drive.ordinal ? 'shard' : 'offshard' });
            }
        });
    }
    return placed;
}

const TIER_ORDER: Record<FleetTier, number> = { mirror: 0, shard: 1000, archive: 2000, offshard: 3000, excluded: 4000 };

/** FAT-family drives store times to the nearest 2 s. */
const MTIME_TOLERANCE_MS = 2000;

/** An edited rating often keeps the sidecar's size, so a newer library sidecar counts as well. */
function sidecarIsStale(photo: FleetPhoto, resident: FleetResident): boolean {
    if (photo.sourceXmpSize === 0) return false;
    if (photo.sourceXmpSize !== resident.xmpSize) return true;
    return !!resident.xmpMtime && (photo.sourceXmpMtime ?? 0) > resident.xmpMtime + MTIME_TOLERANCE_MS;
}

/** Lower = more important. P1 comes before P2, then the other tiers. */
function priority(p: PlacedPhoto): number {
    return TIER_ORDER[p.tier] + (p.tier === 'mirror' ? p.rank : 0);
}

/**
 * Decide what to copy and what to remove. A resident photo is removed only to make room for a
 * strictly more important one, and only when it is identical in size to the library original.
 */
export function planFleetDrive(input: {
    placed: readonly PlacedPhoto[];
    residents: readonly FleetResident[];
    drive: FleetDrive;
    freeBytes: number;
    capacityBytes: number;
    freeBufferFraction: number;
    /** Volume block size: every file occupies a whole number of blocks. */
    clusterBytes: number;
}): FleetPlan {
    const block = Math.max(1, input.clusterBytes);
    const onDisk = (size: number): number => Math.ceil(Math.max(0, size) / block) * block;
    const residentByKey = new Map(input.residents.map((r) => [relKey(r.relPath), r]));

    const plan: FleetPlan = { copies: [], omitted: [], present: [], changed: [], sidecars: [], unknown: [] };
    const missing: PlacedPhoto[] = [];
    const removable: FleetEviction[] = [];
    const matched = new Set<string>();
    for (const p of input.placed) {
        const key = relKey(p.photo.relPath);
        const resident = residentByKey.get(key);
        if (!resident) {
            if (p.tier !== 'excluded') missing.push(p);
            continue;
        }
        matched.add(key);
        if (resident.size !== p.photo.sourceSize) {
            plan.changed.push(p);
            continue;
        }
        plan.present.push(p);
        removable.push({ ...p, resident });
        if (sidecarIsStale(p.photo, resident)) plan.sidecars.push(p);
    }
    plan.unknown = input.residents.filter((r) => !matched.has(relKey(r.relPath)));

    missing.sort((a, b) => priority(a) - priority(b) || b.photo.score - a.photo.score || a.photo.id - b.photo.id);
    removable.sort((a, b) => priority(b) - priority(a) || a.photo.score - b.photo.score || b.photo.id - a.photo.id);

    let room = input.freeBytes - input.capacityBytes * clampFreeBufferFraction(input.freeBufferFraction);
    if (input.drive.capacityLimitBytes !== null) {
        const occupied = input.residents.reduce((sum, r) => sum + onDisk(r.size) + onDisk(r.xmpSize), 0);
        room = Math.min(room, input.drive.capacityLimitBytes - occupied);
    }
    // Already inside the buffer or over the limit: swap one for one, but delete nothing to get back.
    room = Math.max(0, room);

    let next = 0;
    for (const placed of missing) {
        const need = onDisk(placed.photo.sourceSize) + onDisk(placed.photo.sourceXmpSize);
        const evict: FleetEviction[] = [];
        let roomAfter = room;
        if (placed.tier !== 'offshard') {
            for (let i = next; roomAfter < need && i < removable.length; i++) {
                if (priority(removable[i]) <= priority(placed)) break;
                evict.push(removable[i]);
                roomAfter += onDisk(removable[i].resident.size) + onDisk(removable[i].resident.xmpSize);
            }
        }
        if (roomAfter < need) {
            plan.omitted.push(placed);
            continue;
        }
        next += evict.length;
        room = roomAfter - need;
        plan.copies.push({ placed, evict });
    }

    const evicted = new Set(plan.copies.flatMap((c) => c.evict.map((e) => e.photo.id)));
    plan.present = plan.present.filter((p) => !evicted.has(p.photo.id));
    plan.sidecars = plan.sidecars.filter((p) => !evicted.has(p.photo.id));
    return plan;
}

function reason(p: PlacedPhoto): string {
    if (p.tier === 'mirror') return `P${p.rank + 1} of its burst`;
    if (p.tier === 'archive') return 'rejected, kept on this drive';
    if (p.rank < 0) return 'rejected';
    if (p.tier === 'excluded') return `P${p.rank + 1}, not among the best`;
    return p.tier === 'shard' ? `P${p.rank + 1}, this drive's share` : `P${p.rank + 1}, belongs to drive ${p.owner}`;
}

/** The whole plan as CSV, so the photos to add, delete or skip can be filtered and checked. */
export function fleetPlanCsv(plan: FleetPlan): string {
    const line = (action: string, why: string, relPath: string, size: number, p?: PlacedPhoto): string =>
        [action, why, p ? p.photo.score.toFixed(3) : '', (size / 1024 ** 2).toFixed(1), relPath]
            .map((field) => (/[",\n]/.test(field) ? `"${field.replace(/"/g, '""')}"` : field))
            .join(',');
    return [
        'action,reason,score,size_mb,path',
        ...plan.copies.map(({ placed: p }) => line('add', reason(p), p.photo.relPath, p.photo.sourceSize, p)),
        ...plan.copies.flatMap((c) => c.evict).map((p) => line('delete', reason(p), p.resident.relPath, p.resident.size, p)),
        ...plan.sidecars.map((p) => line('update xmp', 'the library sidecar is newer', p.photo.relPath, p.photo.sourceXmpSize, p)),
        ...plan.omitted.map((p) => line('skip', `no room: ${reason(p)}`, p.photo.relPath, p.photo.sourceSize, p)),
        ...plan.changed.map((p) => line('skip', 'differs from the library, kept', p.photo.relPath, p.photo.sourceSize, p)),
        ...plan.unknown.map((r) => line('skip', 'not in the library, kept', r.relPath, r.size)),
        ...plan.present.map((p) => line('skip', `already here: ${reason(p)}`, p.photo.relPath, p.photo.sourceSize, p)),
    ].join('\r\n') + '\r\n';
}

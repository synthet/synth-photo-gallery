import { describe, it, expect } from 'vitest';
import {
    assignDestinationPaths,
    fleetPlanCsv,
    parseFleetDrive,
    placeFleetPhotos,
    planFleetDrive,
    usesFleetPlan,
    type FleetDrive,
    type FleetPhoto,
    type FleetResident,
} from './backupFleetPlan';

const drive = (over: Partial<FleetDrive> = {}): FleetDrive => ({
    ordinal: 1, size: 3, mirrorOnly: false, archiveRejected: false, capacityLimitBytes: null, ...over,
});

const photo = (id: number, over: Partial<FleetPhoto> = {}): FleetPhoto => ({
    id, relPath: `Z8/a/2026/2026-01-01/DSC_${id}.NEF`, sourcePath: `D:/Photos/Z8/a/2026/2026-01-01/DSC_${id}.NEF`,
    score: 1 - id / 1000, stackId: 1, rejected: false, hash: '', sourceSize: 10, sourceXmpSize: 0, ...over,
});

const resident = (p: FleetPhoto, over: Partial<FleetResident> = {}): FleetResident => ({
    relPath: p.relPath, size: p.sourceSize, xmpSize: p.sourceXmpSize, ...over,
});

const plan = (
    photos: FleetPhoto[], residents: FleetResident[], d: FleetDrive,
    space: { freeBytes: number; capacityBytes?: number; freeBufferFraction?: number },
) => planFleetDrive({
    placed: placeFleetPhotos(photos, d, 2), residents, drive: d,
    capacityBytes: 1000, freeBufferFraction: 0, clusterBytes: 1, ...space,
});

describe('placeFleetPhotos', () => {
    const burst = Array.from({ length: 10 }, (_, i) => photo(i + 1));

    it('puts P1 and P2 on every drive and P3..P10 on exactly one', () => {
        const perDrive = [1, 2, 3].map((ordinal) => placeFleetPhotos(burst, drive({ ordinal }), 2));
        for (const placed of perDrive) {
            expect(placed.filter((p) => p.tier === 'mirror').map((p) => p.photo.id)).toEqual([1, 2]);
        }
        for (let id = 3; id <= 10; id++) {
            expect(perDrive.filter((placed) => placed.find((p) => p.photo.id === id)?.tier === 'shard')).toHaveLength(1);
        }
        const owner = (id: number) => perDrive.findIndex((placed) => placed.find((p) => p.photo.id === id)?.tier === 'shard');
        expect(new Set([owner(3), owner(4), owner(5)]).size).toBe(3);
        expect(owner(6)).toBe(owner(3));
    });

    it('does not depend on input order', () => {
        const a = placeFleetPhotos(burst, drive(), 2).map((p) => [p.photo.id, p.tier]);
        const b = placeFleetPhotos([...burst].reverse(), drive(), 2).map((p) => [p.photo.id, p.tier]);
        expect(new Map(a as [number, string][])).toEqual(new Map(b as [number, string][]));
    });

    it('treats unstacked photos as their own P1', () => {
        const placed = placeFleetPhotos([photo(1, { stackId: null }), photo(2, { stackId: null })], drive(), 1);
        expect(placed.every((p) => p.tier === 'mirror')).toBe(true);
    });

    it('keeps rejected photos out of the ranking and only on the archive drive', () => {
        const photos = [photo(1, { rejected: true }), photo(2), photo(3), photo(4)];
        const normal = placeFleetPhotos(photos, drive(), 2);
        expect(normal.find((p) => p.photo.id === 1)?.tier).toBe('excluded');
        expect(normal.filter((p) => p.tier === 'mirror').map((p) => p.photo.id)).toEqual([2, 3]);
        const archive = placeFleetPhotos(photos, drive({ ordinal: 3, archiveRejected: true }), 2);
        expect(archive.find((p) => p.photo.id === 1)?.tier).toBe('archive');
    });

    it('gives a mirror-only drive nothing beyond the top photos', () => {
        const placed = placeFleetPhotos(burst, drive({ ordinal: 1, size: 1, mirrorOnly: true }), 2);
        expect(placed.filter((p) => p.tier === 'mirror')).toHaveLength(2);
        expect(placed.filter((p) => p.tier === 'excluded')).toHaveLength(8);
    });
});

describe('planFleetDrive', () => {
    it('copies P1 before P2 when space is short', () => {
        const photos = [photo(1, { stackId: 1 }), photo(2, { stackId: 1 }), photo(3, { stackId: 2, score: 0.1 })];
        const p = plan(photos, [], drive(), { freeBytes: 20 });
        expect(p.copies.map((c) => c.placed.photo.id)).toEqual([1, 3]);
        expect(p.omitted.map((o) => o.photo.id)).toEqual([2]);
    });

    it('still splits bursts when the drive is full', () => {
        const burst = Array.from({ length: 10 }, (_, i) => photo(i + 1));
        const placed = placeFleetPhotos(burst, drive(), 2);
        expect(placed.some((p) => p.tier === 'shard')).toBe(true);
        expect(placed.some((p) => p.tier === 'offshard')).toBe(true);
    });

    it('removes only as many lower-priority photos as a missing P1 needs', () => {
        const burst = Array.from({ length: 10 }, (_, i) => photo(i + 1));
        const placed = placeFleetPhotos(burst, drive(), 2);
        const off = placed.filter((p) => p.tier === 'offshard').map((p) => p.photo);
        const p = plan(burst, off.map((o) => resident(o)), drive(), { freeBytes: 0 });
        expect(p.copies[0].placed.photo.id).toBe(1);
        expect(p.copies[0].evict).toHaveLength(1);
        const evicted = p.copies.flatMap((c) => c.evict.map((e) => e.photo.id));
        expect(evicted.every((id) => off.some((o) => o.id === id))).toBe(true);
        expect(evicted).toHaveLength(p.copies.length);
    });

    it('removes nothing when nothing needs the space', () => {
        const ph = photo(1, { rejected: true });
        const p = plan([ph], [resident(ph)], drive(), { freeBytes: 0 });
        expect(p.copies).toHaveLength(0);
    });

    it('never removes a photo it cannot match, or whose copy differs from the library', () => {
        const unknown: FleetResident = { relPath: 'Z8/a/2020/2020-01-01/OLD.NEF', size: 10, xmpSize: 0 };
        const changed = photo(5, { stackId: 9, rejected: true });
        const p = plan([photo(1), changed], [unknown, resident(changed, { size: 11 })], drive(), { freeBytes: 0 });
        expect(p.copies).toHaveLength(0);
        expect(p.omitted.map((o) => o.photo.id)).toEqual([1]);
        expect(p.unknown).toHaveLength(1);
        expect(p.changed).toHaveLength(1);
    });

    it('keeps an existing copy that differs in size instead of overwriting it', () => {
        const ph = photo(1);
        const p = plan([ph], [resident(ph, { size: 99 })], drive(), { freeBytes: 500 });
        expect(p.copies).toHaveLength(0);
        expect(p.changed.map((c) => c.photo.id)).toEqual([1]);
    });

    it('honours the keep-free buffer', () => {
        const p = plan([photo(1)], [], drive(), { freeBytes: 25, capacityBytes: 1000, freeBufferFraction: 0.02 });
        expect(p.copies).toHaveLength(0);
    });

    it('removes nothing just to refill the buffer', () => {
        const old = [photo(8, { stackId: 8, rejected: true }), photo(9, { stackId: 9, rejected: true })];
        const p = plan([photo(1), ...old], old.map((o) => resident(o)), drive(), { freeBytes: 5, capacityBytes: 1000, freeBufferFraction: 0.02 });
        expect(p.copies).toHaveLength(1);
        expect(p.copies[0].evict).toHaveLength(1);
    });

    it('honours a capacity limit and counts unknown files towards it', () => {
        const unknown: FleetResident = { relPath: 'x/OLD.NEF', size: 25, xmpSize: 0 };
        const d = drive({ size: 1, mirrorOnly: true, capacityLimitBytes: 40 });
        const p = plan([photo(1), photo(2)], [unknown], d, { freeBytes: 900 });
        expect(p.copies.map((c) => c.placed.photo.id)).toEqual([1]);
    });

    it('rounds sizes up to the drive block size', () => {
        const ph = photo(1, { sourceXmpSize: 1 });
        const base = { placed: placeFleetPhotos([ph], drive(), 2), residents: [], drive: drive(), capacityBytes: 1000, freeBufferFraction: 0, clusterBytes: 64 };
        expect(planFleetDrive({ ...base, freeBytes: 127 }).copies).toHaveLength(0);
        expect(planFleetDrive({ ...base, freeBytes: 128 }).copies).toHaveLength(1);
    });

    it('fills leftover space with other drives photos without removing anything', () => {
        const burst = Array.from({ length: 10 }, (_, i) => photo(i + 1));
        const p = plan(burst, [], drive(), { freeBytes: 1000 });
        expect(p.copies).toHaveLength(10);
        expect(p.copies.every((c) => c.evict.length === 0)).toBe(true);
    });

    it('updates a sidecar that is newer in the library but has the same size', () => {
        const ph = photo(1, { sourceXmpSize: 7, sourceXmpMtime: 100_000 });
        const stale = (xmpMtime: number | null) =>
            plan([ph], [resident(ph, { xmpMtime })], drive(), { freeBytes: 100 }).sidecars.length;
        expect(stale(50_000)).toBe(1);
        expect(stale(99_000)).toBe(0);
        expect(stale(null)).toBe(0);
    });

    it('lists sidecars that changed on an otherwise identical photo', () => {
        const ph = photo(1, { sourceXmpSize: 7 });
        const p = plan([ph], [resident(ph, { xmpSize: 5 })], drive(), { freeBytes: 100 });
        expect(p.sidecars.map((s) => s.photo.id)).toEqual([1]);
    });
});

describe('fleetPlanCsv', () => {
    it('gives every photo an action and a reason', () => {
        const burst = Array.from({ length: 4 }, (_, i) => photo(i + 1));
        const gone = photo(20, { rejected: true, stackId: 5, relPath: 'Z8/a, b/X.NEF' });
        const old: FleetResident = { relPath: 'OLD.NEF', size: 1, xmpSize: 0 };
        const csv = fleetPlanCsv(plan([...burst, gone], [resident(gone), old], drive(), { freeBytes: 0 }));
        expect(csv).toContain('add,P1 of its burst,');
        expect(csv).toContain('delete,rejected,0.980,0.0,"Z8/a, b/X.NEF"');
        expect(csv).toContain('skip,"not in the library, kept",,0.0,OLD.NEF');
        expect(csv).toMatch(/skip,"?no room: P\d, (this drive's share|belongs to drive \d)/);
        expect(csv.trim().split('\r\n')).toHaveLength(1 + 4 + 1 + 1);
    });
});

describe('assignDestinationPaths', () => {
    it('keeps both photos when two would land on one path', () => {
        const same = 'Z8/105mm/2026/2026-02-27/DSC_1382.NEF';
        const a = photo(47946, { relPath: same, sourcePath: 'D:/Photos/Z8/180-600mm/2026/2026-02-27/DSC_1382.NEF' });
        const b = photo(74135, { relPath: same, sourcePath: `D:/Photos/${same}` });
        const out = assignDestinationPaths([a, b]);
        expect(out.find((p) => p.id === 74135)?.relPath).toBe(same);
        expect(out.find((p) => p.id === 47946)?.relPath).toContain('DSC_1382 (id47946).NEF');
        expect(assignDestinationPaths([b, a]).map((p) => p.relPath).sort()).toEqual(out.map((p) => p.relPath).sort());
    });

    it('lists a photo once when the database has two paths for it', () => {
        const a = photo(1, { sourcePath: 'D:/Photos/other/DSC_1.NEF' });
        const out = assignDestinationPaths([a, photo(1)]);
        expect(out).toHaveLength(1);
        expect(out[0].sourcePath).toBe(photo(1).sourcePath);
    });
});

describe('parseFleetDrive', () => {
    it('reads the per-drive settings from the manifest', () => {
        const d = parseFleetDrive({ driveOrdinal: 3, fleetSize: 3, archiveRejected: true }, true);
        expect(d).toEqual({ ordinal: 3, size: 3, mirrorOnly: false, archiveRejected: true, capacityLimitBytes: null });
        expect(usesFleetPlan(d)).toBe(true);
    });

    it('supports a mirror-only drive outside the numbered fleet', () => {
        const d = parseFleetDrive({ mirrorOnly: true, capacityLimitBytes: 100 }, true);
        expect(usesFleetPlan(d)).toBe(true);
        expect(d.capacityLimitBytes).toBe(100);
    });

    it('is standalone when distribution is off or nothing is declared', () => {
        expect(usesFleetPlan(parseFleetDrive({ driveOrdinal: 1, fleetSize: 3 }, false))).toBe(false);
        expect(usesFleetPlan(parseFleetDrive({}, true))).toBe(false);
    });
});

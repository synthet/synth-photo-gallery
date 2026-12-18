import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { runFleetPlan } from './backupFleetRun';
import type { FleetPlan, FleetPhoto, PlacedPhoto } from './backupFleetPlan';
import type { BackupManifest } from './types';
import { corruptCopies } from './testCorruptCopies';

let root = '';
let src = '';
let dst = '';

beforeEach(() => {
    root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-run-'));
    src = path.join(root, 'src');
    dst = path.join(root, 'dst');
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(root, { recursive: true, force: true });
});

function placed(id: number, bytes: string, xmp = ''): PlacedPhoto {
    const sourcePath = path.join(src, `P${id}.NEF`);
    fs.writeFileSync(sourcePath, bytes);
    if (xmp) fs.writeFileSync(path.join(src, `P${id}.xmp`), xmp);
    const photo: FleetPhoto = {
        id, relPath: path.join('Z8', `P${id}.NEF`), sourcePath, score: 0.5, stackId: null, rejected: false,
        hash: `h${id}`, sourceSize: bytes.length, sourceXmpSize: xmp.length,
    };
    return { photo, tier: 'mirror', rank: 0 };
}

function putOnDrive(p: PlacedPhoto, bytes: string, xmp = '') {
    fs.mkdirSync(path.join(dst, 'Z8'), { recursive: true });
    fs.writeFileSync(path.join(dst, p.photo.relPath), bytes);
    if (xmp) fs.writeFileSync(path.join(dst, p.photo.relPath.replace('.NEF', '.xmp')), xmp);
    return { relPath: p.photo.relPath, size: bytes.length, xmpSize: xmp.length };
}

const emptyPlan = (over: Partial<FleetPlan>): FleetPlan =>
    ({ copies: [], omitted: [], present: [], changed: [], sidecars: [], unknown: [], ...over });

const run = (plan: FleetPlan, manifest: BackupManifest) => {
    let persisted = 0;
    return runFleetPlan({
        targetPath: dst, plan, manifest, checkpointEvery: 1,
        persistManifest: async () => { persisted++; }, onProgress: () => undefined,
    }).then((r) => ({ ...r, persisted }));
};

const manifestOf = (...images: BackupManifest['images']): BackupManifest =>
    ({ updatedAt: '', driveOrdinal: 2, fleetSize: 3, images });

describe('runFleetPlan', () => {
    it('keeps a photo whose size on the drive is not what the manifest said', async () => {
        const incoming = placed(1, 'new-photo');
        const old = placed(2, 'old-photo');
        const resident = putOnDrive(old, 'something else');
        const plan = emptyPlan({ copies: [{ placed: incoming, evict: [{ ...old, resident: { ...resident, size: 9 } }] }] });
        const r = await run(plan, manifestOf());
        expect(r).toMatchObject({ copied: 0, removed: 0 });
        expect(r.errors[0]).toContain('manifest says');
        expect(fs.readdirSync(path.join(dst, 'Z8'))).toEqual(['P2.NEF']);
    });

    it('records the copied sidecar and keeps what is known about photos already there', async () => {
        const incoming = placed(1, 'new-photo', '<xmp/>');
        const here = placed(2, 'old-photo');
        const manifest = manifestOf({ id: 0, relPath: here.photo.relPath, score: 0, size: 9, hash: '', xmpSize: 3, xmpMtime: 5 });
        await run(emptyPlan({ copies: [{ placed: incoming, evict: [] }], present: [here] }), manifest);
        const mtime = Math.floor(fs.statSync(path.join(src, 'P1.xmp')).mtimeMs);
        expect(manifest.images).toMatchObject([{ id: 2, xmpSize: 3, xmpMtime: 5 }, { id: 1, xmpSize: 6, xmpMtime: mtime }]);
    });

    it('removes the planned photo with its sidecar, then copies the new one', async () => {
        const incoming = placed(1, 'new-photo', '<xmp/>');
        const old = placed(2, 'old-photo');
        const resident = putOnDrive(old, 'old-photo', 'x');
        const manifest = manifestOf({ id: 2, relPath: old.photo.relPath, score: 0, size: 9, hash: '' });

        const r = await run(emptyPlan({ copies: [{ placed: incoming, evict: [{ ...old, resident }] }] }), manifest);

        expect(r).toMatchObject({ copied: 1, removed: 1, errors: [] });
        expect(fs.readFileSync(path.join(dst, incoming.photo.relPath), 'utf8')).toBe('new-photo');
        expect(fs.readdirSync(path.join(dst, 'Z8')).sort()).toEqual(['P1.NEF', 'P1.xmp']);
        expect(manifest.images.map((i) => i.id)).toEqual([1]);
        expect(manifest.driveOrdinal).toBe(2);
        expect(r.persisted).toBeGreaterThan(0);
    });

    it('keeps a sidecar that another file on the drive still uses', async () => {
        const incoming = placed(1, 'new-photo');
        const old = placed(2, 'old-photo');
        const resident = putOnDrive(old, 'old-photo', 'x');
        const manifest = manifestOf(
            { id: 2, relPath: old.photo.relPath, score: 0, size: 9, hash: '' },
            { id: 3, relPath: 'Z8/P2.JPG', score: 0, size: 9, hash: '' },
        );
        await run(emptyPlan({ copies: [{ placed: incoming, evict: [{ ...old, resident }] }] }), manifest);
        expect(fs.existsSync(path.join(dst, 'Z8', 'P2.NEF'))).toBe(false);
        expect(fs.existsSync(path.join(dst, 'Z8', 'P2.xmp'))).toBe(true);
    });

    it('removes nothing when the library original is gone', async () => {
        const incoming = placed(1, 'new-photo');
        const old = placed(2, 'old-photo');
        const resident = putOnDrive(old, 'old-photo');
        fs.unlinkSync(old.photo.sourcePath);

        const r = await run(emptyPlan({ copies: [{ placed: incoming, evict: [{ ...old, resident }] }] }), manifestOf());

        expect(r.removed).toBe(0);
        expect(r.copied).toBe(0);
        expect(r.errors).toHaveLength(1);
        expect(fs.existsSync(path.join(dst, old.photo.relPath))).toBe(true);
    });

    it('removes nothing when the photo being copied can no longer be read', async () => {
        const incoming = placed(1, 'new-photo');
        const old = placed(2, 'old-photo');
        const resident = putOnDrive(old, 'old-photo');
        fs.unlinkSync(incoming.photo.sourcePath);

        const r = await run(emptyPlan({ copies: [{ placed: incoming, evict: [{ ...old, resident }] }] }), manifestOf());

        expect(r.removed).toBe(0);
        expect(r.errors).toHaveLength(1);
        expect(fs.existsSync(path.join(dst, old.photo.relPath))).toBe(true);
    });

    it('never overwrites a file that appeared at the destination', async () => {
        const incoming = placed(1, 'new-photo');
        putOnDrive(incoming, 'something else');
        const r = await run(emptyPlan({ copies: [{ placed: incoming, evict: [] }] }), manifestOf());
        expect(r.copied).toBe(0);
        expect(r.errors).toHaveLength(1);
        expect(fs.readFileSync(path.join(dst, incoming.photo.relPath), 'utf8')).toBe('something else');
    });

    it('fills in ids for photos already there and keeps unknown rows', async () => {
        const p = placed(7, 'same');
        putOnDrive(p, 'same');
        const manifest = manifestOf(
            { id: 0, relPath: p.photo.relPath, score: 0, size: 4, hash: '' },
            { id: 0, relPath: 'Z8/unknown.NEF', score: 0, size: 1, hash: '' },
        );
        await run(emptyPlan({ present: [p] }), manifest);
        expect(manifest.images.map((i) => i.id)).toEqual([7, 0]);
    });

    it('updates a changed sidecar without touching the photo', async () => {
        const p = placed(1, 'same', 'new-xmp');
        putOnDrive(p, 'same', 'old');
        const r = await run(emptyPlan({ present: [p], sidecars: [p] }), manifestOf());
        expect(r.sidecarsUpdated).toBe(1);
        expect(fs.readFileSync(path.join(dst, 'Z8', 'P1.xmp'), 'utf8')).toBe('new-xmp');
    });

    it('stops after repeated failures instead of working through the whole list', async () => {
        const copies = Array.from({ length: 50 }, (_, i) => {
            const p = placed(i + 1, 'x');
            fs.unlinkSync(p.photo.sourcePath);
            return { placed: p, evict: [] };
        });
        const r = await run(emptyPlan({ copies }), manifestOf());
        expect(r.stoppedEarly).toBe(true);
        expect(r.errors.length).toBeLessThan(50);
    });

    describe('content check', () => {
        const sha256 = (text: string) => crypto.createHash('sha256').update(text).digest('hex');
        const onDrive = () => fs.readdirSync(path.join(dst, 'Z8'));

        it('keeps no copy and no manifest row when the copy differs from the original, and names it', async () => {
            corruptCopies(Infinity);
            const manifest = manifestOf();
            const r = await run(emptyPlan({ copies: [{ placed: placed(1, 'new-photo'), evict: [] }] }), manifest);
            expect(r.copied).toBe(0);
            expect(r.errors).toEqual([`${path.join('Z8', 'P1.NEF')}: the copy did not match the original twice`]);
            expect(onDrive()).toEqual([]);
            expect(manifest.images).toEqual([]);
        });

        it('records the content hash when a second copy matches', async () => {
            corruptCopies(1);
            const manifest = manifestOf();
            const r = await run(emptyPlan({ copies: [{ placed: placed(1, 'new-photo'), evict: [] }] }), manifest);
            expect(r).toMatchObject({ copied: 1, errors: [] });
            expect(manifest.images).toMatchObject([{ id: 1, hash: 'h1', sha256: sha256('new-photo') }]);
        });

        it('counts mismatches toward the stop after repeated failures', async () => {
            corruptCopies(Infinity);
            const copies = Array.from({ length: 50 }, (_, i) => ({ placed: placed(i + 1, 'x'), evict: [] }));
            const r = await run(emptyPlan({ copies }), manifestOf());
            expect(r.stoppedEarly).toBe(true);
            expect(r.errors.length).toBeLessThan(50);
        });

        it('checks sidecars too, and keeps the photo when only its sidecar differs', async () => {
            corruptCopies(Infinity, (dest) => dest.endsWith('.xmp.part'));
            const r = await run(emptyPlan({ copies: [{ placed: placed(1, 'new-photo', '<xmp/>'), evict: [] }] }), manifestOf());
            expect(r.copied).toBe(1);
            expect(r.warnings[0]).toContain('did not match the original');
            expect(onDrive()).toEqual(['P1.NEF']);
        });
    });
});

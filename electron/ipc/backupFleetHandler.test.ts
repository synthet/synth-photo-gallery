import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import crypto from 'crypto';
import fs from 'fs';
import os from 'os';
import path from 'path';

const { tmp, library, statfs, sent } = vi.hoisted(() => ({
    sent: [] as unknown[][],
    tmp: { root: '' },
    library: { images: [] as Record<string, unknown>[] },
    statfs: { free: 0, capacity: 1_000_000 },
}));

vi.mock('electron', () => ({ app: { getPath: () => tmp.root }, BrowserWindow: class {}, dialog: {}, ipcMain: {} }));
vi.mock('../driveIdentity', () => ({ resolveDriveId: async () => ({ driveId: 'test' }) }));
vi.mock('../config', () => ({ getConfigPath: () => 'config.json', loadAppConfig: () => ({ backup: { reserveFraction: 0 } }) }));
vi.mock('../db', () => ({
    getAllScoredImagesForBackup: async () => library.images,
    getImageDetailsBatch: async (ids: number[]) =>
        new Map(ids.map((id) => [id, { id, exif_model: 'Z8', exif_lens_model: '105mm' }])),
    getEmbeddingsBatch: async () => new Map(),
    getSimilarPairsInGroup: async () => ({ pairs: [] }),
}));

import { registerBackupHandlers } from './registerBackupHandlers';
import { corruptCopies } from '../testCorruptCopies';

type Handler = (...args: unknown[]) => Promise<{ ok?: boolean; success?: boolean; data?: unknown; error?: unknown }>;
const handlers = new Map<string, Handler>();
registerBackupHandlers({
    ipcMain: { handle: (channel: string, fn: Handler) => handlers.set(channel, fn) },
    syncGuards: { isSyncRunInProgress: () => false, activeSyncPreviewCount: () => 0 },
    getMainWindow: () => ({ webContents: { send: (...args: unknown[]) => sent.push(args) } }),
    getIsBackupRunning: () => false,
    setIsBackupRunning: () => undefined,
    rebuildApplicationMenu: () => undefined,
    electronDirname: '.',
    normalizeCameraModel: (raw: string) => raw,
    isUnresolvedSyncLayout: () => false,
// eslint-disable-next-line @typescript-eslint/no-explicit-any
} as any);

let src = '';
let dst = '';
const rel = (id: number) => path.join('Z8', '105mm', '2026', '2026-01-01', `P${id}.NEF`);
const onDrive = () => fs.readdirSync(path.dirname(path.join(dst, rel(1)))).sort();
const readManifest = () => JSON.parse(fs.readFileSync(path.join(dst, 'manifest.json'), 'utf8'));

function addPhoto(id: number, score: number, bytes = 'x'.repeat(100), extra: Record<string, unknown> = {}) {
    const file = path.join(src, `P${id}.NEF`);
    fs.writeFileSync(file, bytes);
    library.images.push({
        id, path: file, file_name: `P${id}.NEF`, composite_score: score, image_hash: `h${id}`, stack_id: 1,
        capture_date: '2026-01-01', is_pick: false, is_rejected: false, ...extra,
    });
}

function putOnDrive(id: number, bytes = 'x'.repeat(100)) {
    fs.mkdirSync(path.dirname(path.join(dst, rel(id))), { recursive: true });
    fs.writeFileSync(path.join(dst, rel(id)), bytes);
}

beforeEach(() => {
    tmp.root = fs.mkdtempSync(path.join(os.tmpdir(), 'fleet-handler-'));
    src = path.join(tmp.root, 'src');
    dst = path.join(tmp.root, 'dst');
    fs.mkdirSync(src);
    fs.mkdirSync(dst);
    library.images = [];
    sent.length = 0;
    vi.spyOn(console, 'log').mockImplementation(() => undefined);
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    vi.spyOn(fs.promises, 'statfs').mockImplementation((async () => ({
        bsize: 1, bavail: statfs.free, bfree: statfs.free, blocks: statfs.capacity,
    })) as unknown as typeof fs.promises.statfs);
});
afterEach(() => {
    vi.restoreAllMocks();
    fs.rmSync(tmp.root, { recursive: true, force: true });
});

const call = async (channel: string, ...args: unknown[]) => handlers.get(channel)!({}, ...args);

describe('fleet backup through the IPC handlers', () => {
    beforeEach(() => {
        fs.writeFileSync(path.join(dst, 'manifest.json'), JSON.stringify({ updatedAt: '', driveOrdinal: 1, fleetSize: 3, images: [] }));
        addPhoto(1, 0.9);
        addPhoto(2, 0.8);
        addPhoto(3, 0.1, undefined, { is_rejected: true });
        putOnDrive(3);
        statfs.free = 100;
    });

    it('preview reports the removals and changes nothing', async () => {
        const before = fs.readFileSync(path.join(dst, 'manifest.json'), 'utf8');
        const preview = (await call('backup:preview', dst)).data as Record<string, unknown>;
        expect(preview.requiresConfirm).toBe(true);
        expect(preview.fleetPlan).toMatchObject({ copies: 2, removals: 1, omitted: 0 });
        expect(onDrive()).toEqual(['P3.NEF']);
        expect(fs.readFileSync(path.join(dst, 'manifest.json'), 'utf8')).toBe(before);
    });

    it('preview reports how far the drive check is', async () => {
        for (let id = 100; id < 600; id++) putOnDrive(id, 'x');
        await call('backup:preview', dst);
        expect(sent).toContainEqual(['backup:progress', expect.objectContaining({ phase: 'scanning', current: 500 })]);
    });

    it('only the latest preview reports progress', async () => {
        for (let id = 100; id < 600; id++) putOnDrive(id, 'x');
        await Promise.all([call('backup:preview', dst), call('backup:preview', dst)]);
        expect(sent).toHaveLength(1);
    });

    it('preview reports an error instead of an empty plan', async () => {
        fs.writeFileSync(path.join(dst, 'manifest.json'), '{');
        const response = await call('backup:preview', dst);
        expect(response.ok).toBe(false);
        expect(response.error).toContain('manifest.json.bak');
    });

    it('refuses to remove anything without confirmation', async () => {
        const response = await call('backup:run', { targetPath: dst });
        expect(response.data).toBeUndefined();
        expect(JSON.stringify(response)).toContain('confirm');
        expect(onDrive()).toEqual(['P3.NEF']);
    });

    it('copies P1 and P2 and keeps the drive number after confirmation', async () => {
        const result = (await call('backup:run', { targetPath: dst, confirmMassDelete: true })).data;
        expect(result).toMatchObject({ copied: 2, rotatedOut: 1, errors: [] });
        expect(onDrive()).toEqual(['P1.NEF', 'P2.NEF']);
        expect(readManifest()).toMatchObject({ driveOrdinal: 1, fleetSize: 3 });
        expect(readManifest().images.map((i: { id: number }) => i.id).sort()).toEqual([1, 2]);
    });

    it('has nothing left to do on a second run', async () => {
        await call('backup:run', { targetPath: dst, confirmMassDelete: true });
        statfs.free = 0;
        const result = (await call('backup:run', { targetPath: dst })).data;
        expect(result).toMatchObject({ copied: 0, rotatedOut: 0, skipped: 2 });
    });

    it('upgrades the manifest, then previews without measuring the drive again', async () => {
        await call('backup:run', { targetPath: dst, confirmMassDelete: true });
        expect(readManifest()).toMatchObject({ version: 2, driveOrdinal: 1 });
        expect(Date.parse(readManifest().lastFullScanAt)).toBeGreaterThan(0);

        const stat = vi.spyOn(fs.promises, 'stat');
        const preview = (await call('backup:preview', dst)).data as Record<string, unknown>;
        expect(preview.fleetPlan).toMatchObject({ copies: 0, removals: 0, present: 2 });
        expect(stat.mock.calls.filter(([file]) => /\.(nef|xmp)$/i.test(String(file)) && String(file).startsWith(dst))).toEqual([]);
    });

    it('copies a sidecar edited since the last run, even at the same size', async () => {
        fs.writeFileSync(path.join(src, 'P1.xmp'), 'rating=1');
        await call('backup:run', { targetPath: dst, confirmMassDelete: true });
        fs.writeFileSync(path.join(src, 'P1.xmp'), 'rating=5');
        fs.utimesSync(path.join(src, 'P1.xmp'), new Date(), new Date(Date.now() + 60_000));
        await call('backup:run', { targetPath: dst });
        expect(fs.readFileSync(path.join(dst, rel(1)).replace('.NEF', '.xmp'), 'utf8')).toBe('rating=5');
    });

    it('does not mark the drive as measured while copying, so a cut-short run is checked in full', async () => {
        const written: unknown[] = [];
        const rename = fs.promises.rename;
        vi.spyOn(fs.promises, 'rename').mockImplementation(async (from, to) => {
            if (String(to).endsWith('manifest.json')) written.push(JSON.parse(fs.readFileSync(from, 'utf8')).lastFullScanAt);
            await rename(from, to);
        });
        await call('backup:run', { targetPath: dst, confirmMassDelete: true });
        addPhoto(4, 0.95);
        statfs.free = 500;
        written.length = 0;
        const copied: number[] = [];
        const copyFile = fs.promises.copyFile;
        vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to) => {
            if (String(to).includes('P4')) copied.push(written.length);
            await copyFile(from, to);
        });
        await call('backup:run', { targetPath: dst });
        // Saved without the mark before the first photo is copied, and with it at the very end.
        expect(copied[0]).toBeGreaterThan(0);
        expect(written.slice(0, -1).every((mark) => mark === undefined)).toBe(true);
        expect(written.at(-1)).toEqual(expect.any(String));
    });

    it('writes the list of photos to add, delete and skip', async () => {
        const preview = (await call('backup:preview', dst)).data as { fleetPlan: { listPath: string } };
        const csv = fs.readFileSync(preview.fleetPlan.listPath, 'utf8');
        expect(csv).toMatch(/^.?action,reason,score,size_mb,path/);
        expect(csv).toContain('add,P1 of its burst');
        expect(csv).toContain('delete,rejected');
        expect(preview.fleetPlan.listPath.startsWith(dst)).toBe(false);
    });

    it('refuses a damaged manifest instead of starting an empty one', async () => {
        fs.writeFileSync(path.join(dst, 'manifest.json'), '{"updatedAt":');
        expect(JSON.stringify(await call('backup:run', { targetPath: dst, confirmMassDelete: true }))).toContain('damaged');
        expect(fs.readFileSync(path.join(dst, 'manifest.json'), 'utf8')).toBe('{"updatedAt":');
        expect(onDrive()).toEqual(['P3.NEF']);
    });

    it('saves and clears the per-drive settings', async () => {
        await call('backup:set-fleet-identity', dst, 3, 3, { archiveRejected: true, capacityLimitBytes: 500 });
        expect(readManifest()).toMatchObject({ driveOrdinal: 3, archiveRejected: true, capacityLimitBytes: 500 });
        await call('backup:set-fleet-identity', dst, 1, 1, {});
        expect(Object.keys(readManifest()).sort()).toEqual(['images', 'updatedAt']);
    });
});

describe('standalone backup', () => {
    it('leaves an existing copy that differs from the library file', async () => {
        addPhoto(1, 0.9);
        putOnDrive(1, 'original');
        statfs.free = 500_000;
        const result = (await call('backup:run', { targetPath: dst })).data;
        expect(result).toMatchObject({ copied: 0, changedKept: 1 });
        expect(fs.readFileSync(path.join(dst, rel(1)), 'utf8')).toBe('original');
    });

    describe('content check', () => {
        beforeEach(() => {
            addPhoto(1, 0.9);
            statfs.free = 500_000;
            vi.spyOn(console, 'warn').mockImplementation(() => undefined);
        });

        it('keeps no copy and no manifest row when the copy differs from the original, and names it', async () => {
            corruptCopies(Infinity);
            const result = (await call('backup:run', { targetPath: dst })).data as { copied: number; errors: string[] };
            expect(result.copied).toBe(0);
            expect(result.errors).toEqual(['P1.NEF: the copy did not match the original twice']);
            expect(fs.existsSync(path.dirname(path.join(dst, rel(1)))) ? onDrive() : []).toEqual([]);
            expect(fs.existsSync(path.join(dst, 'manifest.json')) ? readManifest().images : []).toEqual([]);
        });

        it('records the content hash when a second copy matches', async () => {
            corruptCopies(1);
            const result = (await call('backup:run', { targetPath: dst })).data;
            expect(result).toMatchObject({ copied: 1, errors: [] });
            const sha256 = crypto.createHash('sha256').update('x'.repeat(100)).digest('hex');
            expect(readManifest().images).toMatchObject([{ id: 1, sha256 }]);
        });

        it('checks the sidecar too, and keeps the photo when only its sidecar differs', async () => {
            fs.writeFileSync(path.join(src, 'P1.xmp'), '<xmp/>');
            corruptCopies(Infinity, (dest) => dest.endsWith('.xmp.part'));
            const result = (await call('backup:run', { targetPath: dst })).data;
            expect(result).toMatchObject({ copied: 1 });
            expect(onDrive()).toEqual(['P1.NEF']);
        });
    });
});

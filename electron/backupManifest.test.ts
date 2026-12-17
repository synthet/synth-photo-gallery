import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { applyScan, MANIFEST_VERSION, parseManifest, scanFleetDestination } from './backupManifest';
import type { BackupManifest } from './types';

let root = '';
const put = (rel: string, bytes: string) => {
    fs.mkdirSync(path.dirname(path.join(root, rel)), { recursive: true });
    fs.writeFileSync(path.join(root, rel), bytes);
};
const NOW = Date.parse('2026-12-15T00:00:00Z');
const A = path.join('Z8', 'A.NEF');
const B = path.join('Z8', 'B.NEF');
const v2 = (images: BackupManifest['images'], over: Partial<BackupManifest> = {}): BackupManifest =>
    ({ version: 2, updatedAt: '', lastFullScanAt: new Date(NOW - 1000).toISOString(), images, ...over });

beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'manifest-')); });
afterEach(() => { vi.restoreAllMocks(); fs.rmSync(root, { recursive: true, force: true }); });

describe('scanFleetDestination', () => {
    const row = { id: 1, relPath: A, score: 0.5, size: 5, hash: 'h', xmpSize: 2, xmpMtime: 1000 };

    it('reads only names when the manifest already knows the files', async () => {
        put(A, '12345');
        put(path.join('Z8', 'A.xmp'), 'xx');
        const stat = vi.spyOn(fs.promises, 'stat');
        const scan = await scanFleetDestination(root, v2([row]), { now: NOW });
        expect(stat).not.toHaveBeenCalled();
        expect(scan.full).toBe(false);
        expect(scan.residents).toEqual([{ relPath: A, size: 5, xmpSize: 2, xmpMtime: 1000 }]);
    });

    it('measures only the files the manifest does not know', async () => {
        put(A, '12345');
        put(path.join('Z8', 'A.xmp'), 'xx');
        put(B, '123');
        const stat = vi.spyOn(fs.promises, 'stat');
        const scan = await scanFleetDestination(root, v2([row]), { now: NOW });
        expect(stat).toHaveBeenCalledTimes(1);
        expect(scan.diskMap.get(B)).toBe(3);
    });

    it('notices a photo or sidecar that is gone', async () => {
        put(A, '12345');
        const scan = await scanFleetDestination(root, v2([row, { ...row, id: 2, relPath: B }]), { now: NOW });
        expect(scan.residents).toEqual([{ relPath: A, size: 5, xmpSize: 0, xmpMtime: null }]);
    });

    it('measures everything for a version 1 manifest, or when the last full scan is old', async () => {
        put(A, '123');
        const v1 = { updatedAt: '', images: [row] };
        expect(await scanFleetDestination(root, v1, { now: NOW })).toMatchObject({ full: true, residents: [{ size: 3 }] });
        const old = v2([row], { lastFullScanAt: new Date(NOW - 31 * 86_400_000).toISOString() });
        expect(await scanFleetDestination(root, old, { now: NOW })).toMatchObject({ full: true, residents: [{ size: 3 }] });
    });

    describe('when a listed file cannot be read', () => {
        const fail = (times: number, code: string) => {
            const real = fs.promises.stat;
            let left = times;
            return vi.spyOn(fs.promises, 'stat').mockImplementation((async (p: fs.PathLike) => {
                if (String(p).endsWith('B.NEF') && left-- > 0) throw Object.assign(new Error(code), { code });
                return real(p);
            }) as unknown as typeof fs.promises.stat);
        };
        beforeEach(() => { put(A, '12345'); put(B, '123'); });

        it('tries again', async () => {
            fail(1, 'EBUSY');
            const scan = await scanFleetDestination(root, v2([]), { now: NOW });
            expect(scan.diskMap.get(B)).toBe(3);
        });

        it('stops and names the file instead of treating it as missing', async () => {
            fail(Infinity, 'EIO');
            await expect(scanFleetDestination(root, v2([]), { now: NOW })).rejects.toThrow(/B\.NEF.*EIO/);
        });

        it('leaves out a file that was deleted during the scan', async () => {
            fail(Infinity, 'ENOENT');
            const scan = await scanFleetDestination(root, v2([]), { now: NOW });
            expect([...scan.diskMap.keys()]).toEqual([A]);
        });
    });
});

describe('applyScan', () => {
    it('upgrades the manifest and keeps the drive settings', async () => {
        put(A, '12345');
        put(path.join('Z8', 'A.xmp'), 'xx');
        const manifest: BackupManifest = {
            updatedAt: '', driveOrdinal: 2, fleetSize: 3, images: [{ id: 1, relPath: A, score: 0.5, size: 5, hash: 'h' }],
        };
        applyScan(manifest, await scanFleetDestination(root, manifest, { now: NOW }), NOW);
        expect(manifest).toMatchObject({ version: MANIFEST_VERSION, driveOrdinal: 2, lastFullScanAt: new Date(NOW).toISOString() });
        expect(manifest.images[0]).toMatchObject({ id: 1, xmpSize: 2 });
        expect(manifest.images[0].xmpMtime).toBeGreaterThan(0);
    });
});

describe('parseManifest', () => {
    it('accepts versions 1 and 2', () => {
        expect(parseManifest('{"updatedAt":"","images":[]}').images).toEqual([]);
        expect(parseManifest('{"version":2,"updatedAt":"","images":[]}').version).toBe(2);
    });
    it('refuses a damaged file or one from a newer app', () => {
        expect(() => parseManifest('')).toThrow(/manifest\.json\.bak/);
        expect(() => parseManifest('{"updatedAt":""}')).toThrow(/manifest\.json\.bak/);
        expect(() => parseManifest('{"version":3,"images":[]}')).toThrow(/newer/);
    });
});

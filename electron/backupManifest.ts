/**
 * Backup manifest format and the fast destination scan built on it.
 *
 * Version 2 records each photo's sidecar size and time, so a later run needs only the file names
 * on the drive: sizes come from the manifest, and only files it does not know are measured.
 * Version 1 (no `version` field) is upgraded by the next fleet run. A full measurement is repeated
 * every {@link FULL_SCAN_DAYS} days, and a photo's real size is checked again before it is removed.
 */

import fs from 'fs';
import path from 'path';
import { relKey, type FleetResident } from './backupFleetPlan';
import { BACKUP_IMAGE_EXTENSIONS, xmpSidecarPath, type DestinationScanResult } from './backupSpace';
import type { BackupManifest } from './types';

export const MANIFEST_VERSION = 2;
export const FULL_SCAN_DAYS = 30;

const YIELD_EVERY = 500;
const RETRY_DELAY_MS = 200;

export type FleetScanResult = DestinationScanResult & {
    residents: FleetResident[];
    /** True when every file was measured rather than taken from the manifest. */
    full: boolean;
};

/** Parse a manifest, refusing one that a run would otherwise replace with an empty list. */
export function parseManifest(content: string): BackupManifest {
    let manifest: BackupManifest;
    try {
        manifest = JSON.parse(content) as BackupManifest;
        if (!Array.isArray(manifest.images)) throw new Error('no image list');
    } catch (e) {
        throw new Error(`manifest.json on this drive is damaged (${e instanceof Error ? e.message : String(e)}). Restore it from manifest.json.bak.`);
    }
    if ((manifest.version ?? 1) > MANIFEST_VERSION) {
        throw new Error('manifest.json on this drive was written by a newer version of the app. Update the app first.');
    }
    return manifest;
}

function needsFullScan(manifest: BackupManifest, now: number): boolean {
    if (manifest.version !== MANIFEST_VERSION) return true;
    const last = Date.parse(manifest.lastFullScanAt ?? '');
    return !(now - last < FULL_SCAN_DAYS * 86_400_000);
}

/**
 * Size and time of a listed file, or null when it has been deleted. A file that stays unreadable stops
 * the scan: treating it as missing would drop it from the manifest and plan to copy it again.
 */
async function measure(file: string): Promise<fs.Stats | null> {
    try {
        return await fs.promises.stat(file);
    } catch {
        await new Promise((resolve) => setTimeout(resolve, RETRY_DELAY_MS));
    }
    try {
        return await fs.promises.stat(file);
    } catch (e) {
        const code = (e as NodeJS.ErrnoException).code;
        if (code === 'ENOENT') return null;
        throw new Error(`Could not read ${file} (${code ?? String(e)}). Check the drive, then try again.`);
    }
}

export async function scanFleetDestination(
    targetPath: string,
    manifest: BackupManifest,
    options: { onProgress?: (found: number, detail: string) => void; now?: number } = {},
): Promise<FleetScanResult> {
    const full = needsFullScan(manifest, options.now ?? Date.now());
    const rows = new Map(full ? [] : manifest.images.map((row) => [relKey(row.relPath), row]));
    const residents: FleetResident[] = [];
    let xmpOnlyDirs = 0;
    let sinceYield = 0;

    async function walk(dir: string): Promise<number> {
        const entries = await fs.promises.readdir(dir, { withFileTypes: true });
        const sidecars = new Set<string>();
        const images: string[] = [];
        let below = 0;
        let hasOther = false;
        for (const entry of entries) {
            const full = path.join(dir, entry.name);
            const ext = path.extname(entry.name).toLowerCase();
            if (entry.isDirectory()) below += await walk(full);
            else if (ext === '.xmp') sidecars.add(relKey(full));
            else if (BACKUP_IMAGE_EXTENSIONS.has(ext)) images.push(full);
            else hasOther = true;
        }
        for (const file of images) {
            const relPath = path.relative(targetPath, file);
            const row = rows.get(relKey(relPath));
            const size = row ? row.size : (await measure(file))?.size;
            if (size === undefined) continue;
            const resident: FleetResident = { relPath, size, xmpSize: 0, xmpMtime: null };
            const sidecar = xmpSidecarPath(file);
            if (sidecars.has(relKey(sidecar))) {
                if (row?.xmpSize && row.xmpMtime) {
                    resident.xmpSize = row.xmpSize;
                    resident.xmpMtime = row.xmpMtime;
                } else {
                    const st = await measure(sidecar);
                    resident.xmpSize = st?.size ?? 0;
                    resident.xmpMtime = st ? Math.floor(st.mtimeMs) : null;
                }
            }
            residents.push(resident);
            if (++sinceYield >= YIELD_EVERY) {
                sinceYield = 0;
                options.onProgress?.(residents.length, `Found ${residents.length.toLocaleString()} photos on the drive…`);
                await new Promise<void>((resolve) => setImmediate(resolve));
            }
        }
        if (images.length + below === 0 && sidecars.size > 0 && !hasOther && dir !== targetPath) xmpOnlyDirs++;
        return images.length + below;
    }

    await walk(targetPath);
    return {
        full,
        residents,
        diskMap: new Map(residents.map((r) => [r.relPath, r.size])),
        diskKeys: new Set(residents.map((r) => relKey(r.relPath))),
        xmpOnlyDirs,
    };
}

/** Record what a scan found. Call after the manifest rows have been reconciled with the disk. */
export function applyScan(manifest: BackupManifest, scan: FleetScanResult, now = Date.now()): void {
    const byKey = new Map(scan.residents.map((r) => [relKey(r.relPath), r]));
    manifest.images = manifest.images.map((row) => {
        const found = byKey.get(relKey(row.relPath));
        return found ? { ...row, xmpSize: found.xmpSize, xmpMtime: found.xmpMtime ?? undefined } : row;
    });
    if (scan.full) manifest.lastFullScanAt = new Date(now).toISOString();
    manifest.version = MANIFEST_VERSION;
}

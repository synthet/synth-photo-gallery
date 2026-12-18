/**
 * Carries out a fleet plan on the destination: make room, copy, record.
 *
 * Space is freed one copy at a time, so an interrupted run has removed no more than the copies
 * it made needed. A photo is removed only while its library original is still readable and has
 * the same size, and only if the file on the drive has the size the plan expects.
 */

import fs from 'fs';
import path from 'path';
import { copyFileVerified } from './atomicCopy';
import { relKey, type FleetPlan, type PlacedPhoto } from './backupFleetPlan';
import { xmpSidecarPath } from './backupSpace';
import type { BackupManifest, BackupManifestEntry } from './types';

/** A drive that was unplugged fails every copy; stop rather than report thousands of errors. */
const MAX_CONSECUTIVE_FAILURES = 20;

export type FleetRunResult = {
    copied: number;
    removed: number;
    sidecarsUpdated: number;
    removedRelPaths: string[];
    errors: string[];
    warnings: string[];
    stoppedEarly: boolean;
};

async function sizeOf(file: string): Promise<number | null> {
    try {
        return (await fs.promises.stat(file)).size;
    } catch {
        return null;
    }
}

export async function runFleetPlan(options: {
    targetPath: string;
    plan: FleetPlan;
    /** Updated in place. */
    manifest: BackupManifest;
    persistManifest: () => Promise<void>;
    checkpointEvery: number;
    onProgress: (current: number, total: number, detail: string) => void;
}): Promise<FleetRunResult> {
    const { targetPath, plan, manifest, persistManifest, checkpointEvery, onProgress } = options;
    const result: FleetRunResult = {
        copied: 0, removed: 0, sidecarsUpdated: 0, removedRelPaths: [], errors: [], warnings: [], stoppedEarly: false,
    };
    const rows = new Map<string, BackupManifestEntry>(manifest.images.map((row) => [relKey(row.relPath), row]));
    const keysByStem = new Map<string, Set<string>>();
    for (const key of rows.keys()) {
        const stem = relKey(xmpSidecarPath(key));
        (keysByStem.get(stem) ?? keysByStem.set(stem, new Set()).get(stem)!).add(key);
    }
    const siblingKeys = (stem: string): Set<string> => keysByStem.get(stem) ?? new Set();
    const save = async (): Promise<void> => {
        manifest.images = [...rows.values()];
        await persistManifest();
    };
    const record = ({ photo }: PlacedPhoto, size: number, hash: string, sha256?: string): void => {
        const { xmpSize, xmpMtime } = rows.get(relKey(photo.relPath)) ?? {};
        rows.set(relKey(photo.relPath), { id: photo.id, relPath: photo.relPath, score: photo.score, size, hash, xmpSize, xmpMtime, sha256 });
    };

    for (const p of plan.present) record(p, p.photo.sourceSize, p.photo.hash);
    for (const p of plan.changed) {
        // The copy is not the library's current version, so it must not get that version's hash.
        const row = rows.get(relKey(p.photo.relPath));
        if (row) rows.set(relKey(p.photo.relPath), { ...row, id: p.photo.id, score: p.photo.score });
    }

    const copySidecar = async ({ photo }: PlacedPhoto): Promise<boolean> => {
        try {
            const source = xmpSidecarPath(photo.sourcePath);
            // Read before copying: an edit made meanwhile then looks newer next time.
            const { size, mtimeMs } = await fs.promises.stat(source);
            await copyFileVerified(source, xmpSidecarPath(path.join(targetPath, photo.relPath)));
            const row = rows.get(relKey(photo.relPath));
            if (row) Object.assign(row, { xmpSize: size, xmpMtime: Math.floor(mtimeMs) });
            return true;
        } catch (e) {
            result.warnings.push(`Sidecar not copied for ${photo.relPath}: ${e instanceof Error ? e.message : String(e)}`);
            return false;
        }
    };

    let failures = 0;
    let sinceSave = 0;
    try {
        for (let i = 0; i < plan.copies.length; i++) {
            const { placed, evict } = plan.copies[i];
            const { photo } = placed;
            onProgress(i + 1, plan.copies.length, path.basename(photo.relPath));
            try {
                const dest = path.join(targetPath, photo.relPath);
                if (await sizeOf(photo.sourcePath) !== photo.sourceSize) {
                    throw new Error('the original is missing or changed since the plan was made');
                }
                if (await sizeOf(dest) !== null) throw new Error('a file already exists at the destination');
                for (const old of evict) {
                    if (await sizeOf(old.photo.sourcePath) !== old.resident.size) {
                        throw new Error(`no room: ${old.resident.relPath} was kept because its original is missing or changed`);
                    }
                    if (await sizeOf(path.join(targetPath, old.resident.relPath)) !== old.resident.size) {
                        throw new Error(`no room: ${old.resident.relPath} was kept because its size on the drive is not what the manifest says`);
                    }
                }
                for (const old of evict) {
                    const oldPath = path.join(targetPath, old.resident.relPath);
                    await fs.promises.unlink(oldPath);
                    rows.delete(relKey(old.resident.relPath));
                    // A NEF and a JPG of one shot share a sidecar: keep it while either is here.
                    const stem = relKey(xmpSidecarPath(old.resident.relPath));
                    if (old.resident.xmpSize > 0 && ![...siblingKeys(stem)].some((key) => rows.has(key))) {
                        await fs.promises.unlink(xmpSidecarPath(oldPath)).catch(() => undefined);
                    }
                    result.removed++;
                    result.removedRelPaths.push(old.resident.relPath);
                }

                await fs.promises.mkdir(path.dirname(dest), { recursive: true });
                const sha256 = await copyFileVerified(photo.sourcePath, dest);
                if (await sizeOf(dest) !== photo.sourceSize) {
                    await fs.promises.unlink(dest).catch(() => undefined);
                    throw new Error('the copy is incomplete');
                }
                record(placed, photo.sourceSize, photo.hash, sha256);
                result.copied++;
                if (photo.sourceXmpSize > 0) await copySidecar(placed);
                failures = 0;
            } catch (e) {
                result.errors.push(`${photo.relPath}: ${e instanceof Error ? e.message : String(e)}`);
                if (++failures >= MAX_CONSECUTIVE_FAILURES) {
                    result.stoppedEarly = true;
                    result.errors.push(`Stopped after ${failures} failures in a row. Is the drive still connected?`);
                    break;
                }
            }
            if (++sinceSave >= checkpointEvery) {
                await save();
                sinceSave = 0;
            }
        }
        if (!result.stoppedEarly) {
            for (const p of plan.sidecars) if (await copySidecar(p)) result.sidecarsUpdated++;
        }
    } finally {
        await save();
    }
    return result;
}

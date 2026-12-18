import crypto from 'crypto';
import fs from 'fs';

/**
 * Copies `source` to `dest` through `<dest>.part` and renames it into place once complete (#238).
 * A crash or failure mid-copy can't leave a truncated file at `dest`, which a later run would skip as
 * already on disk. A failed copy removes its `.part`; a leftover from a crash is overwritten next time.
 */
export async function copyFileAtomic(source: string, dest: string): Promise<void> {
    const part = `${dest}.part`;
    try {
        await fs.promises.copyFile(source, part);
        await fs.promises.rename(part, dest);
    } catch (e) {
        await fs.promises.unlink(part).catch(() => undefined);
        throw e;
    }
}

/** SHA-256 of a file's bytes, in hex. */
export async function sha256OfFile(file: string): Promise<string> {
    const hash = crypto.createHash('sha256');
    for await (const chunk of fs.createReadStream(file)) hash.update(chunk as Buffer);
    return hash.digest('hex');
}

/**
 * Like {@link copyFileAtomic}, but reads the original and the `.part` back and compares their SHA-256
 * before the rename. A mismatch is copied once more from the original; a second one throws. Either way a
 * copy that doesn't match never gets the final name, and no `.part` is left behind.
 *
 * The `.part` is read back through the Windows file cache, so this catches damage on the way to the
 * drive (memory, cable, driver) but not a write the drive itself loses after accepting it.
 *
 * @returns the SHA-256 of the file now at `dest`.
 */
export async function copyFileVerified(source: string, dest: string): Promise<string> {
    const part = `${dest}.part`;
    try {
        for (let attempt = 1; ; attempt++) {
            await fs.promises.copyFile(source, part);
            const [original, copy] = await Promise.all([sha256OfFile(source), sha256OfFile(part)]);
            if (original === copy) {
                await fs.promises.rename(part, dest);
                return copy;
            }
            if (attempt === 2) throw new Error('the copy did not match the original twice');
        }
    } catch (e) {
        await fs.promises.unlink(part).catch(() => undefined);
        throw e;
    }
}

import fs from 'fs';
import { vi } from 'vitest';

/**
 * Test helper: `fs.promises.copyFile` flips the first byte of the next `times` copies whose destination
 * passes `filter`, so the copy keeps its size but not its contents.
 */
export function corruptCopies(times: number, filter: (dest: string) => boolean = () => true) {
    const copyFile = fs.promises.copyFile.bind(fs.promises);
    let left = times;
    return vi.spyOn(fs.promises, 'copyFile').mockImplementation(async (from, to, mode) => {
        await copyFile(from, to, mode);
        if (left > 0 && filter(String(to))) {
            left--;
            const bytes = fs.readFileSync(to);
            bytes[0] ^= 0xff;
            fs.writeFileSync(to, bytes);
        }
    });
}

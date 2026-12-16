import path from 'path';

/**
 * Absolute, no `..` segment, and not a UNC path. Opening a UNC path (`\\host\share`) makes
 * Windows connect to that host over SMB. The gallery only uses drive-letter and `/mnt/<drive>`
 * paths (see pathWinWsl.ts), so renderer-supplied paths never need one.
 */
export function isSafeLocalPath(filePath: unknown): filePath is string {
    if (typeof filePath !== 'string' || !path.isAbsolute(filePath)) return false;
    if (/^[\\/]{2}/.test(filePath)) return false;
    return !filePath.split(/[\\/]/).includes('..');
}

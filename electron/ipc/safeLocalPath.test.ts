import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isSafeLocalPath } from './safeLocalPath';

describe('isSafeLocalPath', () => {
    it.each([
        ['a WSL mount path', '/mnt/d/Photos/2026/a.nef'],
        ['an absolute local path', path.resolve('Photos', 'a.nef')],
        ['a name that only contains dots', '/mnt/d/Photos/..hidden/a.nef'],
    ])('accepts %s', (_name, value) => {
        expect(isSafeLocalPath(value)).toBe(true);
    });

    it.each([
        ['a relative path', 'Photos/a.nef'],
        ['a parent traversal', '/mnt/d/Photos/../../etc'],
        ['a UNC path', '\\\\host\\share\\a.nef'],
        ['a forward-slash UNC path', '//host/share/a.nef'],
        ['an empty string', ''],
        ['a non-string', 42],
    ])('rejects %s', (_name, value) => {
        expect(isSafeLocalPath(value)).toBe(false);
    });
});

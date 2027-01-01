import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { loadAppConfig, normalizeAppConfig } from './config';

describe('loadAppConfig', () => {
    const database = {
        engine: 'postgres',
        postgres: { host: 'db.example', port: 6543, database: 'photos', user: 'gallery', password: 'base-secret' },
    };
    let tempDir: string;
    let configPath: string;
    let overridePath: string;

    beforeEach(() => {
        tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gallery-config-'));
        configPath = path.join(tempDir, 'config.json');
        overridePath = path.join(tempDir, 'environment.json');
        vi.spyOn(console, 'warn').mockImplementation(() => {});
        vi.spyOn(console, 'error').mockImplementation(() => {});
    });

    afterEach(() => {
        vi.restoreAllMocks();
        fs.rmSync(tempDir, { recursive: true, force: true });
    });

    it.each([
        ['empty', ''],
        ['cut off', '{"database": {"postgres": {"password": "override-secret"'],
        ['not JSON at all', 'override-secret'],
    ])('keeps config.json and warns when the override file is %s', (_case, content) => {
        fs.writeFileSync(configPath, JSON.stringify({ database, selection: { limit: 7 } }));
        fs.writeFileSync(overridePath, content);

        const config = loadAppConfig(configPath);

        expect(config.database).toMatchObject(database);
        expect(config.selection).toEqual({ limit: 7 });
        expect(console.warn).toHaveBeenCalledTimes(1);
        const warning = vi.mocked(console.warn).mock.calls[0].map(String).join(' ');
        expect(warning).toContain(overridePath);
        expect(warning).toContain('ignored');
        // The text of a JSON error can quote the file, which may hold a password.
        expect(warning).not.toContain('secret');
        expect(console.error).not.toHaveBeenCalled();
    });

    it('falls back to the defaults and logs an error when config.json is broken, also with a valid override', () => {
        fs.writeFileSync(configPath, '{"database": ');
        fs.writeFileSync(overridePath, JSON.stringify({ database }));

        expect(loadAppConfig(configPath)).toEqual(normalizeAppConfig({}));
        expect(console.error).toHaveBeenCalledTimes(1);
    });

    it('lets the override win over config.json and keeps the other keys', () => {
        fs.writeFileSync(configPath, JSON.stringify({ database, selection: { limit: 7, order: 'score' } }));
        fs.writeFileSync(overridePath, JSON.stringify({
            database: { postgres: { host: 'override.example' } },
            selection: { limit: 9 },
        }));

        const config = loadAppConfig(configPath);

        expect(config.database).toMatchObject({
            engine: 'postgres',
            postgres: { ...database.postgres, host: 'override.example' },
        });
        expect(config.selection).toEqual({ limit: 9, order: 'score' });
        expect(console.warn).not.toHaveBeenCalled();
        expect(console.error).not.toHaveBeenCalled();
    });
});

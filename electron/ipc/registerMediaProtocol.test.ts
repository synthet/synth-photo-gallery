import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Handler = (request: Request) => Promise<Response>;

const { protocol, netFetch, isLibraryFolder } = vi.hoisted(() => ({
    protocol: { registerSchemesAsPrivileged: vi.fn(), handle: vi.fn() },
    netFetch: vi.fn(),
    isLibraryFolder: vi.fn(),
}));
vi.mock('electron', () => ({ protocol, net: { fetch: netFetch } }));
vi.mock('electron-is-dev', () => ({ default: false }));
vi.mock('../db', () => ({ isLibraryFolder, findImageByFilePath: vi.fn(async () => null) }));

import { registerMediaProtocol, registerMediaScheme } from './registerMediaProtocol';

describe('media:// can be fetched by the page (Electron 40.9.3 and later)', () => {
    beforeEach(() => {
        vi.clearAllMocks();
        netFetch.mockImplementation(async () => new Response('jpeg', { headers: { 'Content-Type': 'image/jpeg' } }));
        vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    // Absolute on Windows and Linux alike, and outside every thumbnail folder.
    const requestPhoto = () => {
        registerMediaProtocol({ electronDirname: '/app/dist-electron', config: {} as never });
        const handler = protocol.handle.mock.calls[0][1] as Handler;
        return handler(new Request('media:///mnt/photos/a.jpg'));
    };

    it('registers the scheme with corsEnabled', () => {
        registerMediaScheme();
        expect(protocol.registerSchemesAsPrivileged).toHaveBeenCalledWith([
            { scheme: 'media', privileges: expect.objectContaining({ supportFetchAPI: true, corsEnabled: true }) },
        ]);
    });

    it('serves an image in a library folder with a CORS header and its own headers', async () => {
        isLibraryFolder.mockResolvedValue(true);
        const res = await requestPhoto();
        expect(res.status).toBe(200);
        expect(res.headers.get('Access-Control-Allow-Origin')).toBe('*');
        expect(res.headers.get('Content-Type')).toBe('image/jpeg');
        expect(await res.text()).toBe('jpeg');
    });

    it('still refuses an image outside the gallery folders', async () => {
        isLibraryFolder.mockResolvedValue(false);
        const res = await requestPhoto();
        expect(res.status).toBe(403);
        expect(netFetch).not.toHaveBeenCalled();
    });
});

import { afterEach, describe, expect, it, vi } from 'vitest';
vi.mock('./apiUrlResolver', () => ({ resolveBaseUrl: () => 'http://127.0.0.1:7860' }));
import { ApiService } from './apiService';
import type { UserEntryKind } from './metadataTypes';
import type { AppConfig } from './types';

const UPDATED = '2026-12-27T10:00:00.123456Z';

function service(status = 200, body: unknown = {}) {
    const fetch = vi.fn(async (_url: string, _init?: RequestInit) => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', fetch);
    return { fetch, api: new ApiService(() => ({} as AppConfig)) };
}

describe('custom metadata transport', () => {
    afterEach(() => vi.unstubAllGlobals());

    it('sends new text as an entry of the user', async () => {
        const { fetch, api } = service();
        await api.addUserMetadata(7, 'note', 'hello');
        const [url, init] = fetch.mock.calls[0];
        expect([init?.method, url]).toEqual(['PUT', 'http://127.0.0.1:7860/api/images/7/metadata']);
        expect(JSON.parse(String(init?.body))).toEqual({ kind: 'note', source: 'user', content: 'hello' });
    });

    it('sends the exact time that was read with an edit and a delete', async () => {
        const { fetch, api } = service();
        await api.updateMetadataEntry(3, 'x', UPDATED);
        await api.deleteMetadataEntry(3, UPDATED);
        expect(JSON.parse(String(fetch.mock.calls[0][1]?.body))).toEqual({ content: 'x', expected_updated_at: UPDATED });
        const url = new URL(fetch.mock.calls[1][0]);
        expect([fetch.mock.calls[1][1]?.method, url.pathname]).toEqual(['DELETE', '/api/metadata/3']);
        expect(url.searchParams.get('expected_updated_at')).toBe(UPDATED);
    });

    it('names the status of a conflict, which the panel reads', async () => {
        const { api } = service(409, { detail: 'changed' });
        await expect(api.updateMetadataEntry(3, 'x', UPDATED)).rejects.toThrow('returned HTTP 409: {"detail":"changed"}');
    });

    it('refuses other ids and kinds before a request', () => {
        const { fetch, api } = service();
        expect(() => api.listImageMetadata('1/../2' as unknown as number)).toThrow('imageId');
        expect(() => api.deleteMetadataEntry(0, UPDATED)).toThrow('entryId');
        expect(() => api.addUserMetadata(1, 'exif' as UserEntryKind, 'x')).toThrow('kind');
        expect(fetch).not.toHaveBeenCalled();
    });
});

/**
 * Runtime bridge between the React UI and the host environment.
 *
 * - Electron mode  → delegates every call to `window.electron` (IPC via preload).
 * - Browser mode   → implements the same interface using HTTP fetch to the
 *                    Express server at /gallery-api/*.
 *
 * All source files that previously called `window.electron.xxx()` should
 * `import { bridge } from '../bridge'` and call `bridge.xxx()` instead.
 */

import type { FileImageMetadataResult, SyncPreviewResult, SyncRunResult } from '../electron/types';



// ── Helpers ───────────────────────────────────────────────────────────────────

const BASE = '/gallery-api';

/** In-flight text search abort (browser mode only). */
let browserTextSearchAbort: AbortController | null = null;

async function get<T>(
    path: string,
    params?: Record<string, unknown>,
    init?: { signal?: AbortSignal; rawJson?: boolean },
): Promise<T> {
    const url = new URL(BASE + path, window.location.origin);
    if (params) {
        for (const [k, v] of Object.entries(params)) {
            if (v === undefined || v === null) continue;
            if (Array.isArray(v)) {
                v.forEach((item) => url.searchParams.append(k, String(item)));
            } else {
                url.searchParams.set(k, String(v));
            }
        }
    }
    const res = await fetch(url.toString(), { signal: init?.signal });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`GET ${path} failed (${res.status}): ${text}`);
    }
    const body = await res.json() as { ok?: boolean; data?: T } | T;
    if (init?.rawJson) {
        return body as T;
    }
    if (body !== null && typeof body === 'object' && 'ok' in body && 'data' in body) {
        const envelope = body as { ok: boolean; data?: T; error?: string };
        if (!envelope.ok) throw new Error(envelope.error ?? 'Request failed');
        return envelope.data as T;
    }
    return body as T;
}

async function post<T>(path: string, body?: unknown): Promise<T> {
    const res = await fetch(BASE + path, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`POST ${path} failed (${res.status}): ${text}`);
    }
    const data = await res.json() as { ok?: boolean; data?: T; error?: string } | T;
    if (data !== null && typeof data === 'object' && 'ok' in data && 'data' in data) {
        const envelope = data as { ok: boolean; data?: T; error?: string };
        if (!envelope.ok) throw new Error(envelope.error ?? 'Request failed');
        return envelope.data as T;
    }
    return data as T;
}

async function send<T>(method: 'PUT' | 'PATCH', path: string, body: unknown): Promise<T> {
    const res = await fetch(BASE + path, {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
    });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`${method} ${path} failed (${res.status}): ${text}`);
    }
    return await res.json() as T;
}

async function del<T>(path: string): Promise<T> {
    const res = await fetch(BASE + path, { method: 'DELETE' });
    if (!res.ok) {
        const text = await res.text().catch(() => '');
        throw new Error(`DELETE ${path} failed (${res.status}): ${text}`);
    }
    const data = await res.json() as { ok?: boolean; data?: T; error?: string } | T;
    if (data !== null && typeof data === 'object' && 'ok' in data && 'data' in data) {
        const envelope = data as { ok: boolean; data?: T; error?: string };
        if (!envelope.ok) throw new Error(envelope.error ?? 'Request failed');
        return envelope.data as T;
    }
    return data as T;
}

function noop() { return () => { /* no-op cleanup */ }; }

// Browser sessions share overlay preferences across the grid and viewer too.
function browserOverlayPreference(initial = false) {
    let show = initial;
    const listeners = new Set<(value: boolean) => void>();
    return {
        get: () => Promise.resolve(show),
        set: (value: boolean) => {
            show = value;
            listeners.forEach(listener => listener(value));
            return Promise.resolve(true);
        },
        subscribe: (listener: (value: boolean) => void) => {
            listeners.add(listener);
            return () => { listeners.delete(listener); };
        },
    };
}

const browserBoundingBox = browserOverlayPreference();
const browserEyes = browserOverlayPreference();
// Matches the Electron default (electron/viewPrefsStore.ts): the AF reticle starts on.
const browserFocusPoint = browserOverlayPreference(true);

const emptyFileImageMetadata = (): FileImageMetadataResult => ({
    tags: {},
    detail: {
        rating: 0,
        label: null,
    },
});

// ── Folder mode (Electron): synchronous renderer flag + IPC stubs ─────────────

export type GalleryBridgeAppMode = 'db' | 'folder';

let galleryAppMode: GalleryBridgeAppMode = 'db';

/** Called from AppModeContext whenever gallery mode changes (including initial). */
export function setGalleryAppMode(mode: GalleryBridgeAppMode): void {
    galleryAppMode = mode;
}

function bridgeIsElectronHost(): boolean {
    return typeof window !== 'undefined' && !!window.electron;
}

function shouldUseFolderModeStubs(): boolean {
    return bridgeIsElectronHost() && galleryAppMode === 'folder';
}

const FOLDER_API_STUB: Window['electron']['api'] = {
    healthCheck: async () => ({
        status: 'unavailable',
        scoring_available: false,
        tagging_available: false,
        clustering_available: false,
    }),
    isAvailable: async () => false,
    getStatus: async () => ({
        is_running: false,
        status_message: 'folder mode',
        progress: { current: 0, total: 0 },
        log: '',
    }),
    getStats: async () => ({
        total_images: 0,
        by_rating: {},
        by_label: {},
        score_distribution: {},
        average_scores: {},
        total_folders: 0,
        total_stacks: 0,
        jobs_by_status: {},
        images_today: 0,
        error: 'folder mode',
    }),
    getCullingAnalytics: async () => ({ scope: 'library', error: 'folder mode' }),
    getStackAnalytics: async () => ({ scope: 'stack', error: 'folder mode' }),
    listImageMetadata: () => Promise.reject(new Error('Not available in folder mode')),
    getMetadataEntry: () => Promise.reject(new Error('Not available in folder mode')),
    addUserMetadata: () => Promise.reject(new Error('Not available in folder mode')),
    updateMetadataEntry: () => Promise.reject(new Error('Not available in folder mode')),
    deleteMetadataEntry: () => Promise.reject(new Error('Not available in folder mode')),
    startScoring: async () => ({ success: false, message: 'folder mode' }),
    stopScoring: async () => ({ success: false, message: 'folder mode' }),
    getScoringStatus: async () => ({
        is_running: false,
        status_message: '',
        progress: { current: 0, total: 0 },
        log: '',
    }),
    scoreSingleImage: async () => ({ success: false, message: 'folder mode' }),
    fixImageMetadata: async () => ({ success: false, message: 'folder mode' }),
    startTagging: async () => ({ success: false, message: 'folder mode' }),
    stopTagging: async () => ({ success: false, message: 'folder mode' }),
    getTaggingStatus: async () => ({
        is_running: false,
        status_message: '',
        progress: { current: 0, total: 0 },
        log: '',
    }),
    tagSingleImage: async () => ({ success: false, message: 'folder mode' }),
    propagateTags: async () => ({ success: false, message: 'folder mode' }),
    startClustering: async () => ({ success: false, message: 'folder mode' }),
    stopClustering: async () => ({ success: false, message: 'folder mode' }),
    getClusteringStatus: async () => ({
        is_running: false,
        status_message: '',
        progress: { current: 0, total: 0 },
        log: '',
    }),
    submitPipeline: async () => ({ success: false, message: 'folder mode' }),
    skipPipelinePhase: async () => ({ success: false, message: 'folder mode' }),
    retryPipelinePhase: async () => ({ success: false, message: 'folder mode' }),
    getRecentJobs: async () => [],
    getJobDetail: async () => ({ job_id: 0, job_type: 'unknown', status: 'unavailable' }),
    getAllStatus: async () => ({
        scoring: {
            is_running: false,
            status_message: '',
            progress: { current: 0, total: 0 },
            log: '',
            available: false,
        },
        tagging: {
            is_running: false,
            status_message: '',
            progress: { current: 0, total: 0 },
            log: '',
            available: false,
        },
    }),
    getJobsQueue: async () => ({ queue_depth: 0, jobs: [] }),
    cancelJob: async () => ({ success: false, message: 'folder mode' }),
    getScopeTree: async () => ({ folders: [] }),
    getScoringSortOptions: async () => [
        { value: 'score_general', label: 'General', group: 'composite' as const },
        { value: 'capture_date', label: 'Capture date', group: 'meta' as const },
    ],
};

// ── HTTP Bridge (browser mode) ────────────────────────────────────────────────

/** Browser mode: the Express server proxies `/gallery-api/backend/*`, so health goes through it. */
async function checkBrowserBackendConnection(): Promise<import('../electron/backendConnection').BackendConnectionState> {
    let url: string | null = null;
    try {
        url = (await get<{ url: string }>('/api-config')).url;
        await get('/backend/health');
        return { status: 'connected', url, lastCheckedAt: new Date().toISOString(), error: null };
    } catch (e) {
        return { status: 'disconnected', url, lastCheckedAt: new Date().toISOString(), error: e instanceof Error ? e.message : String(e) };
    }
}

function createHttpBridge(): Window['electron'] {
    return {
        ping: () => get('/ping'),

        checkDbConnection: () => get('/db/check-connection'),

        getImageCount: (options?) => get('/db/image-count', options as Record<string, unknown> | undefined),

        getImages: (options?) => get('/db/images', options as Record<string, unknown> | undefined),

        getImageDetails: (id) => get(`/db/image/${id}`),

        getImagePhaseStatuses: (id) => get(`/db/image/${id}/phase-statuses`),

        getImageEvidence: (imageId) =>
            get<import('./types/imageEvidence').ImageEvidencePayload>(
                `/backend/images/${imageId}/evidence`,
                undefined,
                { rawJson: true },
            ),

        getDiagnosticManifest: (imageId) => get(`/backend/images/${imageId}/evidence`, { schema_version: 2 }, { rawJson: true }),
        requestDiagnostics: (imageId, layers, refresh = false) => post(`/backend/images/${imageId}/evidence/requests`, { layers, refresh }),
        cancelDiagnostics: async (imageId, requestId) => {
            const result = await fetch(`${BASE}/backend/images/${imageId}/evidence/requests/${encodeURIComponent(requestId)}`, { method: 'DELETE' });
            if (!result.ok) throw new Error('Could not cancel diagnostics');
        },
        getDiagnosticArtifact: async (imageId, artifactId) => `${BASE}/backend/images/${imageId}/evidence/artifacts/${encodeURIComponent(artifactId)}`,
        exportEvidencePack: () =>
            Promise.reject(new Error('Export evidence pack requires the Electron app')),

        updateImageDetails: (id, updates) => post(`/db/image/${id}`, updates),

        deleteImage: (id) => del(`/db/image/${id}`),

        deleteFolder: (id) => del(`/db/folder/${id}`),

        getDatesWithShots: (options?) => get('/db/dates-with-shots', options as Record<string, unknown> | undefined),

        getFolders: () => get('/db/folders'),

        getKeywords: () => get('/db/keywords'),

        getKeywordCloud: (options) => get('/db/keyword-cloud', options as Record<string, unknown>),

        findNearDuplicates: (options?) => post('/db/near-duplicates', options ?? {}),

        searchSimilarImages: (options) => post('/db/similar', options),

        findOutliers: (options) => post('/db/outliers', options),

        searchByText: async (options: import('../electron/apiTypes').TextSearchParams) => {
            browserTextSearchAbort?.abort();
            browserTextSearchAbort = new AbortController();
            const signal = browserTextSearchAbort.signal;
            try {
                return await get<import('../electron/apiTypes').TextSearchResponse>(
                    '/backend/similarity/text-search',
                    {
                        query: options.query,
                        limit: options.limit,
                        folder_path: options.folder_ids?.length ? undefined : options.folder_path,
                        folder_ids: options.folder_ids,
                        min_similarity: options.min_similarity,
                        min_rating: options.min_rating,
                        color_label: options.color_label,
                        keyword: options.keyword,
                        captured_date: options.captured_date,
                        sort_by: options.sort_by,
                        order: options.order,
                    },
                    { signal, rawJson: true },
                );
            } finally {
                if (browserTextSearchAbort?.signal === signal) {
                    browserTextSearchAbort = null;
                }
            }
        },

        cancelTextSearch: async () => {
            browserTextSearchAbort?.abort();
            browserTextSearchAbort = null;
        },

        getSearchExampleQueries: (options?: { limit?: number; folder_path?: string }) =>
            get<import('../electron/apiTypes').ExampleQueriesResponse>(
                '/backend/similarity/example-queries',
                {
                    limit: options?.limit,
                    folder_path: options?.folder_path,
                },
                { rawJson: true },
            ),

        getStacks: (options?) => get('/db/stacks', options as Record<string, unknown> | undefined),

        getImagesByStack: (stackId, options?) =>
            get(`/db/stacks/${stackId ?? 'null'}/images`, options as Record<string, unknown> | undefined),

        getImagesByStackUngrouped: (stackId, options?) =>
            get(`/db/stacks/${stackId}/ungrouped-images`, options as Record<string, unknown> | undefined),

        getSubstacksForStack: (stackId, options?) =>
            get(`/db/stacks/${stackId}/substacks`, options as Record<string, unknown> | undefined),

        getImagesBySubStack: (subStackId, options?) =>
            get(`/db/substacks/${subStackId}/images`, options as Record<string, unknown> | undefined),

        getStackCount: (options?) => get('/db/stack-count', options as Record<string, unknown> | undefined),

        getStackCacheCount: () => get('/db/stack-cache-count'),

        getStackCacheStatus: () => get('/db/stack-cache-status'),

        rebuildStackCache: (context) => post('/db/rebuild-stack-cache', context ?? {}),

        log: (level, message, data?) => {
            const args = data !== undefined ? [message, data] : [message];
            if (level === 'error') console.error(...args);
            else if (level === 'warn') console.warn(...args);
            else console.log(...args);
            return Promise.resolve(true);
        },

        // Not supported in browser mode — RAW preview extraction requires Electron native modules.
         
        extractNefPreview: (_filePath: string) =>
            Promise.resolve({ success: false, fallback: true, error: 'Not available in browser mode' }),

        getApiPort: async () => {
            const cfg = await get<{ url: string }>('/api-config');
            const match = cfg.url.match(/:(\d+)(?:\/|$)/);
            return match ? parseInt(match[1], 10) : 7860;
        },

        getApiConfig: () => get('/api-config'),

        getConfig: () => get('/config'),

        saveConfig: (updates) => post('/config', updates),

        // Not supported in browser mode — export context is Electron menu-driven.
         
        setCurrentExportImageContext: (_context: Parameters<Window['electron']['setCurrentExportImageContext']>[0]) => Promise.resolve(true),

        exportExif: (_filePath?: string) =>
            Promise.resolve({ success: false, error: 'Export EXIF is only available in the Electron desktop app' }),

         
        setSelectionPath: (_filePath: Parameters<Window['electron']['setSelectionPath']>[0]) => Promise.resolve(true),

         
        revealInExplorer: (_filePath: string) => Promise.resolve(false),

        // Not supported in browser mode — EXIF extraction requires Electron native modules.
         
        readExif: (_filePath: string) => Promise.resolve({}),

        readImageMetadata: (_filePath: string) => Promise.resolve(emptyFileImageMetadata()),

        // Empty string: folder mode is Electron-only; FsGallery shows a clear message instead of rejecting.
        getLightModeRoot: () => Promise.resolve(''),

        readFsDir: () =>
            Promise.reject(new Error('Filesystem gallery is only available in the Electron app')),

        setGalleryMode: (mode: 'db' | 'folder') =>
            mode === 'folder'
                ? Promise.reject(new Error('Folder mode requires the Electron app'))
                : Promise.resolve('db'),

        getGalleryMode: () => Promise.resolve('db'),
        
        openExternalUrl: (url) => {
            window.open(url, '_blank');
            return Promise.resolve();
        },

        onAppModeChanged: noop,

        // Not supported in browser mode — the bounding box toggle lives in the Electron View menu.
         
        setSingleImageViewOpen: (_open: boolean) => Promise.resolve(true),

        getShowBoundingBox: browserBoundingBox.get,
        setShowBoundingBox: browserBoundingBox.set,

        onShowBoundingBoxChanged: browserBoundingBox.subscribe,

        // Eye keypoints overlay (View > Eyes in the desktop app; viewer button or key 3 here).
        getShowEyes: browserEyes.get,
        setShowEyes: browserEyes.set,

        onShowEyesChanged: browserEyes.subscribe,

        // Focus point reticle overlay (View > Focus Point).
        getShowFocusPoint: browserFocusPoint.get,
        setShowFocusPoint: browserFocusPoint.set,
        onFindSimilarImages: noop,

        onShowFocusPointChanged: browserFocusPoint.subscribe,

        getEyeKeypoints: (ids: number[]) =>
            ids.length === 0 ? Promise.resolve({}) : get('/db/eye-keypoints', { ids: ids.join(',') }),
        getHeadGeometry: (imageId: number) => get(`/db/image/${imageId}/head-geometry`),

        selectDirectory: () => Promise.resolve(null),

        // Desktop only: the manifest is read by the Electron main process.
        loadRepresentativePreview: () => Promise.resolve({
            preview: { status: 'fallback', reason: 'unreadable', detail: 'representative preview needs the desktop app' },
            images: [],
        }),
        loadKeepOneReview: () => Promise.resolve({
            status: 'fallback', reason: 'unreadable', detail: 'keep-one review needs the desktop app',
        }),

        getDiagnostics: async () => {
            const apiCfg = await get<{ url: string }>('/api-config');
            let apiConnected = false;
            try {
                await get('/backend/health');
                apiConnected = true;
            } catch { /* unreachable backend */ }
            return {
                os: { platform: 'browser', release: '', arch: '', uptime: 0 },
                versions: { electron: 'N/A (browser)', node: 'N/A', chrome: navigator.userAgent, v8: 'N/A' },
                database: { engine: 'postgres', connected: true, host: window.location.hostname, database: 'via server' },
                api: { url: apiCfg.url, connected: apiConnected },
                memory: null,
            };
        },

        getProcessMemoryInfo: () => Promise.resolve(null),

        // Event listeners are Electron menu/dialog-driven; no-ops in browser mode.
        onOpenSettings: noop,
        onOpenDiagnostics: noop,
        onOpenSearch: noop,
        onOpenKeywords: noop,
        onOpenKeepOneReview: noop,
        onImportFolderSelected: noop,
        onImportProgress: noop,
        onShowNotification: noop,
        onSyncSourceSelected: noop,
        onSyncProgress: noop,

        importRun: (folderPath) => post('/import/run', { folderPath }),
        // Browser mode imports on the server in one request; there is nothing to cancel from here.
        importCancel: () => Promise.resolve(false),

        // Export picks a local folder, which only the desktop app can do.
        exportOriginals: () => Promise.reject(new Error('Export originals needs the desktop app')),
        exportOriginalsCancel: () => Promise.resolve(false),
        onExportOriginalsProgress: noop,

        syncPreview: (sourcePath) => get<SyncPreviewResult>('/sync/preview', { sourcePath }),
        syncRun: (sourcePath, pickedCandidates) => post<SyncRunResult>('/sync/run', { sourcePath, pickedCandidates }),
        // Browser mode syncs on the server in one request; there is nothing to cancel from here.
        syncCancel: () => Promise.resolve(false),

        backupCheckTarget: () => Promise.resolve(null),
        backupPreview: () =>
            Promise.resolve({
                minScore: 0.5,
                candidateCount: 0,
                plannedCount: 0,
                plannedComputed: false,
                manifestCount: 0,
                pruneStaleFiles: false,
                pruneDroppedForSpace: false,
                wouldDeleteFiles: 0,
                wouldDeleteDroppedForSpace: 0,
                prebuildProtectedCount: 0,
                requiresConfirm: false,
                manifestPrunedCount: 0,
                roughFillRatio: 1,
                effectiveMaxPerCluster: 2,
                wouldRotateOut: 0,
                driveOrdinal: 1,
                fleetSize: 1,
                mirrorCount: 0,
                shardCount: 0,
                offshardCount: 0,
            }),
        backupVerifyTarget: () => Promise.resolve(null),
        backupSetFleetIdentity: () => Promise.reject(new Error('Not available in browser mode')),
        backupRun: () =>
            Promise.resolve({
                copied: 0,
                skipped: 0,
                deduplicated: 0,
                errors: ['Not available in browser mode'],
                staleRemoved: 0,
                manifestPruned: 0,
                prebuildProtected: 0,
                droppedForSpace: 0,
                warnings: undefined,
                reconcileDroppedMissing: 0,
                reconcileAdopted: 0,
                rotatedOut: 0,
            }),
        onBackupTargetSelected: noop,
        onBackupProgress: noop,

        api: {
            healthCheck: () => get('/backend/health'),
            isAvailable: async () => { try { await get('/backend/health'); return true; } catch { return false; } },
            getConnectionStatus: () => checkBrowserBackendConnection(),
            reconnect: () => checkBrowserBackendConnection(),
            getStatus: () => get('/backend/status'),
            getStats: () => get('/backend/stats'),
            getScoringSortOptions: () => get<import('../electron/scoringSortOptions').SortOption[]>('/scoring/sort-options'),
            getCullingAnalytics: (params?: { folderPath?: string; folderId?: number; perStackLimit?: number }) =>
                get<Record<string, unknown>>('/backend/analytics/culling', {
                    folder_path: params?.folderPath,
                    folder_id: params?.folderId,
                    per_stack_limit: params?.perStackLimit,
                }),
            getStackAnalytics: (stackId: number) =>
                get<Record<string, unknown>>(`/backend/analytics/stacks/${stackId}`),

            listImageMetadata: (imageId) => get(`/backend/images/${imageId}/metadata`),
            getMetadataEntry: (entryId) => get(`/backend/metadata/${entryId}`, undefined, { rawJson: true }),
            addUserMetadata: (imageId, kind, content) =>
                send('PUT', `/backend/images/${imageId}/metadata`, { kind, source: 'user', content }),
            updateMetadataEntry: (entryId, content, updatedAt) =>
                send('PATCH', `/backend/metadata/${entryId}`, { content, expected_updated_at: updatedAt }),
            deleteMetadataEntry: (entryId, updatedAt) =>
                del(`/backend/metadata/${entryId}?expected_updated_at=${encodeURIComponent(updatedAt)}`),

            startScoring: (opts) => post('/backend/scoring/start', opts),
            stopScoring: () => post('/backend/scoring/stop'),
            getScoringStatus: () => get('/backend/scoring/status'),
            scoreSingleImage: (filePath) => post('/backend/scoring/single', { file_path: filePath }),
            fixImageMetadata: (filePath) => post('/backend/scoring/fix-image', { file_path: filePath }),

            startTagging: (opts) => post('/backend/tagging/start', opts),
            stopTagging: () => post('/backend/tagging/stop'),
            getTaggingStatus: () => get('/backend/tagging/status'),
            tagSingleImage: (opts) => post('/backend/tagging/single', opts),
            propagateTags: (opts) => post('/backend/tagging/propagate', opts),

            startClustering: (opts) => post('/backend/clustering/start', opts),
            stopClustering: () => post('/backend/clustering/stop'),
            getClusteringStatus: () => get('/backend/clustering/status'),

            submitPipeline: (opts) => post('/backend/pipeline/submit', opts),
            skipPipelinePhase: (opts) => post('/backend/pipeline/phase/skip', opts),
            retryPipelinePhase: (opts) => post('/backend/pipeline/phase/retry', opts),

            getRecentJobs: () => get('/backend/jobs/recent'),
            getJobDetail: (jobId) => get(`/backend/jobs/${jobId}`),
            getAllStatus: () => get('/backend/status'),
            getJobsQueue: (limit?) =>
                get('/backend/jobs/queue', limit !== undefined ? { limit } : undefined),
            cancelJob: (jobId) => post(`/backend/jobs/${jobId}/cancel`),

            getScopeTree: () => get('/backend/scope/tree', { include_phase_status: false }),
        },
    };
}

// ── Export ────────────────────────────────────────────────────────────────────

const _httpBridge = createHttpBridge();

/**
 * The bridge object. In Electron it is a pass-through to `window.electron`;
 * in a plain browser it uses HTTP fetch to the Express server.
 *
 * Implemented as a Proxy so that `window.electron` is checked at call time,
 * not at module-load time. This allows tests to inject `window.electron`
 * after the module is imported (via beforeEach) and have it picked up correctly.
 */
const FOLDER_TOP_STUBS: Partial<Record<keyof Window['electron'], (...args: unknown[]) => unknown>> = {
    checkDbConnection: () => Promise.resolve(false),
    getImageCount: () => Promise.resolve(0),
    getImages: () => Promise.resolve([]),
    getFolders: () => Promise.resolve([]),
    getKeywords: () => Promise.resolve([]),
    getKeywordCloud: () => Promise.resolve([]),
    getStacks: () => Promise.resolve([]),
    getStackCount: () => Promise.resolve(0),
    getStackCacheCount: () => Promise.resolve(0),
    getStackCacheStatus: () => Promise.resolve({ cached: 0, expected: 0, stale: false }),
    getImagesByStack: () => Promise.resolve([]),
    getImagesByStackUngrouped: () => Promise.resolve([]),
    getSubstacksForStack: () => Promise.resolve([]),
    getImagesBySubStack: () => Promise.resolve([]),
    getImageDetails: () => Promise.resolve(null),
    getImagePhaseStatuses: () => Promise.resolve([]),
    getEyeKeypoints: () => Promise.resolve({}),
    getHeadGeometry: () => Promise.resolve({ geometry: null, reason: 'folder mode' }),
    getImageEvidence: () => Promise.resolve(null),
    exportEvidencePack: () => Promise.reject(new Error('folder mode')),
    updateImageDetails: () => Promise.resolve(false),
    deleteImage: () => Promise.resolve(false),
    deleteFolder: () => Promise.resolve(false),
    findNearDuplicates: () =>
        Promise.resolve({ success: false, data: { duplicates: [] }, message: 'folder mode' }),
    searchByText: () =>
        Promise.reject(new Error('Text search is not available in folder mode')),
    cancelTextSearch: () => Promise.resolve(),
    getSearchExampleQueries: () => Promise.resolve({ queries: [], source: 'folder mode' }),
    searchSimilarImages: () =>
        Promise.resolve({
            query_image_id: 0,
            results: [],
            count: 0,
            error: 'folder mode',
        }),
    findOutliers: () =>
        Promise.resolve({
            outliers: [],
            stats: {},
            skipped: [],
        }),
    rebuildStackCache: () => Promise.resolve({ success: false, count: 0 }),
    importRun: () => Promise.resolve({ added: 0, skipped: 0, errors: [], processing: { method: 'none' as const } }),
    importCancel: () => Promise.resolve(false),
    syncPreview: () =>
        Promise.resolve({
            thresholdDate: null,
            destinationRoot: '',
            scanned: 0,
            skipped: 0,
            wouldCopy: 0,
            importOnly: 0,
            newFolders: [] as string[],
            errors: [],
            candidates: [],
        }),
    syncCancel: () => Promise.resolve(false),
    syncRun: () =>
        Promise.resolve({
            scanned: 0,
            copied: 0,
            imported: 0,
            skipped: 0,
            folders: 0,
            errors: [],
            thresholdDate: null,
            processing: [],
        }),
};

export const bridge: Window['electron'] = new Proxy({} as Window['electron'], {
    get(_target, prop: string | symbol) {
        const source: Window['electron'] =
            typeof window !== 'undefined' && window.electron
                ? window.electron
                : _httpBridge;
        
        const folderStubs = shouldUseFolderModeStubs();

        if (prop === 'api') {
            return new Proxy({} as Window['electron']['api'], {
                get(_t, apiProp: string | symbol) {
                    if (folderStubs) {
                        const stub = (FOLDER_API_STUB as Record<string | symbol, unknown>)[apiProp];
                        if (typeof stub === 'function') {
                            return (stub as (...a: unknown[]) => unknown).bind(FOLDER_API_STUB);
                        }
                        return stub;
                    }
                    const apiSource = source.api;
                    const apiValue = (apiSource as Record<string | symbol, unknown>)[apiProp];
                    return typeof apiValue === 'function'
                        ? (apiValue as (...a: unknown[]) => unknown).bind(apiSource)
                        : apiValue;
                },
            });
        }

        if (folderStubs) {
            const stubFn = FOLDER_TOP_STUBS[prop as keyof Window['electron']];
            if (typeof stubFn === 'function') {
                return stubFn.bind(null);
            }
        }

        const value = (source as Record<string | symbol, unknown>)[prop];
        return typeof value === 'function'
            ? (value as (...a: unknown[]) => unknown).bind(source)
            : value;
    },
});

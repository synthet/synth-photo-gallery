/**
 * Browser-mode Express server.
 * Exposes the same DB / config / API methods as the Electron IPC bridge,
 * accessible via HTTP under /gallery-api/*.  Also serves media files under /media/*.
 *
 * Usage:
 *   npx tsx server/index.ts           (dev)
 *   node dist-server/server/index.js  (prod)
 */

import express, { Request, Response, NextFunction } from 'express';
import path from 'path';
import fs from 'fs';
import { URL } from 'url';

/** When stdin is a closed pipe (nested npm/concurrently on Windows), Node can exit right after startup unless we resume it. */
function keepStdinFromEndingProcess(): void {
    try {
        if (process.stdin.isTTY === false) {
            process.stdin.resume();
        }
    } catch {
        /* ignore */
    }
}

import * as db from '../electron/db';
import { loadAppConfig, getConfigPath } from '../electron/config';
import { ApiService } from '../electron/apiService';
import { resolveSortOptions } from '../electron/scoringModels';
import { resolveBaseUrl } from '../electron/apiUrlResolver';

import { buildMediaPathCandidates } from './buildMediaPathCandidates';

// ── Config ────────────────────────────────────────────────────────────────────

/** Upper bound on ids per eye-keypoint request; the grid asks in chunks of 400 (useEyeKeypoints). */
const EYE_KEYPOINTS_MAX_IDS = 500;

const configPath = getConfigPath(path.resolve(__dirname, '../electron'));
const appConfig = loadAppConfig(configPath);
const apiService = new ApiService(() => appConfig);
const backendBaseUrl = resolveBaseUrl(appConfig);

// ── DB Startup ────────────────────────────────────────────────────────────────

type ServerDeps = {
    dbModule: typeof db;
    apiService: ApiService;
    configPath: string;
    appConfig: Record<string, unknown>;
    backendBaseUrl: string;
};

export function createServerApp(deps: ServerDeps) {
    const { dbModule, apiService, configPath, appConfig, backendBaseUrl } = deps;
    const galleryProjectRoot = path.resolve(__dirname, '..');
    const app = express();
    app.use(express.json({ limit: '10mb' }));

    // In production mode, serve the Vite build
    const distDir = path.resolve(__dirname, '../dist');
    if (fs.existsSync(distDir)) {
        app.use(express.static(distDir));
    }

    // ── Error Helpers ─────────────────────────────────────────────────────────

    function ok(res: Response, data: unknown) {
        res.json({ ok: true, data });
    }

    function fail(res: Response, err: unknown, status = 500) {
        const message = err instanceof Error ? err.message : String(err);
        console.error('[Server]', message);
        res.status(status).json({ ok: false, error: message });
    }

    function wrap(handler: (req: Request, res: Response) => Promise<void>) {
        return (req: Request, res: Response, next: NextFunction) => {
            handler(req, res).catch(next);
        };
    }

    // ── /gallery-api Routes ───────────────────────────────────────────────────

    const router = express.Router();

    // Ping
    router.get('/ping', (_req, res) => res.json('pong'));

    // DB: check connection
    router.get('/db/check-connection', wrap(async (_req, res) => {
        try {
            const result = await dbModule.checkConnection();
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: image count
    router.get('/db/image-count', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImageCount(parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: images
    router.get('/db/images', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImages(parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: eye keypoints for grid/viewer overlays (#292). ids repeated or comma-separated.
    router.get('/db/eye-keypoints', wrap(async (req, res) => {
        const raw = ([] as unknown[]).concat(req.query.ids ?? []);
        const ids = raw.flatMap((v) => String(v).split(','))
            .map((s) => Number(s.trim()))
            .filter((n) => Number.isInteger(n) && n > 0);
        if (ids.length > EYE_KEYPOINTS_MAX_IDS) {
            fail(res, new Error(`At most ${EYE_KEYPOINTS_MAX_IDS} ids per request`), 400);
            return;
        }
        if (ids.length === 0) {
            ok(res, {});
            return;
        }
        try {
            ok(res, await dbModule.getEyeKeypointsBatch(ids));
        } catch (e) { fail(res, e); }
    }));

    // DB: image details
    router.get('/db/image/:id', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImageDetails(parseInt(req.params.id, 10));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: head geometry for the viewer's local eyes/head diagnostic (#292)
    router.get('/db/image/:id/head-geometry', wrap(async (req, res) => {
        const id = Number(req.params.id);
        if (!Number.isInteger(id) || id <= 0) {
            fail(res, new Error('Invalid image id'), 400);
            return;
        }
        try {
            ok(res, await dbModule.getHeadGeometry(id));
        } catch (e) { fail(res, e); }
    }));

    // DB: image phase statuses (all 5 phases; missing rows default to not_started)
    router.get('/db/image/:id/phase-statuses', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImagePhaseStatuses(parseInt(req.params.id, 10));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: update image
    router.post('/db/image/:id', wrap(async (req, res) => {
        try {
            const result = await dbModule.updateImageDetails(parseInt(req.params.id, 10), req.body as Record<string, string | number | null>);
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: delete image
    router.delete('/db/image/:id', wrap(async (req, res) => {
        try {
            const result = await dbModule.deleteImage(parseInt(req.params.id, 10));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: delete folder
    router.delete('/db/folder/:id', wrap(async (req, res) => {
        try {
            const result = await dbModule.deleteFolder(parseInt(req.params.id, 10));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: folders
    router.get('/db/folders', wrap(async (_req, res) => {
        try {
            const result = await dbModule.getFolders();
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: keywords
    router.get('/db/keywords', wrap(async (_req, res) => {
        try {
            const result = await dbModule.getKeywords();
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    router.get('/db/keyword-cloud', wrap(async (req, res) => {
        try {
            const kind = req.query.kind === 'species' ? 'species' : 'general';
            const limit = req.query.limit !== undefined ? Number(req.query.limit) : undefined;
            const folderId = req.query.folderId !== undefined ? Number(req.query.folderId) : undefined;
            const result = await dbModule.getKeywordCloud({
                kind,
                limit: Number.isFinite(limit) ? limit : undefined,
                folderId: Number.isFinite(folderId) ? folderId : undefined,
            });
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    router.get('/scoring/sort-options', wrap(async (_req, res) => {
        try {
            const result = await resolveSortOptions(apiService, galleryProjectRoot);
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: dates with shots
    router.get('/db/dates-with-shots', wrap(async (req, res) => {
        try {
            const result = await dbModule.getDatesWithShots(parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: stacks
    router.get('/db/stacks', wrap(async (req, res) => {
        try {
            const result = await dbModule.getStacks(parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: images by stack
    router.get('/db/stacks/:stackId/images', wrap(async (req, res) => {
        try {
            const stackId = req.params.stackId === 'null' ? null : parseInt(req.params.stackId, 10);
            const result = await dbModule.getImagesByStack(stackId, parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: images by stack without a nested sub-stack assignment
    router.get('/db/stacks/:stackId/ungrouped-images', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImagesByStackUngrouped(
                parseInt(req.params.stackId, 10),
                parseQueryOptions(req.query)
            );
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: sub-stacks by root stack
    router.get('/db/stacks/:stackId/substacks', wrap(async (req, res) => {
        try {
            const result = await dbModule.getSubstacksForStack(
                parseInt(req.params.stackId, 10),
                parseQueryOptions(req.query)
            );
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: images by sub-stack
    router.get('/db/substacks/:subStackId/images', wrap(async (req, res) => {
        try {
            const result = await dbModule.getImagesBySubStack(
                parseInt(req.params.subStackId, 10),
                parseQueryOptions(req.query)
            );
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: stack count
    router.get('/db/stack-count', wrap(async (req, res) => {
        try {
            const result = await dbModule.getStackCount(parseQueryOptions(req.query));
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    router.get('/db/stack-cache-count', wrap(async (_req, res) => {
        try {
            const result = await dbModule.getStackCacheCount();
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    router.get('/db/stack-cache-status', wrap(async (_req, res) => {
        try {
            const result = await dbModule.getStackCacheStatus();
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // DB: rebuild stack cache
    router.post('/db/rebuild-stack-cache', wrap(async (req, res) => {
        try {
            const count = await dbModule.rebuildStackCache((req.body ?? {}) as { smartCover?: boolean });
            ok(res, { success: true, count });
        } catch (e) { fail(res, e); }
    }));

    // Config: get
    router.get('/config', (_req, res) => {
        res.json(appConfig);
    });

    // Config: save (partial update, writes to disk)
    router.post('/config', wrap(async (req, res) => {
        try {
            const updates = req.body as Record<string, unknown>;
            const existing = fs.existsSync(configPath) ? JSON.parse(fs.readFileSync(configPath, 'utf8')) as Record<string, unknown> : {};
            const merged = deepMerge(existing, updates);
            fs.writeFileSync(configPath, JSON.stringify(merged, null, 2), 'utf8');
            res.json(loadAppConfig(configPath));
        } catch (e) { fail(res, e); }
    }));

    // Config: API config (for WebSocket / Python backend URL)
    router.get('/api-config', (_req, res) => {
        const api = appConfig.api as { browserUrl?: string } | undefined;
        const browserRaw = api?.browserUrl?.trim();
        const browserUrl = browserRaw ? browserRaw.replace(/\/$/, '') : undefined;
        res.json(browserUrl ? { url: backendBaseUrl, browserUrl } : { url: backendBaseUrl });
    });

    // Near duplicates (via Python backend)
    router.post('/db/near-duplicates', wrap(async (req, res) => {
        try {
            const result = await apiService.findDuplicates(req.body as Record<string, unknown>);
            res.json(result);
        } catch (e) { fail(res, e); }
    }));

    // Similar images (via Python backend)
    router.post('/db/similar', wrap(async (req, res) => {
        try {
            const { imageId, limit, folderId, folderPath, minSimilarity } = req.body as {
                imageId: number;
                limit?: number;
                folderId?: number;
                folderPath?: string;
                minSimilarity?: number;
            };
            const resolvedFolderPath = folderPath || (folderId ? await dbModule.getFolderPathById(folderId) : undefined) || undefined;
            const result = await apiService.searchSimilar({
                image_id: imageId,
                limit,
                folder_path: resolvedFolderPath,
                min_similarity: minSimilarity,
            });
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // Outliers (via Python backend)
    router.post('/db/outliers', wrap(async (req, res) => {
        try {
            const { folderPath, zThreshold, k, limit } = req.body as {
                folderPath: string;
                zThreshold?: number;
                k?: number;
                limit?: number;
            };
            if (!folderPath) { fail(res, 'folder_path is required', 400); return; }
            const result = await apiService.getOutliers({
                folder_path: folderPath,
                z_threshold: zThreshold,
                k,
                limit,
            });
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // Import: run (register folder with Python backend)
    router.post('/import/run', wrap(async (req, res) => {
        try {
            const { folderPath } = req.body as { folderPath: string };
            if (!folderPath) { fail(res, 'folderPath is required', 400); return; }
            const result = await apiService.importRegister({ folder_path: folderPath });
            ok(res, result);
        } catch (e) { fail(res, e); }
    }));

    // ── Backend proxy: /gallery-api/backend/* → Python /api/* ─────────────────

    router.all('/backend/*path', wrap(async (req, res) => {
        // Express 5 gives a wildcard as an array of decoded segments.
        const segments = (req.params as unknown as { path: string[] }).path;
        // new URL() would resolve a dot segment and leave /api; the backend may do so after an encoded slash.
        if (segments.some((segment) => segment.split(/[\\/]/).some((part) => part === '.' || part === '..'))) {
            fail(res, 'Invalid backend address: . and .. are not allowed', 400);
            return;
        }
        const targetUrl = new URL(`/api/${segments.map(encodeURIComponent).join('/')}`, backendBaseUrl);
        // As it came, so that a repeated parameter stays repeated.
        targetUrl.search = new URL(req.originalUrl, backendBaseUrl).search;

        const fetchOptions: RequestInit = {
            method: req.method,
            headers: { 'Content-Type': 'application/json' },
        };
        if (req.method !== 'GET' && req.method !== 'HEAD') {
            fetchOptions.body = JSON.stringify(req.body);
        }

        let upstream: globalThis.Response;
        try {
            upstream = await fetch(targetUrl.toString(), fetchOptions);
        } catch (e) {
            fail(res, `Backend unavailable: ${e instanceof Error ? e.message : String(e)}`, 502);
            return;
        }
        res.status(upstream.status);
        upstream.headers.forEach((value, name) => {
            if (!['transfer-encoding', 'connection', 'content-length', 'content-encoding'].includes(name.toLowerCase())) {
                res.setHeader(name, value);
            }
        });
        const body = Buffer.from(await upstream.arrayBuffer());
        res.send(body);
    }));

    app.use('/gallery-api', router);

    // ── Media File Endpoint ───────────────────────────────────────────────────

    app.get('/media/*filePath', (req, res) => {
        const rawPath = (req.params as Record<string, string>).filePath ?? '';
        const filePath = decodeURIComponent(rawPath);

        if (!filePath) {
            res.status(400).send('Missing file path');
            return;
        }

        const pathsCfg = (appConfig as { paths?: Record<string, unknown> }).paths;
        const candidates = buildMediaPathCandidates(filePath, galleryProjectRoot, pathsCfg);

        console.log(`[Media] Request: ${filePath} -> candidates:`, candidates);

        let normalized: string | undefined;
        for (const candidate of candidates) {
            const n = path.normalize(candidate);
            const isAbsolute = path.isAbsolute(n);
            const isWslPath = n.toLowerCase().startsWith('/mnt/') || n.toLowerCase().startsWith('\\mnt\\');
            const isWinDrivePath = /^[A-Za-z]:[\\/]/.test(n);
            
            if (!isAbsolute && !isWslPath && !isWinDrivePath) {
                console.log(`[Media]   Skip invalid: ${n}`);
                continue;
            }
            
            if (fs.existsSync(n)) {
                console.log(`[Media]   Found: ${n}`);
                normalized = n;
                break;
            } else {
                console.log(`[Media]   Not found: ${n}`);
            }
        }

        if (!normalized) {
            console.error(`[Media] 404: No candidates exist for ${filePath}`);
            res.status(404).send('File not found');
            return;
        }

        const ext = path.extname(normalized).toLowerCase();
        const mimeTypes: Record<string, string> = {
            '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg',
            '.png': 'image/png', '.gif': 'image/gif',
            '.webp': 'image/webp', '.bmp': 'image/bmp',
            '.tiff': 'image/tiff', '.tif': 'image/tiff',
            '.heic': 'image/heic', '.heif': 'image/heif',
            '.nef': 'image/x-nikon-nef', '.cr2': 'image/x-canon-cr2',
            '.arw': 'image/x-sony-arw', '.dng': 'image/x-adobe-dng',
        };
        const contentType = mimeTypes[ext] ?? 'application/octet-stream';
        res.setHeader('Content-Type', contentType);
        res.setHeader('Cache-Control', 'public, max-age=3600');
        fs.createReadStream(normalized).pipe(res);
    });

    if (fs.existsSync(distDir)) {
        app.get('/*path', (_req, res) => {
            res.sendFile(path.join(distDir, 'index.html'));
        });
    }

    app.use((err: Error, _req: Request, res: Response, _next: NextFunction) => {
        console.error('[Server] Unhandled error:', err);
        res.status(500).json({ ok: false, error: err.message });
    });

    return app;
}

async function startServer() {
    keepStdinFromEndingProcess();
    try {
        await db.connectDB();
        console.log('[Server] DB connected');
    } catch (e) {
        console.warn('[Server] DB connect failed (will retry on first request):', e);
    }

    const app = createServerApp({
        dbModule: db,
        apiService,
        configPath,
        appConfig,
        backendBaseUrl,
    });

    // ── Start ─────────────────────────────────────────────────────────────────

    const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3001;
    // Express 5 hands listen failures (e.g. EADDRINUSE) to this callback instead of throwing;
    // without the check the process logs "running", binds nothing, and exits 0.
    app.listen(PORT, (err?: Error) => {
        if (err) {
            console.error(
                `[Server] Cannot listen on port ${PORT}: ${err.message}. ` +
                'Another gallery server is probably still running (stop it, or set PORT).',
            );
            process.exit(1);
        }
        console.log(`[Server] Browser-mode server running on http://localhost:${PORT}`);
        console.log(`[Server] Python backend URL: ${backendBaseUrl}`);
    });
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function parseQueryOptions(query: Record<string, unknown>): Record<string, unknown> {
    const opts: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(query)) {
        if (v === undefined || v === '') continue;
        // Express stores repeated params as string[]
        if (Array.isArray(v)) {
            opts[k] = v.map((item) => {
                const n = Number(item);
                return isNaN(n) ? item : n;
            });
            continue;
        }
        const str = String(v);
        if (str === 'true') { opts[k] = true; continue; }
        if (str === 'false') { opts[k] = false; continue; }
        const num = Number(str);
        if (!isNaN(num) && str !== '') { opts[k] = num; continue; }
        opts[k] = str;
    }
    return opts;
}

function deepMerge(target: Record<string, unknown>, source: Record<string, unknown>): Record<string, unknown> {
    const out = { ...target };
    for (const [k, v] of Object.entries(source)) {
        if (v !== null && typeof v === 'object' && !Array.isArray(v) &&
            typeof out[k] === 'object' && out[k] !== null && !Array.isArray(out[k])) {
            out[k] = deepMerge(out[k] as Record<string, unknown>, v as Record<string, unknown>);
        } else {
            out[k] = v;
        }
    }
    return out;
}

if (process.env.VITEST !== '1') {
    startServer().catch((e) => {
        console.error('[Server] Fatal startup error:', e);
        process.exit(1);
    });
}

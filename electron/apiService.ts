/**
 * Centralized REST API client for the Python backend (FastAPI at :7860).
 * All HTTP calls to the backend go through this service.
 *
 * Runs in the Electron main process using `net.fetch()`, or in a plain Node.js
 * server using `globalThis.fetch` (Node 18+). The fetch implementation is
 * resolved lazily so this module can be imported in both contexts.
 */

import { resolveBaseUrl } from './apiUrlResolver';
import type {
    ApiResponse,
    HealthResponse,
    StatusResponse,
    AllRunnersStatus,
    ScoringStartRequest,
    SingleImageRequest,
    TaggingStartRequest,
    TaggingSingleRequest,
    TagPropagationRequest,
    ClusteringStartRequest,
    FindDuplicatesRequest,
    SimilarSearchParams,
    SimilarSearchResult,
    TextSearchParams,
    TextSearchResponse,
    ExampleQueriesParams,
    ExampleQueriesResponse,
    OutlierSearchParams,
    OutlierSearchResult,
    ImportRegisterRequest,
    ImportRegisterResponse,
    PipelineSubmitRequest,
    PipelinePhaseControlRequest,
    QueueResponse,
    PhaseDecisionResponse,
    JobInfo,
    DatabaseStats,
    CullingAnalyticsResponse,
    ScopeTreeResponse,
    ScoringModelsApiResponse,
} from './apiTypes';
import type { AppConfig } from './types';
import type { DiagnosticLayer, DiagnosticManifest } from './diagnosticTypes';
import { USER_ENTRY_KINDS, type MetadataEntry, type MetadataEntryList, type UserEntryKind } from './metadataTypes';

const DEFAULT_TIMEOUT = 10_000;   // 10s for quick operations
const LONG_TIMEOUT = 120_000;     // 2min for batch job starts
/** Agent cull list/detail reads — tolerate slow backend while CLI review runs elsewhere. */
const AGENT_CULL_READ_TIMEOUT = 30_000;

/**
 * Resolves the fetch implementation at runtime.
 * In Electron main process: uses `net.fetch` for proper session/proxy support.
 * In Node.js (Express server): falls back to `globalThis.fetch` (Node 18+).
 */
function resolveFetch(): (url: string, options?: RequestInit) => Promise<Response> {
    try {
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        const { net } = require('electron') as { net: { fetch: (url: string, options?: RequestInit) => Promise<Response> } };
        return net.fetch.bind(net);
    } catch {
        return globalThis.fetch.bind(globalThis) as (url: string, options?: RequestInit) => Promise<Response>;
    }
}

export class ApiService {
    private baseUrl: string | null = null;
    private configLoader: () => AppConfig;
    private transportErrorListeners = new Set<(message: string) => void>();

    constructor(configLoader: () => AppConfig) {
        this.configLoader = configLoader;
    }

    // ── URL Resolution ──────────────────────────────────────────────────────

    private resolveBaseUrl(): string {
        if (this.baseUrl) return this.baseUrl;
        this.baseUrl = resolveBaseUrl(this.configLoader());
        return this.baseUrl;
    }

    /** Returns the resolved base URL for the Python backend. */
    public getBaseUrl(): string {
        return this.resolveBaseUrl();
    }

    /** Force re-resolution on next call (e.g. after config change). */
    public resetBaseUrl(): void {
        this.baseUrl = null;
    }

    /**
     * Subscribes to failures where the backend did not answer at all
     * (connection refused, DNS, reset). Timeouts and HTTP error statuses are not
     * reported: the backend may just be slow, or it answered. Returns an unsubscribe function.
     */
    public onTransportError(listener: (message: string) => void): () => void {
        this.transportErrorListeners.add(listener);
        return () => { this.transportErrorListeners.delete(listener); };
    }

    private notifyTransportError(message: string): void {
        for (const listener of this.transportErrorListeners) {
            try {
                listener(message);
            } catch {
                /* listener errors must not mask the request error */
            }
        }
    }

    // ── Generic HTTP ────────────────────────────────────────────────────────

    private async request<T>(
        method: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE',
        apiPath: string,
        options?: {
            body?: unknown;
            params?: Record<string, string | number | boolean | undefined | Array<string | number>>;
            timeout?: number;
            externalSignal?: AbortSignal;
            responseType?: 'json' | 'image';
        },
    ): Promise<T> {
        const base = this.resolveBaseUrl();
        const url = new URL(apiPath, base);

        // Append query params for GET requests
        if (options?.params) {
            for (const [key, value] of Object.entries(options.params)) {
                if (value === undefined || value === null) continue;
                if (Array.isArray(value)) {
                    for (const item of value) {
                        url.searchParams.append(key, String(item));
                    }
                } else {
                    url.searchParams.append(key, String(value));
                }
            }
        }

        const controller = new AbortController();
        const timeoutMs = options?.timeout ?? DEFAULT_TIMEOUT;
        const timer = setTimeout(() => controller.abort(), timeoutMs);
        const onExternalAbort = () => controller.abort();
        options?.externalSignal?.addEventListener('abort', onExternalAbort);
        let gotResponse = false;

        try {
            const fetchOptions: RequestInit = {
                method,
                headers: { 'Content-Type': 'application/json' },
                signal: controller.signal,
            };

            if ((method === 'POST' || method === 'PUT' || method === 'PATCH') && options?.body !== undefined) {
                fetchOptions.body = JSON.stringify(options.body);
            }

            const response = await resolveFetch()(url.toString(), fetchOptions);
            gotResponse = true;

            if (!response.ok) {
                const errorText = await response.text().catch(() => '');
                throw new Error(
                    `API ${method} ${apiPath} returned HTTP ${response.status}${errorText ? `: ${errorText}` : ''}`,
                );
            }

            if (response.status === 204) return undefined as T;
            if (options?.responseType === 'image') {
                const mime = response.headers.get('content-type')?.split(';')[0];
                if (mime !== 'image/png' && mime !== 'image/jpeg') throw new Error('Diagnostic artifact must be a PNG or JPEG');
                const limit = 64 * 1024 * 1024;
                if (Number(response.headers.get('content-length')) > limit) throw new Error('Diagnostic artifact exceeds the size limit');
                const reader = response.body?.getReader();
                if (!reader) throw new Error('Diagnostic artifact has no body');
                const chunks: Uint8Array[] = [];
                let bytes = 0;
                try {
                    for (;;) {
                        const chunk = await reader.read();
                        if (chunk.done) break;
                        bytes += chunk.value.byteLength;
                        if (bytes > limit) { await reader.cancel(); throw new Error('Diagnostic artifact exceeds the size limit'); }
                        chunks.push(chunk.value);
                    }
                } finally { reader.releaseLock(); }
                const binary: string[] = [];
                for (const chunk of chunks) {
                    for (let offset = 0; offset < chunk.length; offset += 8192) {
                        binary.push(String.fromCharCode(...chunk.subarray(offset, offset + 8192)));
                    }
                }
                return `data:${mime};base64,${btoa(binary.join(''))}` as T;
            }
            return (await response.json()) as T;
        } catch (err: unknown) {
            if (err instanceof Error && err.name === 'AbortError') {
                if (options?.externalSignal?.aborted) {
                    throw err;
                }
                // A slow backend (e.g. busy GPU) is not a lost connection; the poll decides.
                throw new Error(`API ${method} ${apiPath} timed out after ${timeoutMs}ms`);
            }
            if (!gotResponse) this.notifyTransportError(err instanceof Error ? err.message : String(err));
            throw err;
        } finally {
            clearTimeout(timer);
            options?.externalSignal?.removeEventListener('abort', onExternalAbort);
        }
    }

    private get<T>(apiPath: string, params?: Record<string, string | number | boolean | undefined>, timeout?: number) {
        return this.request<T>('GET', apiPath, { params, timeout });
    }

    private post<T>(apiPath: string, body?: unknown, timeout?: number) {
        return this.request<T>('POST', apiPath, { body, timeout });
    }

    private patch<T>(apiPath: string, body?: unknown, timeout?: number) {
        return this.request<T>('PATCH', apiPath, { body, timeout });
    }

    // ── Health & Status ─────────────────────────────────────────────────────

    healthCheck(timeout?: number) {
        return this.get<HealthResponse>('/api/health', undefined, timeout);
    }

    getStatus() {
        return this.get<StatusResponse>('/api/status');
    }

    getSchema() {
        return this.get<unknown>('/api/schema');
    }

    /**
     * Quick connectivity test. Returns true if backend responds, false otherwise.
     */
    async isAvailable(): Promise<boolean> {
        try {
            await this.healthCheck();
            return true;
        } catch {
            return false;
        }
    }

    // ── Scoring ─────────────────────────────────────────────────────────────

    startScoring(opts: ScoringStartRequest) {
        return this.post<ApiResponse>('/api/scoring/start', opts, LONG_TIMEOUT);
    }

    stopScoring() {
        return this.post<ApiResponse>('/api/scoring/stop');
    }

    getScoringStatus() {
        return this.get<StatusResponse>('/api/scoring/status');
    }

    scoreSingleImage(filePath: string) {
        const body: SingleImageRequest = { file_path: filePath };
        return this.post<ApiResponse>('/api/scoring/single', body, LONG_TIMEOUT);
    }

    fixScoringDb() {
        return this.post<ApiResponse>('/api/scoring/fix-db', undefined, LONG_TIMEOUT);
    }

    fixImage(filePath: string) {
        return this.post<ApiResponse>('/api/scoring/fix-image', { file_path: filePath }, LONG_TIMEOUT);
    }

    // ── Tagging ─────────────────────────────────────────────────────────────

    startTagging(opts: TaggingStartRequest) {
        return this.post<ApiResponse>('/api/tagging/start', opts, LONG_TIMEOUT);
    }

    stopTagging() {
        return this.post<ApiResponse>('/api/tagging/stop');
    }

    getTaggingStatus() {
        return this.get<StatusResponse>('/api/tagging/status');
    }

    tagSingleImage(opts: TaggingSingleRequest) {
        return this.post<ApiResponse>('/api/tagging/single', opts, LONG_TIMEOUT);
    }

    propagateTags(opts: TagPropagationRequest) {
        return this.post<ApiResponse>('/api/tagging/propagate', opts, LONG_TIMEOUT);
    }

    // ── Clustering ──────────────────────────────────────────────────────────

    startClustering(opts: ClusteringStartRequest) {
        return this.post<ApiResponse>('/api/clustering/start', opts, LONG_TIMEOUT);
    }

    stopClustering() {
        return this.post<ApiResponse>('/api/clustering/stop');
    }

    getClusteringStatus() {
        return this.get<StatusResponse>('/api/clustering/status');
    }

    // ── Import ──────────────────────────────────────────────────────────────

    importRegister(opts: ImportRegisterRequest) {
        return this.post<ImportRegisterResponse>('/api/import/register', opts, LONG_TIMEOUT);
    }

    // ── Pipeline ────────────────────────────────────────────────────────────

    submitPipeline(opts: PipelineSubmitRequest) {
        return this.post<ApiResponse>('/api/pipeline/submit', opts, LONG_TIMEOUT);
    }

    skipPipelinePhase(opts: PipelinePhaseControlRequest) {
        return this.post<ApiResponse>('/api/pipeline/phase/skip', opts, LONG_TIMEOUT);
    }

    retryPipelinePhase(opts: PipelinePhaseControlRequest) {
        return this.post<ApiResponse>('/api/pipeline/phase/retry', opts, LONG_TIMEOUT);
    }

    getPhaseDecision(params: { image_id: number; phase_code: string; current_executor_version?: string; force_run?: boolean }) {
        return this.get<PhaseDecisionResponse>('/api/phases/decision', params);
    }

    // ── Duplicates & Similarity ─────────────────────────────────────────────

    findDuplicates(opts?: FindDuplicatesRequest) {
        return this.post<ApiResponse>('/api/similarity/duplicates', opts ?? {}, LONG_TIMEOUT);
    }

    searchSimilar(opts: SimilarSearchParams) {
        return this.get<SimilarSearchResult>(
            '/api/similarity/search',
            {
                image_id: opts.image_id,
                limit: opts.limit,
                folder_path: opts.folder_path,
                min_similarity: opts.min_similarity,
            },
            LONG_TIMEOUT,
        );
    }

    textSearch(opts: TextSearchParams, externalSignal?: AbortSignal) {
        return this.request<TextSearchResponse>('GET', '/api/similarity/text-search', {
            params: {
                query: opts.query,
                limit: opts.limit,
                folder_path: opts.folder_ids?.length ? undefined : opts.folder_path,
                folder_ids: opts.folder_ids,
                min_similarity: opts.min_similarity,
                min_rating: opts.min_rating,
                color_label: opts.color_label,
                keyword: opts.keyword,
                captured_date: opts.captured_date,
                sort_by: opts.sort_by,
                order: opts.order,
            },
            timeout: LONG_TIMEOUT,
            externalSignal,
        });
    }

    getSearchExampleQueries(opts?: ExampleQueriesParams) {
        return this.get<ExampleQueriesResponse>('/api/similarity/example-queries', {
            limit: opts?.limit,
            folder_path: opts?.folder_path,
        });
    }

    getOutliers(opts: OutlierSearchParams) {
        return this.get<OutlierSearchResult>(
            '/api/similarity/outliers',
            {
                folder_path: opts.folder_path,
                z_threshold: opts.z_threshold,
                k: opts.k,
                limit: opts.limit,
            },
            LONG_TIMEOUT,
        );
    }

    // ── Data (read-only) ────────────────────────────────────────────────────

    getImages(params?: Record<string, string | number | boolean | undefined>) {
        return this.get<unknown>('/api/images', params);
    }

    getImageById(id: number) {
        return this.get<unknown>(`/api/images/${id}`);
    }

    getFolders() {
        return this.get<unknown>('/api/folders');
    }

    rebuildFolders() {
        return this.post<ApiResponse>('/api/folders/rebuild', undefined, LONG_TIMEOUT);
    }

    getStacks() {
        return this.get<unknown>('/api/stacks');
    }

    getStackImages(stackId: number) {
        return this.get<unknown>(`/api/stacks/${stackId}/images`);
    }

    getStats() {
        return this.get<DatabaseStats>('/api/stats');
    }

    getScoringModels() {
        return this.get<ScoringModelsApiResponse>('/api/models');
    }

    getCullingAnalytics(params?: {
        folderPath?: string;
        folderId?: number;
        perStackLimit?: number;
        perStackOffset?: number;
    }) {
        return this.get<CullingAnalyticsResponse>('/api/analytics/culling', {
            folder_path: params?.folderPath,
            folder_id: params?.folderId,
            per_stack_limit: params?.perStackLimit,
            per_stack_offset: params?.perStackOffset,
        });
    }

    getStackAnalytics(stackId: number) {
        return this.get<CullingAnalyticsResponse>(`/api/analytics/stacks/${stackId}`);
    }

    getAgentCullGroups(params?: {
        stackId?: number;
        subStackId?: number;
        status?: string;
        limit?: number;
        offset?: number;
    }) {
        return this.get<{ groups: Record<string, unknown>[] }>('/api/culling/agent-review/groups', {
            stack_id: params?.stackId,
            sub_stack_id: params?.subStackId,
            status: params?.status,
            limit: params?.limit,
            offset: params?.offset,
        }, AGENT_CULL_READ_TIMEOUT);
    }

    getAgentCullGroup(groupId: number) {
        return this.get<Record<string, unknown>>(
            `/api/culling/agent-review/groups/${groupId}`,
            undefined,
            AGENT_CULL_READ_TIMEOUT,
        );
    }

    runAgentCullReview(body: {
        stackId: number;
        subStackId?: number | null;
        dryRun?: boolean;
        force?: boolean;
        agent?: string;
    }) {
        return this.post<Record<string, unknown>>('/api/culling/agent-review/run', {
            stack_id: body.stackId,
            sub_stack_id: body.subStackId ?? undefined,
            dry_run: body.dryRun,
            force: body.force ?? false,
            agent: body.agent,
        }, LONG_TIMEOUT);
    }

    applyAgentCullCandidates(groupId: number, body?: { recommendationIds?: number[]; actor?: string; note?: string }) {
        return this.post<Record<string, unknown>>(
            `/api/culling/agent-review/groups/${groupId}/apply-candidates`,
            {
                recommendation_ids: body?.recommendationIds,
                actor: body?.actor ?? 'operator',
                note: body?.note,
            },
        );
    }

    deleteApprovedAgentCullCandidates(groupId: number, body: { confirm: boolean; actor?: string }) {
        return this.post<Record<string, unknown>>(
            `/api/culling/agent-review/groups/${groupId}/delete-approved`,
            {
                confirm: body.confirm,
                actor: body.actor ?? 'operator',
            },
            LONG_TIMEOUT,
        );
    }

    approveAgentCullGroup(groupId: number, body?: { recommendationIds?: number[]; actor?: string; note?: string }) {
        return this.post<Record<string, unknown>>(
            `/api/culling/agent-review/groups/${groupId}/approve`,
            {
                recommendation_ids: body?.recommendationIds,
                actor: body?.actor ?? 'operator',
                note: body?.note,
            },
        );
    }

    rejectAgentCullGroup(groupId: number, body?: { recommendationIds?: number[]; actor?: string; note?: string }) {
        return this.post<Record<string, unknown>>(
            `/api/culling/agent-review/groups/${groupId}/reject`,
            {
                recommendation_ids: body?.recommendationIds,
                actor: body?.actor ?? 'operator',
                note: body?.note,
            },
        );
    }

    rollbackAgentCullRecommendation(recommendationId: number, body?: { actor?: string; note?: string }) {
        return this.post<Record<string, unknown>>(
            `/api/culling/agent-review/recommendations/${recommendationId}/rollback`,
            {
                actor: body?.actor ?? 'operator',
                note: body?.note,
            },
        );
    }

    updateImagePickStatus(imageId: number, pickStatus: -1 | 0 | 1) {
        return this.patch<Record<string, unknown>>(`/api/images/${imageId}`, {
            pick_status: pickStatus,
            write_sidecar: false,
        });
    }

    // ── Custom metadata ─────────────────────────────────────────────────────

    private static positiveId(value: number, name: string): number {
        if (!Number.isInteger(value) || value <= 0) throw new Error(`${name} must be a positive integer`);
        return value;
    }

    listImageMetadata(imageId: number) {
        return this.get<MetadataEntryList>(`/api/images/${ApiService.positiveId(imageId, 'imageId')}/metadata`);
    }

    getMetadataEntry(entryId: number) {
        return this.get<MetadataEntry>(`/api/metadata/${ApiService.positiveId(entryId, 'entryId')}`);
    }

    addUserMetadata(imageId: number, kind: UserEntryKind, content: string) {
        if (!USER_ENTRY_KINDS.includes(kind)) throw new Error('kind must be note or description');
        return this.request<MetadataEntry>('PUT', `/api/images/${ApiService.positiveId(imageId, 'imageId')}/metadata`, {
            body: { kind, source: 'user', content },
        });
    }

    /** `updatedAt` is the entry's last read `updated_at`; the backend answers 409 if it changed since. */
    updateMetadataEntry(entryId: number, content: string, updatedAt: string) {
        return this.patch<MetadataEntry>(`/api/metadata/${ApiService.positiveId(entryId, 'entryId')}`, {
            content,
            expected_updated_at: updatedAt,
        });
    }

    deleteMetadataEntry(entryId: number, updatedAt: string) {
        return this.request<Record<string, unknown>>('DELETE', `/api/metadata/${ApiService.positiveId(entryId, 'entryId')}`, {
            params: { expected_updated_at: updatedAt },
        });
    }

    /** Returns combined status for all runners (scoring + tagging). */
    getAllStatus() {
        return this.get<AllRunnersStatus>('/api/status');
    }

    // ── Jobs ────────────────────────────────────────────────────────────────

    getJobsQueue(limit?: number) {
        return this.get<QueueResponse>('/api/jobs/queue', limit !== undefined ? { limit } : undefined);
    }

    cancelJob(jobId: string | number) {
        return this.post<ApiResponse>(`/api/jobs/${jobId}/cancel`);
    }

    getRecentJobs() {
        return this.get<JobInfo[]>('/api/jobs/recent').then((jobs) =>
            jobs.map((j) => ({ ...j, job_id: j.job_id ?? j.id }))
        );
    }

    getJob(jobId: string | number) {
        return this.get<JobInfo>(`/api/jobs/${jobId}`).then((j) => ({
            ...j,
            job_id: j.job_id ?? j.id,
        }));
    }

    // ── Preview ─────────────────────────────────────────────────────────────

    getRawPreview(filePath: string) {
        return this.get<unknown>('/api/raw-preview', { path: filePath });
    }

    getSourceImage(filePath: string) {
        return this.get<unknown>('/source-image', { path: filePath }, LONG_TIMEOUT);
    }

    // ── Scope Tree ──────────────────────────────────────────────────────────

    getScopeTree() {
        return this.get<ScopeTreeResponse>('/api/scope/tree', { include_phase_status: false }, LONG_TIMEOUT);
    }

    getImageEvidence(imageId: number) {
        return this.get<Record<string, unknown>>(`/api/images/${imageId}/evidence`, undefined, LONG_TIMEOUT);
    }

    private diagnosticPath(imageId: number) {
        if (!Number.isInteger(imageId) || imageId <= 0) throw new Error('imageId must be a positive integer');
        return `/api/images/${imageId}/evidence`;
    }

    getDiagnosticManifest(imageId: number) {
        return this.get<DiagnosticManifest>(this.diagnosticPath(imageId), { schema_version: 2 });
    }

    requestDiagnostics(imageId: number, layers: DiagnosticLayer[], refresh = false) {
        return this.post<DiagnosticManifest>(`${this.diagnosticPath(imageId)}/requests`, { layers, refresh });
    }

    async cancelDiagnostics(imageId: number, requestId: string) {
        if (!/^[a-f0-9]{32}$/.test(requestId)) throw new Error('Invalid diagnostic request id');
        return this.request<void>('DELETE', `${this.diagnosticPath(imageId)}/requests/${requestId}`);
    }

    async getDiagnosticArtifact(imageId: number, artifactId: string) {
        if (!/^[a-f0-9]{64}_[a-f0-9]{64}\.(png|jpg)$/.test(artifactId)) throw new Error('Invalid diagnostic artifact id');
        return this.request<string>('GET', `${this.diagnosticPath(imageId)}/artifacts/${artifactId}`, { responseType: 'image', timeout: LONG_TIMEOUT });
    }
}

import { contextBridge, ipcRenderer } from 'electron';
import type { RepresentativePreviewLoad } from './representativePreview';
import type { KeepOneReviewResult } from './keepOneReview';
import type { DiagnosticLayer, DiagnosticManifest } from './diagnosticTypes';
import type { BackendConnectionState } from './backendConnection';
import type { MetadataEntry, MetadataEntryList, UserEntryKind } from './metadataTypes';
import type {
    ImageQueryOptions,
    ImageRow,
    ImageDetail,
    HeadGeometryResult,
    ImageEyeKeypoints,
    ImageUpdates,
    FolderRow,
    DuplicateResponse,
    AppConfig,
    ExportImageContext,
    ExportOriginalsResult,
    ExportExifResult,
    FsReadDirResult,
    FileImageMetadataResult,
    BackupFleetOptions,
    BackupTargetInfo,
    BackupProgress,
    BackupResult,
    BackupPreviewInfo,
    BackupVerifyReport,
    SyncCandidate,
    ImagePhaseStatus,
    SubStackRow,
    StackRow,
} from './types';
import type {
    ApiResponse as BackendApiResponse,
    HealthResponse,
    StatusResponse,
    AllRunnersStatus,
    ScoringStartRequest,
    TaggingStartRequest,
    TaggingSingleRequest,
    TagPropagationRequest,
    ClusteringStartRequest,
    PipelineSubmitRequest,
    PipelinePhaseControlRequest,
    QueueResponse,
    JobInfo,
    DatabaseStats,
    SimilarSearchResult,
    TextSearchResponse,
    ExampleQueriesResponse,
    OutlierSearchResult,
    ScopeTreeResponse,
    DiagnosticsInfo,
} from './apiTypes';

/**
 * Unwraps IPC envelope responses.
 * IPC handlers return { ok: boolean, data?: T, error?: string }
 * This function extracts the data or throws the error.
 */
function unwrapEnvelope<T>(response: { ok: boolean; data?: T; error?: string }): T {
    if (response.ok) {
        return response.data as T;
    }
    throw new Error(response.error || 'Unknown error');
}

contextBridge.exposeInMainWorld('electron', {
    ping: () => ipcRenderer.invoke('ping'),
    checkDbConnection: async () => {
        // Main process delegates to provider-neutral DB health logic in electron/db.ts.
        const response = await ipcRenderer.invoke('db:check-connection');
        return unwrapEnvelope<boolean>(response);
    },
    getImageCount: async (options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-image-count', options);
        return unwrapEnvelope<number>(response);
    },
    getImages: async (options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-images', options);
        return unwrapEnvelope<ImageRow[]>(response);
    },
    getImageDetails: async (id: number) => {
        const response = await ipcRenderer.invoke('db:get-image-details', id);
        return unwrapEnvelope<ImageDetail | null>(response);
    },
    getEyeKeypoints: async (ids: number[]) => {
        const response = await ipcRenderer.invoke('db:get-eye-keypoints', ids);
        return unwrapEnvelope<Record<number, ImageEyeKeypoints>>(response);
    },
    getHeadGeometry: async (imageId: number) => {
        const response = await ipcRenderer.invoke('db:get-head-geometry', imageId);
        return unwrapEnvelope<HeadGeometryResult>(response);
    },
    getImageEvidence: async (imageId: number) => {
        const response = await ipcRenderer.invoke('api:evidence:get-image', imageId);
        return unwrapEnvelope<import('./imageEvidenceTypes').ImageEvidencePayload | null>(response);
    },
    getDiagnosticManifest: async (imageId: number) => unwrapEnvelope<DiagnosticManifest>(await ipcRenderer.invoke('api:evidence:manifest', imageId)),
    requestDiagnostics: async (imageId: number, layers: DiagnosticLayer[], refresh = false) => unwrapEnvelope<DiagnosticManifest>(await ipcRenderer.invoke('api:evidence:request', imageId, layers, refresh)),
    cancelDiagnostics: async (imageId: number, requestId: string) => unwrapEnvelope<void>(await ipcRenderer.invoke('api:evidence:cancel', imageId, requestId)),
    getDiagnosticArtifact: async (imageId: number, artifactId: string) => unwrapEnvelope<string>(await ipcRenderer.invoke('api:evidence:artifact', imageId, artifactId)),
    exportEvidencePack: async (imageId: number, destPath: string) => {
        const response = await ipcRenderer.invoke('api:evidence:export-pack', { imageId, destPath });
        return unwrapEnvelope<{ path: string }>(response);
    },
    getImagePhaseStatuses: async (id: number) => {
        const response = await ipcRenderer.invoke('db:get-image-phase-statuses', id);
        return unwrapEnvelope<ImagePhaseStatus[]>(response);
    },
    updateImageDetails: async (id: number, updates: ImageUpdates) => {
        const response = await ipcRenderer.invoke('db:update-image-details', { id, updates });
        return unwrapEnvelope<boolean>(response);
    },
    deleteImage: async (id: number) => {
        const response = await ipcRenderer.invoke('db:delete-image', id);
        return unwrapEnvelope<boolean>(response);
    },
    deleteFolder: async (id: number) => {
        const response = await ipcRenderer.invoke('db:delete-folder', id);
        return unwrapEnvelope<boolean>(response);
    },
    getDatesWithShots: async (options?: {
        folderId?: number;
        folderIds?: number[];
        minRating?: number;
        colorLabel?: string;
        keyword?: string;
    }) => {
        const response = await ipcRenderer.invoke('db:get-dates-with-shots', options);
        return unwrapEnvelope<string[]>(response);
    },
    getFolders: async () => {
        const response = await ipcRenderer.invoke('db:get-folders');
        return unwrapEnvelope<FolderRow[]>(response);
    },
    getKeywords: async () => {
        const response = await ipcRenderer.invoke('db:get-keywords');
        return unwrapEnvelope<string[]>(response);
    },
    getKeywordCloud: async (options: {
        kind: 'general' | 'species';
        limit?: number;
        folderId?: number;
    }) => {
        const response = await ipcRenderer.invoke('db:get-keyword-cloud', options);
        return unwrapEnvelope<import('./types').KeywordCloudEntry[]>(response);
    },
    findNearDuplicates: async (options?: { threshold?: number; folder_path?: string; limit?: number }) => {
        const response = await ipcRenderer.invoke('api:similarity:find-duplicates', options);
        return unwrapEnvelope<DuplicateResponse>(response);
    },
    searchSimilarImages: async (options: { imageId: number; limit?: number; folderId?: number; folderPath?: string; minSimilarity?: number }) => {
        const response = await ipcRenderer.invoke('api:similarity:search', options);
        return unwrapEnvelope<SimilarSearchResult>(response);
    },
    findOutliers: async (options: { folderPath: string; zThreshold?: number; k?: number; limit?: number }) => {
        const response = await ipcRenderer.invoke('api:similarity:outliers', options);
        return unwrapEnvelope<OutlierSearchResult>(response);
    },
    searchByText: async (options: import('./apiTypes').TextSearchParams) => {
        const response = await ipcRenderer.invoke('api:similarity:text-search', options);
        return unwrapEnvelope<TextSearchResponse>(response);
    },
    cancelTextSearch: async () => {
        await ipcRenderer.invoke('api:similarity:text-search-cancel');
    },
    getSearchExampleQueries: async (options?: { limit?: number; folder_path?: string }) => {
        const response = await ipcRenderer.invoke('api:similarity:example-queries', options);
        return unwrapEnvelope<ExampleQueriesResponse>(response);
    },
    getStacks: async (options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-stacks', options);
        return unwrapEnvelope<StackRow[]>(response);
    },
    getImagesByStack: async (stackId: number | null, options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-images-by-stack', { stackId, options });
        return unwrapEnvelope<ImageRow[]>(response);
    },
    getImagesByStackUngrouped: async (stackId: number, options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-images-by-stack-ungrouped', { stackId, options });
        return unwrapEnvelope<ImageRow[]>(response);
    },
    getSubstacksForStack: async (stackId: number, options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-substacks-for-stack', { stackId, options });
        return unwrapEnvelope<SubStackRow[]>(response);
    },
    getImagesBySubStack: async (subStackId: number, options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-images-by-substack', { subStackId, options });
        return unwrapEnvelope<ImageRow[]>(response);
    },
    getStackCount: async (options?: ImageQueryOptions) => {
        const response = await ipcRenderer.invoke('db:get-stack-count', options);
        return unwrapEnvelope<number>(response);
    },
    getStackCacheCount: async () => {
        const response = await ipcRenderer.invoke('db:get-stack-cache-count');
        return unwrapEnvelope<number>(response);
    },
    getStackCacheStatus: async () => {
        const response = await ipcRenderer.invoke('db:get-stack-cache-status');
        return unwrapEnvelope<{ cached: number; expected: number; stale: boolean }>(response);
    },
    rebuildStackCache: async (context?: { smartCover?: boolean }) => {
        const response = await ipcRenderer.invoke('db:rebuild-stack-cache', context ?? {});
        return unwrapEnvelope<{ success: boolean; count: number }>(response);
    },
    log: async (level: string, message: string, data?: unknown) => {
        return ipcRenderer.invoke('debug:log', { level, message, data, timestamp: Date.now() });
    },
    extractNefPreview: async (filePath: string) => {
        const response = await ipcRenderer.invoke('nef:extract-preview', filePath);
        return unwrapEnvelope<{
            success: boolean;
            buffer?: Uint8Array;
            fallback?: boolean;
            error?: string;
        }>(response);
    },
    getApiPort: async () => {
        return ipcRenderer.invoke('system:get-api-port');
    },
    getApiConfig: async () => {
        return ipcRenderer.invoke('system:get-api-config');
    },
    getConfig: async () => {
        const response = await ipcRenderer.invoke('system:get-config');
        return unwrapEnvelope<AppConfig>(response);
    },
    getDiagnostics: async () => {
        const response = await ipcRenderer.invoke('system:get-diagnostics');
        return unwrapEnvelope<DiagnosticsInfo>(response);
    },
    getProcessMemoryInfo: async () => {
        return process.getProcessMemoryInfo();
    },
    saveConfig: async (updates: Partial<AppConfig>) => {
        const response = await ipcRenderer.invoke('system:save-config', updates);
        return unwrapEnvelope<AppConfig>(response);
    },
    setCurrentExportImageContext: async (context: ExportImageContext | null) => {
        return ipcRenderer.invoke('export:set-current-image-context', context);
    },
    exportExif: async (filePath?: string) => {
        const response = await ipcRenderer.invoke('export:exif', filePath);
        return unwrapEnvelope<ExportExifResult>(response);
    },
    setSelectionPath: async (filePath: string | null) => {
        return ipcRenderer.invoke('app:set-selection-path', filePath);
    },
    revealInExplorer: async (filePath: string) => {
        const response = await ipcRenderer.invoke('app:reveal-in-explorer', filePath);
        return unwrapEnvelope<boolean>(response);
    },
    readExif: async (filePath: string) => {
        const response = await ipcRenderer.invoke('nef:read-exif', filePath);
        return unwrapEnvelope<Record<string, unknown>>(response);
    },
    readImageMetadata: async (filePath: string) => {
        const response = await ipcRenderer.invoke('fs:read-image-metadata', filePath);
        return unwrapEnvelope<FileImageMetadataResult>(response);
    },
    getLightModeRoot: async () => {
        const response = await ipcRenderer.invoke('fs:get-light-mode-root');
        return unwrapEnvelope<string>(response);
    },
    readFsDir: async (args: {
        dirPath: string;
        offset?: number;
        limit?: number;
        kinds?: 'all' | 'dirsOnly';
    }) => {
        const response = await ipcRenderer.invoke('fs:read-dir', args);
        return unwrapEnvelope<FsReadDirResult>(response);
    },
    setGalleryMode: async (mode: 'db' | 'folder') => {
        const response = await ipcRenderer.invoke('app:set-gallery-mode', mode);
        return unwrapEnvelope<'db' | 'folder'>(response);
    },
    getGalleryMode: async () => {
        return ipcRenderer.invoke('app:get-gallery-mode') as Promise<'db' | 'folder'>;
    },
    onAppModeChanged: (callback: (mode: 'db' | 'folder') => void) => {
        const handler = (_: unknown, mode: 'db' | 'folder') => callback(mode);
        ipcRenderer.on('app-mode-changed', handler);
        return () => {
            ipcRenderer.removeListener('app-mode-changed', handler);
        };
    },
    setSingleImageViewOpen: async (open: boolean) => {
        return unwrapEnvelope<boolean>(await ipcRenderer.invoke('app:set-viewer-open', open));
    },
    getShowBoundingBox: async () => {
        return ipcRenderer.invoke('app:get-show-bounding-box') as Promise<boolean>;
    },
    setShowBoundingBox: async (show: boolean) => unwrapEnvelope<boolean>(await ipcRenderer.invoke('app:set-show-bounding-box', show)),
    onShowBoundingBoxChanged: (callback: (show: boolean) => void) => {
        const handler = (_: unknown, show: boolean) => callback(show);
        ipcRenderer.on('show-bounding-box-changed', handler);
        return () => {
            ipcRenderer.removeListener('show-bounding-box-changed', handler);
        };
    },
    getShowEyes: async () => {
        return ipcRenderer.invoke('app:get-show-eyes') as Promise<boolean>;
    },
    setShowEyes: async (show: boolean) => unwrapEnvelope<boolean>(await ipcRenderer.invoke('app:set-show-eyes', show)),
    onShowEyesChanged: (callback: (show: boolean) => void) => {
        const handler = (_: unknown, show: boolean) => callback(show);
        ipcRenderer.on('show-eyes-changed', handler);
        return () => {
            ipcRenderer.removeListener('show-eyes-changed', handler);
        };
    },
    getShowFocusPoint: async () => {
        return ipcRenderer.invoke('app:get-show-focus-point') as Promise<boolean>;
    },
    setShowFocusPoint: async (show: boolean) => unwrapEnvelope<boolean>(await ipcRenderer.invoke('app:set-show-focus-point', show)),
    onFindSimilarImages: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('find-similar-images', handler);
        return () => ipcRenderer.removeListener('find-similar-images', handler);
    },
    onShowFocusPointChanged: (callback: (show: boolean) => void) => {
        const handler = (_: unknown, show: boolean) => callback(show);
        ipcRenderer.on('show-focus-point-changed', handler);
        return () => {
            ipcRenderer.removeListener('show-focus-point-changed', handler);
        };
    },
    onBackendStatusChanged: (callback: (state: BackendConnectionState) => void) => {
        const handler = (_: unknown, state: BackendConnectionState) => callback(state);
        ipcRenderer.on('backend-status-changed', handler);
        return () => {
            ipcRenderer.removeListener('backend-status-changed', handler);
        };
    },
    onBackendReconnectResult: (callback: (state: BackendConnectionState) => void) => {
        const handler = (_: unknown, state: BackendConnectionState) => callback(state);
        ipcRenderer.on('backend-reconnect-result', handler);
        return () => {
            ipcRenderer.removeListener('backend-reconnect-result', handler);
        };
    },
    selectDirectory: async () => {
        const response = await ipcRenderer.invoke('fs:select-directory');
        return unwrapEnvelope<string | null>(response);
    },
    loadRepresentativePreview: async (folderId: number) => {
        const response = await ipcRenderer.invoke('study:load-representative-preview', folderId);
        return unwrapEnvelope<RepresentativePreviewLoad>(response);
    },
    loadKeepOneReview: async () => {
        const response = await ipcRenderer.invoke('study:load-keepone-review');
        return unwrapEnvelope<KeepOneReviewResult>(response);
    },
    openExternalUrl: async (url: string) => {
        const response = await ipcRenderer.invoke('system:open-external-url', url);
        unwrapEnvelope<unknown>(response);
    },
    onOpenSettings: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('open-settings', handler);
        return () => {
            ipcRenderer.removeListener('open-settings', handler);
        };
    },
    onOpenDiagnostics: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('open-diagnostics', handler);
        return () => {
            ipcRenderer.removeListener('open-diagnostics', handler);
        };
    },
    onOpenSearch: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('open-search', handler);
        return () => {
            ipcRenderer.removeListener('open-search', handler);
        };
    },
    onOpenKeywords: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('open-keywords', handler);
        return () => {
            ipcRenderer.removeListener('open-keywords', handler);
        };
    },
    onOpenKeepOneReview: (callback: () => void) => {
        const handler = () => callback();
        ipcRenderer.on('open-keepone-review', handler);
        return () => {
            ipcRenderer.removeListener('open-keepone-review', handler);
        };
    },
    onImportFolderSelected: (callback: (folderPath: string) => void) => {
        const handler = (_: unknown, folderPath: string) => callback(folderPath);
        ipcRenderer.on('import:folder-selected', handler);
        return () => {
            ipcRenderer.removeListener('import:folder-selected', handler);
        };
    },
    backupCheckTarget: async (targetPath: string) => {
        const response = await ipcRenderer.invoke('backup:check-target', targetPath);
        return unwrapEnvelope<BackupTargetInfo | null>(response);
    },
    backupPreview: async (targetPath: string) => {
        const response = await ipcRenderer.invoke('backup:preview', targetPath);
        return unwrapEnvelope<BackupPreviewInfo | null>(response);
    },
    backupVerifyTarget: async (targetPath: string) => {
        const response = await ipcRenderer.invoke('backup:verify-target', targetPath);
        return unwrapEnvelope<BackupVerifyReport | null>(response);
    },
    backupSetFleetIdentity: async (
        targetPath: string,
        driveOrdinal: number,
        fleetSize: number,
        options?: BackupFleetOptions,
    ) => {
        const response = await ipcRenderer.invoke(
            'backup:set-fleet-identity',
            targetPath,
            driveOrdinal,
            fleetSize,
            options,
        );
        return unwrapEnvelope<{ ordinal: number; size: number }>(response);
    },
    backupRun: async (targetPath: string, options?: { confirmMassDelete?: boolean }) => {
        const response = await ipcRenderer.invoke('backup:run', {
            targetPath,
            confirmMassDelete: options?.confirmMassDelete,
        });
        return unwrapEnvelope<BackupResult>(response);
    },
    onBackupTargetSelected: (callback: (targetPath: string) => void) => {
        const handler = (_: unknown, targetPath: string) => callback(targetPath);
        ipcRenderer.on('backup:target-selected', handler);
        return () => {
            ipcRenderer.removeListener('backup:target-selected', handler);
        };
    },
    onBackupProgress: (callback: (progress: BackupProgress) => void) => {
        const handler = (_: unknown, progress: BackupProgress) => callback(progress);
        ipcRenderer.on('backup:progress', handler);
        return () => {
            ipcRenderer.removeListener('backup:progress', handler);
        };
    },
    importRun: async (folderPath: string) => {
        const response = await ipcRenderer.invoke('import:run', folderPath);
        return unwrapEnvelope<{
            added: number;
            skipped: number;
            errors: string[];
            processing?: {
                method: 'api' | 'queue' | 'none';
                jobId?: string | number;
                queuedCount?: number;
                reason?: 'api-unavailable' | 'api-error';
                error?: string;
            };
            /** True when import:cancel stopped the run; `added`/`skipped` cover the photos done before it. */
            cancelled?: boolean;
            /** Photos found in the folder (direct-DB import only). */
            total?: number;
        }>(response);
    },
    importCancel: async () => {
        const response = await ipcRenderer.invoke('import:cancel');
        return unwrapEnvelope<boolean>(response);
    },
    exportOriginals: async (filePaths: string[]) => {
        const response = await ipcRenderer.invoke('export:originals', filePaths);
        return unwrapEnvelope<ExportOriginalsResult | null>(response);
    },
    exportOriginalsCancel: async () => {
        const response = await ipcRenderer.invoke('export:originals-cancel');
        return unwrapEnvelope<boolean>(response);
    },
    onExportOriginalsProgress: (callback: (data: { current: number; total: number }) => void) => {
        const handler = (_: unknown, data: { current: number; total: number }) => callback(data);
        ipcRenderer.on('export:originals-progress', handler);
        return () => {
            ipcRenderer.removeListener('export:originals-progress', handler);
        };
    },
    onImportProgress: (callback: (data: { current: number; total: number; path?: string }) => void) => {
        const handler = (_: unknown, data: { current: number; total: number; path?: string }) => callback(data);
        ipcRenderer.on('import:progress', handler);
        return () => {
            ipcRenderer.removeListener('import:progress', handler);
        };
    },
    onShowNotification: (callback: (data: { message: string; type: 'info' | 'success' | 'warning' | 'error' }) => void) => {
        const handler = (_: unknown, data: { message: string; type: 'info' | 'success' | 'warning' | 'error' }) => callback(data);
        ipcRenderer.on('show-notification', handler);
        return () => {
            ipcRenderer.removeListener('show-notification', handler);
        };
    },

    // ── Sync ────────────────────────────────────────────────────────────
    onSyncSourceSelected: (callback: (sourcePath: string) => void) => {
        const handler = (_: unknown, sourcePath: string) => callback(sourcePath);
        ipcRenderer.on('sync:source-selected', handler);
        return () => {
            ipcRenderer.removeListener('sync:source-selected', handler);
        };
    },
    syncPreview: async (sourcePath: string) => {
        const response = await ipcRenderer.invoke('sync:preview', sourcePath);
        return unwrapEnvelope<{
            thresholdDate: string | null;
            destinationRoot: string;
            scanned: number;
            skipped: number;
            wouldCopy: number;
            importOnly: number;
            newFolders: string[];
            errors: string[];
            candidates: SyncCandidate[];
        }>(response);
    },
    syncRun: async (sourcePath: string, pickedCandidates?: SyncCandidate[]) => {
        const response = await ipcRenderer.invoke('sync:run', sourcePath, pickedCandidates);
        return unwrapEnvelope<{
            scanned: number;
            copied: number;
            imported: number;
            skipped: number;
            folders: number;
            errors: string[];
            thresholdDate: string | null;
            processing?: Array<{
                method: 'api' | 'queue' | 'none';
                jobId?: string | number;
                queuedCount?: number;
                reason?: 'api-unavailable' | 'api-error';
                error?: string;
            }>;
            cancelled?: boolean;
        }>(response);
    },
    syncCancel: async () => {
        const response = await ipcRenderer.invoke('sync:cancel');
        return unwrapEnvelope<boolean>(response);
    },
    onSyncProgress: (callback: (data: { phase: string; current: number; total: number; detail: string }) => void) => {
        const handler = (_: unknown, data: { phase: string; current: number; total: number; detail: string }) => callback(data);
        ipcRenderer.on('sync:progress', handler);
        return () => {
            ipcRenderer.removeListener('sync:progress', handler);
        };
    },

    // ── Backend API (Python REST) ───────────────────────────────────────
    api: {
        healthCheck: async () => {
            const r = await ipcRenderer.invoke('api:health');
            return unwrapEnvelope<HealthResponse>(r);
        },
        isAvailable: async () => {
            const r = await ipcRenderer.invoke('api:is-available');
            return unwrapEnvelope<boolean>(r);
        },
        getConnectionStatus: async () => {
            const r = await ipcRenderer.invoke('api:connection-status');
            return unwrapEnvelope<BackendConnectionState | null>(r);
        },
        reconnect: async () => {
            const r = await ipcRenderer.invoke('api:reconnect');
            return unwrapEnvelope<BackendConnectionState | null>(r);
        },
        getStatus: async () => {
            const r = await ipcRenderer.invoke('api:status');
            return unwrapEnvelope<StatusResponse>(r);
        },
        getStats: async () => {
            const r = await ipcRenderer.invoke('api:stats');
            return unwrapEnvelope<DatabaseStats>(r);
        },
        getScoringSortOptions: async () => {
            const r = await ipcRenderer.invoke('api:get-scoring-sort-options');
            return unwrapEnvelope<import('./scoringSortOptions').SortOption[]>(r);
        },
        getStackAnalytics: async (stackId: number) => {
            const r = await ipcRenderer.invoke('api:get-stack-analytics', stackId);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        getAgentCullGroups: async (params?: {
            stackId?: number;
            subStackId?: number;
            status?: string;
            limit?: number;
            offset?: number;
        }) => {
            const r = await ipcRenderer.invoke('api:get-agent-cull-groups', params);
            return unwrapEnvelope<import('./agentCullTypes').AgentCullGroupsListResponse>(r);
        },
        getAgentCullGroup: async (groupId: number) => {
            const r = await ipcRenderer.invoke('api:get-agent-cull-group', groupId);
            return unwrapEnvelope<import('./agentCullTypes').AgentCullReviewGroupDetail>(r);
        },
        runAgentCullReview: async (body: {
            stackId: number;
            subStackId?: number | null;
            dryRun?: boolean;
            force?: boolean;
            agent?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:run-agent-cull-review', body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        applyAgentCullCandidates: async (groupId: number, body?: {
            recommendationIds?: number[];
            actor?: string;
            note?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:apply-agent-cull-candidates', groupId, body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        deleteApprovedAgentCullCandidates: async (groupId: number, body: {
            confirm: boolean;
            actor?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:delete-approved-agent-cull', groupId, body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        approveAgentCullGroup: async (groupId: number, body?: {
            recommendationIds?: number[];
            actor?: string;
            note?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:approve-agent-cull-group', groupId, body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        rejectAgentCullGroup: async (groupId: number, body?: {
            recommendationIds?: number[];
            actor?: string;
            note?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:reject-agent-cull-group', groupId, body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        rollbackAgentCullRecommendation: async (recommendationId: number, body?: {
            actor?: string;
            note?: string;
        }) => {
            const r = await ipcRenderer.invoke('api:rollback-agent-cull-recommendation', recommendationId, body);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },
        updateImagePickStatus: async (imageId: number, pickStatus: -1 | 0 | 1) => {
            const r = await ipcRenderer.invoke('api:update-image-pick-status', imageId, pickStatus);
            return unwrapEnvelope<Record<string, unknown>>(r);
        },

        // Custom metadata
        listImageMetadata: async (imageId: number) =>
            unwrapEnvelope<MetadataEntryList>(await ipcRenderer.invoke('api:metadata-list', imageId)),
        getMetadataEntry: async (entryId: number) =>
            unwrapEnvelope<MetadataEntry>(await ipcRenderer.invoke('api:metadata-get', entryId)),
        addUserMetadata: async (imageId: number, kind: UserEntryKind, content: string) =>
            unwrapEnvelope<MetadataEntry>(await ipcRenderer.invoke('api:metadata-add', imageId, kind, content)),
        updateMetadataEntry: async (entryId: number, content: string, updatedAt: string) =>
            unwrapEnvelope<MetadataEntry>(await ipcRenderer.invoke('api:metadata-update', entryId, content, updatedAt)),
        deleteMetadataEntry: async (entryId: number, updatedAt: string) =>
            unwrapEnvelope<Record<string, unknown>>(await ipcRenderer.invoke('api:metadata-delete', entryId, updatedAt)),

        // Scoring
        startScoring: async (opts: ScoringStartRequest) => {
            const r = await ipcRenderer.invoke('api:scoring-start', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        stopScoring: async () => {
            const r = await ipcRenderer.invoke('api:scoring-stop');
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        getScoringStatus: async () => {
            const r = await ipcRenderer.invoke('api:scoring-status');
            return unwrapEnvelope<StatusResponse>(r);
        },
        scoreSingleImage: async (filePath: string) => {
            const r = await ipcRenderer.invoke('api:scoring-single', filePath);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        fixImageMetadata: async (filePath: string) => {
            const r = await ipcRenderer.invoke('api:scoring-fix-image', filePath);
            return unwrapEnvelope<BackendApiResponse>(r);
        },

        // Tagging
        startTagging: async (opts: TaggingStartRequest) => {
            const r = await ipcRenderer.invoke('api:tagging-start', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        stopTagging: async () => {
            const r = await ipcRenderer.invoke('api:tagging-stop');
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        getTaggingStatus: async () => {
            const r = await ipcRenderer.invoke('api:tagging-status');
            return unwrapEnvelope<StatusResponse>(r);
        },
        tagSingleImage: async (opts: TaggingSingleRequest) => {
            const r = await ipcRenderer.invoke('api:tagging-single', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        propagateTags: async (opts: TagPropagationRequest) => {
            const r = await ipcRenderer.invoke('api:tagging-propagate', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },

        // Clustering
        startClustering: async (opts: ClusteringStartRequest) => {
            const r = await ipcRenderer.invoke('api:clustering-start', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        stopClustering: async () => {
            const r = await ipcRenderer.invoke('api:clustering-stop');
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        getClusteringStatus: async () => {
            const r = await ipcRenderer.invoke('api:clustering-status');
            return unwrapEnvelope<StatusResponse>(r);
        },

        // Pipeline
        submitPipeline: async (opts: PipelineSubmitRequest) => {
            const r = await ipcRenderer.invoke('api:pipeline-submit', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        skipPipelinePhase: async (opts: PipelinePhaseControlRequest) => {
            const r = await ipcRenderer.invoke('api:pipeline-skip', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },
        retryPipelinePhase: async (opts: PipelinePhaseControlRequest) => {
            const r = await ipcRenderer.invoke('api:pipeline-retry', opts);
            return unwrapEnvelope<BackendApiResponse>(r);
        },

        // Jobs
        getRecentJobs: async () => {
            const r = await ipcRenderer.invoke('api:jobs-recent');
            return unwrapEnvelope<JobInfo[]>(r);
        },
        getJobDetail: async (jobId: string | number) => {
            const r = await ipcRenderer.invoke('api:job-detail', jobId);
            return unwrapEnvelope<JobInfo>(r);
        },
        getAllStatus: async () => {
            const r = await ipcRenderer.invoke('api:status-all');
            return unwrapEnvelope<AllRunnersStatus>(r);
        },
        getJobsQueue: async (limit?: number) => {
            const r = await ipcRenderer.invoke('api:jobs-queue', limit);
            return unwrapEnvelope<QueueResponse>(r);
        },
        cancelJob: async (jobId: string | number) => {
            const r = await ipcRenderer.invoke('api:job-cancel', jobId);
            return unwrapEnvelope<BackendApiResponse>(r);
        },

        // Scope tree
        getScopeTree: async () => {
            const r = await ipcRenderer.invoke('api:get-scope-tree');
            return unwrapEnvelope<ScopeTreeResponse>(r);
        },
    },
});

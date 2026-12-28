export { };
 
export interface BackendJobInfo {
    job_id: string | number;
    job_type: string;
    status: string;
    input_path?: string;
    created_at?: string;
    completed_at?: string;
    log?: string;
    progress?: { current: number; total: number };
    [key: string]: unknown;
}

export interface DiagnosticsReport {
    os: { platform: string; release: string; arch: string; uptime: number };
    versions: { electron: string; node: string; chrome: string; v8: string };
    database: { engine: string; connected: boolean; host: string; database: string };
    api: { url: string; connected: boolean };
    memory: { workingSetSize: number; peakWorkingSetSize: number; privateBytes?: number; sharedBytes?: number } | null;
}

export interface ProcessMemorySnapshot {
    workingSetSize: number;
    peakWorkingSetSize: number;
    privateBytes?: number;
    sharedBytes?: number;
}

import type {
    AppConfig,
    BackupFleetOptions,
    BackupProgress,
    BackupResult,
    BackupPreviewInfo,
    BackupTargetInfo,
    BackupVerifyReport,
    DuplicateResponse,
    ExportImageContext,
    ExportExifResult,
    ExportOriginalsResult,
    FileImageMetadataResult,
    FolderRow,
    FsReadDirResult,
    ImageDetail,
    ImageEyeKeypoints,
    ImagePhaseStatus,
    ImageQueryOptions,
    ImageRow,
    ImageUpdates,
    KeywordCloudEntry,
    SubStackRow,
    StackRow,

    SyncCandidate,
    SyncPreviewResult,
    SyncRunResult,
} from '../electron/types';
import type { BackendConnectionState } from '../electron/backendConnection';
import type {
    ExampleQueriesResponse,
    OutlierSearchResult,
    TextSearchResponse,
} from '../electron/apiTypes';
import type { RepresentativePreviewLoad } from '../electron/representativePreview';
import type { KeepOneReviewResult } from '../electron/keepOneReview';

export type {
    AppConfig,
    BackupFleetOptions,
    BackupPreviewInfo,
    BackupProgress,
    BackupResult,
    BackupTargetInfo,
    BackupVerifyReport,
    DuplicateResponse,
    ExportImageContext,
    ExportExifResult,
    ExportOriginalsResult,
    FileImageMetadataResult,
    FolderRow,
    FsReadDirResult,
    ImageDetail,
    ImageEyeKeypoints,
    ImagePhaseStatus,
    ImageQueryOptions,
    ImageRow,
    ImageUpdates,
    KeywordCloudEntry,
    SubStackRow,
    StackRow,
    SyncCandidate,
    SyncPreviewResult,
    SyncRunResult,
} from '../electron/types';

declare global {
    interface Window {
        electron: {
            ping: () => Promise<string>;
            checkDbConnection: () => Promise<boolean>;
            getImageCount: (options?: ImageQueryOptions) => Promise<number>;
            getImages: (options?: ImageQueryOptions) => Promise<ImageRow[]>;
            getImageDetails: (id: number) => Promise<ImageDetail | null>;
            getImagePhaseStatuses: (id: number) => Promise<ImagePhaseStatus[]>;
            updateImageDetails: (id: number, updates: ImageUpdates) => Promise<boolean>;
            deleteImage: (id: number) => Promise<boolean>;
            deleteFolder: (id: number) => Promise<boolean>;
            getDatesWithShots: (options?: {
                folderId?: number;
                folderIds?: number[];
                minRating?: number;
                colorLabel?: string;
                keyword?: string;
            }) => Promise<string[]>;
            getFolders: () => Promise<FolderRow[]>;
            getKeywords: () => Promise<string[]>;
            getKeywordCloud: (options: {
                kind: 'general' | 'species';
                limit?: number;
                folderId?: number;
            }) => Promise<KeywordCloudEntry[]>;
            findNearDuplicates: (options?: { threshold?: number; folder_path?: string; limit?: number }) => Promise<DuplicateResponse>;
            searchSimilarImages: (options: { imageId: number; limit?: number; folderId?: number; folderPath?: string; minSimilarity?: number }) => Promise<{ query_image_id: number; results: Array<Record<string, unknown>>; count: number; error?: string }>;
            searchByText: (options: import('../electron/apiTypes').TextSearchParams) => Promise<TextSearchResponse>;
            cancelTextSearch: () => Promise<void>;
            getSearchExampleQueries: (options?: { limit?: number; folder_path?: string }) => Promise<ExampleQueriesResponse>;
            findOutliers: (options: { folderPath: string; zThreshold?: number; k?: number; limit?: number }) => Promise<OutlierSearchResult>;
            getStacks: (options?: ImageQueryOptions) => Promise<StackRow[]>;
            getImagesByStack: (stackId: number | null, options?: ImageQueryOptions) => Promise<ImageRow[]>;
            getImagesByStackUngrouped: (stackId: number, options?: ImageQueryOptions) => Promise<ImageRow[]>;
            getSubstacksForStack: (stackId: number, options?: ImageQueryOptions) => Promise<SubStackRow[]>;
            getImagesBySubStack: (subStackId: number, options?: ImageQueryOptions) => Promise<ImageRow[]>;
            getStackCount: (options?: ImageQueryOptions) => Promise<number>;
            getStackCacheCount: () => Promise<number>;
            getStackCacheStatus: () => Promise<{ cached: number; expected: number; stale: boolean }>;
            rebuildStackCache: (context?: { smartCover?: boolean }) => Promise<{ success: boolean; count: number }>;
            log: (level: string, message: string, data?: unknown) => Promise<boolean>;
            extractNefPreview: (filePath: string) => Promise<{
                success: boolean;
                buffer?: Uint8Array;
                fallback?: boolean;
                error?: string;
            }>;
            getApiPort: () => Promise<number>;
            getApiConfig: () => Promise<{ url: string; browserUrl?: string }>;
            getConfig: () => Promise<AppConfig>;
            saveConfig: (updates: Partial<AppConfig>) => Promise<AppConfig>;
            setCurrentExportImageContext: (context: ExportImageContext | null) => Promise<boolean>;
            exportExif: (filePath?: string) => Promise<ExportExifResult>;
            setSelectionPath: (filePath: string | null) => Promise<boolean>;
            revealInExplorer: (filePath: string) => Promise<boolean>;
            readExif: (filePath: string) => Promise<Record<string, unknown>>;
            readImageMetadata: (filePath: string) => Promise<FileImageMetadataResult>;
            getLightModeRoot: () => Promise<string>;
            readFsDir: (args: {
                dirPath: string;
                offset?: number;
                limit?: number;
                kinds?: 'all' | 'dirsOnly';
            }) => Promise<FsReadDirResult>;
            setGalleryMode: (mode: 'db' | 'folder') => Promise<'db' | 'folder'>;
            getGalleryMode: () => Promise<'db' | 'folder'>;
            onAppModeChanged: (callback: (mode: 'db' | 'folder') => void) => () => void;
            setSingleImageViewOpen: (open: boolean) => Promise<boolean>;
            getShowBoundingBox: () => Promise<boolean>;
            setShowBoundingBox: (show: boolean) => Promise<boolean>;
            onShowBoundingBoxChanged: (callback: (show: boolean) => void) => () => void;
            getShowEyes: () => Promise<boolean>;
            setShowEyes: (show: boolean) => Promise<boolean>;
            onShowEyesChanged: (callback: (show: boolean) => void) => () => void;
            getShowFocusPoint: () => Promise<boolean>;
            setShowFocusPoint: (show: boolean) => Promise<boolean>;
            onFindSimilarImages: (callback: () => void) => () => void;
            onShowFocusPointChanged: (callback: (show: boolean) => void) => () => void;
            onBackendStatusChanged?: (callback: (state: BackendConnectionState) => void) => () => void;
            onBackendReconnectResult?: (callback: (state: BackendConnectionState) => void) => () => void;
            getEyeKeypoints: (ids: number[]) => Promise<Record<number, ImageEyeKeypoints>>;
            getHeadGeometry: (imageId: number) => Promise<import('../electron/types').HeadGeometryResult>;
            getImageEvidence: (imageId: number) => Promise<import('../electron/imageEvidenceTypes').ImageEvidencePayload | null>;
            getDiagnosticManifest: (imageId: number) => Promise<import('../electron/diagnosticTypes').DiagnosticManifest>;
            requestDiagnostics: (imageId: number, layers: import('../electron/diagnosticTypes').DiagnosticLayer[], refresh?: boolean) => Promise<import('../electron/diagnosticTypes').DiagnosticManifest>;
            cancelDiagnostics: (imageId: number, requestId: string) => Promise<void>;
            getDiagnosticArtifact: (imageId: number, artifactId: string) => Promise<string>;
            exportEvidencePack: (imageId: number, destPath: string) => Promise<{ path: string }>;
            selectDirectory: () => Promise<string | null>;
            /** Opt-in representative browsing view: pick a study manifest for this folder (read-only). */
            loadRepresentativePreview: (folderId: number) => Promise<RepresentativePreviewLoad>;
            /** Read-only keep-one review: pick a `driftara-keepone-review/1` export and join it with the catalog. */
            loadKeepOneReview: () => Promise<KeepOneReviewResult>;
            openExternalUrl: (url: string) => Promise<void>;
            getDiagnostics: () => Promise<DiagnosticsReport>;
            getProcessMemoryInfo: () => Promise<ProcessMemorySnapshot | null>;
            onOpenSettings: (callback: () => void) => () => void;
            onOpenDiagnostics: (callback: () => void) => () => void;
            onOpenSearch: (callback: () => void) => () => void;
            onOpenKeywords: (callback: () => void) => () => void;
            onOpenKeepOneReview: (callback: () => void) => () => void;
            onImportFolderSelected: (callback: (folderPath: string) => void) => () => void;
            importRun: (folderPath: string) => Promise<{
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
                cancelled?: boolean;
                total?: number;
            }>;
            /** Asks a running import to stop after the current photo; false when none is running. */
            importCancel: () => Promise<boolean>;
            /** Asks for a folder and copies the files there; null when the folder dialog is cancelled. */
            exportOriginals: (filePaths: string[]) => Promise<ExportOriginalsResult | null>;
            /** Asks a running export to stop after the current file; false when none is running. */
            exportOriginalsCancel: () => Promise<boolean>;
            onExportOriginalsProgress: (callback: (data: { current: number; total: number }) => void) => () => void;
            onImportProgress: (callback: (data: { current: number; total: number; path?: string }) => void) => () => void;
            onShowNotification: (callback: (data: { message: string; type: 'info' | 'success' | 'warning' | 'error' }) => void) => () => void;

            // ── Sync ────────────────────────────────────────────────────
            onSyncSourceSelected: (callback: (sourcePath: string) => void) => () => void;
            syncPreview: (sourcePath: string) => Promise<SyncPreviewResult>;
            syncRun: (sourcePath: string, pickedCandidates?: SyncCandidate[]) => Promise<SyncRunResult>;
            /** Asks a running sync to stop starting new copies; false when none is running. */
            syncCancel: () => Promise<boolean>;
            onSyncProgress: (callback: (data: { phase: string; current: number; total: number; detail: string }) => void) => () => void;

            // ── Backup ──────────────────────────────────────────────────
            backupCheckTarget: (targetPath: string) => Promise<BackupTargetInfo | null>;
            backupPreview: (targetPath: string) => Promise<BackupPreviewInfo | null>;
            backupVerifyTarget: (targetPath: string) => Promise<BackupVerifyReport | null>;
            /** Declare this destination's position in a multi-drive fleet (size 1 = standalone). */
            backupSetFleetIdentity: (
                targetPath: string,
                driveOrdinal: number,
                fleetSize: number,
                options?: BackupFleetOptions,
            ) => Promise<{ ordinal: number; size: number }>;
            backupRun: (
                targetPath: string,
                options?: { confirmMassDelete?: boolean },
            ) => Promise<BackupResult>;
            onBackupTargetSelected: (callback: (targetPath: string) => void) => () => void;
            onBackupProgress: (callback: (data: BackupProgress) => void) => () => void;

            // ── Backend API (Python REST) ───────────────────────────────
            api: {
                healthCheck: () => Promise<BackendHealthResponse>;
                isAvailable: () => Promise<boolean>;
                getConnectionStatus?: () => Promise<BackendConnectionState | null>;
                reconnect?: () => Promise<BackendConnectionState | null>;
                getStatus: () => Promise<BackendStatusResponse>;
                getStats: () => Promise<BackendDatabaseStats>;
                getScoringSortOptions: () => Promise<import('../electron/scoringSortOptions').SortOption[]>;
                getCullingAnalytics?: (params?: { folderPath?: string; folderId?: number; perStackLimit?: number }) => Promise<Record<string, unknown>>;
                getStackAnalytics: (stackId: number) => Promise<Record<string, unknown>>;
                getAgentCullGroups?: (params?: {
                    stackId?: number;
                    subStackId?: number;
                    status?: string;
                    limit?: number;
                    offset?: number;
                }) => Promise<import('../electron/agentCullTypes').AgentCullGroupsListResponse>;
                getAgentCullGroup?: (groupId: number) => Promise<import('../electron/agentCullTypes').AgentCullReviewGroupDetail>;
                runAgentCullReview?: (body: {
                    stackId: number;
                    subStackId?: number | null;
                    dryRun?: boolean;
                    force?: boolean;
                    agent?: string;
                }) => Promise<Record<string, unknown>>;
                applyAgentCullCandidates?: (groupId: number, body?: {
                    recommendationIds?: number[];
                    actor?: string;
                    note?: string;
                }) => Promise<Record<string, unknown>>;
                deleteApprovedAgentCullCandidates?: (groupId: number, body: {
                    confirm: boolean;
                    actor?: string;
                }) => Promise<Record<string, unknown>>;
                approveAgentCullGroup?: (groupId: number, body?: {
                    recommendationIds?: number[];
                    actor?: string;
                    note?: string;
                }) => Promise<Record<string, unknown>>;
                rejectAgentCullGroup?: (groupId: number, body?: {
                    recommendationIds?: number[];
                    actor?: string;
                    note?: string;
                }) => Promise<Record<string, unknown>>;
                rollbackAgentCullRecommendation?: (recommendationId: number, body?: {
                    actor?: string;
                    note?: string;
                }) => Promise<Record<string, unknown>>;
                updateImagePickStatus?: (imageId: number, pickStatus: -1 | 0 | 1) => Promise<Record<string, unknown>>;

                // Custom metadata
                listImageMetadata: (imageId: number) => Promise<import('../electron/metadataTypes').MetadataEntryList>;
                getMetadataEntry: (entryId: number) => Promise<import('../electron/metadataTypes').MetadataEntry>;
                addUserMetadata: (imageId: number, kind: import('../electron/metadataTypes').UserEntryKind, content: string) => Promise<import('../electron/metadataTypes').MetadataEntry>;
                /** `updatedAt` is the entry's last read `updated_at`, unchanged. */
                updateMetadataEntry: (entryId: number, content: string, updatedAt: string) => Promise<import('../electron/metadataTypes').MetadataEntry>;
                deleteMetadataEntry: (entryId: number, updatedAt: string) => Promise<Record<string, unknown>>;

                // Scoring
                startScoring: (opts: BackendScoringStartRequest) => Promise<BackendApiResponse>;
                stopScoring: () => Promise<BackendApiResponse>;
                getScoringStatus: () => Promise<BackendStatusResponse>;
                scoreSingleImage: (filePath: string) => Promise<BackendApiResponse>;
                fixImageMetadata: (filePath: string) => Promise<BackendApiResponse>;

                // Tagging
                startTagging: (opts: BackendTaggingStartRequest) => Promise<BackendApiResponse>;
                stopTagging: () => Promise<BackendApiResponse>;
                getTaggingStatus: () => Promise<BackendStatusResponse>;
                tagSingleImage: (opts: BackendTaggingSingleRequest) => Promise<BackendApiResponse>;
                propagateTags: (opts: BackendTagPropagationRequest) => Promise<BackendApiResponse>;

                // Clustering
                startClustering: (opts: BackendClusteringStartRequest) => Promise<BackendApiResponse>;
                stopClustering: () => Promise<BackendApiResponse>;
                getClusteringStatus: () => Promise<BackendStatusResponse>;

                // Pipeline
                submitPipeline: (opts: BackendPipelineSubmitRequest) => Promise<BackendApiResponse>;
                skipPipelinePhase: (opts: BackendPipelinePhaseControlRequest) => Promise<BackendApiResponse>;
                retryPipelinePhase: (opts: BackendPipelinePhaseControlRequest) => Promise<BackendApiResponse>;

                // Jobs
                getRecentJobs: () => Promise<BackendJobInfo[]>;
                getJobDetail: (jobId: string | number) => Promise<BackendJobInfo>;
                getAllStatus: () => Promise<BackendAllRunnersStatus>;
                getJobsQueue: (limit?: number) => Promise<BackendQueueResponse>;
                cancelJob: (jobId: string | number) => Promise<BackendApiResponse>;

                // Scope tree
                getScopeTree: () => Promise<{
                    folders: Array<{
                        folder_id: number;
                        folder_path: string;
                        indexing_status: string;
                        scoring_status: string;
                        tagging_status: string;
                    }>;
                }>;
            };
        };
    }

    interface BackendApiResponse {
        success: boolean;
        message: string;
        data?: Record<string, unknown>;
    }

    interface BackendHealthResponse {
        status: string;
        scoring_available: boolean;
        tagging_available: boolean;
        clustering_available: boolean;
    }

    interface BackendStatusResponse {
        is_running: boolean;
        status_message: string;
        progress: { current: number; total: number };
        log: string;
        job_type?: string | null;
    }

    interface BackendScoringStartRequest {
        input_path: string;
        skip_existing?: boolean;
        force_rescore?: boolean;
    }

    interface BackendTaggingStartRequest {
        input_path: string;
        custom_keywords?: string[] | null;
        overwrite?: boolean;
        generate_captions?: boolean;
    }

    interface BackendTaggingSingleRequest {
        file_path: string;
        custom_keywords?: string[] | null;
        generate_captions?: boolean;
    }

    interface BackendTagPropagationRequest {
        folder_path?: string | null;
        dry_run?: boolean;
        k?: number | null;
        min_similarity?: number | null;
        min_keyword_confidence?: number | null;
        min_support_neighbors?: number | null;
        write_mode?: 'replace_missing_only' | 'append' | null;
        max_keywords?: number | null;
        focus_image_id?: number | null;
    }

    interface BackendClusteringStartRequest {
        input_path?: string | null;
        threshold?: number | null;
        time_gap?: number | null;
        force_rescan?: boolean;
    }

    interface BackendPipelinePhaseControlRequest {
        input_path: string;
        phase_code: string;
        reason?: string | null;
        actor?: string | null;
    }

    interface BackendAllRunnersStatus {
        scoring: BackendStatusResponse & { available?: boolean };
        tagging: BackendStatusResponse & { available?: boolean };
        [key: string]: unknown;
    }

    interface BackendQueueResponse {
        queue_depth: number;
        jobs: BackendJobInfo[];
        [key: string]: unknown;
    }

    interface BackendPipelineSubmitRequest {
        workspace_target?: string | null;
        image_ids?: number[] | null;
        image_paths?: string[] | null;
        folder_ids?: number[] | null;
        folder_paths?: string[] | null;
        recursive?: boolean;
        stage_codes?: string[];
        workflow_template?: string;
        skip_existing?: boolean;
        custom_keywords?: string[] | null;
        generate_captions?: boolean;
        clustering_threshold?: number | null;
        clustering_time_gap?: number | null;
        clustering_force_rescan?: boolean;
        exclude_image_paths?: string[] | null;
    }

    interface BackendDatabaseStats {
        total_images: number;
        by_rating: Record<string, number>;
        by_label: Record<string, number>;
        score_distribution: Record<string, number>;
        average_scores: Record<string, number>;
        total_folders: number;
        total_stacks: number;
        jobs_by_status: Record<string, number>;
        images_today: number;
        error?: string;
        [key: string]: unknown;
    }
}

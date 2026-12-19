/**
 * Shared type definitions for the Electron IPC bridge.
 * Used by db.ts, main.ts, preload.ts, and mirrored in src/electron.d.ts.
 */

export interface ImageQueryOptions {
    limit?: number;
    offset?: number;
    folderId?: number;
    folderIds?: number[];
    minRating?: number;
    colorLabel?: string;
    keyword?: string;
    keywordExact?: boolean;
    sortBy?: string;
    order?: 'ASC' | 'DESC';
    smartCover?: boolean;
    capturedDate?: string;
    minClipQualityV0?: number;
}

export interface KeywordCloudEntry {
    keyword_norm: string;
    keyword_display: string;
    count: number;
}

export interface AFBox {
    left: number;
    top: number;
    width: number;
    height: number;
    center_x: number;
    center_y: number;
}

export interface AFMetadata {
    version?: string;
    mode?: string;
    mode_code?: number | string | null;
    in_focus?: boolean;
    focus_distance_m?: number | null;
    area_x?: number;
    area_y?: number;
    area_w?: number;
    area_h?: number;
    af_image_w?: number;
    af_image_h?: number;
    crop_area?: [number, number, number, number] | null;
    box?: AFBox;
    crop_box?: AFBox;
}

export interface ImageRow {
    id: number;
    file_path: string;
    file_name: string;
    score_general: number;
    score_technical: number;
    score_aesthetic: number;
    score_spaq: number;
    score_ava: number;
    score_liqe: number;
    rating: number;
    label: string | null;
    pick_status?: number | null;
    created_at?: string;
    thumbnail_path?: string;
    stack_id?: number | null;
    sub_stack_id?: number | null;
    bird_bbox?: BirdBoundingBox | null;
    af_metadata?: AFMetadata | null;
}

/**
 * Compatibility bird box from the legacy column or the backend-owned normalized selection view.
 * Absolute pixel `xyxy` in EXIF-oriented space; `img_w`/`img_h` are the dimensions of the image
 * the detector saw, so overlays must position by fraction rather than raw pixels.
 */
export interface BirdBoundingBox {
    x1: number;
    y1: number;
    x2: number;
    y2: number;
    conf: number;
    img_w: number;
    img_h: number;
    area_frac?: number;
}

/**
 * Primary subject geometry for local eyes/head diagnostics: the authoritative, fresh `bird`
 * selection and its current `bird_head_pose` keypoints, as the backend's diagnostics read them.
 * Coordinates are 0..1 of the display-oriented frame of `display_width` x `display_height`.
 */
export interface HeadGeometry {
    region: [number, number, number, number];
    display_width: number;
    display_height: number;
    keypoints: Array<{ name: string; x: number; y: number; confidence: number; visible: boolean }>;
}

export type HeadGeometryResult = { geometry: HeadGeometry; reason?: undefined } | { geometry: null; reason: string };

/**
 * Shadow subject keypoints for one image (backend #426): the current `bird_head_pose` run on the
 * primary region of the current `bird` localization run. `x`/`y` are 0..1 of the display-oriented
 * frame whose size is `display_width` x `display_height`.
 */
export interface EyeKeypoint {
    name: 'left_eye' | 'right_eye';
    x: number;
    y: number;
    confidence: number | null;
}

export interface ImageEyeKeypoints {
    display_width: number;
    display_height: number;
    points: EyeKeypoint[];
}

export interface ImageDetail extends ImageRow {
    job_id?: string;
    file_type?: string;
    score?: number;
    score_koniq?: number;
    score_paq2piq?: number;
    model_scores?: Record<string, number>;
    title?: string;
    description?: string;
    keywords?: string;
    metadata?: string;
    model_version?: string;
    image_hash?: string;
    folder_id?: number;
    stack_id?: number;
    sub_stack_id?: number;
    burst_uuid?: string;
    win_path?: string;
    file_exists?: boolean;
    bird_bbox?: BirdBoundingBox | null;
}

export interface ImageUpdates {
    title?: string;
    description?: string;
    rating?: number;
    label?: string;
    keywords?: string;
}

export interface FolderRow {
    id: number;
    path: string;
    parent_id: number | null;
    is_fully_scored: number;
    image_count: number;
}

export interface StackRow extends ImageRow {
    rep_image_id?: number | null;
    stack_id?: number | null;
    stack_key?: number;
    image_count?: number;
    pick_count?: number;
    reject_count?: number;
    sort_value?: number;
}

export interface SubStackRow extends ImageRow {
    /** Representative image id for the card; use sub_stack_id for the persisted sub-stack id. */
    id: number;
    sub_stack_id: number | null;
    sub_stack_key?: number;
    stack_id: number;
    name?: string | null;
    best_image_id?: number | null;
    level1_space?: string | null;
    level2_visual_space?: string | null;
    level2_semantic_space?: string | null;
    policy_version?: string | null;
    image_count?: number;
    pick_count?: number;
    reject_count?: number;
    created_at?: string;
    is_ungrouped_sub_stack?: boolean;
}

export interface NefPreviewResult {
    success: boolean;
    buffer?: Uint8Array;
    fallback?: boolean;
    error?: string;
}

export interface DuplicatePair {
    image_id_a: number;
    image_id_b: number;
    similarity: number;
    file_path_a: string;
    file_path_b: string;
}

export interface DuplicateResponse {
    success: boolean;
    data?: {
        duplicates: DuplicatePair[];
    };
    message?: string;
}

export type DatabaseEngine = 'postgres' | 'api';

export interface PostgresSslConfig {
    enabled?: boolean;
    rejectUnauthorized?: boolean;
    ca?: string;
    cert?: string;
    key?: string;
}

export interface PostgresPoolConfig {
    min?: number;
    max?: number;
    idleTimeoutMillis?: number;
    connectionTimeoutMillis?: number;
}

export interface PostgresConfig {
    host: string;
    port: number;
    database: string;
    user: string;
    password?: string;
    ssl?: boolean | PostgresSslConfig;
    pool?: PostgresPoolConfig;
}



export interface PostgresDatabaseConfig {
    engine: 'postgres';
    /** @deprecated Prefer `engine`. Kept for backward compatibility with older configs/branches. */
    provider?: 'postgres';
    postgres: PostgresConfig;
}

export interface ApiDatabaseConfig {
    engine: 'api';
    /** @deprecated Prefer `engine`. Kept for backward compatibility with older configs/branches. */
    provider?: 'api';
    api: {
        url?: string;
        timeout?: number;
        dialect?: 'postgres';
        /** SQL shape the gallery builds; align with backend database.engine (default postgres). */
        sqlDialect?: 'postgres';
    };
}

export type DatabaseConfig = PostgresDatabaseConfig | ApiDatabaseConfig;

/** Normalized config returned by config loaders/normalizers. */
export type NormalizedAppConfig = Omit<AppConfig, 'database'> & {
    database: DatabaseConfig;
};

export interface AppConfig {
    /** Opt-in SQL compatibility view (backend migration 0043); restart after changing. */
    localization?: { read_normalized_first?: boolean };
    database?: DatabaseConfig;
    dev?: {
        url?: string;
    };
    api?: {
        url?: string;
        /** Host-reachable base URL for “open in browser” links when `url` is Docker-internal only. */
        browserUrl?: string;
        port?: number;
        host?: string;
    };

    selection?: Record<string, unknown>;
    /** Optional path remaps for renamed backend folders (thumbnail JPEG locations) */
    paths?: {
        thumbnail_path_remap?: Array<{ from: string; to: string }>;
        /** Default true: map .../image-scoring{,-backend}/thumbnails/ → .../image-scoring-pipeline/thumbnails/ */
        remap_legacy_image_scoring_thumbnails?: boolean;
        /** Absolute thumbnails root (your local path from config) */
        thumbnail_base_dir?: string;
    };
    lightModeRootFolder?: string;
    /** Sync: copy new photos from external drives into a structured local folder tree. */
    sync?: {
        /** Destination root where synced photos are stored (e.g. "D:\\Photos"). */
        destinationRoot?: string;
    };
    /** @deprecated Legacy open record; use BackupSettings for typed keys. */
    backup?: BackupSettings & Record<string, unknown>;
    [key: string]: unknown;
}

/** One directory entry from `fs:read-dir` (filesystem light mode). */
export interface FsDirEntry {
    name: string;
    path: string;
}

/** Result of paginated `fs:read-dir`. */
export interface FsReadDirResult {
    dirPath: string;
    directories: FsDirEntry[];
    images: FsDirEntry[];
    totalImageCount: number;
    rootPath: string;
}

/** Normalized metadata for folder-mode viewer (EXIF + merged XMP sidecar). */
export interface FileImageMetadataDetail {
    title?: string;
    description?: string;
    keywords?: string;
    rating: number;
    label: string | null;
    exif_iso?: number | null;
    exif_shutter?: string | null;
    exif_aperture?: string | null;
    exif_focal_length?: string | null;
    exif_model?: string | null;
    exif_lens_model?: string | null;
    af_metadata?: AFMetadata | null;
}

export interface FileImageMetadataResult {
    tags: Record<string, unknown>;
    detail: FileImageMetadataDetail;
}
/** Outcome of copying original files to a folder (#239). */
export interface ExportOriginalsResult {
    total: number;
    copied: number;
    failed: { file: string; error: string }[];
    cancelled: boolean;
}

export interface ExportImageContext {
    imageBytes: number[];
    mimeType: string;
    fileName: string;
    id: number;
    sourcePath: string;
    imageUuid: string | null;
    /** True when pixels were physically re-oriented to match preview. */
    pixelNormalizationApplied?: boolean;
    /** Optional: original orientation read from the preview (for diagnostic logging). */
    previewOrientation?: number | string;
}

export interface ExportExifResult {
    success: boolean;
    filePath?: string;
    error?: string;
}

// -- Backup Feature Types --

export interface BackupTargetInfo {
    exists: boolean;
    imageCount: number;
    lastBackup: string | null;
    bytes: number;
    freeBytes?: number | null;
    capacityBytes?: number | null;
    usableBytes?: number | null;
    /** Space kept free on the destination (`backup.reserveFraction` × capacity). */
    freeBufferBytes?: number | null;
    /** Present when target resolves to a known drive session with prior backup. */
    lastBackupSessionAt?: string | null;
    /** Fleet position declared by this destination's manifest (null when standalone). */
    driveOrdinal?: number | null;
    fleetSize?: number | null;
    /** Fleet settings declared by this destination's manifest. */
    fleetOptions?: BackupFleetOptions;
}

export interface BackupManifestEntry {
    id: number;
    relPath: string;
    score: number;
    size: number;
    hash: string;
    /** Version 2: size of the sidecar on the drive, 0 when there is none. */
    xmpSize?: number;
    /** Version 2: modification time (ms) of the library sidecar that was copied. */
    xmpMtime?: number;
    /** SHA-256 of the photo's bytes, checked against the original when this run copied it. */
    sha256?: string;
}

export interface BackupManifest {
    /** Absent = version 1. See electron/backupManifest.ts. */
    version?: number;
    updatedAt: string;
    /** Version 2: when every file on the drive was last measured. */
    lastFullScanAt?: string;
    /**
     * 1-based position of this drive within a multi-drive backup fleet. Set together with
     * `fleetSize` via `backup:set-fleet-identity`; absent means standalone.
     */
    driveOrdinal?: number;
    /** Total drives in the fleet. Absent or 1 disables distribution for this destination. */
    fleetSize?: number;
    /** Holds only the top photos of each burst (e.g. a network copy outside the numbered fleet). */
    mirrorOnly?: boolean;
    /** This drive also keeps rejected photos. */
    archiveRejected?: boolean;
    /** Upper bound on photo bytes stored here. */
    capacityLimitBytes?: number;
    images: BackupManifestEntry[];
}

/** Per-drive settings saved with the fleet position. */
export interface BackupFleetOptions {
    mirrorOnly?: boolean;
    archiveRejected?: boolean;
    /** null or 0 removes the limit. */
    capacityLimitBytes?: number | null;
}

export interface BackupSettings {
    minScore?: number;
    diversityLambda?: number;
    maxPerCluster?: number;
    crossDayDedup?: boolean;
    pairBatchSize?: number;
    pruneStaleFiles?: boolean;
    pruneDroppedForSpace?: boolean;
    reserveFraction?: number;
    includeCurated?: boolean;
    rotateLowScores?: boolean;
    rotateScoreMargin?: number;
    distributionEnabled?: boolean;
    mirrorTopN?: number;
    replaceChanged?: boolean;
}

export interface BackupPreviewInfo {
    minScore: number;
    candidateCount: number;
    plannedCount: number;
    /** False when the exact plan was deferred to run time (additive fast path). */
    plannedComputed: boolean;
    manifestCount: number;
    pruneStaleFiles: boolean;
    pruneDroppedForSpace: boolean;
    /** Files that would be deleted when pruneStaleFiles is enabled. */
    wouldDeleteFiles: number;
    /** Destination copies that would be deleted for insufficient space (pruneDroppedForSpace). */
    wouldDeleteDroppedForSpace: number;
    /** Fleet position this preview was computed for (1/1 when standalone). */
    driveOrdinal?: number;
    fleetSize?: number;
    /** Planned items copied to every drive in the fleet (curated picks + cluster leaders). */
    mirrorCount?: number;
    /** Planned items that are this drive's exclusive slice. */
    shardCount?: number;
    /** Planned items owned by another drive, kept only as leftover-space backfill. */
    offshardCount?: number;
    /** Prebuild manifest rows (id 0) protected from deletion unless confirmed. */
    prebuildProtectedCount: number;
    requiresConfirm: boolean;
    manifestPrunedCount: number;
    roughFillRatio?: number;
    effectiveMaxPerCluster?: number;
    /** Resident files that would be rotated out when rotateLowScores is enabled. */
    wouldRotateOut?: number;
    /** Exact fleet plan for this drive; present only for a fleet destination. */
    fleetPlan?: BackupFleetSummary;
}

/** Counts of one fleet plan. */
export interface BackupFleetSummary {
    copies: number;
    copyBytes: number;
    removals: number;
    removalBytes: number;
    present: number;
    /** Copies that differ in size from the library file; kept as they are. */
    changedKept: number;
    /** Files that match no library photo; kept as they are. */
    unknownKept: number;
    omitted: number;
    sidecars: number;
    /** CSV with every photo to add, delete or skip, and why. */
    listPath?: string;
}

export interface BackupRunOptions {
    targetPath: string;
    /** Required when prune would delete > threshold files. */
    confirmMassDelete?: boolean;
}

export interface ScoredImageForBackup {
    id: number;
    path: string;
    file_name: string;
    composite_score: number;
    image_hash: string | null;
    stack_id: number | null;
    capture_date: string | null;
    /** True when curated pick (pick_status / Green|Blue|Purple). */
    is_pick?: boolean;
    /** True when rejected (pick_status -1, or a Red label with no pick status). */
    is_rejected?: boolean;
}

export interface BackupProgress {
    phase: 'scanning' | 'deduplicating' | 'calculating' | 'copying' | 'cleaning' | 'done';
    current: number;
    total: number;
    detail?: string;
}

export type BackupRejectReason = 'stack' | 'cluster' | 'layout' | 'missing-source' | 'space';

export interface BackupResult {
    copied: number;
    skipped: number;
    deduplicated: number;
    errors: string[];
    /** Files deleted from disk because they are no longer in the selection (pruneStaleFiles). */
    staleRemoved: number;
    /** Manifest rows removed that are not in the current plan. */
    manifestPruned: number;
    /** Prebuild (id 0) entries kept on disk despite being stale. */
    prebuildProtected: number;
    /** Candidates not copied/deleted on disk when over budget (see pruneDroppedForSpace). */
    droppedForSpace: number;
    /** Non-fatal issues (e.g. similarity query failures). */
    warnings?: string[];
    /** Phantom rows dropped / orphans adopted during reconcile. */
    reconcileDroppedMissing?: number;
    reconcileAdopted?: number;
    /** Files rotated out for higher-scoring admits. */
    rotatedOut?: number;
    /** Aggregate reject counts by reason. */
    rejectReasons?: Partial<Record<BackupRejectReason, number>>;
    emptyDirsPruned?: number;
    /** Existing copies that differ in size from the library file and were left alone. */
    changedKept?: number;
    /** Fleet placement summary; absent on a standalone destination. */
    distribution?: {
        ordinal: number;
        size: number;
        /** Copied here because every drive keeps them. */
        mirrored: number;
        /** Copied here as this drive's exclusive slice. */
        sharded: number;
        /** Another drive's slice, admitted only because space was left over. */
        offshardBackfilled: number;
    };
}

/** Report from backup:verify-target. */
export interface BackupVerifyReport {
    manifestRows: number;
    presentOnDisk: number;
    missingOnDisk: number;
    missingBytes: number;
    missingPrebuild: number;
    orphanFiles: number;
    xmpOnlyDirs: number;
}

// -- Pipeline phase types --

export type PipelinePhaseCode = 'indexing' | 'metadata' | 'scoring' | 'culling' | 'keywords';
export type PipelinePhaseStatusValue = 'not_started' | 'running' | 'done' | 'skipped' | 'failed';

export interface ImagePhaseStatus {
    code: PipelinePhaseCode;
    status: PipelinePhaseStatusValue;
    started_at: string | null;
    finished_at: string | null;
    updated_at: string | null;
    last_error: string | null;
    attempt_count: number;
}

// -- Sync Feature Types --

export interface SyncCandidate {
    sourcePath: string;
    fileName: string;
    dateStr: string;
    camera: string;
    lens: string;
    imageUuid: string | null;
    captureKey?: string | null;
}

export interface SyncPreviewResult {
    thresholdDate: string | null;
    destinationRoot: string;
    scanned: number;
    skipped: number;
    wouldCopy: number;
    importOnly: number;
    newFolders: string[];
    errors: string[];
    candidates: SyncCandidate[];
}

export interface SyncRunResult {
    scanned: number;
    copied: number;
    imported: number;
    skipped: number;
    folders: number;
    errors: string[];
    thresholdDate: string | null;
    /** True when sync:cancel stopped the copying early; the counts cover what was done before it. */
    cancelled?: boolean;
    processing?: Array<{
        method: 'api' | 'queue' | 'none';
        jobId?: string | number;
        queuedCount?: number;
        reason?: 'api-unavailable' | 'api-error';
        error?: string;
    }>;
}

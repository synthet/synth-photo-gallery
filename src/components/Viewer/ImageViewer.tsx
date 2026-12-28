import React, { useEffect, useState, useCallback, useRef } from 'react';
import { X, Star, FileText, Edit2, Trash2, Save, RotateCcw, AlertTriangle, FolderOpen, Tag, Loader2, Crosshair, Scan, Eye } from 'lucide-react';
import styles from './ImageViewer.module.css';
import { AFReticleOverlay } from '../Shared/AFReticleOverlay';
import { CustomMetadataPanel } from './CustomMetadataPanel';
import { SimilarSearchDrawer } from './SimilarSearchDrawer';
import { ConfirmDialog } from '../Shared/ConfirmDialog';
import { BirdBoxOverlay } from '../Shared/BirdBoxOverlay';
import { EyeKeypointsOverlay } from '../Shared/EyeKeypointsOverlay';
import { hasDrawableEyes } from '../Shared/eyeKeypoints';
import { useEyeKeypoints, useShowEyes } from '../../hooks/useEyeKeypoints';
import { useShowFocusPoint } from '../../hooks/useShowFocusPoint';
import { BACKEND_UNAVAILABLE_HINT, useBackendUnavailable } from '../../store/useBackendStatusStore';
import { useDiagnostics } from '../../hooks/useDiagnostics';
import { diagnosticsTransport } from '../../services/diagnosticsTransport';
import { createLocalDiagnosticsTransport, type LocalDiagnosticsTransport } from '../../services/localDiagnostics/transport';
import { createWorkerEngine } from '../../services/localDiagnostics/workerEngine';
import { DiagnosticControls, DiagnosticLegend } from '../Diagnostics/DiagnosticControls';
import { ReviewPanel } from '../Evidence/ReviewPanel';
import { DiagnosticOverlays } from '../Diagnostics/DiagnosticOverlays';
import { useNotificationStore } from '../../store/useNotificationStore';
import { apiBaseUrlForExternalOpen } from '../../utils/apiBaseUrlForBrowser';
import { useKeyboardLayer } from '../../hooks/useKeyboardLayer';
import { usePropagateTags } from '../../hooks/useDatabase';
import { toMediaUrl } from '../../utils/mediaUrl';
import { formatShutterSpeedDisplay } from '../../utils/formatShutterSpeed';
import { bridge } from '../../bridge';
import { STAGE_DISPLAY } from '../../constants/pipelineLabels';
import type { AFMetadata, BirdBoundingBox, FileImageMetadataResult, ImagePhaseStatus } from '../../../electron/types';
import type { TagPropagationRequest } from '../../../electron/apiTypes';
import { bakeExifOrientationToBlob } from '../../utils/exportImageBake';
import { pickServerFilesystemPath } from '../../utils/pickServerFilesystemPath';

interface Image {
    id: number;
    file_path: string;
    file_name: string;
    score_general: number;
    score_technical?: number;
    score_aesthetic?: number;
    score_spaq?: number;
    score_ava?: number;
    score_liqe?: number;
    score_topiq?: number;
    score_arniqa?: number;
    clip_quality_v0_score?: number;
    rating: number;
    label: string | null;
    created_at?: string;
    thumbnail_path?: string;
    title?: string;
    description?: string;
    keywords?: string;
    stack_id?: number | null;
    burst_uuid?: string;
    job_id?: string;
    folder_id?: number;
    win_path?: string;
    file_exists?: boolean;
    image_uuid?: string;
    bird_bbox?: BirdBoundingBox | null;

    exif_iso?: number | null;
    exif_shutter?: string | null;
    exif_aperture?: string | null;
    exif_focal_length?: string | null;
    exif_model?: string | null;
    exif_lens_model?: string | null;
    af_metadata?: AFMetadata | null;
}

interface ImageViewerProps {
    image: Image;
    onClose: () => void;
    allImages?: Image[];
    currentIndex?: number;
    onNavigate?: (newIndex: number) => void;
    onDelete?: (id: number) => void;
    onOpenFolder?: (folderId: number) => void;
    onOpenImageById?: (id: number) => Promise<boolean>;
    /** When grid rows lack folder_id, fall back to the sidebar selection. */
    fallbackFolderId?: number;
    /** When set (e.g. opening viewer from a “similar” entry), opens the similar-images drawer for this id */
    initialSimilarSearchImageId?: number | null;
    /** Read-only: no DB fetch, no edits, no similar search (filesystem-only / light mode). */
    readOnlyFilesystemMode?: boolean;
}

const PHASE_DISPLAY_ORDER: Array<{ code: ImagePhaseStatus['code']; label: string }> = [
    { code: 'indexing', label: STAGE_DISPLAY.indexing.name },
    { code: 'metadata', label: STAGE_DISPLAY.metadata.name },
    { code: 'scoring', label: STAGE_DISPLAY.scoring.name },
    { code: 'culling', label: STAGE_DISPLAY.culling.name },
    { code: 'keywords', label: STAGE_DISPLAY.keywords.name },
];

const PHASE_STATUS_LABEL: Record<ImagePhaseStatus['status'], string> = {
    not_started: 'Pending',
    running: 'Running',
    done: 'Completed',
    skipped: 'Skipped',
    failed: 'Failed',
};

const PHASE_STATUS_COLOR: Record<ImagePhaseStatus['status'], string> = {
    not_started: '#ffa726',
    running: '#42a5f5',
    done: 'var(--color-success)',
    skipped: '#9e9e9e',
    failed: '#ef5350',
};

interface PhaseHeuristicImage {
    score_general?: number | null;
    rating?: number;
    label?: string | null;
    keywords?: string;
}

/**
 * Renders the Phases sidebar. Prefers authoritative `image_phase_status` rows;
 * while those are loading (or missing), falls back to legacy heuristics so the
 * panel never goes blank.
 */
const renderPhaseRows = (
    phaseStatuses: ImagePhaseStatus[] | null,
    exifData: object | null | undefined,
    image: PhaseHeuristicImage,
): React.ReactElement[] => {
    if (phaseStatuses && phaseStatuses.length > 0) {
        const byCode = new Map(phaseStatuses.map((r) => [r.code, r]));
        return PHASE_DISPLAY_ORDER.map(({ code, label }) => {
            const row = byCode.get(code);
            const status = row?.status ?? 'not_started';
            return (
                <div key={code} style={{ display: 'flex', justifyContent: 'space-between' }}>
                    <span style={{ color: '#888' }}>{label}:</span>
                    <span
                        style={{ color: PHASE_STATUS_COLOR[status] }}
                        title={row?.last_error ?? undefined}
                    >
                        {PHASE_STATUS_LABEL[status]}
                    </span>
                </div>
            );
        });
    }
    // Fallback heuristics (until phase_statuses arrives or when DB lookup failed)
    const heuristic = {
        metadata: !!exifData,
        scoring: image.score_general !== null && image.score_general !== undefined,
        culling: (image.rating ?? 0) > 0 || (!!image.label && image.label !== 'None'),
        keywords: !!image.keywords,
    };
    return [
        <div key="metadata" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#888' }}>{STAGE_DISPLAY.metadata.name}:</span>
            <span style={{ color: heuristic.metadata ? 'var(--color-success)' : '#ffa726' }}>
                {heuristic.metadata ? 'Extracted' : 'Pending'}
            </span>
        </div>,
        <div key="scoring" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#888' }}>{STAGE_DISPLAY.scoring.name}:</span>
            <span style={{ color: heuristic.scoring ? 'var(--color-success)' : '#ffa726' }}>
                {heuristic.scoring ? 'Completed' : 'Pending'}
            </span>
        </div>,
        <div key="culling" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#888' }}>{STAGE_DISPLAY.culling.name}:</span>
            <span style={{ color: heuristic.culling ? 'var(--color-success)' : '#ffa726' }}>
                {heuristic.culling ? 'Completed' : 'Pending'}
            </span>
        </div>,
        <div key="keywords" style={{ display: 'flex', justifyContent: 'space-between' }}>
            <span style={{ color: '#888' }}>{STAGE_DISPLAY.keywords.name}:</span>
            <span style={{ color: heuristic.keywords ? 'var(--color-success)' : '#ffa726' }}>
                {heuristic.keywords ? 'Completed' : 'Pending'}
            </span>
        </div>,
    ];
};

const isWebSafe = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    return ['jpg', 'jpeg', 'png', 'gif', 'webp', 'bmp', 'svg'].includes(ext);
};

const isRaw = (filename: string) => {
    const ext = filename.split('.').pop()?.toLowerCase() || '';
    return ['nef', 'nrw', 'cr2', 'cr3', 'arw', 'orf', 'rw2', 'dng'].includes(ext);
};

const normalizeKeywords = (keywords: string): string => (
    keywords
        .split(',')
        .map(tag => tag.trim())
        .filter(tag => tag.length > 0)
        .join(', ')
);

type SuggestionDecision = 'pending' | 'accepted' | 'rejected';

interface SuggestedKeywordRow {
    keyword: string;
    confidence: number;
    decision: SuggestionDecision;
}

const LOCAL_REJECTION_KEY = 'image-viewer-tag-rejections-v1';
const HIGH_CONFIDENCE_THRESHOLD = 0.85;
const SIMILAR_SEARCH_ENABLED = true;

const parseKeywordText = (keywords?: string | null): string[] => (
    (keywords || '')
        .split(',')
        .map(tag => tag.trim())
        .filter(Boolean)
);

const confidenceToPercent = (confidence: number): string =>
    `${Math.round(confidence * 100)}%`;

const getFolderPathFromFilePath = (filePath?: string): string | null => {
    if (!filePath) return null;
    const normalized = filePath.replace(/[\\/]+$/, '');
    const lastSeparator = Math.max(normalized.lastIndexOf('/'), normalized.lastIndexOf('\\'));

    if (lastSeparator < 0) return null;
    if (lastSeparator === 0) return normalized[0];
    if (lastSeparator === 2 && /^[a-zA-Z]:[\\/]/.test(normalized)) {
        return normalized.slice(0, 3);
    }

    return normalized.slice(0, lastSeparator);
};

const ScoreBar = ({ label, value, color = 'var(--color-warning)' }: { label: string, value: number, color?: string }) => (
    <div style={{ marginBottom: 10 }}>
        <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.8em', color: '#888', textTransform: 'uppercase', marginBottom: 2 }}>
            <span>{label}</span>
            <span>{Math.round(value * 100)}%</span>
        </div>
        <div style={{ height: 4, background: '#333', borderRadius: 2, overflow: 'hidden' }}>
            <div style={{ width: `${value * 100}%`, height: '100%', background: color }} />
        </div>
    </div>
);

interface ExifData {
    ISO?: number;
    ShutterSpeed?: string;
    Aperture?: number;
    FocalLength?: string;
    Model?: string;
    LensModel?: string;
    af_metadata?: AFMetadata | null;
}

export const ImageViewer: React.FC<ImageViewerProps> = ({
    image: initialImage,
    onClose,
    allImages = [],
    currentIndex = 0,
    onNavigate,
    onDelete,
    onOpenFolder,
    onOpenImageById,
    fallbackFolderId,
    initialSimilarSearchImageId = null,
    readOnlyFilesystemMode = false,
}) => {
    const [image, setImage] = React.useState<Image>(initialImage);
    const [detailsLoaded, setDetailsLoaded] = React.useState(() => readOnlyFilesystemMode || true);
    const [detailsRefreshing, setDetailsRefreshing] = React.useState(() => !readOnlyFilesystemMode);
    const [detailsError, setDetailsError] = React.useState<string | null>(null);
    const [exifData, setExifData] = React.useState<ExifData | null>(null);
    const [exifLoading, setExifLoading] = React.useState(false);
    const [isDeleteDialogOpen, setIsDeleteDialogOpen] = React.useState(false);
    const showFocusPoint = useShowFocusPoint();
    // AI keyword suggestions, tag propagation and the backend detail view need the backend.
    const backendUnavailable = useBackendUnavailable();
    const addNotification = useNotificationStore(state => state.addNotification);
    /**
     * One exiftool read per file, shared by every run of the EXIF effect. The
     * effect re-runs when DB details merge in; caching the promise (instead of a
     * "fetched" flag) lets the re-run pick up a read that the cancelled run started.
     */
    const fileMetadataReadRef = useRef<{ path: string; promise: Promise<FileImageMetadataResult | null> } | null>(null);
    const readFileMetadataOnce = useCallback((filePath: string): Promise<FileImageMetadataResult | null> => {
        if (fileMetadataReadRef.current?.path !== filePath) {
            const promise = typeof bridge.readImageMetadata === 'function'
                ? bridge.readImageMetadata(filePath).catch((e: unknown) => {
                    console.error('[ImageViewer] readImageMetadata failed', e);
                    return null;
                })
                : Promise.resolve(null);
            fileMetadataReadRef.current = { path: filePath, promise };
        }
        return fileMetadataReadRef.current.promise;
    }, []);
    const activeAfMetadata = exifData?.af_metadata || image.af_metadata;

    const serverFsPath = React.useMemo(
        () => pickServerFilesystemPath(image.file_path, image.win_path),
        [image.file_path, image.win_path],
    );

    const openFolderId = image.folder_id ?? fallbackFolderId;

    const [isExportingExif, setIsExportingExif] = useState(false);
    const handleExportExif = useCallback(async () => {
        const target = serverFsPath || image.file_path || image.win_path;
        if (!target) {
            addNotification('No file path available for EXIF export', 'warning');
            return;
        }
        setIsExportingExif(true);
        try {
            const result = await bridge.exportExif(target);
            if (!result.success && result.error && result.error !== 'Export cancelled') {
                addNotification(`Export EXIF failed: ${result.error}`, 'error');
            }
        } catch (err: unknown) {
            const msg = err instanceof Error ? err.message : String(err);
            addNotification(`Export EXIF failed: ${msg}`, 'error');
        } finally {
            setIsExportingExif(false);
        }
    }, [addNotification, image.file_path, image.win_path, serverFsPath]);

    const handleOpenBackend = useCallback(async () => {
        try {
            const config = await bridge.getApiConfig();
            const url = `${apiBaseUrlForExternalOpen(config)}/ui/images/${image.id}`;
            await bridge.openExternalUrl(url);
        } catch (err) {
            console.error('[ImageViewer] Failed to open backend URL:', err);
            addNotification('Failed to open backend detail view', 'error');
        }
    }, [image.id, addNotification]);

    const showEyes = useShowEyes();
    const enableEyes = useCallback(() => { void bridge.setShowEyes(true); }, []);
    const [previewSrc, setPreviewSrc] = React.useState<string>('');
    // Backend offline: compute what the gallery can from the preview it shows (and DB keypoints).
    // Owned by an effect (not useMemo) so StrictMode remounts get a fresh, undisposed transport.
    const [localDiagnostics, setLocalDiagnostics] = useState<LocalDiagnosticsTransport | null>(null);
    useEffect(() => {
        if (!previewSrc) {
            setLocalDiagnostics(null);
            return;
        }
        const transport = createLocalDiagnosticsTransport(previewSrc, createWorkerEngine(), id => bridge.getHeadGeometry(id));
        setLocalDiagnostics(transport);
        return () => transport.dispose();
    }, [previewSrc]);
    const diagnostics = useDiagnostics(readOnlyFilesystemMode ? 0 : image.id, diagnosticsTransport, showEyes, enableEyes, localDiagnostics);
    const { cyclePeaking, quickTogglePeaking, setOpen: setDiagnosticsOpen, toggle: toggleDiagnostic } = diagnostics;
    const [loadedDiagnosticPreview, setLoadedDiagnosticPreview] = useState<string | null>(null);
    const exportEvidence = useCallback(() => {
        void (async () => {
            try {
                const directory = await bridge.selectDirectory();
                if (!directory) return;
                const result = await bridge.exportEvidencePack(image.id, directory);
                addNotification(`Evidence pack saved: ${result.path}`, 'success');
            } catch { addNotification('Could not export evidence pack', 'error'); }
        })();
    }, [image.id, addNotification]);

    useKeyboardLayer('drawer', useCallback((e: KeyboardEvent) => {
        const target = e.target as HTMLElement | null;
        if (target?.closest('input, textarea, select, [contenteditable="true"]')) return false;
        if ((e.key === 'p' || e.key === 'P') && !readOnlyFilesystemMode && !e.ctrlKey && !e.altKey && !e.metaKey) {
            if (e.shiftKey) quickTogglePeaking(); else cyclePeaking();
            return true;
        }
        if (e.key === 'Escape') {
            onClose();
            return true;
        } else if (e.key === 'ArrowLeft' && onNavigate && currentIndex > 0) {
            onNavigate(currentIndex - 1);
            return true;
        } else if (e.key === 'ArrowRight' && onNavigate && allImages && currentIndex < allImages.length - 1) {
            onNavigate(currentIndex + 1);
            return true;
        } else if ((e.key === 'f' || e.key === 'F') && !e.ctrlKey && !e.altKey && !e.metaKey) {
            void bridge.setShowFocusPoint(!showFocusPoint);
            return true;
        } else if ((e.key === 'e' || e.key === 'E') && !e.ctrlKey && !e.altKey && !e.metaKey && !readOnlyFilesystemMode) {
            setDiagnosticsOpen(value => !value);
            return true;
        } else if (!readOnlyFilesystemMode && !e.ctrlKey && !e.altKey && !e.metaKey && e.key >= '1' && e.key <= '5') {
            if (e.key === '1') void bridge.getShowBoundingBox().then(value => bridge.setShowBoundingBox(!value));
            else if (e.key === '3') void bridge.setShowEyes(!showEyes);
            else toggleDiagnostic(e.key === '2' ? 'mask' : e.key === '4' ? 'sharpness' : 'noise');
            return true;
        }
        return false;
    }, [onClose, onNavigate, currentIndex, allImages, cyclePeaking, quickTogglePeaking, setDiagnosticsOpen, toggleDiagnostic, readOnlyFilesystemMode, showFocusPoint, showEyes]), !isDeleteDialogOpen);

    const currentIdRef = useRef(initialImage.id);

    // Update image when navigating. Only update when target image ID changes to avoid
    // infinite loops when parent passes a new allImages array reference each render.
    useEffect(() => {
        if (currentIndex >= 0 && allImages && allImages[currentIndex]) {
            const target = allImages[currentIndex];
            if (currentIdRef.current !== target.id) {
                currentIdRef.current = target.id;
                setImage(target);
                setDetailsLoaded(true);
                setDetailsRefreshing(!readOnlyFilesystemMode);
                setDetailsError(null);
            }
        } else if (currentIndex === -1) {
            if (currentIdRef.current !== initialImage.id) {
                currentIdRef.current = initialImage.id;
                setImage(initialImage);
                setDetailsLoaded(true);
                setDetailsRefreshing(!readOnlyFilesystemMode);
                setDetailsError(null);
            }
        }
    }, [currentIndex, allImages, initialImage, readOnlyFilesystemMode]);

    // Fetch full details
    useEffect(() => {
        if (readOnlyFilesystemMode) {
            setDetailsLoaded(true);
            setDetailsRefreshing(false);
            setDetailsError(null);
            return;
        }
        let active = true;
        const fetchDetails = async () => {
            setDetailsError(null);
            setDetailsRefreshing(true);
            try {
                console.log(`[ImageViewer] Fetching details for image ID: ${image.id}`);
                const details = await bridge.getImageDetails(image.id);
                
                if (!active) return;

                if (details) {
                    setImage((prev) => ({ ...prev, ...details }));
                    console.log('[ImageViewer] Details loaded successfully');
                } else {
                    console.warn('[ImageViewer] Image details returned null');
                    setDetailsError('Metadata not found');
                }
            } catch (e) {
                console.error("Failed to fetch image details:", e);
                if (active) setDetailsError('Fetch failed');
            } finally {
                if (active) {
                    setDetailsLoaded(true);
                    setDetailsRefreshing(false);
                }
            }
        };
        fetchDetails();
        return () => { active = false; };
    }, [image.id, readOnlyFilesystemMode]);

    // Folder mode: single merged metadata load (EXIF + optional .xmp sidecar)
    useEffect(() => {
        if (!readOnlyFilesystemMode) {
            return;
        }
        let active = true;
        const pathSchema = serverFsPath;
        setExifData(null);
        setExifLoading(true);
        if (!pathSchema) {
            setExifLoading(false);
            return;
        }
        void (async () => {
            try {
                const meta = typeof bridge.readImageMetadata === 'function' ? await bridge.readImageMetadata(pathSchema) : null;
                if (!active || !meta) return;
                const d = meta.detail;
                setImage((prev) => ({
                    ...prev,
                    title: d.title ?? prev.title,
                    description: d.description ?? prev.description,
                    keywords: d.keywords ?? prev.keywords,
                    rating: d.rating ?? prev.rating,
                    label: d.label ?? prev.label,
                    exif_iso: d.exif_iso ?? prev.exif_iso,
                    exif_shutter: d.exif_shutter ?? prev.exif_shutter,
                    exif_aperture: d.exif_aperture ?? prev.exif_aperture,
                    exif_focal_length: d.exif_focal_length ?? prev.exif_focal_length,
                    exif_model: d.exif_model ?? prev.exif_model,
                    exif_lens_model: d.exif_lens_model ?? prev.exif_lens_model,
                    af_metadata: d.af_metadata ?? prev.af_metadata,
                }));
                setExifData({
                    ISO: d.exif_iso ?? undefined,
                    ShutterSpeed: d.exif_shutter ?? undefined,
                    Aperture: d.exif_aperture ? Number(d.exif_aperture) : undefined,
                    FocalLength: d.exif_focal_length ?? undefined,
                    Model: d.exif_model ?? undefined,
                    LensModel: d.exif_lens_model ?? undefined,
                    af_metadata: d.af_metadata ?? undefined,
                });
            } catch (e) {
                console.error('[ImageViewer] readImageMetadata failed', e);
            } finally {
                if (active) setExifLoading(false);
            }
        })();
        return () => { active = false; };
    }, [readOnlyFilesystemMode, image.id, serverFsPath]);

    // Lazy load or use DB EXIF data
    useEffect(() => {
        if (readOnlyFilesystemMode) {
            return;
        }
        let active = true;
        setExifData(null);
        setExifLoading(false);

        // First check if EXIF is populated from our recent specific DB fetch
        if (
            image.exif_iso || image.exif_shutter || image.exif_aperture ||
            image.exif_focal_length || image.exif_model || image.exif_lens_model
        ) {
            setExifData({
                ISO: image.exif_iso || undefined,
                ShutterSpeed: image.exif_shutter || undefined,
                Aperture: image.exif_aperture ? Number(image.exif_aperture) : undefined,
                FocalLength: image.exif_focal_length || undefined,
                Model: image.exif_model || undefined,
                LensModel: image.exif_lens_model || undefined,
                af_metadata: image.af_metadata || undefined,
            });
            setExifLoading(false);
            // DB row predates af_metadata (no backfill): fall back to the file's MakerNotes.
            if (!image.af_metadata && serverFsPath) {
                void readFileMetadataOnce(serverFsPath).then((meta) => {
                    const af = meta?.detail?.af_metadata;
                    if (!active || !af) return;
                    setExifData((prev) => prev ? { ...prev, af_metadata: af } : { af_metadata: af });
                });
            }
            return;
        }

        const fetchExif = async () => {
            const pathSchema = serverFsPath;
            if (!pathSchema) {
                return;
            }

            setExifLoading(true);
            try {
                const meta = await readFileMetadataOnce(pathSchema);
                if (active && meta?.detail) {
                    const d = meta.detail;
                    setExifData({
                        ISO: d.exif_iso ?? undefined,
                        ShutterSpeed: d.exif_shutter ?? undefined,
                        Aperture: d.exif_aperture ? Number(d.exif_aperture) : undefined,
                        FocalLength: d.exif_focal_length ?? undefined,
                        Model: d.exif_model ?? undefined,
                        LensModel: d.exif_lens_model ?? undefined,
                        af_metadata: d.af_metadata ?? undefined,
                    });
                } else {
                    const exif = await bridge.readExif(pathSchema);
                    if (active && exif) {
                        setExifData({
                            ISO: exif.ISO as number | undefined,
                            ShutterSpeed: exif.ShutterSpeed as string | undefined,
                            Aperture: exif.Aperture as number | undefined,
                            FocalLength: exif.FocalLength as string | undefined,
                            Model: exif.Model as string | undefined,
                            LensModel: exif.LensModel as string | undefined
                        });
                    }
                }
            } catch (e) {
                console.error('Failed to parse lazy EXIF', e);
            } finally {
                if (active) {
                    setExifLoading(false);
                }
            }
        };

        fetchExif();
        return () => { active = false; };
    }, [
        image.id, serverFsPath, readOnlyFilesystemMode, image.exif_iso, image.exif_shutter,
        image.exif_aperture, image.exif_focal_length, image.exif_model, image.exif_lens_model,
        image.af_metadata, readFileMetadataOnce,
    ]);

    // Editing & Drawer State
    const [isEditing, setIsEditing] = useState(false);
    const effectiveEditing = !readOnlyFilesystemMode && isEditing;
    const { propagate, loading: propagateLoading } = usePropagateTags();
    const [suggestionRows, setSuggestionRows] = useState<SuggestedKeywordRow[]>([]);
    const [suggestionsLoading, setSuggestionsLoading] = useState(false);
    const [suggestionsLoadError, setSuggestionsLoadError] = useState<string | null>(null);
    const [isSimilarDrawerOpen, setIsSimilarDrawerOpen] = useState(false);
    const [similarSearchImageId, setSimilarSearchImageId] = useState<number | null>(null);

    useEffect(() => {
        if (readOnlyFilesystemMode || !SIMILAR_SEARCH_ENABLED) return;
        return bridge.onFindSimilarImages(() => {
            setSimilarSearchImageId(image.id);
            setIsSimilarDrawerOpen(true);
        });
    }, [image.id, readOnlyFilesystemMode]);
    const editKeywordsRef = useRef('');
    const [editForm, setEditForm] = useState({
        title: '',
        description: '',
        rating: 0,
        label: '',
        keywords: ''
    });
    const [suppressedByImage, setSuppressedByImage] = useState<Record<number, string[]>>(() => {
        try {
            const saved = localStorage.getItem(LOCAL_REJECTION_KEY);
            if (!saved) return {};
            const parsed = JSON.parse(saved) as Record<string, string[]>;
            return Object.fromEntries(
                Object.entries(parsed).map(([key, value]) => [Number(key), Array.isArray(value) ? value : []])
            );
        } catch {
            return {};
        }
    });

    useEffect(() => {
        localStorage.setItem(LOCAL_REJECTION_KEY, JSON.stringify(suppressedByImage));
    }, [suppressedByImage]);

    const extractSuggestedKeywords = useCallback((payload: unknown): SuggestedKeywordRow[] => {
        if (!payload || typeof payload !== 'object') {
            return [];
        }

        const data = payload as Record<string, unknown>;
        const candidates = (
            data.suggestions ||
            data.keywords ||
            (Array.isArray(data.images)
                ? (data.images as unknown[]).find(item => {
                    if (!item || typeof item !== 'object') return false;
                    const row = item as Record<string, unknown>;
                    return Number(row.image_id) === image.id || Number(row.id) === image.id;
                })
                : null) ||
            data.image ||
            data
        ) as unknown;

        const keywordRows = Array.isArray(candidates)
            ? candidates
            : (candidates && typeof candidates === 'object'
                ? ((candidates as Record<string, unknown>).suggestions ||
                    (candidates as Record<string, unknown>).keywords)
                : null);

        if (!Array.isArray(keywordRows)) {
            return [];
        }

        return keywordRows
            .map((item): SuggestedKeywordRow | null => {
                if (typeof item === 'string') {
                    return { keyword: item.trim(), confidence: 1, decision: 'pending' };
                }
                if (!item || typeof item !== 'object') return null;

                const row = item as Record<string, unknown>;
                const keyword = String(row.keyword ?? row.tag ?? row.name ?? '').trim();
                if (!keyword) return null;

                const confidenceCandidate = Number(row.confidence ?? row.score ?? row.similarity ?? 0);
                const confidence = Number.isFinite(confidenceCandidate) ? confidenceCandidate : 0;

                return { keyword, confidence, decision: 'pending' };
            })
            .filter((row): row is SuggestedKeywordRow => Boolean(row?.keyword));
    }, [image.id]);

    const loadSuggestedKeywords = useCallback(async () => {
        const folderPath = getFolderPathFromFilePath(serverFsPath);
        if (!folderPath) return;

        setSuggestionsLoading(true);
        setSuggestionsLoadError(null);
        try {
            const payload: TagPropagationRequest = {
                folder_path: folderPath,
                dry_run: true,
                k: 5,
                min_similarity: HIGH_CONFIDENCE_THRESHOLD,
                min_keyword_confidence: HIGH_CONFIDENCE_THRESHOLD,
                write_mode: 'replace_missing_only',
                max_keywords: 10,
            };
            const result = await bridge.api.propagateTags(payload);
            const existingKeywords = new Set(parseKeywordText(editKeywordsRef.current).map(tag => tag.toLowerCase()));
            const suppressedSet = new Set((suppressedByImage[image.id] || []).map(tag => tag.toLowerCase()));

            const nextRows = extractSuggestedKeywords(result?.data)
                .filter(row =>
                    row.confidence >= HIGH_CONFIDENCE_THRESHOLD &&
                    !existingKeywords.has(row.keyword.toLowerCase()) &&
                    !suppressedSet.has(row.keyword.toLowerCase())
                )
                .map(row => ({ ...row, decision: 'pending' as const }));

            setSuggestionRows(nextRows);
        } catch (e) {
            console.error('Failed to load keyword suggestions:', e);
            setSuggestionRows([]);
            const msg = e instanceof Error ? e.message : 'Failed to load suggestions';
            setSuggestionsLoadError(msg);
            addNotification(`AI keyword suggestions: ${msg}`, 'error');
        } finally {
            setSuggestionsLoading(false);
        }
    }, [addNotification, extractSuggestedKeywords, image.id, serverFsPath, suppressedByImage]);

    const persistKeywords = useCallback(async (keywords: string[]): Promise<boolean> => {
        const normalized = normalizeKeywords(keywords.join(', '));
        const success = await bridge.updateImageDetails(image.id, { keywords: normalized });
        if (!success) {
            addNotification('Failed to persist keywords', 'error');
            return false;
        }

        setImage(prev => ({ ...prev, keywords: normalized }));
        setEditForm(prev => ({ ...prev, keywords: normalized }));
        return true;
    }, [addNotification, image.id]);

    const handleAcceptSuggestion = useCallback(async (keyword: string) => {
        const existing = parseKeywordText(editForm.keywords);
        const existingSet = new Set(existing.map(item => item.toLowerCase()));
        if (!existingSet.has(keyword.toLowerCase())) {
            existing.push(keyword);
        }

        const persisted = await persistKeywords(existing);
        if (!persisted) return;

        setSuggestionRows(prev => prev.filter(row => row.keyword !== keyword));
    }, [editForm.keywords, persistKeywords]);

    const handleRejectSuggestion = useCallback((keyword: string) => {
        setSuggestionRows(prev => prev.filter(row => row.keyword !== keyword));
        setSuppressedByImage(prev => {
            const current = new Set((prev[image.id] || []).map(tag => tag.toLowerCase()));
            current.add(keyword.toLowerCase());
            return {
                ...prev,
                [image.id]: Array.from(current),
            };
        });
    }, [image.id]);

    const handleApplyAllSuggestions = useCallback(async () => {
        const accepted = suggestionRows
            .filter(row => row.decision === 'pending' && row.confidence >= HIGH_CONFIDENCE_THRESHOLD)
            .map(row => row.keyword);

        if (!accepted.length) {
            addNotification('No high-confidence suggestions to apply', 'warning');
            return;
        }

        const existing = parseKeywordText(editForm.keywords);
        const mergedMap = new Map(existing.map(item => [item.toLowerCase(), item]));
        accepted.forEach(keyword => mergedMap.set(keyword.toLowerCase(), keyword));
        const merged = Array.from(mergedMap.values());
        const persisted = await persistKeywords(merged);
        if (!persisted) return;

        setSuggestionRows(prev => prev.filter(row => !accepted.includes(row.keyword)));
    }, [addNotification, editForm.keywords, persistKeywords, suggestionRows]);

    useEffect(() => {
        if (!SIMILAR_SEARCH_ENABLED) {
            return;
        }
        if (initialSimilarSearchImageId != null) {
            setSimilarSearchImageId(initialSimilarSearchImageId);
            setIsSimilarDrawerOpen(true);
        }
    }, [initialSimilarSearchImageId]);

    useEffect(() => {
        editKeywordsRef.current = editForm.keywords;
    }, [editForm.keywords]);

    useEffect(() => {
        if (isEditing) {
            setEditForm({
                title: image.title || '',
                description: image.description || '',
                rating: image.rating || 0,
                label: image.label || 'None',
                keywords: image.keywords || ''
            });
        }
    }, [isEditing, image.title, image.description, image.rating, image.label, image.keywords]);

    useEffect(() => {
        if (!isEditing || readOnlyFilesystemMode) {
            setSuggestionRows([]);
            setSuggestionsLoadError(null);
            return;
        }
        if (backendUnavailable) {
            setSuggestionRows([]);
            setSuggestionsLoadError(BACKEND_UNAVAILABLE_HINT);
            return;
        }
        void loadSuggestedKeywords();
    }, [isEditing, readOnlyFilesystemMode, backendUnavailable, image.id, loadSuggestedKeywords]);

    const handleSave = async () => {
        try {
            const normalizedKeywords = normalizeKeywords(editForm.keywords);
            const updates = {
                title: editForm.title,
                description: editForm.description,
                rating: editForm.rating,
                label: editForm.label,
                keywords: normalizedKeywords
            };
            // Rewriting unchanged keywords would claim generated species tags as user edits.
            const keywordsChanged = normalizedKeywords !== normalizeKeywords(image.keywords || '');
            const { keywords: _unchanged, ...metadataOnly } = updates;
            const success = await bridge.updateImageDetails(image.id, keywordsChanged ? updates : metadataOnly);
            if (success) {
                setImage({ ...image, ...updates });
                setEditForm(prev => ({ ...prev, keywords: normalizedKeywords }));
                setIsEditing(false);
            } else {
                addNotification('Failed to save changes', 'error');
            }
        } catch (e) {
            console.error('Failed to update image:', e);
            addNotification('Error updating image', 'error');
        }
    };

    const handleDeleteClick = () => {
        setIsDeleteDialogOpen(true);
    };

    const handleDeleteConfirm = async () => {
        setIsDeleteDialogOpen(false);

        try {
            const success = await bridge.deleteImage(image.id);
            if (success) {
                if (onDelete) {
                    onDelete(image.id);
                } else {
                    onClose();
                }
            } else {
                addNotification('Failed to delete image', 'error');
            }
        } catch (e) {
            console.error('Failed to delete image:', e);
            addNotification('Error deleting image', 'error');
        }
    };

    const handlePropagateTags = useCallback(async () => {
        const normalizedKeywords = normalizeKeywords(editForm.keywords);
        const currentKeywords = normalizeKeywords(image.keywords || '');
        const folderPath = getFolderPathFromFilePath(serverFsPath);

        if (!folderPath) {
            addNotification('Cannot determine the current folder for tag propagation', 'warning');
            return;
        }

        if (!normalizedKeywords) {
            addNotification('Add at least one keyword before propagating tags', 'warning');
            return;
        }

        if (normalizedKeywords !== currentKeywords) {
            const saveSucceeded = await bridge.updateImageDetails(image.id, { keywords: normalizedKeywords });
            if (!saveSucceeded) {
                addNotification('Failed to save keywords before propagation', 'error');
                return;
            }

            setImage(prev => ({ ...prev, keywords: normalizedKeywords }));
            setEditForm(prev => ({ ...prev, keywords: normalizedKeywords }));
        }

        try {
            const result = await propagate({
                folder_path: folderPath,
                dry_run: false,
            });

            if (result?.success) {
                const propagated = Number(result.data?.propagated ?? 0);
                addNotification(`Propagated tags to ${propagated} images`, 'success');
                return;
            }

            addNotification(result?.message || 'Tag propagation did not complete', 'warning');
        } catch (e) {
            addNotification('Propagation failed', 'error');
            console.error('Propagation failed:', e);
        }
    }, [addNotification, editForm.keywords, image.id, image.keywords, propagate, serverFsPath]);

    const [loading, setLoading] = React.useState(false);
    const [error, setError] = React.useState<string | null>(null);
    const [phaseStatuses, setPhaseStatuses] = React.useState<ImagePhaseStatus[] | null>(null);
    const [showBoundingBox, setShowBoundingBox] = React.useState(false);
    const viewerImageIds = React.useMemo(() => [image.id], [image.id]);
    const eyes = useEyeKeypoints(viewerImageIds, showEyes).get(image.id);

    // Follow View > Bounding Box from the main-process menu (also used by the gallery grid).
    useEffect(() => {
        let active = true;
        void bridge.setSingleImageViewOpen(true);
        void bridge.getShowBoundingBox().then((show) => {
            if (active) setShowBoundingBox(show);
        });
        const unsubscribe = bridge.onShowBoundingBoxChanged((show) => setShowBoundingBox(show));
        return () => {
            active = false;
            unsubscribe();
            void bridge.setSingleImageViewOpen(false);
        };
    }, []);

    useEffect(() => {
        let active = true;
        setPhaseStatuses(null);
        bridge
            .getImagePhaseStatuses(image.id)
            .then((rows) => {
                if (active) setPhaseStatuses(rows);
            })
            .catch(() => {
                if (active) setPhaseStatuses([]);
            });
        return () => {
            active = false;
        };
    }, [image.id]);

    // Load image effect
    useEffect(() => {
        let active = true;
        let objectUrl: string | null = null;

        const loadImage = async () => {
            setLoading(true);
            setError(null);
            setPreviewSrc('');

            try {
                const pathSchema = serverFsPath;

                // Case 1: Web safe image - use direct path
                if (isWebSafe(image.file_name)) {
                    if (active) setPreviewSrc(toMediaUrl(pathSchema));
                    return;
                }

                // Case 2: RAW image - try to extract/decode
                if (isRaw(image.file_name)) {
                    try {
                        // Use new extractWithFallback method which:
                        // 1. Tries server-side exiftool extraction (best for Z9/Z6/Z8)
                        // 2. Falls back to client-side TIFF SubIFD parsing
                        // 3. Falls back to JPEG marker scanning
                        const { nefViewer } = await import('../../utils/nefViewer');
                        const blob = await nefViewer.extractWithFallback(pathSchema);

                        if (blob && active) {
                            // Bake EXIF orientation into pixels so single-view does not rely on
                            // browser auto-orient (grid uses stamped thumbs; extracts often need bake).
                            // Portrait: use upright baked pixels. Landscape/Orientation-1: use the
                            // original full-res extract (never the 512px thumbnail).
                            const baked = await bakeExifOrientationToBlob(blob, 'image/jpeg');
                            if (!active) return;
                            const displayBlob = baked?.didNormalize ? baked.blob : blob;
                            objectUrl = URL.createObjectURL(displayBlob);
                            setPreviewSrc(objectUrl);
                            return;
                        }
                    } catch (err) {
                        console.error('Failed to process RAW file:', err);
                        // Fallthrough to thumbnail
                    }
                }

                // Case 3: Fallback to thumbnail (server generated) or show error
                if (image.thumbnail_path && active) {
                    setPreviewSrc(toMediaUrl(image.thumbnail_path));
                } else if (active) {
                    setError('No preview available');
                }

            } catch (err) {
                console.error('Image loading error:', err);
                if (active) setError('Failed to load image');
            } finally {
                if (active) setLoading(false);
            }
        };

        loadImage();

        return () => {
            active = false;
            if (objectUrl) URL.revokeObjectURL(objectUrl);
        };
    }, [image.id, image.file_name, image.thumbnail_path, serverFsPath]);

    const src = previewSrc;

    useEffect(() => {
        let active = true;

        const buildExportPayload = async () => {
            if (!src) {
                return { error: 'No preview loaded yet.' };
            }

            try {
                const response = await fetch(src);
                const blob = await response.blob();
                const mimeType = blob.type || 'image/jpeg';
                const outMime =
                    mimeType.includes('jpeg') || mimeType.includes('jpg')
                        ? 'image/jpeg'
                        : mimeType.includes('png')
                            ? 'image/png'
                            : mimeType.includes('webp')
                                ? 'image/webp'
                                : 'image/jpeg';

                const bakeResult = await bakeExifOrientationToBlob(blob, outMime);
                const exportBlob = bakeResult?.blob ?? blob;
                const pixelNormalizationApplied = bakeResult?.didNormalize ?? false;
                const exportMime = bakeResult ? outMime : mimeType;

                const buffer = await exportBlob.arrayBuffer();
                const bytes = Array.from(new Uint8Array(buffer));

                const baseName = image.file_name.replace(/\.[^/.]+$/, '');
                const suggestedFileName =
                    exportMime.includes('jpeg') || exportMime.includes('jpg')
                        ? `${baseName}.jpg`
                        : exportMime.includes('png')
                            ? `${baseName}.png`
                            : exportMime.includes('webp')
                                ? `${baseName}.webp`
                                : `${baseName}.jpg`;

                console.debug('[ImageViewer] export payload', {
                    pixelNormalizationApplied,
                    suggestedFileName,
                });

                return {
                    bytes,
                    mimeType: exportMime,
                    suggestedFileName,
                    id: image.id,
                    sourcePath: serverFsPath,
                    imageUuid: image.image_uuid || null,
                    pixelNormalizationApplied,
                    previewOrientation: bakeResult?.sourceOrientation ?? undefined
                };
            } catch (e) {
                console.error('Failed to read displayed preview bytes:', e);
                return { error: 'Could not read displayed preview bytes.' };
            }
        };

        const syncExportContext = async () => {
            if (!src) {
                await bridge.setCurrentExportImageContext(null);
                return;
            }

            const payload = await buildExportPayload();
            if (!active) return;

            if ('error' in payload) {
                await bridge.setCurrentExportImageContext(null);
                return;
            }

            await bridge.setCurrentExportImageContext({
                imageBytes: payload.bytes,
                mimeType: payload.mimeType,
                fileName: payload.suggestedFileName,
                id: payload.id as number,
                sourcePath: payload.sourcePath as string,
                imageUuid: payload.imageUuid as string | null,
                pixelNormalizationApplied: payload.pixelNormalizationApplied,
                previewOrientation: payload.previewOrientation
            });
        };

        syncExportContext();

        return () => {
            active = false;
            void bridge.setCurrentExportImageContext(null);
        };
    }, [src, image.file_name, image.file_path, image.id, image.image_uuid, image.win_path, serverFsPath]);

    // Format date
    const dateStr = image.created_at ? new Date(image.created_at).toLocaleString() : 'Unknown';

    // Label color
    const labelColor = image.label === 'Red' ? 'var(--label-red)' :
        image.label === 'Yellow' ? 'var(--label-yellow)' :
            image.label === 'Green' ? 'var(--label-green)' :
                image.label === 'Blue' ? 'var(--label-blue)' :
                    image.label === 'Purple' ? 'var(--label-purple)' : 'None';
    const normalizedEditKeywords = normalizeKeywords(editForm.keywords);
    const keywordSource = effectiveEditing ? editForm.keywords : image.keywords || '';
    const keywordItems = keywordSource
        .split(',')
        .map(tag => tag.trim())
        .filter(tag => tag.length > 0);
    const propagationFolderPath = getFolderPathFromFilePath(serverFsPath);
    const propagateDisabled = propagateLoading || backendUnavailable || !propagationFolderPath || !normalizedEditKeywords;

    return (
        <div style={{
            position: 'fixed',
            top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.95)',
            zIndex: 1000,
            display: 'flex',
            flexDirection: 'row'
        }}>
            {/* Main Image Area */}
            <div style={{ flex: 1, position: 'relative', display: 'flex', alignItems: 'center', justifyContent: 'center', overflow: 'hidden', minHeight: 0, minWidth: 0 }}>
                <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close viewer"
                    title="Close viewer (Esc)"
                    style={{
                        position: 'absolute',
                        top: 20,
                        left: 20,
                        background: 'rgba(0,0,0,0.5)',
                        border: 'none',
                        borderRadius: '50%',
                        width: 40,
                        height: 40,
                        color: 'white',
                        cursor: 'pointer',
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                        zIndex: 10
                    }}
                >
                    <X size={24} />
                </button>

                {/* Image Position Indicator */}
                {allImages && allImages.length > 1 && (
                    <div style={{
                        position: 'absolute',
                        top: 20,
                        right: 20,
                        background: 'rgba(0,0,0,0.7)',
                        padding: '8px 16px',
                        borderRadius: 4,
                        color: '#ccc',
                        fontSize: '0.9em',
                        zIndex: 10
                    }}>
                        {currentIndex + 1} / {allImages.length}
                    </div>
                )}

                {loading ? (
                    <div style={{ color: '#aaa' }}>Loading preview...</div>
                ) : src ? (
                    <div style={{ position: 'relative', display: 'inline-flex', maxWidth: '95%', maxHeight: '95vh', minWidth: 0, minHeight: 0 }}>
                        <img
                            src={diagnostics.preview || src}
                            onLoad={event => setLoadedDiagnosticPreview(event.currentTarget.getAttribute('src'))}
                            alt={image.file_name}
                            style={{ maxWidth: '100%', maxHeight: '95vh', width: 'auto', height: 'auto', objectFit: 'contain', boxShadow: '0 0 20px rgba(0,0,0,0.5)' }}
                        />
                        {showBoundingBox && image.bird_bbox && <BirdBoxOverlay bbox={image.bird_bbox} showDetails />}
                        {showEyes && hasDrawableEyes(eyes) && <EyeKeypointsOverlay eyes={eyes} size={22} showDetails />}

                        {showFocusPoint && activeAfMetadata && (
                            <AFReticleOverlay af={activeAfMetadata} />
                        )}
                        <DiagnosticOverlays controller={diagnostics} ready={loadedDiagnosticPreview === diagnostics.preview} />
                    </div>
                ) : (
                    <div className={styles.mutedText}>{error || 'Image not found'}</div>
                )}
            </div>

            {/* Metadata Sidebar */}
            <div style={{
                width: 350,
                backgroundColor: '#1e1e1e',
                borderLeft: '1px solid #333',
                padding: 20,
                display: 'flex',
                flexDirection: 'column',
                gap: 20,
                overflowY: 'auto'
            }}>
                {!window.electron && !readOnlyFilesystemMode && SIMILAR_SEARCH_ENABLED && (
                    <details className={styles.browserImageMenu}>
                        <summary>Image</summary>
                        <button type="button" onClick={() => {
                            setSimilarSearchImageId(image.id);
                            setIsSimilarDrawerOpen(true);
                        }}>Find Similar Images</button>
                    </details>
                )}
                <div role="group" aria-label="Image overlays" className={styles.overlayControls}>
                    <div className={styles.overlayButtons}>
                        <button type="button" aria-label="Bounding Box" aria-pressed={showBoundingBox}
                            className={`${styles.overlayButton} ${styles.subjectControl}`}
                            onClick={() => void bridge.setShowBoundingBox(!showBoundingBox)}
                            title="Bounding Box: subject detection (blue dashed frames)">
                            <Scan size={18} aria-hidden="true" />
                        </button>
                        <button type="button" aria-label="Eyes" aria-pressed={showEyes}
                            className={`${styles.overlayButton} ${styles.eyesControl}`}
                            onClick={() => void bridge.setShowEyes(!showEyes)}
                            title="Eyes: detected eyes (violet rings)">
                            <Eye size={18} aria-hidden="true" />
                        </button>
                        <button type="button" aria-label="Focus Point" aria-pressed={showFocusPoint}
                            className={`${styles.overlayButton} ${styles.focusControl}`}
                            onClick={() => void bridge.setShowFocusPoint(!showFocusPoint)}
                            title="Focus Point: camera autofocus target [F]">
                            <Crosshair size={18} aria-hidden="true" />
                        </button>
                        {!readOnlyFilesystemMode && <DiagnosticControls controller={diagnostics} onExport={window.electron ? exportEvidence : undefined} />}
                    </div>
                </div>
                {!readOnlyFilesystemMode && <DiagnosticLegend controller={diagnostics} />}
                {!readOnlyFilesystemMode && <ReviewPanel image={image} src={src}
                    previous={currentIndex > 0 && allImages?.[currentIndex]?.id === image.id
                        ? allImages[currentIndex - 1] : undefined} />}
                {!readOnlyFilesystemMode && <CustomMetadataPanel imageId={image.id} />}

                <div>
                    <h2 style={{ fontSize: '1.2em', margin: '0 0 10px 0', wordBreak: 'break-all' }}>{image.file_name}</h2>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 5, color: '#aaa', fontSize: '0.9em' }}>
                        <FileText size={14} />
                        <span style={{ wordBreak: 'break-all' }}>{image.win_path || image.file_path}</span>
                    </div>
                    <div className={styles.metaDate}>
                        {dateStr}
                    </div>

                    {image.file_exists === false && (
                        <div style={{
                            marginTop: 10,
                            padding: 8,
                            backgroundColor: 'rgba(255, 152, 0, 0.15)',
                            border: '1px solid #f57c00',
                            borderRadius: 4,
                            color: '#ffb74d',
                            display: 'flex',
                            alignItems: 'center',
                            gap: 8,
                            fontSize: '0.9em'
                        }}>
                            <AlertTriangle size={16} color="#ffa726" />
                            <span>Source file not found</span>
                        </div>
                    )}
                </div>

                {/* Edit & Core Controls */}
                {!readOnlyFilesystemMode && (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div style={{ display: 'flex', gap: 10 }}>
                            {!isEditing ? (
                                <>
                                    <button onClick={() => setIsEditing(true)} style={{ flex: 1, padding: 8, background: '#007acc', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                        <Edit2 size={16} /> Edit
                                    </button>
                                    <button onClick={handleDeleteClick} style={{ flex: 1, padding: 8, background: '#d32f2f', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                        <Trash2 size={16} /> Delete
                                    </button>
                                </>
                            ) : (
                                <>
                                    <button onClick={handleSave} style={{ flex: 1, padding: 8, background: '#43a047', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                        <Save size={16} /> Save
                                    </button>
                                    <button onClick={() => setIsEditing(false)} style={{ flex: 1, padding: 8, background: '#555', color: 'white', border: 'none', borderRadius: 4, cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 5 }}>
                                        <RotateCcw size={16} /> Cancel
                                    </button>
                                </>
                            )}
                        </div>
                    </div>
                )}

                {!effectiveEditing ? (
                    <>
                        {image.title && (
                            <div>
                                <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>TITLE</div>
                                <div style={{ fontSize: '1em' }}>{image.title}</div>
                            </div>
                        )}

                        {image.description && (
                            <div>
                                <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>DESCRIPTION</div>
                                <div style={{ fontSize: '0.9em', color: '#ccc', whiteSpace: 'pre-wrap' }}>{image.description}</div>
                            </div>
                        )}
                    </>
                ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                        <div>
                            <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>TITLE</div>
                            <input
                                type="text"
                                value={editForm.title}
                                onChange={e => setEditForm({ ...editForm, title: e.target.value })}
                                style={{ width: '100%', padding: 5, background: '#333', color: 'white', border: '1px solid #555', borderRadius: 4 }}
                            />
                        </div>
                        <div>
                            <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>DESCRIPTION</div>
                            <textarea
                                value={editForm.description}
                                onChange={e => setEditForm({ ...editForm, description: e.target.value })}
                                rows={3}
                                style={{ width: '100%', padding: 5, background: '#333', color: 'white', border: '1px solid #555', borderRadius: 4, resize: 'vertical' }}
                            />
                        </div>
                    </div>
                )}

                {/* Keywords / Tags */}
                <div style={{ marginTop: 5, marginBottom: 5 }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                        <div style={{ fontSize: '0.8em', color: '#888' }}>KEYWORDS</div>
                        {effectiveEditing && (
                            <button
                                onClick={() => {
                                    void handlePropagateTags();
                                }}
                                disabled={propagateDisabled}
                                title={
                                    backendUnavailable
                                        ? BACKEND_UNAVAILABLE_HINT
                                        : !propagationFolderPath
                                        ? 'Folder path unavailable for propagation'
                                        : !normalizedEditKeywords
                                            ? 'Add keywords before propagating'
                                            : 'Propagate tags in this folder'
                                }
                                style={{
                                    display: 'flex',
                                    alignItems: 'center',
                                    gap: 4,
                                    padding: '2px 8px',
                                    background: '#333',
                                    border: '1px solid #555',
                                    borderRadius: 4,
                                    color: '#ccc',
                                    fontSize: '0.75em',
                                    cursor: propagateDisabled ? 'default' : 'pointer',
                                    opacity: propagateDisabled ? 0.6 : 1
                                }}
                            >
                                {propagateLoading ? <Loader2 size={12} className="animate-spin" /> : <Tag size={12} />}
                                Propagate Tags
                            </button>
                        )}
                    </div>
                    {effectiveEditing ? (
                        <>
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
                                {keywordItems.map((tag, i) => (
                                    <div
                                        key={`${tag}-${i}`}
                                        style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#333', padding: '2px 8px', borderRadius: 4, fontSize: '0.8em', color: '#ccc' }}
                                    >
                                        <span>{tag}</span>
                                        <button
                                            type="button"
                                            onClick={() => {
                                                const next = keywordItems.filter((t, idx) => !(t === tag && idx === i));
                                                setEditForm({ ...editForm, keywords: next.join(', ') });
                                            }}
                                            style={{ border: 'none', background: 'transparent', color: '#888', cursor: 'pointer', padding: 0, fontSize: '0.9em', lineHeight: 1 }}
                                            aria-label={`Remove keyword ${tag}`}
                                        >
                                            ×
                                        </button>
                                    </div>
                                ))}
                            </div>
                            <input
                                type="text"
                                placeholder="Comma separated keywords..."
                                value={editForm.keywords}
                                onChange={e => setEditForm({ ...editForm, keywords: e.target.value })}
                                style={{ width: '100%', padding: 5, background: '#333', color: 'white', border: '1px solid #555', borderRadius: 4 }}
                            />
                        </>
                    ) : (
                        keywordItems.length > 0 ? (
                            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                                {keywordItems.map((tag, i) => (
                                    <div
                                        key={`${tag}-${i}`}
                                        style={{ display: 'flex', alignItems: 'center', gap: 6, background: '#333', padding: '2px 8px', borderRadius: 4, fontSize: '0.8em', color: '#ccc' }}
                                    >
                                        <span>{tag}</span>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className={styles.mutedNote}>No keywords</div>
                        )
                    )}
                </div>
                {effectiveEditing && (
                    <div style={{ marginTop: 0, marginBottom: 5 }}>
                        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 8 }}>
                            <div style={{ fontSize: '0.8em', color: '#888' }}>AI SUGGESTED KEYWORDS</div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                <button
                                    type="button"
                                    onClick={() => { void loadSuggestedKeywords(); }}
                                    disabled={suggestionsLoading || backendUnavailable}
                                    title={backendUnavailable ? BACKEND_UNAVAILABLE_HINT : undefined}
                                    style={{
                                        padding: '2px 8px',
                                        background: '#262626',
                                        border: '1px solid #4a4a4a',
                                        borderRadius: 4,
                                        color: '#ccc',
                                        fontSize: '0.75em',
                                        cursor: suggestionsLoading ? 'default' : 'pointer',
                                        opacity: suggestionsLoading ? 0.7 : 1
                                    }}
                                >
                                    {suggestionsLoading ? 'Loading…' : 'Refresh'}
                                </button>
                                <button
                                    type="button"
                                    onClick={() => { void handleApplyAllSuggestions(); }}
                                    disabled={!suggestionRows.some(row => row.decision === 'pending' && row.confidence >= HIGH_CONFIDENCE_THRESHOLD)}
                                    style={{
                                        padding: '2px 8px',
                                        background: '#234a2e',
                                        border: '1px solid #3f7a51',
                                        borderRadius: 4,
                                        color: '#d7f3df',
                                        fontSize: '0.75em',
                                        cursor: 'pointer',
                                        opacity: !suggestionRows.some(row => row.decision === 'pending' && row.confidence >= HIGH_CONFIDENCE_THRESHOLD) ? 0.5 : 1
                                    }}
                                >
                                    Apply All
                                </button>
                            </div>
                        </div>
                        {suggestionsLoadError && (
                            <div style={{ fontSize: '0.75em', color: '#ef9a9a', marginBottom: 6 }}>
                                {suggestionsLoadError}
                            </div>
                        )}
                        {suggestionRows.length > 0 ? (
                            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                                {suggestionRows.map(row => (
                                    <div
                                        key={row.keyword}
                                        style={{
                                            display: 'flex',
                                            alignItems: 'center',
                                            justifyContent: 'space-between',
                                            gap: 8,
                                            padding: '5px 8px',
                                            borderRadius: 6,
                                            border: '1px dashed #666',
                                            background: 'rgba(120, 120, 120, 0.12)',
                                            color: '#cfd8dc',
                                            fontSize: '0.8em',
                                            fontStyle: 'italic'
                                        }}
                                    >
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                                            <span>{row.keyword}</span>
                                            <span style={{ color: '#90a4ae', fontSize: '0.75em' }}>{confidenceToPercent(row.confidence)}</span>
                                        </div>
                                        <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                                            <button
                                                type="button"
                                                onClick={() => { void handleAcceptSuggestion(row.keyword); }}
                                                style={{ border: '1px solid #357a38', background: '#1f4023', color: '#c8e6c9', borderRadius: 4, cursor: 'pointer', fontSize: '0.75em' }}
                                            >
                                                Accept
                                            </button>
                                            <button
                                                type="button"
                                                onClick={() => { handleRejectSuggestion(row.keyword); }}
                                                style={{ border: '1px solid #8b2d2d', background: '#4d1c1c', color: '#ffcdd2', borderRadius: 4, cursor: 'pointer', fontSize: '0.75em' }}
                                            >
                                                Reject
                                            </button>
                                        </div>
                                    </div>
                                ))}
                            </div>
                        ) : (
                            <div className={styles.mutedNote}>
                                {suggestionsLoading ? 'Loading suggestions…' : 'No pending suggestions'}
                            </div>
                        )}
                    </div>
                )}

                <div style={{ display: 'flex', gap: 10, alignItems: 'center', padding: '10px 0', borderTop: '1px solid #333', borderBottom: '1px solid #333' }}>
                    <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>RATING</div>
                        {!effectiveEditing ? (
                            <div style={{ color: 'var(--score-gold)', fontSize: '1.1em', display: 'flex', alignItems: 'center' }}>
                                <Star fill="var(--score-gold)" size={16} style={{ marginRight: 4 }} />
                                {image.rating}
                            </div>
                        ) : (
                            <select
                                value={editForm.rating}
                                onChange={e => setEditForm({ ...editForm, rating: Number(e.target.value) })}
                                style={{ width: '100%', padding: 5, background: '#333', color: 'white', border: '1px solid #555', borderRadius: 4 }}
                            >
                                <option value={0}>0 - Unrated</option>
                                <option value={1}>1 - Poor</option>
                                <option value={2}>2 - Fair</option>
                                <option value={3}>3 - Good</option>
                                <option value={4}>4 - Very Good</option>
                                <option value={5}>5 - Excellent</option>
                            </select>
                        )}
                    </div>

                    <div style={{ width: 1, height: 30, background: '#333' }}></div>

                    <div style={{ flex: 1 }}>
                        <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 4 }}>SCORE</div>
                        <div style={{ fontSize: '1.1em', fontWeight: 'bold' }}>
                            {image.score_general ? `${Math.round(image.score_general * 100)}%` : '0%'}
                        </div>
                    </div>
                </div>

                <div>
                    <div style={{ fontSize: '0.8em', color: '#888', marginBottom: 8 }}>LABEL</div>
                    {!effectiveEditing ? (
                        <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                            <div style={{
                                width: 16, height: 16, borderRadius: '50%',
                                backgroundColor: labelColor,
                                border: labelColor === 'None' ? '1px solid #555' : 'none'
                            }} />
                            <span>{image.label || 'None'}</span>
                        </div>
                    ) : (
                        <div style={{ display: 'flex', gap: 5 }}>
                            {['None', 'Red', 'Yellow', 'Green', 'Blue', 'Purple'].map(color => {
                                const bg = color === 'Red' ? '#e53935' :
                                    color === 'Yellow' ? '#fdd835' :
                                        color === 'Green' ? '#43a047' :
                                            color === 'Blue' ? '#1e88e5' :
                                                color === 'Purple' ? '#8e24aa' : '#333';
                                return (
                                    <button
                                        key={color}
                                        onClick={() => setEditForm({ ...editForm, label: color })}
                                        style={{
                                            width: 24, height: 24, borderRadius: '50%',
                                            background: bg,
                                            border: editForm.label === color ? '2px solid white' : '1px solid #555',
                                            cursor: 'pointer'
                                        }}
                                        title={color}
                                    />
                                );
                            })}
                        </div>
                    )}
                </div>

                {detailsRefreshing && (
                    <div style={{ 
                        borderTop: '1px solid #333', 
                        paddingTop: 15, 
                        color: '#888', 
                        fontSize: '0.85em', 
                        fontStyle: 'italic',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 10
                    }}>
                        <Loader2 size={16} className="animate-spin" />
                        Refreshing metadata...
                    </div>
                )}

                {detailsLoaded && detailsError && (
                    <div style={{ 
                        borderTop: '1px solid #333', 
                        paddingTop: 15, 
                        color: '#ef9a9a', 
                        fontSize: '0.85em', 
                        display: 'flex',
                        alignItems: 'center',
                        gap: 8
                    }}>
                        <AlertTriangle size={16} />
                        <span>{detailsError}</span>
                    </div>
                )}

                {detailsLoaded && (
                    <>
                        {!readOnlyFilesystemMode && (
                            <>
                                {/* Scores Section */}
                                <div style={{ borderTop: '1px solid #333', paddingTop: 15 }}>
                                    <div style={{ fontSize: '0.9em', fontWeight: 'bold', marginBottom: 15, color: '#ddd' }}>Model Scores</div>

                                    <ScoreBar label="General" value={image.score_general} color="var(--color-danger)" />
                                    <ScoreBar label="Technical" value={image.score_technical ?? 0} />
                                    <ScoreBar label="Aesthetic" value={image.score_aesthetic ?? 0} />

                                    {(image.score_spaq ?? 0) > 0 && <ScoreBar label="SPAQ" value={image.score_spaq ?? 0} />}
                                    {(image.score_ava ?? 0) > 0 && <ScoreBar label="AVA" value={image.score_ava ?? 0} />}
                                    {(image.score_liqe ?? 0) > 0 && <ScoreBar label="LIQE" value={image.score_liqe ?? 0} />}
                                    {(image.score_topiq ?? 0) > 0 && <ScoreBar label="TOPIQ-NR" value={image.score_topiq ?? 0} />}
                                    {(image.score_arniqa ?? 0) > 0 && <ScoreBar label="ARNIQA" value={image.score_arniqa ?? 0} />}
                                    {(image.clip_quality_v0_score ?? 0) > 0 && (
                                        <ScoreBar label="CLIP Quality" value={image.clip_quality_v0_score ?? 0} />
                                    )}
                                    {image.bird_bbox?.conf != null && (
                                        <ScoreBar label="Bird Detection" value={image.bird_bbox.conf} />
                                    )}
                                </div>

                                {/* Database IDs */}
                                <div style={{ borderTop: '1px solid #333', paddingTop: 15 }}>
                                    <div style={{ fontSize: '0.9em', fontWeight: 'bold', marginBottom: 10, color: '#ddd' }}>Database Info</div>
                            <div style={{ fontSize: '0.85em', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                    <span style={{ color: '#888' }}>Image UUID:</span>
                                    <span style={{ fontFamily: 'monospace', fontSize: '0.75em', wordBreak: 'break-all', color: '#999' }}>
                                        {image.image_uuid || 'None'}
                                    </span>
                                </div>
                                {image.burst_uuid && (
                                    <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                        <span style={{ color: '#888' }}>Burst UUID:</span>
                                        <span style={{ fontFamily: 'monospace', fontSize: '0.75em', wordBreak: 'break-all', color: '#999' }}>
                                            {image.burst_uuid}
                                        </span>
                                    </div>
                                )}
                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                    <span style={{ color: '#888' }}>Image ID:</span>
                                    {onOpenImageById ? (
                                        <button
                                            type="button"
                                            title={backendUnavailable ? BACKEND_UNAVAILABLE_HINT : 'Open image details in Python backend'}
                                            disabled={backendUnavailable}
                                            onClick={() => { void handleOpenBackend(); }}
                                            style={{
                                                fontFamily: 'monospace',
                                                background: 'none',
                                                border: 'none',
                                                color: '#7eb8ff',
                                                cursor: 'pointer',
                                                padding: 0,
                                                textDecoration: 'underline',
                                            }}
                                        >
                                            {image.id}
                                        </button>
                                    ) : (
                                        <span>{image.id}</span>
                                    )}
                                </div>
                                {openFolderId && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Folder ID:</span>
                                        <span>{openFolderId}</span>
                                    </div>
                                )}
                                {image.stack_id && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Stack ID:</span>
                                        <span>{image.stack_id}</span>
                                    </div>
                                )}
                                {image.job_id && (
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Job ID:</span>
                                        <span>{image.job_id}</span>
                                    </div>
                                )}
                            </div>
                                </div>
                            </>
                        )}

                        {/* EXIF Info */}
                        <div style={{ borderTop: '1px solid #333', paddingTop: 15 }}>
                            <div className={styles.statsHeader}>
                                <div className={styles.statsTitle}>Photography Stats</div>
                                <button
                                    type="button"
                                    className={styles.exportExifButton}
                                    disabled={isExportingExif}
                                    onClick={() => { void handleExportExif(); }}
                                    title="Export full EXIF and MakerNotes metadata (JSON, TXT, or MD)"
                                >
                                    {isExportingExif ? 'Exporting…' : 'Export EXIF'}
                                </button>
                            </div>
                            {exifLoading ? (
                                <div className={styles.mutedNote} style={{ fontStyle: 'italic' }}>Loading camera data...</div>
                            ) : exifData ? (
                                <div style={{ fontSize: '0.85em', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>ISO:</span>
                                        <span>{exifData.ISO || 'Unknown'}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Shutter:</span>
                                        <span>{formatShutterSpeedDisplay(exifData.ShutterSpeed)}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Aperture:</span>
                                        <span>{exifData.Aperture ? `f/${exifData.Aperture}` : 'Unknown'}</span>
                                    </div>
                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                        <span style={{ color: '#888' }}>Focal Length:</span>
                                        <span>{exifData.FocalLength || 'Unknown'}</span>
                                    </div>
                                    {exifData.Model && (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2, marginTop: 4 }}>
                                            <span style={{ color: '#888' }}>Camera:</span>
                                            <span style={{ color: '#ccc' }}>{exifData.Model}</span>
                                        </div>
                                    )}
                                    {exifData.LensModel && (
                                        <div style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
                                            <span style={{ color: '#888' }}>Lens:</span>
                                            <span style={{ color: '#ccc', fontSize: '0.9em' }}>{exifData.LensModel}</span>
                                        </div>
                                    )}
                                    {activeAfMetadata && (() => {
                                        const af = activeAfMetadata;
                                        if (!af) return null;
                                        const inFocus = Boolean(af.in_focus);
                                        return (
                                            <div style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #2a2a2a', display: 'flex', flexDirection: 'column', gap: 4 }}>
                                                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                                                    <span style={{ color: '#888' }}>Autofocus:</span>
                                                    <span style={{
                                                        padding: '1px 6px',
                                                        borderRadius: 3,
                                                        fontSize: '0.9em',
                                                        backgroundColor: inFocus ? 'rgba(0, 230, 118, 0.15)' : 'rgba(255, 145, 0, 0.15)',
                                                        color: inFocus ? '#00e676' : '#ff9100',
                                                        fontWeight: 600,
                                                    }}>
                                                        {inFocus ? 'Locked' : 'Unconfirmed'}
                                                    </span>
                                                </div>
                                                <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                                    <span style={{ color: '#888' }}>AF Mode:</span>
                                                    <span style={{ color: '#ccc' }}>{af.mode || 'Unknown'}</span>
                                                </div>
                                                {af.focus_distance_m != null && (
                                                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                                                        <span style={{ color: '#888' }}>Focus Distance:</span>
                                                        <span style={{ color: '#ccc' }}>{af.focus_distance_m.toFixed(2)} m</span>
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })()}
                                    {!activeAfMetadata && /nikon/i.test(exifData.Model ?? '') && (
                                        <div
                                            data-testid="af-metadata-missing"
                                            title="The camera or AF-area mode did not record AF coordinates, or this image's metadata was extracted before AF support. Re-running the metadata stage in the backend fills it in."
                                            style={{ marginTop: 8, paddingTop: 8, borderTop: '1px solid #2a2a2a', display: 'flex', justifyContent: 'space-between' }}
                                        >
                                            <span style={{ color: '#888' }}>Autofocus:</span>
                                            <span style={{ color: 'var(--color-text-muted)' }}>No AF point data</span>
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div className={styles.mutedNote}>No EXIF data found</div>
                            )}
                        </div>

                        {!readOnlyFilesystemMode && (
                            <div style={{ borderTop: '1px solid #333', paddingTop: 15 }}>
                                <div style={{ fontSize: '0.9em', fontWeight: 'bold', marginBottom: 10, color: '#ddd' }}>Phases</div>
                                <div style={{ fontSize: '0.85em', display: 'flex', flexDirection: 'column', gap: 6 }}>
                                    {renderPhaseRows(phaseStatuses, exifData, image)}
                                </div>
                            </div>
                        )}
                    </>
                )}

                {/* Bottom Action Area */}
                <div style={{ marginTop: 'auto', display: 'flex', flexDirection: 'column', gap: 10, borderTop: '1px solid #333', paddingTop: 20 }}>
                    {!effectiveEditing && !readOnlyFilesystemMode && (
                        <>
                            {openFolderId && onOpenFolder && (
                                <button
                                    onClick={() => onOpenFolder(openFolderId)}
                                    style={{
                                        width: '100%',
                                        padding: '8px',
                                        background: '#007acc',
                                        color: 'white',
                                        border: 'none',
                                        borderRadius: 4,
                                        cursor: 'pointer',
                                        display: 'flex',
                                        alignItems: 'center',
                                        justifyContent: 'center',
                                        gap: 8,
                                        fontWeight: 500
                                    }}
                                >
                                    <FolderOpen size={16} /> Open Folder
                                </button>
                            )}
                        </>
                    )}
                </div>
            </div>

            {SIMILAR_SEARCH_ENABLED && !readOnlyFilesystemMode && (
                <SimilarSearchDrawer
                    open={isSimilarDrawerOpen}
                    onClose={() => setIsSimilarDrawerOpen(false)}
                    queryImageId={similarSearchImageId ?? image.id}
                    currentFolderId={image.folder_id}
                    onSelectImage={async (id) => {
                        const idx = allImages.findIndex(img => img.id === id);
                        if (idx >= 0 && onNavigate) {
                            onNavigate(idx);
                            setIsSimilarDrawerOpen(false);
                            return;
                        }

                        if (onOpenImageById) {
                            const opened = await onOpenImageById(id);
                            if (opened) {
                                setIsSimilarDrawerOpen(false);
                                return;
                            }
                        }

                        const details = await bridge.getImageDetails(id);
                        if (details) {
                            setImage(details);
                            setDetailsLoaded(true);
                            setIsSimilarDrawerOpen(false);
                        }
                    }}
                    onJumpToImageFolder={(id) => { void onOpenImageById?.(id); }}
                />
            )}

            <ConfirmDialog
                isOpen={isDeleteDialogOpen}
                title="Delete Image"
                message="Are you sure you want to delete this source image (NEF file) AND the database record? This cannot be undone."
                confirmLabel="Delete"
                cancelLabel="Cancel"
                variant="danger"
                onConfirm={handleDeleteConfirm}
                onCancel={() => setIsDeleteDialogOpen(false)}
            />
        </div>
    );
};

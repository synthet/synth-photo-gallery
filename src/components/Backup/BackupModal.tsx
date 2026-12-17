import React, { useState, useCallback, useEffect, useRef } from 'react';
import { bridge } from '../../bridge';
import type {
    BackupFleetOptions,
    BackupPreviewInfo,
    BackupProgress,
    BackupResult,
    BackupTargetInfo,
    BackupVerifyReport,
} from '../../../electron/types';

interface Props {
    isOpen: boolean;
    targetPath: string;
    onClose: () => void;
    onComplete?: () => void;
}

const PHASE_LABELS: Record<string, string> = {
    scanning: 'Scanning',
    deduplicating: 'Removing similar images',
    calculating: 'Preparing files',
    copying: 'Copying to backup',
    cleaning: 'Finalizing',
    done: 'Complete',
};

function formatBytes(n: number | null | undefined): string {
    if (n == null || !Number.isFinite(n) || n >= Number.MAX_SAFE_INTEGER / 2) return '—';
    const gib = n / (1024 * 1024 * 1024);
    if (gib >= 1) return `${gib.toFixed(1)} GiB`;
    return `${(n / (1024 * 1024)).toFixed(0)} MiB`;
}

export const BackupModal: React.FC<Props> = ({ isOpen, targetPath, onClose, onComplete }) => {
    const [progress, setProgress] = useState<BackupProgress>({ phase: 'scanning', current: 0, total: 0, detail: '' });
    const [result, setResult] = useState<BackupResult | null>(null);
    const [targetInfo, setTargetInfo] = useState<BackupTargetInfo | null>(null);
    const [preview, setPreview] = useState<BackupPreviewInfo | null>(null);
    const [previewLoading, setPreviewLoading] = useState(false);
    const [previewDetail, setPreviewDetail] = useState('');
    const [previewError, setPreviewError] = useState<string | null>(null);
    const [verifyReport, setVerifyReport] = useState<BackupVerifyReport | null>(null);
    const [verifyLoading, setVerifyLoading] = useState(false);
    const [showDeleteConfirm, setShowDeleteConfirm] = useState(false);
    const [isRunning, setIsRunning] = useState(false);
    const [isComplete, setIsComplete] = useState(false);
    const [error, setError] = useState<string | null>(null);
    const [driveOrdinalInput, setDriveOrdinalInput] = useState(1);
    const [fleetSizeInput, setFleetSizeInput] = useState(1);
    const [fleetOptions, setFleetOptions] = useState<BackupFleetOptions>({});
    /** Drives whose settings are being stored. The window can move to another drive meanwhile. */
    const [savingTargets, setSavingTargets] = useState<readonly string[]>([]);
    const fleetSaving = savingTargets.includes(targetPath);
    const [fleetError, setFleetError] = useState<string | null>(null);
    const runRef = useRef(false);

    /** Counts drive checks, so one that was replaced cannot bring back a plan for other settings or another drive. */
    const previewRequestRef = useRef(0);
    /** The drive the window shows now, or null while it is closed. */
    const openTargetRef = useRef<string | null>(null);

    const dropPreview = useCallback(() => {
        previewRequestRef.current++;
        setPreview(null);
        setPreviewError(null);
        setPreviewDetail('');
        setPreviewLoading(false);
    }, []);

    const loadPreview = useCallback((target: string) => {
        dropPreview();
        const request = previewRequestRef.current;
        const ifLatest = (update: () => void) => {
            if (request === previewRequestRef.current) update();
        };
        setPreviewLoading(true);
        return bridge.backupPreview(target)
            .then(info => ifLatest(() => setPreview(info)))
            .catch(err => ifLatest(() => setPreviewError(err instanceof Error ? err.message : String(err))))
            .finally(() => ifLatest(() => setPreviewLoading(false)));
    }, [dropPreview]);

    useEffect(() => {
        if (!previewLoading) return;
        return bridge.onBackupProgress((data) => {
            if (data.phase === 'scanning') setPreviewDetail(data.detail ?? '');
        });
    }, [previewLoading]);

    useEffect(() => {
        previewRequestRef.current++;
        openTargetRef.current = isOpen ? targetPath : null;
        if (isOpen && targetPath) {
            bridge.backupCheckTarget(targetPath)
                .then(info => {
                    setTargetInfo(info);
                    setDriveOrdinalInput(info?.driveOrdinal ?? 1);
                    setFleetSizeInput(info?.fleetSize ?? 1);
                    setFleetOptions(info?.fleetOptions ?? {});
                    setFleetError(null);
                })
                .catch(err => console.error('Failed to check backup target:', err));

            queueMicrotask(() => void loadPreview(targetPath));
        }
    }, [isOpen, targetPath, loadPreview]);

    useEffect(() => {
        if (!isOpen) return;
        runRef.current = false;
        queueMicrotask(() => {
            setIsRunning(false);
            setIsComplete(false);
            setResult(null);
            setError(null);
            setShowDeleteConfirm(false);
            setPreview(null);
            setVerifyReport(null);
            setProgress({ phase: 'scanning', current: 0, total: 0, detail: '' });
        });
    }, [isOpen, targetPath]);

    const runVerify = () => {
        if (!targetPath || verifyLoading) return;
        setVerifyLoading(true);
        bridge.backupVerifyTarget(targetPath)
            .then((report) => setVerifyReport(report))
            .catch((err) => console.error('Failed to verify backup target:', err))
            .finally(() => setVerifyLoading(false));
    };

    const runBackup = (confirmMassDelete: boolean) => {
        if (!targetPath || isRunning) return;

        runRef.current = true;
        setIsRunning(true);
        setIsComplete(false);
        setError(null);
        setResult(null);
        setShowDeleteConfirm(false);
        setProgress({ phase: 'scanning', current: 0, total: 0, detail: 'Starting…' });

        const cleanupProgress = bridge.onBackupProgress((data) => {
            if (runRef.current) {
                setProgress(data);
            }
        });

        bridge.backupRun(targetPath, { confirmMassDelete })
            .then((res) => {
                if (runRef.current) {
                    setResult(res);
                    setIsComplete(true);
                }
            })
            .catch((err: unknown) => {
                if (runRef.current) {
                    setError(err instanceof Error ? err.message : String(err));
                }
            })
            .finally(() => {
                if (runRef.current) {
                    setIsRunning(false);
                }
                cleanupProgress();
            });
    };

    const startBackup = () => {
        if (preview?.requiresConfirm) {
            setShowDeleteConfirm(true);
            return;
        }
        runBackup(false);
    };

    const confirmMassDeleteAndRun = () => {
        runBackup(true);
    };

    useEffect(() => {
        return () => {
            runRef.current = false;
        };
    }, []);

    const handleClose = () => {
        if (isComplete && onComplete) {
            onComplete();
        }
        onClose();
    };

    if (!isOpen) return null;

    const fleetDirty = driveOrdinalInput !== (targetInfo?.driveOrdinal ?? 1)
        || fleetSizeInput !== (targetInfo?.fleetSize ?? 1)
        || (fleetOptions.mirrorOnly ?? false) !== (targetInfo?.fleetOptions?.mirrorOnly ?? false)
        || (fleetOptions.archiveRejected ?? false) !== (targetInfo?.fleetOptions?.archiveRejected ?? false)
        || (fleetOptions.capacityLimitBytes ?? 0) !== (targetInfo?.fleetOptions?.capacityLimitBytes ?? 0);

    const fleetInputStyle: React.CSSProperties = {
        width: 56, padding: '4px 6px', background: '#1e1e1e', color: '#ddd',
        border: '1px solid #444', borderRadius: 4,
    };

    /**
     * Persist the fleet position into the destination's own manifest, then reload the
     * preview — the tier split depends entirely on this value. If the window shows another
     * drive by then, that drive's plan and settings stay as they are.
     */
    const saveFleetIdentity = async () => {
        const target = targetPath;
        const isShown = () => openTargetRef.current === target;
        setSavingTargets((saving) => [...saving, target]);
        setFleetError(null);
        try {
            await bridge.backupSetFleetIdentity(target, driveOrdinalInput, fleetSizeInput, fleetOptions);
            if (!isShown()) return;
            dropPreview();
            const info = await bridge.backupCheckTarget(target);
            if (!isShown()) return;
            setTargetInfo(info);
            setDriveOrdinalInput(info?.driveOrdinal ?? 1);
            setFleetSizeInput(info?.fleetSize ?? 1);
            setFleetOptions(info?.fleetOptions ?? {});
            void loadPreview(target);
        } catch (err) {
            if (isShown()) setFleetError(err instanceof Error ? err.message : String(err));
            else console.error('Failed to save drive settings:', err);
        } finally {
            setSavingTargets((saving) => saving.filter((path) => path !== target));
        }
    };

    const startBlockedReason = previewLoading
        ? `Start turns on when the check finishes. ${previewDetail || 'Checking the library and the drive…'}`
        : fleetSaving
            ? 'Saving the drive settings…'
            : !preview
                ? 'Start is off because there is no plan for this drive. Close this window and open Backup again to retry.'
                : null;

    const truncatedPath = targetPath.length > 60 ? targetPath.slice(0, 57) + '...' : targetPath;
    const phaseLabel = PHASE_LABELS[progress.phase] || progress.phase;
    const pct = progress.total > 0 ? Math.round((progress.current / progress.total) * 100) : 0;

    const hasDestructiveOutcome = result && (
        result.staleRemoved > 0
        || result.droppedForSpace > 0
        || (result.manifestPruned ?? 0) > 0
        || (result.rotatedOut ?? 0) > 0
    );

    const capacityUsedPct =
        targetInfo?.capacityBytes && targetInfo.capacityBytes > 0 && targetInfo.freeBytes != null
            ? Math.min(100, Math.round(((targetInfo.capacityBytes - targetInfo.freeBytes) / targetInfo.capacityBytes) * 100))
            : null;

    return (
        <div style={{
            position: 'fixed', top: 0, left: 0, right: 0, bottom: 0,
            backgroundColor: 'rgba(0, 0, 0, 0.8)',
            display: 'flex', justifyContent: 'center', alignItems: 'center',
            zIndex: 1000,
            backdropFilter: 'blur(8px)'
        }}>
            <div style={{
                backgroundColor: '#1e1e1e', borderRadius: '12px',
                width: '600px', maxWidth: '95vw',
                display: 'flex', flexDirection: 'column',
                boxShadow: '0 20px 50px rgba(0,0,0,0.6)',
                border: '1px solid #333',
                color: '#e0e0e0',
                maxHeight: '90vh',
                overflow: 'hidden'
            }}>
                <div style={{
                    padding: '20px 24px', borderBottom: '1px solid #333',
                    display: 'flex', justifyContent: 'space-between', alignItems: 'center',
                    background: 'linear-gradient(to right, #252526, #1e1e1e)'
                }}>
                    <h2 style={{ margin: 0, fontSize: '1.4em', fontWeight: 600, letterSpacing: '0.02em' }}>Backup</h2>
                    <button
                        onClick={handleClose}
                        disabled={isRunning}
                        style={{
                            background: 'none', border: 'none', color: '#888', cursor: isRunning ? 'not-allowed' : 'pointer',
                            fontSize: '1.8em', padding: 0, lineHeight: 1, opacity: isRunning ? 0.3 : 1,
                            transition: 'color 0.2s'
                        }}
                        onMouseEnter={(e) => !isRunning && (e.currentTarget.style.color = '#fff')}
                        onMouseLeave={(e) => !isRunning && (e.currentTarget.style.color = '#888')}
                    >&times;</button>
                </div>

                <div style={{ padding: '24px', overflowY: 'auto' }}>
                    <div style={{ fontSize: '0.95em', color: '#aaa', marginBottom: 20, wordBreak: 'break-all', display: 'flex', alignItems: 'center' }}>
                        <span style={{ marginRight: 8, opacity: 0.7 }}>Target:</span>
                        <code style={{ background: '#2d2d2d', padding: '4px 8px', borderRadius: 4, color: '#00a2ff' }}>{truncatedPath}</code>
                    </div>

                    {!isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <div style={{ marginBottom: 24, padding: '16px', background: '#252526', borderRadius: 8, border: '1px solid #333' }}>
                            <div style={{ fontSize: '0.85em', color: '#aaa', lineHeight: 1.6 }}>
                                Backup selects scored images by quality and available disk space.
                                Existing files on the destination are kept, except that a numbered drive may
                                remove less important photos to make room, after you confirm.
                                XMP sidecars are copied alongside images.
                            </div>
                        </div>
                    )}

                    {!isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <div style={{
                            marginBottom: 24, padding: '14px 16px', background: '#252526',
                            borderRadius: 8, border: '1px solid #333', fontSize: '0.88em', lineHeight: 1.7,
                        }}>
                            <div style={{ fontWeight: 600, marginBottom: 4, color: '#ddd' }}>Backup fleet</div>
                            <div style={{ fontSize: '0.9em', color: '#888', marginBottom: 10 }}>
                                When several drives share a library that fits on none of them, give each
                                drive its own number. Every drive keeps the best photos of each burst; the
                                remaining ones are split between drives. Leave the fleet size at 1 for a
                                standalone drive.
                            </div>
                            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
                                <span>Drive</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={fleetSizeInput}
                                    value={driveOrdinalInput}
                                    onChange={(e) => setDriveOrdinalInput(
                                        Math.min(fleetSizeInput, Math.max(1, Math.floor(Number(e.target.value) || 1))),
                                    )}
                                    disabled={fleetSaving}
                                    style={fleetInputStyle}
                                />
                                <span>of</span>
                                <input
                                    type="number"
                                    min={1}
                                    max={64}
                                    value={fleetSizeInput}
                                    onChange={(e) => {
                                        const size = Math.min(64, Math.max(1, Math.floor(Number(e.target.value) || 1)));
                                        setFleetSizeInput(size);
                                        // Shrinking the fleet below this drive's number would otherwise
                                        // leave an invalid pair that only fails on Save.
                                        setDriveOrdinalInput((ordinal) => Math.min(ordinal, size));
                                    }}
                                    disabled={fleetSaving}
                                    style={fleetInputStyle}
                                />
                                <button
                                    onClick={() => void saveFleetIdentity()}
                                    disabled={fleetSaving || !fleetDirty}
                                    title={fleetDirty
                                        ? 'Write this position into the drive’s manifest'
                                        : 'Already saved — change a number to enable'}
                                    style={{
                                        padding: '5px 14px', borderRadius: 4, border: '1px solid #444',
                                        background: fleetDirty ? '#0e639c' : '#333',
                                        color: fleetDirty ? '#fff' : '#777',
                                        cursor: fleetDirty && !fleetSaving ? 'pointer' : 'default',
                                    }}
                                >{fleetSaving ? 'Saving…' : 'Save'}</button>
                            </div>
                            <div style={{ marginTop: 10 }}>
                                <label style={{ display: 'block' }}>
                                    <input
                                        type="checkbox"
                                        checked={fleetOptions.mirrorOnly ?? false}
                                        onChange={(e) => setFleetOptions((o) => ({ ...o, mirrorOnly: e.target.checked }))}
                                        disabled={fleetSaving}
                                    />{' '}Only the best photos of each burst
                                </label>
                                <label style={{ display: 'block' }}>
                                    <input
                                        type="checkbox"
                                        checked={fleetOptions.archiveRejected ?? false}
                                        onChange={(e) => setFleetOptions((o) => ({ ...o, archiveRejected: e.target.checked }))}
                                        disabled={fleetSaving}
                                    />{' '}Also keep rejected photos here
                                </label>
                                <label>
                                    Use at most{' '}
                                    <input
                                        type="number"
                                        min={0}
                                        value={Math.round((fleetOptions.capacityLimitBytes ?? 0) / 1024 ** 3)}
                                        onChange={(e) => setFleetOptions((o) => ({
                                            ...o,
                                            capacityLimitBytes: Math.max(0, Math.floor(Number(e.target.value) || 0)) * 1024 ** 3,
                                        }))}
                                        disabled={fleetSaving}
                                        style={{ ...fleetInputStyle, width: 72 }}
                                    />{' '}GiB for photos (0 = no limit)
                                </label>
                            </div>
                            {/* A disabled Save reads as broken unless we say what is already stored. */}
                            <div style={{ marginTop: 8, fontSize: '0.9em' }}>
                                {fleetError ? (
                                    <span style={{ color: '#f48771' }}>{fleetError}</span>
                                ) : fleetDirty ? (
                                    <span style={{ color: '#ffb74d' }}>Unsaved change — press Save to store it on this drive.</span>
                                ) : (targetInfo?.fleetSize ?? 1) > 1 ? (
                                    <span style={{ color: '#9ccc65' }}>
                                        Saved — this drive is {targetInfo!.driveOrdinal} of {targetInfo!.fleetSize}.
                                    </span>
                                ) : targetInfo?.fleetOptions?.mirrorOnly ? (
                                    <span style={{ color: '#9ccc65' }}>Saved — this drive keeps only the best photos.</span>
                                ) : (
                                    <span style={{ color: '#888' }}>Saved — standalone drive (no distribution).</span>
                                )}
                            </div>
                        </div>
                    )}

                    {previewLoading && !isRunning && !isComplete && (
                        <div style={{ marginBottom: 16, fontSize: '0.85em', color: '#888' }}>
                            Analyzing selection and destination…
                        </div>
                    )}

                    {previewError && !isRunning && !isComplete && (
                        <div role="alert" style={{
                            color: '#ff6b6b', padding: '12px 16px', background: 'rgba(255,107,107,0.1)',
                            borderRadius: 8, border: '1px solid rgba(255,107,107,0.3)', marginBottom: 16, fontSize: '0.9em',
                        }}>
                            The drive check failed: {previewError}
                        </div>
                    )}

                    {preview && !isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <div style={{
                            marginBottom: 24, padding: '14px 16px', background: '#252526',
                            borderRadius: 8, border: '1px solid #333', fontSize: '0.88em', lineHeight: 1.7,
                        }}>
                            <div style={{ fontWeight: 600, marginBottom: 8, color: '#ddd' }}>Pre-flight</div>
                            <div>Min score: <strong>{preview.minScore}</strong></div>
                            <div>Scored candidates: <strong>{preview.candidateCount.toLocaleString()}</strong></div>
                            <div>Planned for this run: <strong>{preview.plannedComputed ? preview.plannedCount.toLocaleString() : 'computed during backup'}</strong></div>
                            <div>Manifest entries: <strong>{preview.manifestCount.toLocaleString()}</strong></div>
                            {/* Fast path returns a placeholder 0 — showing it reads as "disk full". */}
                            {preview.roughFillRatio != null && preview.plannedComputed && (
                                <div>
                                    Fill ratio: <strong>{preview.roughFillRatio.toFixed(2)}</strong>
                                    {preview.effectiveMaxPerCluster != null && (
                                        <> · max/cluster: <strong>{preview.effectiveMaxPerCluster}</strong></>
                                    )}
                                </div>
                            )}
                            {(preview.fleetSize ?? 1) > 1 && (
                                <div style={{ marginTop: 4, color: '#9ccc65' }}>
                                    Drive <strong>{preview.driveOrdinal}</strong> of{' '}
                                    <strong>{preview.fleetSize}</strong>
                                    {preview.plannedComputed ? (
                                        <>
                                            {' '}—{' '}
                                            <strong>{(preview.mirrorCount ?? 0).toLocaleString()}</strong> on every drive,{' '}
                                            <strong>{(preview.shardCount ?? 0).toLocaleString()}</strong> this drive&rsquo;s slice,{' '}
                                            <strong>{(preview.offshardCount ?? 0).toLocaleString()}</strong> available as backfill
                                        </>
                                    ) : (
                                        <span style={{ color: '#888' }}> — split computed during backup</span>
                                    )}
                                </div>
                            )}
                            {preview.fleetPlan && (
                                <div>
                                    Copy: <strong>{preview.fleetPlan.copies.toLocaleString()}</strong> ({formatBytes(preview.fleetPlan.copyBytes)})
                                    {' · '}Remove: <strong>{preview.fleetPlan.removals.toLocaleString()}</strong> ({formatBytes(preview.fleetPlan.removalBytes)})
                                    {' · '}No room for: <strong>{preview.fleetPlan.omitted.toLocaleString()}</strong>
                                    <br />
                                    Left alone: <strong>{preview.fleetPlan.changedKept.toLocaleString()}</strong> that differ from the library,{' '}
                                    <strong>{preview.fleetPlan.unknownKept.toLocaleString()}</strong> not in the library
                                    {preview.fleetPlan.listPath && (
                                        <>
                                            <br />
                                            <button
                                                type="button"
                                                title="Opens the folder with a CSV of every photo to add, delete or skip, and why"
                                                onClick={() => void bridge.revealInExplorer(preview.fleetPlan!.listPath!)}
                                                style={{
                                                    marginTop: 6, padding: '4px 10px', background: 'transparent', borderRadius: 4,
                                                    border: '1px solid currentColor', color: 'inherit', cursor: 'pointer', fontSize: '0.85em',
                                                }}
                                            >
                                                Show the full list
                                            </button>
                                        </>
                                    )}
                                </div>
                            )}
                            {!preview.fleetPlan && (preview.wouldRotateOut ?? 0) > 0 && (
                                <div style={{ color: '#ffb74d' }}>
                                    Would rotate out: <strong>{preview.wouldRotateOut!.toLocaleString()}</strong>
                                </div>
                            )}
                            {!preview.pruneStaleFiles && preview.manifestPrunedCount > 0 && (
                                <div style={{ color: '#888', marginTop: 4 }}>
                                    Manifest rows not in plan: {preview.manifestPrunedCount.toLocaleString()} (files kept on disk)
                                </div>
                            )}
                            {preview.pruneStaleFiles && (
                                <div style={{ marginTop: 8, color: preview.wouldDeleteFiles > 0 ? '#ffb74d' : '#aaa' }}>
                                    Mirror prune enabled — files to delete from disk:{' '}
                                    <strong>{preview.wouldDeleteFiles.toLocaleString()}</strong>
                                    {preview.prebuildProtectedCount > 0 && (
                                        <span style={{ color: '#888' }}>
                                            {' '}({preview.prebuildProtectedCount.toLocaleString()} prebuild entries protected until confirmed)
                                        </span>
                                    )}
                                </div>
                            )}
                            {preview.pruneDroppedForSpace && (
                                <div style={{ marginTop: 8, color: preview.wouldDeleteDroppedForSpace > 0 ? '#ffb74d' : '#aaa' }}>
                                    Space prune enabled — existing copies to delete for space:{' '}
                                    <strong>{preview.wouldDeleteDroppedForSpace.toLocaleString()}</strong>
                                </div>
                            )}
                        </div>
                    )}

                    {showDeleteConfirm && preview && (
                        <div style={{
                            marginBottom: 24, padding: '16px', background: 'rgba(255,107,107,0.08)',
                            borderRadius: 8, border: '1px solid rgba(255,107,107,0.4)',
                        }}>
                            <div style={{ fontWeight: 600, color: '#ff6b6b', marginBottom: 8 }}>
                                Confirm permanent deletion
                            </div>
                            <div style={{ fontSize: '0.9em', lineHeight: 1.6, color: '#ddd' }}>
                                This run will <strong>permanently delete{' '}
                                {(
                                    (preview.wouldDeleteFiles ?? 0)
                                    + (preview.wouldDeleteDroppedForSpace ?? 0)
                                    + (preview.wouldRotateOut ?? 0)
                                ).toLocaleString()} files</strong> from
                                the backup folder.
                                {preview.wouldDeleteFiles > 0 && (
                                    <> {preview.wouldDeleteFiles.toLocaleString()} are no longer in the current selection.</>
                                )}
                                {preview.wouldDeleteDroppedForSpace > 0 && (
                                    <> {preview.wouldDeleteDroppedForSpace.toLocaleString()} are existing copies dropped for insufficient disk space.</>
                                )}
                                {(preview.wouldRotateOut ?? 0) > 0 && (
                                    <> {preview.wouldRotateOut!.toLocaleString()} would be removed to make room for more important photos. Their originals stay in the library.</>
                                )}
                                {preview.prebuildProtectedCount > 0 && (
                                    <> Prebuild entries ({preview.prebuildProtectedCount.toLocaleString()}) will also be removed if you continue.</>
                                )}
                            </div>
                        </div>
                    )}

                    {targetInfo && !isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <div style={{ marginBottom: 24, fontSize: '0.9em', color: '#ccc' }}>
                            {targetInfo.exists ? (
                                <div style={{ padding: '12px', background: 'rgba(0,162,255,0.05)', border: '1px solid rgba(0,162,255,0.2)', borderRadius: 6 }}>
                                    <div style={{ marginBottom: 4 }}>Found existing backup manifest.</div>
                                    <div style={{ color: '#888' }}>
                                        Images: <strong>{targetInfo.imageCount}</strong> |
                                        Size: <strong>{(targetInfo.bytes / (1024 * 1024 * 1024)).toFixed(2)} GB</strong> |
                                        Last sync: <strong>{targetInfo.lastBackup ? new Date(targetInfo.lastBackup).toLocaleDateString() : 'Never'}</strong>
                                    </div>
                                    {targetInfo.freeBytes != null && targetInfo.capacityBytes != null && (
                                        <div style={{ marginTop: 8, color: '#aaa' }}>
                                            Free: <strong>{formatBytes(targetInfo.freeBytes)}</strong> of{' '}
                                            <strong>{formatBytes(targetInfo.capacityBytes)}</strong>
                                            {targetInfo.usableBytes != null && (
                                                <> (usable ~{formatBytes(targetInfo.usableBytes)}
                                                    {targetInfo.freeBufferBytes ? <>, keeping {formatBytes(targetInfo.freeBufferBytes)} free</> : null})</>
                                            )}
                                            {capacityUsedPct != null && (
                                                <div style={{
                                                    marginTop: 6, height: 6, background: '#333', borderRadius: 3, overflow: 'hidden',
                                                }}>
                                                    <div style={{
                                                        height: '100%', width: `${capacityUsedPct}%`,
                                                        background: capacityUsedPct > 90 ? '#ff6b6b' : '#0078d4',
                                                    }} />
                                                </div>
                                            )}
                                        </div>
                                    )}
                                    {targetInfo.lastBackupSessionAt && (
                                        <div style={{ marginTop: 6, color: '#8bc34a', fontSize: '0.85em' }}>
                                            Recognized drive — last backed up{' '}
                                            {new Date(targetInfo.lastBackupSessionAt).toLocaleString()}
                                        </div>
                                    )}
                                </div>
                            ) : (
                                <div style={{ padding: '12px', background: 'rgba(255,169,77,0.05)', border: '1px solid rgba(255,169,77,0.2)', borderRadius: 6 }}>
                                    Notice: Target directory is empty or missing manifest. A fresh backup will be started.
                                    {targetInfo.freeBytes != null && (
                                        <div style={{ marginTop: 6, color: '#888' }}>
                                            Free: {formatBytes(targetInfo.freeBytes)} of {formatBytes(targetInfo.capacityBytes)}
                                        </div>
                                    )}
                                </div>
                            )}
                            <div style={{ marginTop: 12 }}>
                                <button
                                    type="button"
                                    onClick={runVerify}
                                    disabled={verifyLoading}
                                    style={{
                                        padding: '6px 12px', background: 'transparent', border: '1px solid #555',
                                        color: '#ccc', borderRadius: 4, cursor: verifyLoading ? 'wait' : 'pointer',
                                        fontSize: '0.85em',
                                    }}
                                >
                                    {verifyLoading ? 'Verifying…' : 'Verify destination'}
                                </button>
                            </div>
                            {verifyReport && (
                                <div style={{
                                    marginTop: 10, padding: '10px 12px', background: '#252526',
                                    border: '1px solid #333', borderRadius: 6, fontSize: '0.85em', lineHeight: 1.6,
                                }}>
                                    <div>Manifest rows: <strong>{verifyReport.manifestRows.toLocaleString()}</strong></div>
                                    <div>Present on disk: <strong>{verifyReport.presentOnDisk.toLocaleString()}</strong></div>
                                    <div style={{ color: verifyReport.missingOnDisk > 0 ? '#ffb74d' : '#aaa' }}>
                                        Missing: <strong>{verifyReport.missingOnDisk.toLocaleString()}</strong>
                                        {' '}({formatBytes(verifyReport.missingBytes)} phantom)
                                    </div>
                                    <div>Orphans on disk: <strong>{verifyReport.orphanFiles.toLocaleString()}</strong></div>
                                    {verifyReport.xmpOnlyDirs > 0 && (
                                        <div style={{ color: '#888' }}>
                                            XMP-only dirs (not deleted): {verifyReport.xmpOnlyDirs.toLocaleString()}
                                        </div>
                                    )}
                                </div>
                            )}
                        </div>
                    )}

                    {error ? (
                        <div style={{
                            color: '#ff6b6b', padding: '16px', background: 'rgba(255,107,107,0.1)',
                            borderRadius: 8, border: '1px solid rgba(255,107,107,0.3)',
                            marginBottom: 20
                        }}>
                            <div style={{ fontWeight: 600, marginBottom: 4 }}>Error occurred</div>
                            <div style={{ fontSize: '0.9em', whiteSpace: 'pre-wrap' }}>{error}</div>
                        </div>
                    ) : (
                        <>
                            {(isRunning || isComplete) && (
                                <div style={{ marginBottom: 24 }}>
                                    <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: '0.9em', marginBottom: 8 }}>
                                        <span style={{ fontWeight: 500, color: isComplete ? 'var(--color-success)' : '#ddd' }}>
                                            {isRunning
                                                ? `${phaseLabel}...`
                                                : 'Backup process finished'}
                                        </span>
                                        {progress.total > 0 && isRunning && (
                                            <span style={{ color: '#888' }}>{progress.current} / {progress.total} ({pct}%)</span>
                                        )}
                                    </div>
                                    <div style={{
                                        height: 10, backgroundColor: '#333', borderRadius: 5, overflow: 'hidden',
                                        boxShadow: 'inset 0 1px 3px rgba(0,0,0,0.3)'
                                    }}>
                                        <div style={{
                                            height: '100%',
                                            backgroundColor: isComplete ? 'var(--color-success)' : '#0078d4',
                                            width: progress.total > 0 ? `${pct}%` : isComplete ? '100%' : '5%',
                                            transition: 'width 0.3s ease-out',
                                            boxShadow: isRunning ? '0 0 10px rgba(0,120,212,0.5)' : 'none'
                                        }} />
                                    </div>

                                    {progress.detail && isRunning && (
                                        <div style={{
                                            fontSize: '0.8em', color: '#777', marginTop: 10,
                                            overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                                            fontFamily: 'monospace', background: '#161616', padding: '4px 8px', borderRadius: 4
                                        }}>
                                            {progress.detail}
                                        </div>
                                    )}
                                </div>
                            )}

                            {isComplete && result && (
                                <div style={{
                                    display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: '12px',
                                    padding: '20px', background: '#252526', borderRadius: 8, border: '1px solid #333'
                                }}>
                                    <div style={{ fontSize: '0.9em' }}>
                                        <div style={{ color: '#888', fontSize: '0.8em', textTransform: 'uppercase', marginBottom: 4 }}>Copied</div>
                                        <div style={{ fontSize: '1.5em', fontWeight: 600, color: 'var(--color-success)' }}>{result.copied}</div>
                                    </div>
                                    <div style={{ fontSize: '0.9em' }}>
                                        <div style={{ color: '#888', fontSize: '0.8em', textTransform: 'uppercase', marginBottom: 4 }}>Skipped</div>
                                        <div style={{ fontSize: '1.5em', fontWeight: 600, color: '#aaa' }}>{result.skipped}</div>
                                    </div>
                                    <div style={{ fontSize: '0.9em' }}>
                                        <div style={{ color: '#888', fontSize: '0.8em', textTransform: 'uppercase', marginBottom: 4 }}>Deduplicated</div>
                                        <div style={{ fontSize: '1.5em', fontWeight: 600, color: '#00a2ff' }}>{result.deduplicated}</div>
                                    </div>
                                    <div style={{ fontSize: '0.9em' }}>
                                        <div style={{ color: '#888', fontSize: '0.8em', textTransform: 'uppercase', marginBottom: 4 }}>Errors</div>
                                        <div style={{ fontSize: '1.5em', fontWeight: 600, color: result.errors.length > 0 ? '#ff6b6b' : '#888' }}>{result.errors.length}</div>
                                    </div>
                                </div>
                            )}

                            {isComplete && result?.distribution && (
                                <div style={{
                                    marginTop: 16, padding: '14px 16px',
                                    background: 'rgba(156,204,101,0.08)', border: '1px solid rgba(156,204,101,0.35)',
                                    borderRadius: 8, fontSize: '0.9em', lineHeight: 1.6,
                                }}>
                                    <div style={{ fontWeight: 600, color: '#9ccc65', marginBottom: 8 }}>
                                        Drive {result.distribution.ordinal} of {result.distribution.size}
                                    </div>
                                    <div>Kept on every drive: <strong>{result.distribution.mirrored.toLocaleString()}</strong></div>
                                    <div>This drive&rsquo;s own slice: <strong>{result.distribution.sharded.toLocaleString()}</strong></div>
                                    <div>Backfilled from other drives&rsquo; slices: <strong>{result.distribution.offshardBackfilled.toLocaleString()}</strong></div>
                                </div>
                            )}

                            {isComplete && hasDestructiveOutcome && result && (
                                <div style={{
                                    marginTop: 16, padding: '14px 16px',
                                    background: 'rgba(255,183,77,0.08)', border: '1px solid rgba(255,183,77,0.35)',
                                    borderRadius: 8, fontSize: '0.9em', lineHeight: 1.6,
                                }}>
                                    <div style={{ fontWeight: 600, color: '#ffb74d', marginBottom: 8 }}>Files removed or omitted</div>
                                    {result.staleRemoved > 0 && (
                                        <div>
                                            Deleted from disk (no longer in selection):{' '}
                                            <strong style={{ color: '#ff6b6b' }}>{result.staleRemoved.toLocaleString()}</strong>
                                        </div>
                                    )}
                                    {(result.manifestPruned ?? 0) > 0 && result.staleRemoved === 0 && (
                                        <div>
                                            Manifest rows pruned (files kept):{' '}
                                            <strong>{(result.manifestPruned ?? 0).toLocaleString()}</strong>
                                        </div>
                                    )}
                                    {(result.prebuildProtected ?? 0) > 0 && (
                                        <div style={{ color: '#aaa' }}>
                                            Prebuild entries kept on disk:{' '}
                                            <strong>{(result.prebuildProtected ?? 0).toLocaleString()}</strong>
                                        </div>
                                    )}
                                    {result.droppedForSpace > 0 && (
                                        <div>
                                            Omitted for insufficient space:{' '}
                                            <strong style={{ color: '#ffb74d' }}>{result.droppedForSpace.toLocaleString()}</strong>
                                        </div>
                                    )}
                                    {(result.rotatedOut ?? 0) > 0 && (
                                        <div>
                                            Rotated out for higher scores:{' '}
                                            <strong style={{ color: '#ffb74d' }}>{result.rotatedOut!.toLocaleString()}</strong>
                                        </div>
                                    )}
                                    {(result.reconcileDroppedMissing != null || result.reconcileAdopted != null) && (
                                        <div style={{ color: '#aaa' }}>
                                            Reconcile: dropped {result.reconcileDroppedMissing ?? 0} missing, adopted{' '}
                                            {result.reconcileAdopted ?? 0} orphans
                                        </div>
                                    )}
                                    {result.rejectReasons && Object.keys(result.rejectReasons).length > 0 && (
                                        <div style={{ marginTop: 6, color: '#aaa' }}>
                                            Rejects:{' '}
                                            {Object.entries(result.rejectReasons)
                                                .filter(([, n]) => (n ?? 0) > 0)
                                                .map(([k, n]) => `${k}=${n}`)
                                                .join(', ')}
                                        </div>
                                    )}
                                </div>
                            )}

                            {isComplete && result && result.warnings && result.warnings.length > 0 && (
                                <div style={{ marginTop: 16 }}>
                                    <div style={{ fontSize: '0.85em', color: '#ffb74d', marginBottom: 8, fontWeight: 600 }}>
                                        Warnings
                                    </div>
                                    <div style={{
                                        maxHeight: '100px', overflowY: 'auto', background: '#161616',
                                        padding: '12px', borderRadius: 6, fontSize: '0.8em', border: '1px solid #333',
                                    }}>
                                        {result.warnings.map((w, i) => (
                                            <div key={i} style={{ color: '#ccc', marginBottom: 4 }}>• {w}</div>
                                        ))}
                                    </div>
                                </div>
                            )}

                            {isComplete && result && result.errors.length > 0 && (
                                <div style={{ marginTop: 20 }}>
                                    <div style={{ fontSize: '0.85em', color: '#ff6b6b', marginBottom: 8, fontWeight: 600 }}>Error Details:</div>
                                    <div style={{
                                        maxHeight: '120px', overflowY: 'auto', background: '#161616',
                                        padding: '12px', borderRadius: 6, fontSize: '0.8em', border: '1px solid #333'
                                    }}>
                                        {result.errors.map((e, i) => (
                                            <div key={i} style={{ color: '#ccc', marginBottom: 4, fontFamily: 'monospace' }}>• {e}</div>
                                        ))}
                                    </div>
                                </div>
                            )}
                        </>
                    )}
                </div>

                <div style={{
                    padding: '16px 24px', borderTop: '1px solid #333', background: '#252526',
                    display: 'flex', justifyContent: 'flex-end', alignItems: 'center', gap: '12px'
                }}>
                    {!isRunning && !isComplete && !error && !showDeleteConfirm && startBlockedReason && (
                        <span id="backup-start-blocked" style={{ flex: 1, fontSize: '0.85em', color: '#aaa' }}>
                            {startBlockedReason}
                        </span>
                    )}
                    {!isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <button
                            onClick={onClose}
                            style={{
                                padding: '10px 20px', background: 'transparent', border: '1px solid #444',
                                color: '#ccc', borderRadius: 6, cursor: 'pointer', fontWeight: 500,
                                transition: 'all 0.2s'
                            }}
                            onMouseEnter={(e) => {
                                e.currentTarget.style.background = '#333';
                                e.currentTarget.style.borderColor = '#555';
                            }}
                            onMouseLeave={(e) => {
                                e.currentTarget.style.background = 'transparent';
                                e.currentTarget.style.borderColor = '#444';
                            }}
                        >
                            Cancel
                        </button>
                    )}

                    {showDeleteConfirm && !isRunning && (
                        <>
                            <button
                                onClick={() => setShowDeleteConfirm(false)}
                                style={{
                                    padding: '10px 20px', background: 'transparent', border: '1px solid #444',
                                    color: '#ccc', borderRadius: 6, cursor: 'pointer', fontWeight: 500,
                                }}
                            >
                                Go back
                            </button>
                            <button
                                onClick={confirmMassDeleteAndRun}
                                style={{
                                    padding: '10px 24px', background: '#c0392b', border: 'none',
                                    color: '#fff', borderRadius: 6, cursor: 'pointer', fontWeight: 600,
                                }}
                            >
                                Delete {(
                                    (preview?.wouldDeleteFiles ?? 0)
                                    + (preview?.wouldDeleteDroppedForSpace ?? 0)
                                    + (preview?.wouldRotateOut ?? 0)
                                ).toLocaleString()} files and continue
                            </button>
                        </>
                    )}

                    {!isRunning && !isComplete && !error && !showDeleteConfirm && (
                        <button
                            onClick={startBackup}
                            disabled={startBlockedReason !== null}
                            aria-describedby={startBlockedReason ? 'backup-start-blocked' : undefined}
                            style={{
                                padding: '10px 24px', background: startBlockedReason ? '#555' : '#0078d4', border: 'none',
                                color: '#fff', borderRadius: 6, cursor: startBlockedReason ? (previewLoading ? 'wait' : 'not-allowed') : 'pointer', fontWeight: 600,
                                transition: 'all 0.2s', boxShadow: '0 4px 12px rgba(0,120,212,0.3)'
                            }}
                            onMouseEnter={(e) => !startBlockedReason && (e.currentTarget.style.background = '#1084e4')}
                            onMouseLeave={(e) => !startBlockedReason && (e.currentTarget.style.background = '#0078d4')}
                        >
                            Start Backup
                        </button>
                    )}

                    {(isComplete || error) && (
                        <button
                            onClick={handleClose}
                            style={{
                                padding: '10px 24px', background: isComplete ? 'var(--color-success)' : '#444',
                                border: 'none', color: '#fff', borderRadius: 6, cursor: 'pointer',
                                fontWeight: 600, transition: 'all 0.2s'
                            }}
                            onMouseEnter={(e) => e.currentTarget.style.opacity = '0.9'}
                            onMouseLeave={(e) => e.currentTarget.style.opacity = '1'}
                        >
                            {isComplete ? 'Finish' : 'Close'}
                        </button>
                    )}
                </div>
            </div>
        </div>
    );
};

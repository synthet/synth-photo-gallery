import { useState } from 'react';
import { formatScoreValue } from '@synthet/synth-photo-design';
import { useImageEvidence } from '../../hooks/useImageEvidence';
import { EvidenceScoreBreakdown } from './EvidenceScoreBreakdown';
import { compareScores, cropWindow, sameShape } from './review';
import styles from './ReviewPanel.module.css';

type Frame = Parameters<typeof compareScores>[0] & { id: number; file_name: string };

export function ReviewPanel({ image, previous, src }: {
    image: Frame; previous?: Frame; src?: string | null;
}) {
    const [open, setOpen] = useState(false);
    const [ratio, setRatio] = useState(1);
    const [loaded, setLoaded] = useState<{ src: string; width: number; height: number } | null>(null);
    const { data: evidence, error, loading, refresh } = useImageEvidence(image.id, open);
    const rect = evidence && cropWindow(evidence.display_width, evidence.display_height, ratio,
        evidence.gates.region ? evidence.region_bbox : null);
    // The evidence was measured on a thumbnail; the viewer may show another rendition of the photo.
    const preview = loaded?.src === src ? loaded : null;
    const verified = !!(preview && evidence &&
        sameShape(preview, { width: evidence.display_width, height: evidence.display_height }));
    const delta = previous ? compareScores(image, previous) : [];
    const separation = evidence?.separation?.ratio;

    let cropNote = 'Checking the preview…';
    if (preview && !verified) cropNote = 'Crop preview unavailable · the preview and the evidence have different shapes';
    else if (verified && rect) {
        cropNote = rect.centered ? 'Centered · no usable subject box' :
            rect.clipped ? 'Subject may be clipped' : 'Subject fits';
    }

    return (
        <details className={styles.panel} onToggle={event => setOpen(event.currentTarget.open)}>
            <summary>Review evidence and crop</summary>
            {open && <>
                <p>General {Number(image.score_general) > 0 ? formatScoreValue(image.score_general) : 'unscored'}</p>
                {previous && delta.length > 0 && (
                    <p>Compared with the previous photo in this view, {previous.file_name}<br />{delta.join(' · ')}</p>
                )}
                {loading && <p>Loading evidence…</p>}
                {error && <p role="alert" className={styles.error}>{error}</p>}
                {!loading && <button type="button" onClick={refresh}>Refresh evidence</button>}
                {!loading && !evidence && !error && <p>Evidence unavailable</p>}
                {evidence && <>
                    <p>Extractor {evidence.extractor_version} · Schema {evidence.evidence_schema_version}</p>
                    {evidence.limitations.length > 0 && <p>{evidence.limitations.join(', ').replaceAll('_', ' ')}</p>}
                    <EvidenceScoreBreakdown evidence={evidence} />
                    {separation != null && <p>Preview focus variance inside / outside subject region {separation.toFixed(2)}×</p>}
                    {src && rect && !evidence.limitations.includes('source_unavailable') && <>
                        <label>Crop preview <select value={ratio} onChange={e => setRatio(Number(e.target.value))}>
                            <option value={1}>1:1</option>
                            <option value={0.8}>4:5</option>
                            <option value={16 / 9}>16:9</option>
                        </select></label>
                        <div className={styles.crop} style={{ aspectRatio: String(ratio) }} hidden={!!preview && !verified}>
                            <img
                                src={src}
                                alt="Proposed crop"
                                data-verified={verified}
                                onLoad={e => setLoaded({
                                    src, width: e.currentTarget.naturalWidth, height: e.currentTarget.naturalHeight,
                                })}
                                style={{
                                    width: `${(evidence.display_width / rect.width) * 100}%`,
                                    height: `${(evidence.display_height / rect.height) * 100}%`,
                                    left: `${(-rect.x / rect.width) * 100}%`,
                                    top: `${(-rect.y / rect.height) * 100}%`,
                                }}
                            />
                        </div>
                        <small>{cropNote}</small>
                    </>}
                </>}
            </>}
        </details>
    );
}

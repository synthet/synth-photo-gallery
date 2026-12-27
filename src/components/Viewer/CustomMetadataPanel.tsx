import { useEffect, useState, type ReactNode } from 'react';
import type { MetadataEntry, UserEntryKind } from '../../../electron/metadataTypes';
import { bridge } from '../../bridge';
import { BACKEND_UNAVAILABLE_HINT, useBackendStatusStore, useBackendUnavailable } from '../../store/useBackendStatusStore';
import { useMetadataDraftStore, type MetadataDraft, type MetadataEditing } from '../../store/useMetadataDraftStore';
import { parseBackendError } from '../../utils/backendError';
import styles from './CustomMetadataPanel.module.css';

const KIND_LABELS: Record<string, string> = {
    note: 'Notes',
    description: 'Descriptions',
    llm_output: 'LLM output',
    model_output: 'Model output',
    embedding: 'Vectors',
    exif: 'EXIF',
    xmp: 'XMP',
};
const KIND_ORDER = Object.keys(KIND_LABELS);
const MAX_CONTENT = 100_000;

const NOT_EDITING: MetadataEditing = {};

function isEditable(entry: MetadataEntry): boolean {
    return entry.source === 'user' && (entry.kind === 'note' || entry.kind === 'description');
}

/** The user's description has no name, so there is one per photo; another would answer 409. */
function isOwnDescription(entry: MetadataEntry): boolean {
    return entry.kind === 'description' && isEditable(entry) && entry.name === '';
}

function groupByKind(entries: MetadataEntry[]): [string, MetadataEntry[]][] {
    const groups = new Map<string, MetadataEntry[]>();
    for (const entry of entries) groups.set(entry.kind, [...(groups.get(entry.kind) ?? []), entry]);
    const rank = (kind: string) => (KIND_ORDER.includes(kind) ? KIND_ORDER.indexOf(kind) : KIND_ORDER.length);
    return [...groups].sort(([a], [b]) => rank(a) - rank(b) || a.localeCompare(b));
}

function listError(error: unknown): string {
    const { status, message } = parseBackendError(error);
    // FastAPI's answer for an address that it doesn't know.
    return status === 404 && message === 'Not Found'
        ? "Not available: this backend doesn't have custom metadata yet. Update the backend."
        : message;
}

/** Custom metadata of a photo, through the backend API only. */
export function CustomMetadataPanel({ imageId }: { imageId: number }) {
    // A new key per photo: no state of one photo may reach the next one.
    return <Panel key={imageId} imageId={imageId} />;
}

function Panel({ imageId }: { imageId: number }) {
    const { draft, notice, saving = false, deleting = false } = useMetadataDraftStore((s) => s.editing[imageId]) ?? NOT_EDITING;
    const update = useMetadataDraftStore((s) => s.update);
    const [open, setOpen] = useState(draft !== undefined);
    const [entries, setEntries] = useState<MetadataEntry[]>();
    const [loadError, setLoadError] = useState<string>();
    const unavailable = useBackendUnavailable();
    const reconnectCount = useBackendStatusStore((s) => s.reconnectCount);
    const busy = saving || deleting;

    // Loads again after every save and delete, also one that was started before a step to another photo.
    useEffect(() => {
        if (!open || unavailable || busy) return;
        let active = true;
        bridge.api.listImageMetadata(imageId).then(
            (list) => {
                if (!active) return;
                setEntries(list.entries);
                setLoadError(undefined);
            },
            (error: unknown) => { if (active) setLoadError(listError(error)); },
        );
        return () => { active = false; };
    }, [imageId, open, unavailable, reconnectCount, busy]);

    const start = (next: MetadataDraft) => update(imageId, { draft: next, notice: undefined });

    /** The text stays; the next save replaces `stored`, which the notice shows. */
    const warn = (current: MetadataDraft, stored: MetadataEntry, reason: string) => update(imageId, {
        draft: { ...current, id: stored.id, updatedAt: stored.updated_at },
        notice: `${reason} Your text is still here; saving again replaces this one: ${stored.content ?? ''}`,
    });

    const save = async (current: MetadataDraft) => {
        update(imageId, { saving: true });
        const { id, updatedAt } = current;
        try {
            if (id !== undefined && updatedAt !== undefined) {
                await bridge.api.updateMetadataEntry(id, current.text, updatedAt);
            } else {
                await bridge.api.addUserMetadata(imageId, current.kind, current.text);
            }
            update(imageId, { draft: undefined, notice: undefined });
        } catch (error) {
            const { status, message } = parseBackendError(error);
            if (id !== undefined && status === 404) {
                update(imageId, {
                    draft: { kind: current.kind, text: current.text },
                    notice: 'This entry was deleted in the meantime. Your text is still here; save it as a new entry.',
                });
            } else if (id !== undefined && status === 409) {
                const stored = await bridge.api.getMetadataEntry(id).catch(() => undefined);
                if (stored) warn(current, stored, 'This entry was changed in the meantime.');
                else update(imageId, { notice: message });
            } else if (status === 409) {
                const now = await bridge.api.listImageMetadata(imageId).catch(() => undefined);
                const stored = now?.entries.find(isOwnDescription);
                if (stored) warn(current, stored, 'There is a description already.');
                else update(imageId, { notice: message });
            } else update(imageId, { notice: message });
        }
        update(imageId, { saving: false });
    };

    const remove = async (entry: MetadataEntry) => {
        // A conflict warning of a draft that was opened meanwhile must stay.
        const report = (text: string | undefined) => {
            if (!useMetadataDraftStore.getState().editing[imageId]?.draft) update(imageId, { notice: text });
        };
        update(imageId, { deleting: true });
        try {
            await bridge.api.deleteMetadataEntry(entry.id, entry.updated_at);
            report(undefined);
        } catch (error) {
            const { status, message } = parseBackendError(error);
            report(status === 409 ? 'Not deleted: this entry was changed in the meantime.' : message);
        }
        update(imageId, { deleting: false });
    };

    const shown = entries ?? [];
    const hasDescription = shown.some(isOwnDescription);

    const editor = draft && (
        <form
            onSubmit={(e) => {
                e.preventDefault();
                if (draft.text.trim() && !busy && !unavailable) void save(draft);
            }}
        >
            <textarea
                autoFocus
                aria-label={draft.kind === 'note' ? 'Note text' : 'Description text'}
                className={styles.editor}
                rows={4}
                maxLength={MAX_CONTENT}
                value={draft.text}
                disabled={busy}
                onChange={(e) => update(imageId, { draft: { ...draft, text: e.target.value } })}
            />
            <div className={styles.actions}>
                <button type="submit" disabled={busy || unavailable || !draft.text.trim()}>{saving ? 'Saving…' : 'Save'}</button>
                <button type="button" disabled={busy} onClick={() => update(imageId, { draft: undefined, notice: undefined })}>
                    Cancel
                </button>
            </div>
        </form>
    );

    return (
        <details className={styles.panel} open={open} onToggle={(e) => setOpen(e.currentTarget.open)}>
            <summary>Custom metadata{entries ? ` (${entries.length})` : ''}</summary>
            {open && <>
                {unavailable && <p>Not available. {BACKEND_UNAVAILABLE_HINT}</p>}
                {notice && <p role="alert" className={styles.error}>{notice}</p>}
                {!unavailable && loadError && <p className={styles.error}>{loadError}</p>}
                {!unavailable && !loadError && !entries && <p>Loading…</p>}
                {/* An edit whose entry is no longer listed stays visible here, with its text. */}
                {draft && !shown.some((e) => e.id === draft.id) && editor}
                {!draft && entries && !unavailable && !loadError && (
                    <div className={styles.actions}>
                        <button type="button" disabled={busy} onClick={() => start({ kind: 'note', text: '' })}>Add note</button>
                        {!hasDescription && (
                            <button type="button" disabled={busy} onClick={() => start({ kind: 'description', text: '' })}>
                                Add description
                            </button>
                        )}
                    </div>
                )}
                {entries?.length === 0 && <p>No notes, descriptions or model output for this photo.</p>}
                {groupByKind(shown).map(([kind, group]) => (
                    <section key={kind}>
                        <h4>{KIND_LABELS[kind] ?? kind}</h4>
                        {group.map((entry) => (
                            <EntryRow
                                key={entry.id}
                                entry={entry}
                                editor={draft?.id === entry.id ? editor : undefined}
                                locked={draft !== undefined || busy || unavailable}
                                onEdit={() => start({
                                    kind: entry.kind as UserEntryKind,
                                    text: entry.content ?? '',
                                    id: entry.id,
                                    updatedAt: entry.updated_at,
                                })}
                                onDelete={() => void remove(entry)}
                            />
                        ))}
                    </section>
                ))}
            </>}
        </details>
    );
}

function EntryRow({ entry, editor, locked, onEdit, onDelete }: {
    entry: MetadataEntry;
    editor?: ReactNode;
    /** Another change is open or running, or the backend is away. */
    locked: boolean;
    onEdit: () => void;
    onDelete: () => void;
}) {
    const [confirming, setConfirming] = useState(false);
    const editable = isEditable(entry);
    const label = [entry.source, !editable && entry.name, entry.version].filter(Boolean).join(' · ');
    return (
        <div className={styles.entry}>
            <div className={styles.meta}>
                <span>{label}{entry.embedding_dim != null && ` · vector ${entry.embedding_dim}`}</span>
                <span>{new Date(entry.updated_at).toLocaleString()}</span>
            </div>
            {/* Plain text on purpose: model output isn't trusted. */}
            {editor ?? (entry.content && <div className={styles.content}>{entry.content}</div>)}
            {!editable && <EntryJson key={entry.updated_at} entryId={entry.id} />}
            {editable && !editor && (
                <div className={styles.actions}>
                    {confirming ? <>
                        <span>Delete this text?</span>
                        <button type="button" disabled={locked} onClick={() => { setConfirming(false); onDelete(); }}>
                            Delete text
                        </button>
                        <button type="button" onClick={() => setConfirming(false)}>Keep</button>
                    </> : <>
                        <button type="button" disabled={locked} onClick={onEdit}>Edit text</button>
                        <button type="button" disabled={locked} onClick={() => setConfirming(true)}>Delete…</button>
                    </>}
                </div>
            )}
        </div>
    );
}

/** JSON of one entry, loaded when it is opened: complete EXIF is about 17 KB. */
function EntryJson({ entryId }: { entryId: number }) {
    const [open, setOpen] = useState(false);
    const [text, setText] = useState<string>();
    const [error, setError] = useState<string>();
    const toggle = () => {
        setOpen(!open);
        if (open || text) return;
        setError(undefined);
        bridge.api.getMetadataEntry(entryId).then(
            ({ data, provenance }) => setText(JSON.stringify({ data, provenance }, null, 2)),
            (e: unknown) => setError(parseBackendError(e).message),
        );
    };
    return (
        <>
            <button type="button" aria-expanded={open} onClick={toggle}>{open ? 'Hide' : 'View'} JSON</button>
            {open && (error ? <p className={styles.error}>{error}</p> : <pre className={styles.json}>{text ?? 'Loading…'}</pre>)}
        </>
    );
}

import { create } from 'zustand';
import type { UserEntryKind } from '../../electron/metadataTypes';

/** Text being written: a new entry, or an edit of the entry with this id. */
export interface MetadataDraft {
    kind: UserEntryKind;
    text: string;
    id?: number;
    /** `updated_at` of the text that the user has seen. */
    updatedAt?: string;
}

export interface MetadataEditing {
    draft?: MetadataDraft;
    notice?: string;
    saving?: boolean;
    deleting?: boolean;
}

interface MetadataDraftStore {
    editing: Record<number, MetadataEditing>;
    update: (imageId: number, change: MetadataEditing) => void;
}

/**
 * What the user is writing, per photo. Kept outside the panel, so that text, warning and a running save or delete stay
 * together when the user steps to another photo and back: the warning must never get lost before an overwrite.
 */
export const useMetadataDraftStore = create<MetadataDraftStore>((set) => ({
    editing: {},
    update: (imageId, change) =>
        set((s) => ({ editing: { ...s.editing, [imageId]: { ...s.editing[imageId], ...change } } })),
}));

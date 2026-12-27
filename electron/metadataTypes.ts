import type { components } from './api.generated';

/** One custom metadata entry of a photo (backend table `image_metadata_entries`). */
export type MetadataEntry = components['schemas']['MetadataEntry'];
export type MetadataEntryList = components['schemas']['MetadataEntryListResponse'];

/** Kinds the user writes themselves; all others come from models and tools. */
export const USER_ENTRY_KINDS = ['note', 'description'] as const;
export type UserEntryKind = (typeof USER_ENTRY_KINDS)[number];

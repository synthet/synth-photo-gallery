import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { MetadataEntry } from '../../../electron/metadataTypes';
import { bridge } from '../../bridge';
import { useBackendStatusStore } from '../../store/useBackendStatusStore';
import { useMetadataDraftStore } from '../../store/useMetadataDraftStore';
import { CustomMetadataPanel } from './CustomMetadataPanel';

vi.mock('../../bridge', () => ({
    bridge: {
        api: {
            listImageMetadata: vi.fn(), getMetadataEntry: vi.fn(), addUserMetadata: vi.fn(),
            updateMetadataEntry: vi.fn(), deleteMetadataEntry: vi.fn(),
        },
    },
}));
const api = vi.mocked(bridge.api);

const T1 = '2026-12-27T10:00:00.123456Z';
const T2 = '2026-12-27T11:00:00.654321Z';
const CONFLICTS = [
    'API PATCH /api/metadata/1 returned HTTP 409: {"detail":"changed"}',
    'PATCH /backend/metadata/1 failed (409): {"detail":"changed"}',
];

function entry(id: number, overrides: Partial<MetadataEntry> = {}): MetadataEntry {
    return {
        id, image_id: 7, kind: 'note', source: 'user', name: `n${id}`, version: '', content: `text ${id}`,
        content_length: 6, has_data: false, data: null, provenance: null, embedding_dim: null,
        created_at: T1, updated_at: T1, ...overrides,
    };
}

let stored: MetadataEntry[] = [];
let imageId = 100;

function backend(status: 'connected' | 'disconnected') {
    useBackendStatusStore.getState().setState({ status, url: null, lastCheckedAt: null, error: null });
}

function show() {
    const view = render(<CustomMetadataPanel imageId={imageId} />);
    fireEvent.click(screen.getByText(/^Custom metadata/));
    return view;
}

const click = async (name: string) => fireEvent.click(await screen.findByRole('button', { name }));
const box = () => screen.getByRole('textbox') as HTMLTextAreaElement;
const type = (value: string) => fireEvent.change(box(), { target: { value } });

beforeEach(() => {
    imageId += 1; // drafts are kept per photo
    stored = [];
    vi.resetAllMocks();
    backend('connected');
    api.listImageMetadata.mockImplementation(async (id) => ({ image_id: id, entries: [...stored] }));
});
afterEach(cleanup);

describe('CustomMetadataPanel', () => {
    it('asks for the entries only once it is opened', async () => {
        stored = [entry(1)];
        render(<CustomMetadataPanel imageId={imageId} />);
        expect(api.listImageMetadata).not.toHaveBeenCalled();
        fireEvent.click(screen.getByText('Custom metadata'));
        expect(await screen.findByText('text 1')).toBeTruthy();
    });

    it('adds a note', async () => {
        api.addUserMetadata.mockImplementation(async () => (stored = [entry(1, { content: 'hello' })])[0]);
        show();
        await click('Add note');
        type('hello');
        await click('Save');
        expect(await screen.findByText('hello')).toBeTruthy();
        expect(api.addUserMetadata).toHaveBeenCalledWith(imageId, 'note', 'hello');
        expect(screen.queryByRole('textbox')).toBeNull();
    });

    it('edits with the exact time that was read, and offers only one description', async () => {
        stored = [entry(1, { kind: 'description', name: '' })];
        api.updateMetadataEntry.mockResolvedValue(entry(1));
        show();
        await click('Edit text');
        type('better');
        await click('Save');
        await waitFor(() => expect(api.updateMetadataEntry).toHaveBeenCalledWith(1, 'better', T1));
        await screen.findByRole('button', { name: 'Add note' });
        expect(screen.queryByRole('button', { name: 'Add description' })).toBeNull();
    });

    it('deletes only after a second click', async () => {
        stored = [entry(1)];
        api.deleteMetadataEntry.mockImplementation(async () => { stored = []; return {}; });
        show();
        await click('Delete…');
        await click('Keep');
        await click('Delete…');
        expect(api.deleteMetadataEntry).not.toHaveBeenCalled();
        await click('Delete text');
        await waitFor(() => expect(screen.queryByText('text 1')).toBeNull());
        expect(api.deleteMetadataEntry).toHaveBeenCalledWith(1, T1);
    });

    it.each(CONFLICTS)('keeps the typed text on a conflict: %s', async (message) => {
        stored = [entry(1)];
        api.updateMetadataEntry.mockRejectedValueOnce(new Error(message)).mockResolvedValueOnce(entry(1));
        api.getMetadataEntry.mockResolvedValue(entry(1, { content: 'from elsewhere', updated_at: T2 }));
        show();
        await click('Edit text');
        type('my text');
        await click('Save');
        const alert = await screen.findByRole('alert');
        expect(alert.textContent).toContain('changed in the meantime');
        expect(alert.textContent).toContain('from elsewhere');
        expect(box().value).toBe('my text');
        await click('Save');
        await waitFor(() => expect(api.updateMetadataEntry).toHaveBeenLastCalledWith(1, 'my text', T2));
    });

    it('keeps the typed text when the entry was deleted elsewhere', async () => {
        stored = [entry(1)];
        api.updateMetadataEntry.mockImplementation(async () => {
            stored = [];
            throw new Error('API PATCH /api/metadata/1 returned HTTP 404: {"detail":"entry not found"}');
        });
        show();
        await click('Edit text');
        type('my text');
        await click('Save');
        expect((await screen.findByRole('alert')).textContent).toContain('was deleted');
        await waitFor(() => expect(screen.queryByText('user')).toBeNull());
        expect(box().value).toBe('my text');
        await click('Save');
        await waitFor(() => expect(api.addUserMetadata).toHaveBeenCalledWith(imageId, 'note', 'my text'));
    });

    it('keeps unsaved text while another photo is open', async () => {
        const view = show();
        await click('Add note');
        type('unsaved');
        view.rerender(<CustomMetadataPanel imageId={imageId + 5000} />);
        expect(screen.queryByRole('textbox')).toBeNull();
        view.rerender(<CustomMetadataPanel imageId={imageId} />);
        expect(box().value).toBe('unsaved');
    });

    const conflict = () => {
        stored = [entry(1)];
        api.getMetadataEntry.mockResolvedValue(entry(1, { content: 'from elsewhere', updated_at: T2 }));
        return new Error(CONFLICTS[0]);
    };
    const goTo = (view: ReturnType<typeof show>, id: number) => view.rerender(<CustomMetadataPanel imageId={id} />);
    const away = (view: ReturnType<typeof show>) => {
        goTo(view, imageId + 5000);
        expect(screen.queryByRole('textbox')).toBeNull();
        expect(screen.queryByRole('alert')).toBeNull();
    };

    it('still shows the conflict after a step to another photo and back', async () => {
        api.updateMetadataEntry.mockRejectedValueOnce(conflict());
        const view = show();
        await click('Edit text');
        type('my text');
        await click('Save');
        await screen.findByRole('alert');
        away(view);
        goTo(view, imageId);
        expect((await screen.findByRole('alert')).textContent).toContain('from elsewhere');
        expect(box().value).toBe('my text');
    });

    it('shows a conflict that arrives while another photo is open', async () => {
        let answer: (error: Error) => void = () => {};
        const error = conflict();
        api.updateMetadataEntry.mockImplementationOnce(() => new Promise((_, reject) => { answer = reject; }));
        const view = show();
        await click('Edit text');
        type('my text');
        await click('Save');
        away(view);
        goTo(view, imageId);
        // Still saving: no second request.
        expect((screen.getByRole('button', { name: 'Saving…' }) as HTMLButtonElement).disabled).toBe(true);
        away(view);
        answer(error);
        await waitFor(() => expect(api.getMetadataEntry).toHaveBeenCalled());
        goTo(view, imageId);
        expect((await screen.findByRole('alert')).textContent).toContain('from elsewhere');
        expect(api.updateMetadataEntry).toHaveBeenCalledTimes(1);
    });

    it('closes the editor when a note was saved while another photo was open', async () => {
        let answer: (saved: MetadataEntry) => void = () => {};
        api.addUserMetadata.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        const view = show();
        await click('Add note');
        type('hello');
        await click('Save');
        away(view);
        goTo(view, imageId);
        stored = [entry(1, { content: 'hello' })];
        answer(stored[0]);
        await waitFor(() => expect(screen.queryByRole('textbox')).toBeNull());
        expect(await screen.findByText('hello')).toBeTruthy();
    });

    it('offers to replace a description that was added elsewhere', async () => {
        api.addUserMetadata.mockImplementationOnce(async () => {
            stored = [entry(4, { kind: 'description', name: '', content: 'theirs', updated_at: T2 })];
            throw new Error('API PUT /api/images/1/metadata returned HTTP 409: {"detail":"exists"}');
        });
        api.updateMetadataEntry.mockResolvedValue(entry(4));
        show();
        await click('Add description');
        type('mine');
        await click('Save');
        expect((await screen.findByRole('alert')).textContent).toContain('theirs');
        expect(box().value).toBe('mine');
        await click('Save');
        await waitFor(() => expect(api.updateMetadataEntry).toHaveBeenCalledWith(4, 'mine', T2));
    });

    it('keeps a conflict warning when a slow delete ends', async () => {
        let answer: (value: Record<string, unknown>) => void = () => {};
        stored = [entry(1)];
        api.deleteMetadataEntry.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        show();
        await click('Delete…');
        await click('Delete text');
        expect((screen.getByRole('button', { name: 'Add note' }) as HTMLButtonElement).disabled).toBe(true);
        useMetadataDraftStore.getState().update(imageId, { draft: { kind: 'note', text: 'mine' }, notice: 'changed' });
        stored = [];
        answer({});
        await waitFor(() => expect(screen.queryByText('text 1')).toBeNull());
        expect(screen.getByRole('alert').textContent).toBe('changed');
    });

    it('drops the entry from the list when its delete ends after a step away and back', async () => {
        let answer: (value: Record<string, unknown>) => void = () => {};
        stored = [entry(1)];
        api.deleteMetadataEntry.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
        const view = show();
        await click('Delete…');
        await click('Delete text');
        away(view);
        goTo(view, imageId);
        if (!screen.queryByRole('button', { name: 'Add note' })) fireEvent.click(screen.getByText(/^Custom metadata/));
        stored = [];
        answer({});
        await screen.findByText('No notes, descriptions or model output for this photo.');
        expect(screen.queryByText('text 1')).toBeNull();
    });

    it('says so when an entry was not deleted', async () => {
        stored = [entry(1)];
        api.deleteMetadataEntry.mockRejectedValueOnce(
            new Error('API DELETE /api/metadata/1 returned HTTP 409: {"detail":"changed"}'));
        show();
        await click('Delete…');
        await click('Delete text');
        expect((await screen.findByRole('alert')).textContent).toContain('Not deleted');
    });

    it('shows model text as plain text, read-only, and loads its JSON when opened', async () => {
        const html = '<img src=x onerror=alert(1)> **bold**';
        stored = [entry(1, { kind: 'llm_output', source: 'model-a', name: 'caption', version: '2', content: html })];
        api.getMetadataEntry.mockResolvedValue(entry(1, { data: { tag: '<b>owl</b>' } }));
        show();
        expect(await screen.findByText(html)).toBeTruthy();
        expect(screen.getByText('model-a · caption · 2')).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Edit text' })).toBeNull();
        expect(screen.queryByRole('button', { name: 'Delete…' })).toBeNull();
        expect(api.getMetadataEntry).not.toHaveBeenCalled();
        await click('View JSON');
        expect(await screen.findByText(/<b>owl<\/b>/)).toBeTruthy();
        expect(document.querySelector('img, b')).toBeNull();
    });

    it('says so when the backend is away, keeps the text, and loads after it is back', async () => {
        stored = [entry(1)];
        show();
        await click('Edit text');
        type('my text');
        backend('disconnected');
        expect(await screen.findByText(/^Not available\. Backend not connected/)).toBeTruthy();
        expect(box().value).toBe('my text');
        expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(true);
        const calls = api.listImageMetadata.mock.calls.length;
        backend('connected');
        await waitFor(() => expect(api.listImageMetadata.mock.calls.length).toBeGreaterThan(calls));
        expect((screen.getByRole('button', { name: 'Save' }) as HTMLButtonElement).disabled).toBe(false);
    });

    it('names an old backend as the reason', async () => {
        api.listImageMetadata.mockRejectedValue(
            new Error('API GET /api/images/1/metadata returned HTTP 404: {"detail":"Not Found"}'));
        show();
        expect(await screen.findByText(/this backend doesn't have custom metadata yet/)).toBeTruthy();
        expect(screen.queryByRole('button', { name: 'Add note' })).toBeNull();
    });
});

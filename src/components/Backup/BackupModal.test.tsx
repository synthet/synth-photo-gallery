import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import type { ReactElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { BackupPreviewInfo, BackupProgress, BackupTargetInfo } from '../../../electron/types';
import { BackupModal } from './BackupModal';
import { bridge } from '../../bridge';

vi.mock('../../bridge', () => ({ bridge: {
    backupCheckTarget: vi.fn(),
    backupPreview: vi.fn(),
    backupSetFleetIdentity: vi.fn(),
    onBackupProgress: vi.fn(),
} }));

const target = { exists: true, imageCount: 2, bytes: 1, driveOrdinal: 3, fleetSize: 3, fleetOptions: {} } as unknown as BackupTargetInfo;
const plan = (copies: number) => ({
    minScore: 0, candidateCount: copies, plannedCount: copies, plannedComputed: true, manifestCount: 2,
    driveOrdinal: 3, fleetSize: 3, requiresConfirm: false,
}) as unknown as BackupPreviewInfo;

/** One entry per check, in the order the window asked for them. */
let checks: { resolve: (p: BackupPreviewInfo) => void; reject: (e: Error) => void }[];
let rerender: (ui: ReactElement) => void;
let report: (p: BackupProgress) => void;
const modal = (targetPath: string, isOpen = true) => <BackupModal isOpen={isOpen} targetPath={targetPath} onClose={() => undefined} />;
const asked = (times: number) => waitFor(() => expect(bridge.backupPreview).toHaveBeenCalledTimes(times));
const saveNewSettings = () => {
    fireEvent.click(screen.getByLabelText(/Also keep rejected photos here/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
};
const start = () => screen.getByRole('button', { name: 'Start Backup' }) as HTMLButtonElement;

beforeEach(async () => {
    checks = [];
    vi.mocked(bridge.backupCheckTarget).mockResolvedValue(target);
    vi.mocked(bridge.backupPreview).mockImplementation(() => new Promise((resolve, reject) => {
        checks.push({ resolve, reject });
    }));
    vi.mocked(bridge.backupSetFleetIdentity).mockResolvedValue({ ordinal: 3, size: 3 });
    vi.mocked(bridge.onBackupProgress).mockImplementation((callback) => {
        report = callback;
        return () => undefined;
    });
    // Waits until the drive settings are loaded and the first check has been asked for.
    await act(async () => { ({ rerender } = render(modal('E:\\Photos'))); });
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('says why Start is disabled and how far the check is', async () => {
    expect(screen.getByText(/Start turns on when the check finishes/)).toBeTruthy();
    expect(start().disabled).toBe(true);
    act(() => report({ phase: 'scanning', current: 500, total: 0, detail: 'Found 500 photos on the drive…' }));
    expect(screen.getByText(/Found 500 photos on the drive/)).toBeTruthy();

    await act(async () => checks[0].resolve(plan(7)));
    expect(start().disabled).toBe(false);
    expect(screen.queryByText(/Start turns on/)).toBeNull();
});

it('shows why the check failed and keeps Start disabled', async () => {
    await act(async () => checks[0].reject(new Error('Could not read B.NEF')));
    expect(screen.getByText(/Could not read B\.NEF/)).toBeTruthy();
    expect(start().disabled).toBe(true);
});

it('drops the old plan once new drive settings are saved', async () => {
    await act(async () => checks[0].resolve(plan(7)));
    expect(screen.getByText('Pre-flight')).toBeTruthy();

    saveNewSettings();
    await asked(2);
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);

    await act(async () => checks[1].resolve(plan(9)));
    expect(start().disabled).toBe(false);
});

it('ignores the old check when settings are saved while it runs', async () => {
    saveNewSettings();
    await asked(2);

    await act(async () => checks[0].resolve(plan(7)));
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);
    expect(screen.getByText(/Start turns on when the check finishes/)).toBeTruthy();

    await act(async () => checks[1].resolve(plan(9)));
    expect(screen.getByText(/Planned for this run/).textContent).toContain('9');
    expect(start().disabled).toBe(false);
});

it('keeps the new plan when the old check ends last', async () => {
    saveNewSettings();
    await asked(2);
    await act(async () => checks[1].resolve(plan(9)));
    await act(async () => checks[0].resolve(plan(7)));
    expect(screen.getByText(/Planned for this run/).textContent).toContain('9');
});

it.each([[0, 1], [1, 0]])('keeps Start off when the new check fails and the old one succeeds (order %i, %i)', async (...order) => {
    saveNewSettings();
    await asked(2);
    for (const i of order) {
        await act(async () => (i === 0 ? checks[0].resolve(plan(7)) : checks[1].reject(new Error('EIO B.NEF'))));
    }
    expect(screen.getByRole('alert').textContent).toContain('EIO B.NEF');
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);
});

it('drops the old plan when the drive cannot be read again after saving', async () => {
    await act(async () => checks[0].resolve(plan(7)));
    vi.mocked(bridge.backupCheckTarget).mockRejectedValue(new Error('drive gone'));
    await act(async () => saveNewSettings());
    expect(await screen.findByText(/drive gone/)).toBeTruthy();
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);
});

it('does not use the plan of another drive', async () => {
    rerender(modal('E:\\Photos', false));
    rerender(modal('H:\\Photos'));
    await asked(2);
    await act(async () => checks[0].resolve(plan(7)));
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);
});

it('does not hold up another drive when the window closes during the check after a save', async () => {
    saveNewSettings();
    await asked(2);
    rerender(modal('E:\\Photos', false));
    rerender(modal('H:\\Photos'));
    await asked(3);
    await act(async () => checks[2].resolve(plan(9)));
    expect(start().disabled).toBe(false);
    expect(screen.queryByText(/Saving the drive settings/)).toBeNull();
});

it.each(['stored', 'failed'])('leaves the open drive alone when settings of the previous drive are %s late', async (outcome) => {
    let finish = () => undefined as void;
    vi.mocked(bridge.backupSetFleetIdentity).mockImplementation(() => new Promise((resolve, reject) => {
        finish = () => (outcome === 'stored' ? resolve({ ordinal: 3, size: 3 }) : reject(new Error('drive gone')));
    }));
    saveNewSettings();
    rerender(modal('H:\\Photos'));
    await asked(2);
    await act(async () => checks[1].resolve(plan(9)));
    expect(start().disabled).toBe(false);

    vi.mocked(bridge.backupCheckTarget).mockClear();
    await act(async () => finish());
    expect(bridge.backupCheckTarget).not.toHaveBeenCalled();
    expect(bridge.backupPreview).toHaveBeenCalledTimes(2);
    expect(screen.getByText(/Planned for this run/).textContent).toContain('9');
    expect(screen.queryByText(/drive gone/)).toBeNull();
    expect(start().disabled).toBe(false);
});

it('checks the same drive again when it was reopened while its settings were being stored', async () => {
    let finish = () => undefined as void;
    vi.mocked(bridge.backupSetFleetIdentity).mockImplementation(() => new Promise((resolve) => {
        finish = () => resolve({ ordinal: 3, size: 3 });
    }));
    saveNewSettings();
    rerender(modal('E:\\Photos', false));
    rerender(modal('E:\\Photos'));
    await asked(2);
    await act(async () => checks[1].resolve(plan(7)));
    expect(start().disabled).toBe(true);

    await act(async () => finish());
    await asked(3);
    expect(screen.queryByText('Pre-flight')).toBeNull();
    await act(async () => checks[2].resolve(plan(9)));
    expect(start().disabled).toBe(false);
});

it.each(['still running', 'finished'])('keeps Start off for a drive being saved when a save on another drive is %s', async (other) => {
    const finish: Record<string, () => void> = {};
    vi.mocked(bridge.backupSetFleetIdentity).mockImplementation((path) => new Promise((resolve) => {
        finish[path] = () => resolve({ ordinal: 3, size: 3 });
    }));
    saveNewSettings();
    await act(async () => rerender(modal('H:\\Photos')));
    saveNewSettings();
    if (other === 'finished') await act(async () => finish['H:\\Photos']());
    await act(async () => rerender(modal('E:\\Photos')));
    await act(async () => checks[checks.length - 1].resolve(plan(7)));
    expect(start().disabled).toBe(true);
    expect(screen.getByText(/Saving the drive settings/)).toBeTruthy();

    const before = checks.length;
    await act(async () => finish['E:\\Photos']());
    await asked(before + 1);
    await act(async () => checks[before].resolve(plan(9)));
    expect(start().disabled).toBe(false);
});

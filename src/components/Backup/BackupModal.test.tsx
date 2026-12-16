import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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

let resolvePreview: (p: BackupPreviewInfo) => void;
let rejectPreview: (e: Error) => void;
let report: (p: BackupProgress) => void;
const start = () => screen.getByRole('button', { name: 'Start Backup' }) as HTMLButtonElement;

beforeEach(() => {
    vi.mocked(bridge.backupCheckTarget).mockResolvedValue(target);
    vi.mocked(bridge.backupPreview).mockImplementation(() => new Promise((resolve, reject) => {
        resolvePreview = resolve;
        rejectPreview = reject;
    }));
    vi.mocked(bridge.backupSetFleetIdentity).mockResolvedValue({ ordinal: 3, size: 3 });
    vi.mocked(bridge.onBackupProgress).mockImplementation((callback) => {
        report = callback;
        return () => undefined;
    });
    render(<BackupModal isOpen targetPath="E:\\Photos" onClose={() => undefined} />);
});
afterEach(() => { cleanup(); vi.clearAllMocks(); });

it('says why Start is disabled and how far the check is', async () => {
    await screen.findByText(/Start turns on when the check finishes/);
    expect(start().disabled).toBe(true);
    act(() => report({ phase: 'scanning', current: 500, total: 0, detail: 'Found 500 photos on the drive…' }));
    expect(screen.getByText(/Found 500 photos on the drive/)).toBeTruthy();

    await act(async () => resolvePreview(plan(7)));
    expect(start().disabled).toBe(false);
    expect(screen.queryByText(/Start turns on/)).toBeNull();
});

it('shows why the check failed and keeps Start disabled', async () => {
    await waitFor(() => expect(bridge.backupPreview).toHaveBeenCalled());
    await act(async () => rejectPreview(new Error('Could not read B.NEF')));
    expect(screen.getByText(/Could not read B\.NEF/)).toBeTruthy();
    expect(start().disabled).toBe(true);
});

it('drops the old plan once new drive settings are saved', async () => {
    await waitFor(() => expect(bridge.backupPreview).toHaveBeenCalled());
    await act(async () => resolvePreview(plan(7)));
    expect(screen.getByText('Pre-flight')).toBeTruthy();

    fireEvent.click(screen.getByLabelText(/Also keep rejected photos here/));
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(bridge.backupPreview).toHaveBeenCalledTimes(2));
    expect(screen.queryByText('Pre-flight')).toBeNull();
    expect(start().disabled).toBe(true);

    await act(async () => resolvePreview(plan(9)));
    expect(start().disabled).toBe(false);
});

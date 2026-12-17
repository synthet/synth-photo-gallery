import { fireEvent, render, screen } from '@testing-library/react';
import { beforeEach, expect, it, vi } from 'vitest';
import { bridge } from '../../bridge';
import { clearImageEvidenceCacheForTests } from '../../hooks/useImageEvidence';
import type { ImageEvidencePayload } from '../../types/imageEvidence';
import { ReviewPanel } from './ReviewPanel';

vi.mock('../../bridge', () => ({ bridge: { getImageEvidence: vi.fn() } }));

const evidence: ImageEvidencePayload = {
    evidence_schema_version: 1,
    extractor_version: 'test',
    image_id: 2,
    display_width: 200,
    display_height: 100,
    gates: { region: true, mask: false, keypoints: false, focus_grid: false, noise_grid: false },
    region_bbox: { x1: 5, y1: 2, x2: 195, y2: 90 },
    limitations: [],
    criteria: [{ criterion: 'focus', band: 'good' }],
};
const image = { id: 2, file_name: 'b.jpg', score_general: 0.8 };

function loadPreview(width: number, height: number) {
    const img = screen.getByAltText('Proposed crop');
    Object.defineProperty(img, 'naturalWidth', { configurable: true, value: width });
    Object.defineProperty(img, 'naturalHeight', { configurable: true, value: height });
    fireEvent.load(img);
    return img;
}

beforeEach(() => {
    vi.clearAllMocks();
    clearImageEvidenceCacheForTests();
    vi.mocked(bridge.getImageEvidence).mockImplementation(async id => ({ ...evidence, image_id: id }));
});

it('asks for evidence only once the panel is opened', async () => {
    render(<ReviewPanel image={image} src="preview" />);
    expect(bridge.getImageEvidence).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('Review evidence and crop'));
    expect(await screen.findByText(/Extractor test/)).toBeTruthy();
    expect(screen.getByText('General 80.00%')).toBeTruthy();
});

it('shows the crop only when the preview has the shape the evidence was measured on', async () => {
    const { rerender } = render(<ReviewPanel image={image} src="preview" />);
    fireEvent.click(screen.getByText('Review evidence and crop'));
    expect(await screen.findByText('Checking the preview…')).toBeTruthy();

    const img = loadPreview(6000, 3000);
    expect(screen.getByText('Subject may be clipped')).toBeTruthy();
    expect(img.dataset.verified).toBe('true');

    // Another rendition of the same photo starts unverified.
    rerender(<ReviewPanel image={image} src="rotated" />);
    expect(screen.getByText('Checking the preview…')).toBeTruthy();
    loadPreview(3000, 6000);
    expect(screen.getByText(/Crop preview unavailable/)).toBeTruthy();
    expect(screen.queryByText(/Subject/)).toBeNull();
    expect(img.parentElement?.hidden).toBe(true);
});

it('names the photo it compares with and does not show a missing score as zero', async () => {
    const { rerender } = render(
        <ReviewPanel image={{ ...image, score_general: 0.5 }} previous={{ id: 1, file_name: 'a.jpg', score_general: 0.4 }} />,
    );
    fireEvent.click(screen.getByText('Review evidence and crop'));
    expect(await screen.findByText(/previous photo in this view, a\.jpg/)).toBeTruthy();
    expect(screen.getByText(/General \+10\.0 pp/)).toBeTruthy();
    rerender(<ReviewPanel image={{ id: 2, file_name: 'b.jpg', score_general: 0 }} previous={{ id: 1, file_name: 'a.jpg', score_general: 0.4 }} />);
    expect(screen.getByText('General unscored')).toBeTruthy();
    expect(screen.queryByText(/Compared with/)).toBeNull();
});

it.each([
    [{ nearly_tied: true }, 'Nearly tied'],
    [{ best_frame: true, nearly_tied: true }, 'Best frame in burst · Nearly tied'],
])('describes burst flags %j', async (burst, text) => {
    vi.mocked(bridge.getImageEvidence).mockResolvedValue({ ...evidence, burst });
    render(<ReviewPanel image={image} />);
    fireEvent.click(screen.getByText('Review evidence and crop'));
    expect((await screen.findByText(/Nearly tied/)).textContent).toBe(text);
});

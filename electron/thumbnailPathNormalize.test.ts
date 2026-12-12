import fs from 'fs';
import os from 'os';
import path from 'path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
    absolutizeThumbnailPath,
    collapseMalformedThumbnailSegments,
    defaultThumbnailBase,
    stripDockerAppThumbnailPrefix,
    stripThumbnailRepoRelativePrefix,
} from './thumbnailPathNormalize';

describe('collapseMalformedThumbnailSegments', () => {
    it('collapses thumbnails/app/thumbnails to a single thumbnails segment', () => {
        const s =
            '../../image-scoring-pipeline/thumbnails/app/thumbnails/2a/abc.jpg';
        expect(collapseMalformedThumbnailSegments(s)).toBe(
            '../../image-scoring-pipeline/thumbnails/2a/abc.jpg',
        );
    });
});

describe('stripThumbnailRepoRelativePrefix', () => {
    it('strips repeated ../ repo-relative prefix', () => {
        expect(
            stripThumbnailRepoRelativePrefix(
                '../../image-scoring-pipeline/thumbnails/app/x.jpg',
            ),
        ).toBe('app/x.jpg');
    });

    it('strips the prefix under the renamed backend folder too', () => {
        expect(stripThumbnailRepoRelativePrefix('../synth-photo-engine/thumbnails/2a/abc.jpg')).toBe('2a/abc.jpg');
    });
});

describe('stripDockerAppThumbnailPrefix', () => {
    it('strips /app/thumbnails/ and static/app/thumbnails/', () => {
        expect(stripDockerAppThumbnailPrefix('app/thumbnails/ab/cd.jpg')).toBe('ab/cd.jpg');
        expect(stripDockerAppThumbnailPrefix('static/app/thumbnails/ab/cd.jpg')).toBe('ab/cd.jpg');
    });
});

describe('defaultThumbnailBase', () => {
    let tmp: string;
    beforeEach(() => {
        tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'thumb-base-'));
        fs.mkdirSync(path.join(tmp, 'gallery'));
    });
    afterEach(() => {
        fs.rmSync(tmp, { recursive: true, force: true });
    });

    it('uses the renamed backend folder when its thumbnails folder exists', () => {
        fs.mkdirSync(path.join(tmp, 'synth-photo-engine', 'thumbnails'), { recursive: true });
        expect(defaultThumbnailBase(path.join(tmp, 'gallery'))).toBe(path.join(tmp, 'synth-photo-engine', 'thumbnails'));
    });

    it('falls back to the former backend folder name', () => {
        expect(defaultThumbnailBase(path.join(tmp, 'gallery'))).toBe(path.join(tmp, 'image-scoring-pipeline', 'thumbnails'));
    });
});

describe('absolutizeThumbnailPath', () => {
    // These cases expect the former folder name as the default base; keep them independent of
    // which sibling folders exist on the machine running the tests.
    beforeEach(() => {
        vi.spyOn(fs, 'existsSync').mockReturnValue(false);
    });
    afterEach(() => {
        vi.restoreAllMocks();
    });

    it('joins repo-relative leaking paths to default sibling thumbnails root', () => {
        const projectRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        const expectedBase =
            process.platform === 'win32'
                ? path.normalize('D:/Projects/image-scoring-pipeline/thumbnails')
                : path.normalize('/mnt/c/Projects/image-scoring-pipeline/thumbnails');
        const raw =
            '../../image-scoring-pipeline/thumbnails/app/thumbnails/2a/abc.jpg';
        const out = absolutizeThumbnailPath(raw, projectRoot);
        expect(out).toBe(path.join(expectedBase, '2a', 'abc.jpg'));
    });

    it('uses explicit thumbnailBaseDir when set', () => {
        const base = path.normalize('/data/thumbs-root');
        const galleryRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        const out = absolutizeThumbnailPath('thumbnails/aa/h.jpg', galleryRoot, base);
        expect(out).toBe(path.join(base, 'aa', 'h.jpg'));
    });

    it('resolves relative thumbnailBaseDir against projectRoot', () => {
        const galleryRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        const out = absolutizeThumbnailPath(
            'aa/h.jpg',
            galleryRoot,
            '../image-scoring-pipeline/thumbnails',
        );
        const expectedBase =
            process.platform === 'win32'
                ? path.normalize('D:/Projects/image-scoring-pipeline/thumbnails')
                : path.normalize('/mnt/c/Projects/image-scoring-pipeline/thumbnails');
        expect(out).toBe(path.join(expectedBase, 'aa', 'h.jpg'));
    });

    it('passes through absolute Windows paths', () => {
        const p = 'D:/cache/thumbnails/z.jpg';
        const galleryRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        expect(absolutizeThumbnailPath(p, galleryRoot)).toBe(
            path.normalize('D:/cache/thumbnails/z.jpg'),
        );
    });

    it('passes through /mnt/... paths', () => {
        const p = '/mnt/d/Projects/image-scoring-pipeline/thumbnails/aa/h.jpg';
        const galleryRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        expect(absolutizeThumbnailPath(p, galleryRoot)).toBe(path.normalize(p));
    });

    it('remaps Docker /app/thumbnails/... to host thumbnail base', () => {
        const galleryRoot =
            process.platform === 'win32'
                ? 'D:/Projects/image-scoring-gallery'
                : '/mnt/c/Projects/image-scoring-gallery';
        const expectedBase =
            process.platform === 'win32'
                ? path.normalize('D:/Projects/image-scoring-pipeline/thumbnails')
                : path.normalize('/mnt/c/Projects/image-scoring-pipeline/thumbnails');
        const hashFile = '0e7367b97feead9686cf003b8c0adc9d.jpg';
        expect(absolutizeThumbnailPath(`/app/thumbnails/${hashFile}`, galleryRoot)).toBe(
            path.join(expectedBase, hashFile),
        );
        expect(
            absolutizeThumbnailPath(`static/app/thumbnails/${hashFile}`, galleryRoot),
        ).toBe(path.join(expectedBase, hashFile));
        expect(absolutizeThumbnailPath(`\\app\\thumbnails\\${hashFile}`, galleryRoot)).toBe(
            path.join(expectedBase, hashFile),
        );
    });
});

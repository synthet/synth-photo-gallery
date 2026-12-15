import { describe, it, expect } from 'vitest';
import { cropWindow, compareScores, sameShape } from './review';

describe('review evidence', () => {
    it('fits the subject and flags clipping', () => {
        expect(cropWindow(200, 100, 1, { x1: 160, y1: 0, x2: 200, y2: 50 })).toEqual({
            x: 100, y: 0, width: 100, height: 100, clipped: false, centered: false,
        });
        expect(cropWindow(200, 100, 1, { x1: 0, y1: 0, x2: 180, y2: 100 })?.clipped).toBe(true);
        expect(cropWindow(200, 100, 1, { x1: 0, y1: 0, x2: 0, y2: 1 })?.centered).toBe(true);
        expect(cropWindow(0, 10, 1)).toBeNull();
    });
    it('accepts thumbnail rounding but not a rotated or recropped rendition', () => {
        const thumb = { width: 512, height: 341 };
        expect(sameShape({ width: 8256, height: 5504 }, thumb)).toBe(true);
        expect(sameShape({ width: 5504, height: 8256 }, thumb)).toBe(false);
        expect(sameShape({ width: 8256, height: 4644 }, thumb)).toBe(false);
        expect(sameShape({ width: 0, height: 0 }, thumb)).toBe(false);
    });
    it('compares only shared measures and distinguishes ties', () => {
        expect(compareScores({score_general: 0.5}, {score_general: 0.5})).toEqual(['General tied']);
        expect(compareScores({score_general: 0.2}, {score_general: 0.5})).toEqual(['General −30.0 pp']);
        expect(compareScores({}, {})).toEqual([]);
        expect(compareScores({score_general: 0}, {score_general: 0.5})).toEqual([]);
    });
});

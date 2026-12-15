export function cropWindow(w: number, h: number, ratio: number, box?: Record<string, unknown> | null) {
    if (![w, h, ratio].every(v => Number.isFinite(v) && v > 0)) return null;
    const width = Math.min(w, h * ratio);
    const height = Math.min(h, w / ratio);
    const sx = w / Number(box?.img_w ?? w);
    const sy = h / Number(box?.img_h ?? h);
    const [left, top, right, bottom] = [Number(box?.x1) * sx, Number(box?.y1) * sy,
        Number(box?.x2) * sx, Number(box?.y2) * sy];
    const centered = !(left >= 0 && top >= 0 && left < right && top < bottom && right <= w && bottom <= h);
    const cx = centered ? w / 2 : (left + right) / 2;
    const cy = centered ? h / 2 : (top + bottom) / 2;
    return {
        x: Math.max(0, Math.min(w - width, cx - width / 2)),
        y: Math.max(0, Math.min(h - height, cy - height / 2)),
        width, height, centered,
        clipped: !centered && (right - left > width || bottom - top > height),
    };
}

type Size = { width: number; height: number };

/** Aspect ratios within 2%: enough for thumbnail rounding, not for a rotated or differently cropped rendition. */
export function sameShape(a: Size, b: Size) {
    const ratio = (a.width * b.height) / (a.height * b.width);
    return Math.abs(ratio - 1) <= 0.02;
}

type Scores = Partial<Record<'score_general' | 'score_technical' | 'score_aesthetic', number>>;

export function compareScores(a: Scores, b: Scores) {
    const labels = { score_general: 'General', score_technical: 'Technical', score_aesthetic: 'Aesthetic' };
    return (Object.keys(labels) as (keyof Scores)[]).flatMap(key => {
        const x = a[key], y = b[key];
        // The library stores 0 for a photo that has not been scored.
        if (!(Number(x) > 0 && Number(y) > 0)) return [];
        const delta = (Number(x) - Number(y)) * 100;
        return [labels[key] + (delta === 0 ? ' tied' :
            ' ' + (delta > 0 ? '+' : '−') + Math.abs(delta).toFixed(1) + ' pp')];
    });
}

/**
 * "On model" mockups: the customer's design printed onto the product's own model photos (the
 * colour's gallery images in the product admin), so the preview shows a model wearing it.
 *
 * The design is laid out on the personalizer's garment photo (a flat or ghost-mannequin shot), so
 * it has to be carried over to the garment the model wears, which sits elsewhere in the photo, at
 * another size, and is often narrower (the body turned a little):
 *   1. The garment's outline in the personalizer photo: its plain backdrop removed (and a hood
 *      standing up above the shoulders left out: on a model it lies down behind the neck).
 *   2. The clothes in the model photo: MediaPipe's multiclass segmentation (clothes, skin, hair).
 *      Other clothes, such as jeans under a hoodie, are told apart by colour, or for trousers too
 *      close in colour (dark jeans under a navy top), cut off at the top's hem.
 *   3. The scale (per axis) and offset that lay outline 1 over the model's garment best
 *      (intersection over union, with the model's face and neck counting neither way: there the
 *      personalizer photo shows the inside of the collar), searched coarse to fine; then the
 *      garment's middle is put under the model's neck.
 *   4. The design is moved by that fit, kept off skin, hair and background, and printed into the
 *      fabric, so the model photo's folds and shading show through it.
 *
 * The segmentation engine (~13 MB wasm) and model (~16 MB) are only downloaded on first use.
 */
import { ImageSegmenter } from '@mediapipe/tasks-vision';
import wasmLoaderPath from '@mediapipe/tasks-vision/vision_wasm_internal.js?url';
import wasmBinaryPath from '@mediapipe/tasks-vision/vision_wasm_internal.wasm?url';

import {
    clamp,
    createCanvas,
    cropCanvas,
    imageToCanvas,
    loadImage,
    pixelsOf,
    printOnFabric,
    productAlpha,
    smoothstep,
} from './mockupPrint';

// Served from public/; Apache-2.0 model from Google MediaPipe (classes: background, hair,
// body-skin, face-skin, clothes, others).
const MODEL_PATH = '/vendor/mediapipe/selfie_multiclass_256x256.tflite';

// Longest side the model photo is segmented at (the model itself works at 256).
const SEGMENT_SIZE = 512;
// Fitting grids, coarse to fine: cells along the model photo's longest side. The garment outline
// is sampled at about half that height, the share of the photo a garment usually fills.
const GRID_SIZES = [48, 96, 192];
// The fitted outline must overlap the model's garment at least this well (intersection over
// union), or the photo isn't used: it shows another product, or the garment can't be found.
const MIN_FIT = 0.55;
// A photo shows a person (not another flat product shot) when this share of the subject is skin
// or hair, and faces the camera when this share is face.
const MIN_PERSON_SHARE = 0.03;
const MIN_FACE_SHARE = 0.008;

let segmenterPromise = null;

function getSegmenter() {
    if (!segmenterPromise) {
        segmenterPromise = ImageSegmenter.createFromOptions(
            { wasmLoaderPath, wasmBinaryPath },
            {
                baseOptions: { modelAssetPath: MODEL_PATH, delegate: 'CPU' },
                runningMode: 'IMAGE',
                outputConfidenceMasks: true,
                outputCategoryMask: false,
            },
        ).catch((error) => {
            // Let a later call retry (e.g. after a flaky network) instead of caching the failure.
            segmenterPromise = null;
            throw error;
        });
    }

    return segmenterPromise;
}

/**
 * Starts downloading and setting up the segmentation engine, so the first model photo needn't
 * wait for it. A failure is left for analyseModelPhoto to report (and retry).
 */
export function prepareModelMockups() {
    return getSegmenter().then(() => true, () => false);
}

function scaledCopy(source, longestSide) {
    const scale = Math.min(1, longestSide / Math.max(source.width, source.height));
    const canvas = createCanvas(
        Math.max(1, Math.round(source.width * scale)),
        Math.max(1, Math.round(source.height * scale)),
    );
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, 0, 0, canvas.width, canvas.height);
    return canvas;
}

/** Per-pixel class scores of `photo` (at up to SEGMENT_SIZE), copied out of the model's memory. */
async function segment(photo) {
    const input = scaledCopy(photo, SEGMENT_SIZE);
    const segmenter = await getSegmenter();
    const result = segmenter.segment(input);

    try {
        const labels = segmenter.getLabels();
        const masks = result.confidenceMasks || [];
        const scoresFor = (label, fallbackIndex) => {
            const mask = masks[labels.indexOf(label)] || masks[fallbackIndex];
            return mask ? mask.getAsFloat32Array().slice() : null;
        };
        const background = scoresFor('background', 0);
        if (!background) throw new Error('Segmentation returned no mask.');
        const count = background.length;
        const empty = () => new Float32Array(count);

        return {
            width: masks[0].width,
            height: masks[0].height,
            background,
            hair: scoresFor('hair', 1) || empty(),
            bodySkin: scoresFor('body-skin', 2) || empty(),
            faceSkin: scoresFor('face-skin', 3) || empty(),
            clothes: scoresFor('clothes', 4) || empty(),
        };
    } finally {
        result.close?.();
    }
}

/** A mask (one 0..1 value per cell) as a canvas whose alpha is the mask, for scaling and clipping. */
function maskToCanvas(values, width, height) {
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const image = context.createImageData(width, height);
    for (let i = 0; i < values.length; i += 1) image.data[i * 4 + 3] = Math.round(clamp(values[i], 0, 1) * 255);
    context.putImageData(image, 0, 0);
    return canvas;
}

/** `canvas`'s alpha sampled onto a `columns` x `rows` grid, as 0/1 cells (or 0..1 with `soft`). */
function alphaGrid(canvas, columns, rows, soft = false) {
    const grid = createCanvas(columns, rows);
    const context = grid.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(canvas, 0, 0, columns, rows);
    const { data } = context.getImageData(0, 0, columns, rows);
    const cells = soft ? new Float32Array(columns * rows) : new Uint8Array(columns * rows);
    for (let i = 0; i < cells.length; i += 1) {
        cells[i] = soft ? data[i * 4 + 3] / 255 : (data[i * 4 + 3] >= 128 ? 1 : 0);
    }
    return cells;
}

const LINEAR = new Float32Array(256).map((_, value) => {
    const c = value / 255;
    return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
});

/** CIE Lab of an sRGB colour, so colour differences match what the eye sees. */
function toLab(r, g, b) {
    const R = LINEAR[r];
    const G = LINEAR[g];
    const B = LINEAR[b];
    const f = (t) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
    const fx = f((0.4124 * R + 0.3576 * G + 0.1805 * B) / 0.95047);
    const fy = f(0.2126 * R + 0.7152 * G + 0.0722 * B);
    const fz = f((0.0193 * R + 0.1192 * G + 0.9505 * B) / 1.08883);
    return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/**
 * The model photo, analysed once: its class scores, and whether it shows a person (rather than
 * another flat product shot) and which way they face.
 *
 * @returns {Promise<{photo: HTMLCanvasElement, scores: object, isPerson: boolean, facing: 'front'|'back'}>}
 */
export async function analyseModelPhoto(src) {
    const photo = imageToCanvas(await loadImage(src));
    const scores = await segment(photo);

    let subject = 0;
    let face = 0;
    let skinOrHair = 0;
    for (let i = 0; i < scores.background.length; i += 1) {
        if (scores.background[i] >= 0.5) continue;
        subject += 1;
        if (scores.faceSkin[i] > 0.5) face += 1;
        if (scores.faceSkin[i] > 0.5 || scores.bodySkin[i] > 0.5 || scores.hair[i] > 0.5) skinOrHair += 1;
    }

    return {
        photo,
        scores,
        isPerson: subject > 0 && skinOrHair / subject >= MIN_PERSON_SHARE,
        facing: subject > 0 && face / subject >= MIN_FACE_SHARE ? 'front' : 'back',
    };
}

/**
 * Where the model's clothes are, 0..1 per segmentation cell: confidently clothes, not skin, hair
 * or background. Also used to keep the print off hands, arms and hair in front of the garment.
 */
function clothesScores(scores) {
    const values = new Float32Array(scores.clothes.length);
    for (let i = 0; i < values.length; i += 1) values[i] = smoothstep(0.35, 0.65, scores.clothes[i]);
    return values;
}

/**
 * Where things are on a garment outline (`alpha`, one value per pixel): its top and bottom rows,
 * the middle of its top rows, its torso's width near the hem (without the sleeves), and the
 * outline's top row in any column. Null when there's no garment or its middle can't be found.
 */
function outlineShape(alpha, width, height) {
    const solid = (x, y) => alpha[y * width + x] >= 128;
    const topAt = (x) => {
        const column = clamp(Math.round(x), 0, width - 1);
        for (let y = 0; y < height; y += 1) if (solid(column, y)) return y;
        return height;
    };
    let top = height;
    let bottom = -1;
    for (let x = 0; x < width; x += 1) {
        const columnTop = topAt(x);
        if (columnTop < top) top = columnTop;
        for (let y = height - 1; y > bottom; y -= 1) {
            if (solid(x, y)) {
                bottom = y;
                break;
            }
        }
    }
    if (bottom <= top) return null;

    const band = Math.max(2, Math.round((bottom - top) * 0.02));
    let sum = 0;
    let count = 0;
    for (let y = top; y <= top + band; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (solid(x, y)) {
                sum += x;
                count += 1;
            }
        }
    }
    const middle = Math.round(sum / count);
    const hemY = Math.round(top + (bottom - top) * 0.9);
    if (!solid(middle, hemY)) return null;
    let left = middle;
    let right = middle;
    while (left > 0 && solid(left - 1, hemY)) left -= 1;
    while (right < width - 1 && solid(right + 1, hemY)) right += 1;

    return { top, bottom, middle, torso: right - left + 1, topAt };
}

/**
 * A hood standing up above the garment's shoulders (a hoodie photographed with its hood up) taken
 * out of its outline `alpha`, in place; returns whether there was one. On the model the hood lies
 * down behind the neck, where the standing one would cover the face: fitted as it is, it pushes the
 * garment (and the design) down the body and off to the side. A hood is told by the outline's shape
 * (see outlineShape()): highest in the middle and well above the shoulders either side (a
 * T-shirt's or a polo's collar stands only a little above them); everything above the shoulders'
 * tops goes.
 */
function dropStandingHood(alpha, width, { top, middle, torso, topAt }) {
    const below = (offset) => (topAt(middle - offset) + topAt(middle + offset)) / 2 - top;
    if (below(0) > torso * 0.02 || below(torso * 0.45) < torso * 0.24) return false;
    alpha.fill(0, 0, Math.round(top + below(torso * 0.45)) * width);
    return true;
}

/**
 * The row of the front neckline in the personalizer photo, down the garment's middle. Above it,
 * through the neck opening, are the back of the collar, the inside and a label, and the neckband or
 * collar itself, which all differ from the plain front below: the neckline is where that ends,
 * looked for within the top third of the torso's width. Null when nothing there stands out.
 */
function frontNeckline(photo, alpha, { top, middle, torso }) {
    const { width, height } = photo;
    const { data } = pixelsOf(photo);
    const half = Math.max(2, Math.round(torso * 0.02));
    const rowLight = (y) => {
        let sum = 0;
        let count = 0;
        for (let x = Math.max(0, middle - half); x <= Math.min(width - 1, middle + half); x += 1) {
            const i = y * width + x;
            if (alpha[i] < 128) continue;
            sum += 0.2126 * data[i * 4] + 0.7152 * data[i * 4 + 1] + 0.0722 * data[i * 4 + 2];
            count += 1;
        }
        return count ? sum / count : null;
    };

    // The plain front: its usual lightness on the chest, well below the neck.
    const chest = [];
    for (let y = Math.round(top + torso * 0.45); y <= Math.min(height - 1, Math.round(top + torso * 0.6)); y += 1) {
        const light = rowLight(y);
        if (light !== null) chest.push(light);
    }
    if (!chest.length) return null;
    const plain = chest.sort((a, b) => a - b)[Math.floor(chest.length / 2)];

    let last = -1;
    for (let y = top; y <= Math.min(height - 1, Math.round(top + torso * 0.33)); y += 1) {
        const light = rowLight(y);
        if (light === null || Math.abs(light - plain) >= 12) last = y;
    }
    return last >= top + torso * 0.08 ? last + 1 : null;
}

/**
 * The garment outline from the personalizer photo, sampled for each fitting grid: cell centres in
 * the personalizer canvas frame (`points`, x/y pairs) and the area each cell stands for; sampled so
 * the garment is about half the grid's size tall. Also the outline's centre, middle (`middleX`),
 * width and height, the front neckline's row (`neckY`, see frontNeckline(); null for a hood) and
 * the garment's colour (CIE Lab). A standing hood is left out (see dropStandingHood()).
 */
function garmentOutline(base, bounds) {
    const photo = cropCanvas(base, bounds);
    const alpha = productAlpha(photo);
    if (!alpha) return null;

    const { width, height } = photo;
    const shape = outlineShape(alpha, width, height);
    const hooded = shape ? dropStandingHood(alpha, width, shape) : false;
    // A hood's neckline is under its folds, not down the middle.
    const neckline = shape && !hooded ? frontNeckline(photo, alpha, shape) : null;
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (alpha[y * width + x] < 128) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    if (right < left || bottom < top) return null;

    const maskCanvas = maskToCanvas(Float32Array.from(alpha, (value) => value / 255), width, height);
    const box = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };

    // The garment's middle: of its top rows (its collar, or with a hood left out, its shoulders).
    let sum = 0;
    let count = 0;
    for (let y = top; y <= top + Math.max(2, Math.round(box.height * 0.02)); y += 1) {
        for (let x = left; x <= right; x += 1) {
            if (alpha[y * width + x] < 128) continue;
            sum += x;
            count += 1;
        }
    }
    const boxCanvas = cropCanvas(maskCanvas, box);

    const levels = GRID_SIZES.map((gridSize) => {
        const cellsPerPixel = (gridSize / 2) / box.height;
        const columns = Math.max(2, Math.round(box.width * cellsPerPixel));
        const rows = Math.max(2, Math.round(box.height * cellsPerPixel));
        const cells = alphaGrid(boxCanvas, columns, rows);

        const points = [];
        for (let y = 0; y < rows; y += 1) {
            for (let x = 0; x < columns; x += 1) {
                if (!cells[y * columns + x]) continue;
                points.push(
                    bounds.x + box.x + ((x + 0.5) * box.width) / columns,
                    bounds.y + box.y + ((y + 0.5) * box.height) / rows,
                );
            }
        }

        return {
            points: Float32Array.from(points),
            count: points.length / 2,
            pointArea: (box.width / columns) * (box.height / rows),
            cells,
            columns,
            rows,
        };
    });

    return {
        levels,
        centerX: bounds.x + box.x + box.width / 2,
        centerY: bounds.y + box.y + box.height / 2,
        middleX: bounds.x + (count ? sum / count : box.x + box.width / 2),
        neckY: neckline === null ? null : bounds.y + neckline,
        width: box.width,
        height: box.height,
        colour: garmentColour(photo, box, levels.at(-1)),
    };
}

/**
 * The model's face and neck, on the segmentation's grid: the face, and from its middle down the run
 * of skin under it followed row by row (chin, then neck) to where it ends at the garment. Returns
 * their cells (1 = face or neck), the middle of the neck (x in cells: the middle of the last third
 * of those rows) and where it ends (`bottom`, the row in cells under it: the garment's neckline),
 * or null without a face (a back view) or when the skin can't be followed.
 */
function faceAndNeck(scores) {
    const { width, height, faceSkin, bodySkin } = scores;
    const skin = (x, y) => faceSkin[y * width + x] > 0.5 || bodySkin[y * width + x] > 0.5;
    const cells = new Uint8Array(width * height);

    let sumX = 0;
    let sumY = 0;
    let count = 0;
    for (let i = 0; i < faceSkin.length; i += 1) {
        if (faceSkin[i] <= 0.5) continue;
        cells[i] = 1;
        sumX += i % width;
        sumY += Math.floor(i / width);
        count += 1;
    }
    if (count < 20) return null;

    // Down from the face's middle: each row's run of skin at (or a step beside) the last one's middle.
    const step = 3;
    const middles = [];
    let x = Math.round(sumX / count);
    let y = Math.round(sumY / count);
    for (; y < height; y += 1) {
        let at = -1;
        for (let d = 0; d <= step && at < 0; d += 1) {
            if (x - d >= 0 && skin(x - d, y)) at = x - d;
            else if (x + d < width && skin(x + d, y)) at = x + d;
        }
        if (at < 0) break;
        let left = at;
        let right = at;
        while (left > 0 && skin(left - 1, y)) left -= 1;
        while (right < width - 1 && skin(right + 1, y)) right += 1;
        cells.fill(1, y * width + left, y * width + right + 1);
        x = Math.round((left + right) / 2);
        middles.push((left + right) / 2);
    }
    if (middles.length < 6) return null;

    const neck = middles.slice(-Math.ceil(middles.length / 3));
    return { cells, middle: neck.reduce((total, value) => total + value, 0) / neck.length + 0.5, bottom: y };
}

/** Median Lab colour of the garment, over cells 3+ cells inside its outline (no edge pixels). */
function garmentColour(photo, box, { cells, columns, rows }) {
    const { data } = pixelsOf(photo);
    const reach = 3;
    const samples = [[], [], []];
    for (let y = reach; y < rows - reach; y += 1) {
        for (let x = reach; x < columns - reach; x += 1) {
            let inside = cells[y * columns + x] === 1;
            for (let dy = -reach; dy <= reach && inside; dy += 1) {
                for (let dx = -reach; dx <= reach; dx += 1) {
                    if (!cells[(y + dy) * columns + x + dx]) {
                        inside = false;
                        break;
                    }
                }
            }
            if (!inside) continue;
            const px = Math.floor(box.x + ((x + 0.5) * box.width) / columns);
            const py = Math.floor(box.y + ((y + 0.5) * box.height) / rows);
            const o = (py * photo.width + px) * 4;
            toLab(data[o], data[o + 1], data[o + 2]).forEach((value, c) => samples[c].push(value));
        }
    }
    if (!samples[0].length) return null;
    return samples.map((values) => values.sort((a, b) => a - b)[Math.floor(values.length / 2)]);
}

/** One fitting grid over the model photo: its clothes as 0/1 cells, and their bounding box. */
function photoGrid(maskCanvas, photo, gridSize) {
    const scale = gridSize / Math.max(photo.width, photo.height);
    const columns = Math.max(2, Math.round(photo.width * scale));
    const rows = Math.max(2, Math.round(photo.height * scale));
    return withArea({ columns, rows, scale: columns / photo.width, mask: alphaGrid(maskCanvas, columns, rows) });
}

function withArea(grid) {
    const { columns, rows, mask } = grid;
    let area = 0;
    let left = columns;
    let right = -1;
    let top = rows;
    let bottom = -1;
    for (let y = 0; y < rows; y += 1) {
        for (let x = 0; x < columns; x += 1) {
            if (!mask[y * columns + x]) continue;
            area += 1;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    return { ...grid, area, box: area ? { left, right, top, bottom } : null };
}

/**
 * A fit places the outline's centre at (cx, cy) in the model photo (pixels) and scales it by
 * `sy` vertically and `sy * aspect` horizontally: model = personalizer * scale + offset.
 */
const transformOf = (outline, { cx, cy, sy, aspect }) => {
    const sx = sy * aspect;
    return { sx, sy, tx: cx - outline.centerX * sx, ty: cy - outline.centerY * sy };
};

/**
 * Intersection over union of the fitted outline and the model's garment on `grid`. Outline points
 * on the grid's `ignore` cells (the model's face and neck) count neither way: there the
 * personalizer photo shows the inside of the collar or hood where the model's neck is.
 */
function overlap(grid, sample, transform) {
    const { columns, rows, scale, mask, area, ignore } = grid;
    const ax = transform.sx * scale;
    const bx = transform.tx * scale;
    const ay = transform.sy * scale;
    const by = transform.ty * scale;
    const { points } = sample;

    let hits = 0;
    let ignored = 0;
    for (let i = 0; i < points.length; i += 2) {
        const x = points[i] * ax + bx;
        const y = points[i + 1] * ay + by;
        if (x < 0 || y < 0 || x >= columns || y >= rows) continue;
        const cell = (y | 0) * columns + (x | 0);
        if (ignore?.[cell]) {
            ignored += 1;
            continue;
        }
        hits += mask[cell];
    }

    const cellsPerPoint = sample.pointArea * ax * ay;
    const shared = hits * cellsPerPoint;
    return shared / ((sample.count - ignored) * cellsPerPoint + area - shared);
}

/**
 * Every placement on the coarsest grid: heights from 30% to 115% of the clothes' height, widths
 * 70-120% of proportional, centred anywhere over the clothes. Returns the best few distinct ones.
 */
function coarseFits(grid, outline, sample) {
    const { box, scale } = grid;
    if (!box) return [];

    const best = [];
    const keep = (fit) => {
        if (best.length === 24 && fit.score <= best[23].score) return;
        best.push(fit);
        best.sort((a, b) => b.score - a.score);
        if (best.length > 24) best.pop();
    };

    const clothesHeight = box.bottom - box.top + 1;
    for (let height = clothesHeight * 0.3; height <= clothesHeight * 1.15; height *= 1.05) {
        const sy = height / (outline.height * scale);
        for (let aspect = 0.7; aspect <= 1.2001; aspect += 0.1) {
            for (let y = box.top; y <= box.bottom; y += 1) {
                for (let x = box.left; x <= box.right; x += 1) {
                    const fit = { cx: (x + 0.5) / scale, cy: (y + 0.5) / scale, sy, aspect };
                    keep({ ...fit, score: overlap(grid, sample, transformOf(outline, fit)) });
                }
            }
        }
    }

    // Distinct starting points for refinement: not just one placement nudged by a cell.
    const seeds = [];
    best.forEach((fit) => {
        const isNew = seeds.every((seed) => Math.hypot(seed.cx - fit.cx, seed.cy - fit.cy) * scale > 2.5
            || Math.abs(Math.log(seed.sy / fit.sy)) > 0.1);
        if (isNew && seeds.length < 4) seeds.push(fit);
    });
    return seeds;
}

/** Hill-climbs a fit on `grid`: small steps in size, width and position until none helps. */
function refineFit(grid, outline, sample, start, { scaleStep, aspectStep, moveCells }) {
    let best = { ...start, score: overlap(grid, sample, transformOf(outline, start)) };
    const move = 1 / grid.scale;

    for (let round = 0; round < 6; round += 1) {
        let improved = false;
        const from = best;
        for (let ds = -2; ds <= 2; ds += 1) {
            for (let da = -2; da <= 2; da += 1) {
                for (let dy = -moveCells; dy <= moveCells; dy += 1) {
                    for (let dx = -moveCells; dx <= moveCells; dx += 1) {
                        const fit = {
                            cx: from.cx + dx * move,
                            cy: from.cy + dy * move,
                            sy: from.sy * (1 + ds * scaleStep),
                            aspect: from.aspect * (1 + da * aspectStep),
                        };
                        const score = overlap(grid, sample, transformOf(outline, fit));
                        if (score > best.score + 1e-6) {
                            best = { ...fit, score };
                            improved = true;
                        }
                    }
                }
            }
        }
        if (!improved) break;
    }

    return best;
}

/** The best fit of the outline over the model's garment, searched coarse to fine. */
function fitOutline(grids, outline) {
    const seeds = coarseFits(grids[0], outline, outline.levels[0]);
    let best = null;
    seeds.forEach((seed) => {
        let fit = refineFit(grids[1], outline, outline.levels[1], seed, { scaleStep: 0.03, aspectStep: 0.03, moveCells: 2 });
        fit = refineFit(grids[2], outline, outline.levels[2], fit, { scaleStep: 0.01, aspectStep: 0.01, moveCells: 1 });
        if (!best || fit.score > best.score) best = fit;
    });
    return best;
}

/** Lab colour of each cell of a `columns` x `rows` grid over the photo. */
function labGrid(photo, columns, rows) {
    const small = createCanvas(columns, rows);
    const context = small.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(photo, 0, 0, columns, rows);
    const { data } = context.getImageData(0, 0, columns, rows);
    const lab = new Float32Array(columns * rows * 3);
    for (let i = 0; i < columns * rows; i += 1) {
        lab.set(toLab(data[i * 4], data[i * 4 + 1], data[i * 4 + 2]), i * 3);
    }
    return lab;
}

// Lightness counts half: folds and shadows change it far more than they change the hue.
const colourDistance = (a, b) => Math.hypot((a[0] - b[0]) * 0.5, a[1] - b[1], a[2] - b[2]);

/**
 * Which of the model's clothes are the product, on the finest grid: tells a hoodie apart from the
 * jeans below it, or shorts from the top worn with them. The clothes' colours are grouped
 * (k-means), and the groups close to the product's colour in the personalizer photo are kept, so
 * the garment's own shadows and highlights stay in. Enclosed gaps (deep folds, a label) are filled.
 * Returns null when nothing sensible is left; the fit then uses all the clothes.
 */
function garmentMask(grid, photo, colour) {
    if (!colour) return null;
    const { columns, rows, mask } = grid;
    const lab = labGrid(photo, columns, rows);
    const cells = [];
    for (let i = 0; i < mask.length; i += 1) if (mask[i]) cells.push(i);
    if (cells.length < 50) return null;

    // k-means with three groups, seeded at the clothes' darkest, middle and lightest cells.
    const byLightness = cells.slice().sort((a, b) => lab[a * 3] - lab[b * 3]);
    const centres = [0.1, 0.5, 0.9].map((share) => {
        const cell = byLightness[Math.floor(share * (byLightness.length - 1))];
        return [lab[cell * 3], lab[cell * 3 + 1], lab[cell * 3 + 2]];
    });
    const group = new Uint8Array(mask.length);
    for (let round = 0; round < 12; round += 1) {
        const sums = centres.map(() => [0, 0, 0, 0]);
        cells.forEach((cell) => {
            const value = [lab[cell * 3], lab[cell * 3 + 1], lab[cell * 3 + 2]];
            let nearest = 0;
            centres.forEach((centre, index) => {
                if (colourDistance(value, centre) < colourDistance(value, centres[nearest])) nearest = index;
            });
            group[cell] = nearest;
            value.forEach((channel, c) => { sums[nearest][c] += channel; });
            sums[nearest][3] += 1;
        });
        sums.forEach((sum, index) => {
            if (sum[3]) centres[index] = sum.slice(0, 3).map((channel) => channel / sum[3]);
        });
    }

    // The product's group, plus any group about as close to its colour (its lit and shaded sides).
    const distances = centres.map((centre) => colourDistance(centre, colour));
    const closest = Math.min(...distances);
    const kept = distances.map((distance) => distance <= closest + 10);

    let garment = new Uint8Array(mask.length);
    cells.forEach((cell) => { garment[cell] = kept[group[cell]] ? 1 : 0; });
    // Cracks (seams, deep folds that read as another colour) closed, but only over clothes.
    garment = closeGaps(garment, columns, rows);
    for (let i = 0; i < garment.length; i += 1) garment[i] &= mask[i];
    garment = fillEnclosed(keepMainParts(garment, columns, rows), columns, rows);
    trimTrousers(garment, lab, columns, rows, colour);

    let area = 0;
    for (let i = 0; i < garment.length; i += 1) area += garment[i];
    return area >= cells.length * 0.15 ? garment : null;
}

/**
 * Trousers too close in colour to tell apart by colour alone (dark jeans under a navy or black
 * top) cut off below the top's hem, in place: fitted as part of the top, they stretch it down the
 * legs, and the design with it. Down the middle of the clothes (clear of arms and hands), the hem
 * is the one row where their colour changes most cleanly; what's below is cut off when the colour
 * steps there (rather than drifting down the garment, as shading does) and is further from the
 * product's colour than what's above.
 */
function trimTrousers(garment, lab, columns, rows, colour) {
    let left = columns;
    let right = -1;
    let top = rows;
    let bottom = -1;
    for (let i = 0; i < garment.length; i += 1) {
        if (!garment[i]) continue;
        const x = i % columns;
        const y = Math.floor(i / columns);
        if (x < left) left = x;
        if (x > right) right = x;
        if (y < top) top = y;
        if (y > bottom) bottom = y;
    }
    if (bottom - top < 20) return;

    // Each row's mean colour across the middle of the clothes (lightness halved, as in
    // colourDistance(), so a sum of squares measures the same differences).
    const from = Math.round(left + (right - left) * 0.3);
    const to = Math.round(right - (right - left) * 0.3);
    const means = [];
    for (let y = top; y <= bottom; y += 1) {
        const sum = [0, 0, 0];
        let count = 0;
        for (let x = from; x <= to; x += 1) {
            const i = y * columns + x;
            if (!garment[i]) continue;
            sum[0] += lab[i * 3] * 0.5;
            sum[1] += lab[i * 3 + 1];
            sum[2] += lab[i * 3 + 2];
            count += 1;
        }
        if (count >= 3) means.push({ y, value: sum.map((channel) => channel / count) });
    }
    if (means.length < 20) return;

    // The best split into two runs of steady colour (least squares), from 40% of the way down.
    const n = means.length;
    const prefix = [[0, 0, 0, 0]];
    means.forEach(({ value }, k) => {
        const last = prefix[k];
        prefix.push([last[0] + value[0], last[1] + value[1], last[2] + value[2], last[3] + value[0] ** 2 + value[1] ** 2 + value[2] ** 2]);
    });
    const spread = (a, b) => { // sum of squared distances from the mean over means[a..b)
        const count = b - a;
        const sums = [0, 1, 2].map((c) => prefix[b][c] - prefix[a][c]);
        return prefix[b][3] - prefix[a][3] - sums.reduce((total, value) => total + value * value, 0) / count;
    };
    const meanOf = (a, b) => [0, 1, 2].map((c) => (prefix[b][c] - prefix[a][c]) / (b - a));
    let best = null;
    for (let k = Math.ceil(n * 0.4); k <= n - 3; k += 1) {
        const cost = spread(0, k) + spread(k, n);
        if (!best || cost < best.cost) best = { k, cost };
    }
    if (!best) return;

    const unscaled = (value) => [value[0] * 2, value[1], value[2]];
    const { k } = best;
    const above = unscaled(meanOf(0, k));
    const below = unscaled(meanOf(k, n));
    const between = colourDistance(above, below);
    // Across the split itself (a few rows either side), much of the difference: a hem, not shading
    // that darkens gradually down the garment.
    const jump = colourDistance(unscaled(meanOf(Math.max(0, k - 10), k)), unscaled(meanOf(k, Math.min(n, k + 10))));
    const step = best.cost <= spread(0, n) * 0.5 && between >= 4 && jump >= between * 0.3;
    const notProduct = colourDistance(below, colour) >= colourDistance(above, colour) + 1.5;
    if (!step || !notProduct) return;
    garment.fill(0, means[k].y * columns);
}

/** Fills cracks up to two cells wide (morphological closing). */
function closeGaps(mask, columns, rows) {
    const reach = 2;
    const morph = (source, grow) => {
        const result = new Uint8Array(source.length);
        for (let y = 0; y < rows; y += 1) {
            for (let x = 0; x < columns; x += 1) {
                let value = grow ? 0 : 1;
                for (let dy = -reach; dy <= reach && value === (grow ? 0 : 1); dy += 1) {
                    const ny = y + dy;
                    if (ny < 0 || ny >= rows) continue;
                    for (let dx = -reach; dx <= reach; dx += 1) {
                        const nx = x + dx;
                        if (nx < 0 || nx >= columns) continue;
                        if (grow ? source[ny * columns + nx] : !source[ny * columns + nx]) {
                            value = grow ? 1 : 0;
                            break;
                        }
                    }
                }
                result[y * columns + x] = value;
            }
        }
        return result;
    };
    const closed = morph(morph(mask, true), false);
    for (let i = 0; i < closed.length; i += 1) closed[i] = closed[i] || mask[i];
    return closed;
}

/** Connected regions of a 0/1 mask (4-neighbour): a region id per cell (-1 outside) and sizes. */
function regions(mask, columns) {
    const id = new Int32Array(mask.length).fill(-1);
    const queue = new Int32Array(mask.length);
    const sizes = [];
    for (let start = 0; start < mask.length; start += 1) {
        if (!mask[start] || id[start] >= 0) continue;
        const region = sizes.length;
        let head = 0;
        let tail = 0;
        queue[tail] = start;
        tail += 1;
        id[start] = region;
        while (head < tail) {
            const i = queue[head];
            head += 1;
            const x = i % columns;
            const neighbours = [x > 0 ? i - 1 : -1, x < columns - 1 ? i + 1 : -1, i - columns, i + columns];
            for (const n of neighbours) {
                if (n < 0 || n >= mask.length || !mask[n] || id[n] >= 0) continue;
                id[n] = region;
                queue[tail] = n;
                tail += 1;
            }
        }
        sizes.push(tail);
    }
    return { id, sizes };
}

/** The mask's main parts: regions at least a sixth the size of the largest (drops specks). */
function keepMainParts(mask, columns) {
    const { id, sizes } = regions(mask, columns);
    if (!sizes.length) return mask;
    const minimum = Math.max(...sizes) / 6;
    return mask.map((value, i) => (value && sizes[id[i]] >= minimum ? 1 : 0));
}

/** The mask with every hole it fully encloses filled in. */
function fillEnclosed(mask, columns, rows) {
    const outside = new Uint8Array(mask.length);
    const queue = new Int32Array(mask.length);
    let head = 0;
    let tail = 0;
    const visit = (i) => {
        if (mask[i] || outside[i]) return;
        outside[i] = 1;
        queue[tail] = i;
        tail += 1;
    };
    for (let x = 0; x < columns; x += 1) {
        visit(x);
        visit((rows - 1) * columns + x);
    }
    for (let y = 0; y < rows; y += 1) {
        visit(y * columns);
        visit(y * columns + columns - 1);
    }
    while (head < tail) {
        const i = queue[head];
        head += 1;
        const x = i % columns;
        if (x > 0) visit(i - 1);
        if (x < columns - 1) visit(i + 1);
        if (i >= columns) visit(i - columns);
        if (i < mask.length - columns) visit(i + columns);
    }
    return mask.map((value, i) => (value || !outside[i] ? 1 : 0));
}

/**
 * Prints the design onto the garment the model wears.
 *
 * @param {object} model  analyseModelPhoto() result.
 * @param {{base: HTMLCanvasElement, design: HTMLCanvasElement, artwork?: HTMLCanvasElement, bounds: object}} view
 *     The personalizer view's layers (composeView() result for the same side).
 * @returns {{canvas: HTMLCanvasElement, fit: number, transform: object}|null}  The mockup, how
 *     well the garment outline matched (0..1) and how it was placed; null when the garment
 *     couldn't be matched on this photo.
 */
export function dressModel(model, view) {
    const outline = garmentOutline(view.base, view.bounds);
    if (!outline) return null;

    const { photo, scores } = model;
    const clothesCanvas = maskToCanvas(clothesScores(scores), scores.width, scores.height);
    const finest = photoGrid(clothesCanvas, photo, GRID_SIZES.at(-1));

    // Fit to the product alone when it can be told apart from the other clothes, else to them all.
    const garment = garmentMask(finest, photo, outline.colour);
    const garmentCanvas = garment ? maskToCanvas(garment, finest.columns, finest.rows) : clothesCanvas;
    const grids = GRID_SIZES.map((gridSize, index) => (index === GRID_SIZES.length - 1 && garment
        ? withArea({ ...finest, mask: garment })
        : photoGrid(garmentCanvas, photo, gridSize)));
    // The model's face and neck are left out of the fit (see overlap()).
    const neck = model.facing === 'front' ? faceAndNeck(scores) : null;
    if (neck) {
        const neckCanvas = maskToCanvas(neck.cells, scores.width, scores.height);
        grids.forEach((grid) => { grid.ignore = alphaGrid(neckCanvas, grid.columns, grid.rows); });
    }
    const fit = fitOutline(grids, outline);
    if (!fit || fit.score < MIN_FIT) return null;

    const { width, height } = photo;
    const transform = transformOf(outline, fit);
    // The garment's middle under the model's neck: arms hanging unlike the personalizer photo's
    // sleeves (a hand in a pocket, one arm further out) or a body turned to one side pull the fit
    // sideways, putting a chest print off its side of the chest.
    if (neck) {
        const shift = (neck.middle * width) / scores.width - (outline.middleX * transform.sx + transform.tx);
        if (Math.abs(shift) <= outline.width * transform.sx * 0.2) transform.tx += shift;
    }
    // And its front neckline at the model's: worn, a neckline rides higher on the chest than on a
    // flat or ghost-mannequin photo, so the fit (which lines the shoulders up) leaves a chest
    // print further below the collar than it was designed.
    if (neck && outline.neckY !== null) {
        const shift = (neck.bottom * height) / scores.height - (outline.neckY * transform.sy + transform.ty);
        if (Math.abs(shift) <= outline.height * transform.sy * 0.08) transform.ty += shift;
    }
    const placed = createCanvas(width, height);
    const context = placed.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    // The design at its own resolution (sharper than the garment layer's), in the same frame.
    const artwork = view.artwork || view.design;
    const artworkScale = view.base.width / artwork.width;
    context.setTransform(
        transform.sx * artworkScale, 0, 0, transform.sy * artworkScale, transform.tx, transform.ty,
    );
    context.drawImage(artwork, 0, 0);
    context.setTransform(1, 0, 0, 1, 0, 0);
    // Only on the product: never over a hand in a pocket, an arm, hair, other clothes or the backdrop.
    context.globalCompositeOperation = 'destination-in';
    context.drawImage(clothesCanvas, 0, 0, width, height);
    if (garment) context.drawImage(garmentCanvas, 0, 0, width, height);
    context.globalCompositeOperation = 'source-over';

    const canvas = createCanvas(width, height);
    canvas.getContext('2d').putImageData(printOnFabric(photo, placed), 0, 0);
    return { canvas, fit: fit.score, transform };
}

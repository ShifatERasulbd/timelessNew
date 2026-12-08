/**
 * The mockup scenes of the preview page, drawn in the browser from the garment prepared by
 * mockupStudio.buildKit(): the product photo front and back, the garment folded, hanging on a
 * clothes rail, laid flat, and close-ups of the collar and the print.
 *
 * Every scene is a square SCENE_SIZE canvas. A chosen mockup background replaces the scene's own
 * wall, surface or studio backdrop.
 */
import { blur, clamp, createCanvas, pixelsOf, smoothstep } from './mockupPrint';

export const SCENE_SIZE = 1400;

/**
 * All mockup views, in the order the page lists them. `more` ones are behind "Show more".
 * `side` is the garment side drawn; `cut` scenes need the garment cut out of its backdrop and
 * `ink` ones a design on that side. `closeup` scenes are crops through the garment (their edges are
 * fabric, not backdrop). `special` scenes are made by the page (on model). `heavy` ones take far
 * longer to draw than the rest (they reshape the whole garment), so the page draws them last.
 */
export const SCENES = [
    { id: 'front', label: 'Front', side: 'front' },
    { id: 'back', label: 'Back', side: 'back' },
    { id: 'folded', label: 'Folded', side: 'front', cut: true, heavy: true },
    { id: 'hanging', label: 'Hanging', side: 'front', cut: true, heavy: true },
    { id: 'front-collar', label: 'Front Collar Closeup', side: 'front', cut: true, closeup: true },
    { id: 'back-collar', label: 'Back Collar Closeup', side: 'back', cut: true, closeup: true },
    { id: 'model-front', label: 'On Model Front', special: true, more: true },
    { id: 'model-back', label: 'On Model Back', special: true, more: true },
    { id: 'flat-lay', label: 'Flat Lay', side: 'front', cut: true, more: true },
    { id: 'front-print', label: 'Front Print Closeup', side: 'front', ink: true, closeup: true, more: true },
    { id: 'back-print', label: 'Back Print Closeup', side: 'back', ink: true, closeup: true, more: true },
];

/** Whether `scene` can be drawn from `kit` (special scenes are decided by the page). */
export function canRender(scene, kit) {
    if (scene.special) return false;
    const side = kit?.[scene.side];
    if (!side) return false;
    if (scene.cut && !side.cut) return false;
    if (scene.ink && !side.ink) return false;
    return true;
}

// ---------------------------------------------------------------------------------------------
// Shared helpers

const toRadians = (degrees) => (degrees * Math.PI) / 180;

/** Small deterministic PRNG, so procedural textures look the same on every render. */
function seeded(seed) {
    let state = seed >>> 0;
    return () => {
        state = (state + 0x6d2b79f5) >>> 0;
        let t = state;
        t = Math.imul(t ^ (t >>> 15), t | 1);
        t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
        return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
    };
}

let noiseTile = null;
/** Grey noise around mid-grey: as an overlay it adds grain without shifting the colour. */
function noise() {
    if (noiseTile) return noiseTile;
    const size = 192;
    noiseTile = createCanvas(size, size);
    const context = noiseTile.getContext('2d');
    const image = context.createImageData(size, size);
    const random = seeded(7);
    for (let i = 0; i < image.data.length; i += 4) {
        const value = 128 + (random() - 0.5) * 90;
        image.data[i] = value;
        image.data[i + 1] = value;
        image.data[i + 2] = value;
        image.data[i + 3] = 255;
    }
    context.putImageData(image, 0, 0);
    return noiseTile;
}

function addGrain(context, width, height, amount) {
    context.save();
    context.globalAlpha = amount;
    context.globalCompositeOperation = 'overlay';
    context.fillStyle = context.createPattern(noise(), 'repeat');
    context.fillRect(0, 0, width, height);
    context.restore();
}

/**
 * Soft studio light: a glow at the top middle that fades out before the sides, and light falling off
 * from top to bottom. The left and right edges stay even, so the page can continue them beside
 * the scene without a visible seam.
 */
function softLight(context, width, height, { y = 0.32, strength = 1 } = {}) {
    context.save();
    const fall = context.createLinearGradient(0, 0, 0, height);
    fall.addColorStop(0, `rgba(255,255,255,${0.1 * strength})`);
    fall.addColorStop(0.55, 'rgba(255,255,255,0)');
    fall.addColorStop(1, `rgba(0,0,0,${0.1 * strength})`);
    context.fillStyle = fall;
    context.fillRect(0, 0, width, height);

    const radius = Math.min(width, height) * 0.42;
    const glow = context.createRadialGradient(width / 2, height * y, 0, width / 2, height * y, radius);
    glow.addColorStop(0, `rgba(255,255,255,${0.16 * strength})`);
    glow.addColorStop(1, 'rgba(255,255,255,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, width, height);
    context.restore();
}

/** Draws `image` covering the whole area (cropped, never stretched). */
function drawCover(context, image, width, height) {
    const sourceWidth = image.naturalWidth || image.width;
    const sourceHeight = image.naturalHeight || image.height;
    const scale = Math.max(width / sourceWidth, height / sourceHeight);
    const w = sourceWidth * scale;
    const h = sourceHeight * scale;
    context.save();
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, (width - w) / 2, (height - h) / 2, w, h);
    context.restore();
}

/**
 * The scene's backdrop: the chosen mockup background (a colour or an uploaded image), else the
 * scene's own (`paintDefault`).
 */
function paintBackdrop(context, width, height, background, paintDefault) {
    if (background?.type === 'color') {
        context.fillStyle = background.value;
        context.fillRect(0, 0, width, height);
        softLight(context, width, height, { strength: 0.55 });
        addGrain(context, width, height, 0.25);
    } else if (background?.type === 'image' && background.image) {
        drawCover(context, background.image, width, height);
    } else {
        paintDefault(context, width, height);
    }
}

/** Draws `image` centred on (cx, cy), turned by `angle` degrees, once per shadow (last on top). */
function drawPlaced(context, image, { cx, cy, width, height, angle = 0, shadows = [] }) {
    const passes = shadows.length ? shadows : [null];
    passes.forEach((shadow) => {
        context.save();
        context.imageSmoothingQuality = 'high';
        if (shadow) {
            context.shadowColor = shadow.color;
            context.shadowBlur = shadow.blur;
            context.shadowOffsetX = shadow.x;
            context.shadowOffsetY = shadow.y;
        }
        context.translate(cx, cy);
        context.rotate(toRadians(angle));
        context.drawImage(image, -width / 2, -height / 2, width, height);
        context.restore();
    });
}

const metricsCache = new WeakMap();

/**
 * Where things are on a cut-out garment: its top and bottom rows, the collar's centre and the
 * torso's width near the hem (without the sleeves).
 */
export function garmentMetrics(cut) {
    if (metricsCache.has(cut)) return metricsCache.get(cut);

    const { width, height } = cut;
    const { data } = pixelsOf(cut);
    const solid = (x, y) => data[(y * width + x) * 4 + 3] > 128;
    const rowHasSolid = (y) => {
        for (let x = 0; x < width; x += 1) if (solid(x, y)) return true;
        return false;
    };

    let top = 0;
    while (top < height - 1 && !rowHasSolid(top)) top += 1;
    let bottom = height - 1;
    while (bottom > top && !rowHasSolid(bottom)) bottom -= 1;

    // The collar: the middle of the solid pixels across the garment's top rows.
    const band = Math.max(2, Math.round((bottom - top) * 0.02));
    let sum = 0;
    let count = 0;
    for (let y = top; y <= Math.min(bottom, top + band); y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (solid(x, y)) {
                sum += x;
                count += 1;
            }
        }
    }
    const collarX = count ? sum / count : width / 2;

    // The torso near the hem: the solid run through the collar's column (sleeves or a second leg
    // further out are separated from it by a gap).
    const hemY = Math.round(top + (bottom - top) * 0.9);
    let torsoLeft = Math.round(collarX);
    let torsoRight = torsoLeft;
    if (solid(torsoLeft, hemY)) {
        const isGap = (x) => !solid(x, hemY) && !solid(Math.max(0, x - 1), hemY) && !solid(Math.max(0, x - 2), hemY);
        while (torsoLeft > 0 && !isGap(torsoLeft - 1)) torsoLeft -= 1;
        const isGapRight = (x) => !solid(x, hemY) && !solid(Math.min(width - 1, x + 1), hemY) && !solid(Math.min(width - 1, x + 2), hemY);
        while (torsoRight < width - 1 && !isGapRight(torsoRight + 1)) torsoRight += 1;
    }
    if (torsoRight - torsoLeft < width * 0.3) {
        torsoLeft = Math.round(collarX - width * 0.3);
        torsoRight = Math.round(collarX + width * 0.3);
    }

    const metrics = {
        top,
        bottom,
        collarX,
        torsoLeft,
        torsoRight,
        torsoWidth: torsoRight - torsoLeft + 1,
    };
    metricsCache.set(cut, metrics);
    return metrics;
}

/** A square crop of `source` (clamped inside it), drawn at `size`. */
function squareCrop(source, { cx, cy, size }, outputSize = SCENE_SIZE) {
    const side = Math.min(size, source.width, source.height);
    const x = Math.min(Math.max(0, cx - side / 2), source.width - side);
    const y = Math.min(Math.max(0, cy - side / 2), source.height - side);
    const canvas = createCanvas(outputSize, outputSize);
    const context = canvas.getContext('2d');
    context.fillStyle = '#f4f2ee';
    context.fillRect(0, 0, outputSize, outputSize);
    context.imageSmoothingQuality = 'high';
    context.drawImage(source, x, y, side, side, 0, 0, outputSize, outputSize);
    return canvas;
}

/**
 * `source` fitted into a square; the space beside it continues its edge pixels outwards, so a
 * studio backdrop runs to the edges with no visible seam.
 */
function squareFit(source, outputSize = SCENE_SIZE) {
    const { width, height } = source;
    const canvas = createCanvas(outputSize, outputSize);
    const context = canvas.getContext('2d');
    context.fillStyle = '#f4f2ee';
    context.fillRect(0, 0, outputSize, outputSize);
    context.imageSmoothingQuality = 'high';

    const scale = Math.min(outputSize / width, outputSize / height);
    const w = width * scale;
    const h = height * scale;
    const x = (outputSize - w) / 2;
    const y = (outputSize - h) / 2;
    if (x > 0.5) {
        context.drawImage(source, 0, 0, 2, height, 0, y, Math.ceil(x) + 1, h);
        context.drawImage(source, width - 2, 0, 2, height, Math.floor(x + w) - 1, y, Math.ceil(x) + 1, h);
    }
    if (y > 0.5) {
        context.drawImage(source, 0, 0, width, 2, x, 0, w, Math.ceil(y) + 1);
        context.drawImage(source, 0, height - 2, width, 2, x, Math.floor(y + h) - 1, w, Math.ceil(y) + 1);
    }
    context.drawImage(source, x, y, w, h);
    return canvas;
}

const composites = new WeakMap();

/**
 * The side's printed photo: as shot, or (with a mockup background) the garment cut out and placed
 * on that background in the same spot.
 */
function photoOn(side, background) {
    if (!background || !side.cut) return side.photo;

    let byBackground = composites.get(side);
    if (!byBackground) {
        byBackground = new Map();
        composites.set(side, byBackground);
    }
    if (byBackground.has(background.key)) return byBackground.get(background.key);

    const { width, height } = side.photo;
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d');
    paintBackdrop(context, width, height, background, () => {});
    const unit = Math.max(width, height);
    drawPlaced(context, side.cut, {
        cx: side.cutBox.x + side.cut.width / 2,
        cy: side.cutBox.y + side.cut.height / 2,
        width: side.cut.width,
        height: side.cut.height,
        shadows: [
            { color: 'rgba(0,0,0,0.14)', blur: unit * 0.03, x: unit * 0.006, y: unit * 0.016 },
            { color: 'rgba(0,0,0,0.12)', blur: unit * 0.006, x: 0, y: unit * 0.003 },
        ],
    });
    byBackground.set(background.key, canvas);
    return canvas;
}

// ---------------------------------------------------------------------------------------------
// Backdrops

/** Bright studio white, a shade softer towards the bottom: the high-key backdrop of a shop shot. */
function paintStudioWhite(context, width, height) {
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#fefefe');
    gradient.addColorStop(0.55, '#fbfbfa');
    gradient.addColorStop(1, '#f5f5f4');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    addGrain(context, width, height, 0.12);
}

function paintStudioWall(context, width, height) {
    const gradient = context.createLinearGradient(0, 0, 0, height);
    gradient.addColorStop(0, '#e9ebed');
    gradient.addColorStop(1, '#dfe2e5');
    context.fillStyle = gradient;
    context.fillRect(0, 0, width, height);
    softLight(context, width, height, { y: 0.3, strength: 1 });
    addGrain(context, width, height, 0.25);
}

function paintWood(context, width, height) {
    const random = seeded(23);
    const planks = 5;
    const plankHeight = height / planks;
    for (let i = 0; i < planks; i += 1) {
        const y = i * plankHeight;
        const lightness = 72 + (random() - 0.5) * 7;
        context.fillStyle = `hsl(32 38% ${lightness}%)`;
        context.fillRect(0, y, width, plankHeight + 1);

        // Grain: long, gently wavy darker lines along the plank.
        for (let line = 0; line < 46; line += 1) {
            const baseY = y + random() * plankHeight;
            const amplitude = plankHeight * (0.01 + random() * 0.05);
            const frequency = (1 + random() * 2.5) / width * Math.PI * 2;
            const phase = random() * Math.PI * 2;
            context.beginPath();
            for (let x = 0; x <= width; x += width / 60) {
                const lineY = baseY + Math.sin(x * frequency + phase) * amplitude;
                if (x === 0) context.moveTo(x, lineY);
                else context.lineTo(x, lineY);
            }
            context.strokeStyle = `rgba(110, 72, 40, ${0.04 + random() * 0.08})`;
            context.lineWidth = 0.5 + random() * width * 0.0018;
            context.stroke();
        }

        // The seam between planks.
        if (i > 0) {
            context.fillStyle = 'rgba(70, 45, 25, 0.35)';
            context.fillRect(0, y - 1, width, Math.max(2, height * 0.002));
            context.fillStyle = 'rgba(255, 255, 255, 0.18)';
            context.fillRect(0, y + Math.max(1, height * 0.002), width, Math.max(1, height * 0.001));
        }
    }
    softLight(context, width, height, { y: 0.3, strength: 1.1 });
    addGrain(context, width, height, 0.3);
}

// ---------------------------------------------------------------------------------------------
// Props

function metal(context, x0, y0, x1, y1) {
    const gradient = context.createLinearGradient(x0, y0, x1, y1);
    gradient.addColorStop(0, '#f2f3f4');
    gradient.addColorStop(0.45, '#a3a8ad');
    gradient.addColorStop(0.7, '#6f757b');
    gradient.addColorStop(1, '#c9cdd1');
    return gradient;
}

/**
 * The wire hook of a hanger: up from (x, from) and over the top of a curl around `pivot`, its tip
 * a short way down the other side. `front` draws only the side the tip comes down, from the top
 * of the curl on, for drawing again over what the hook hangs on (its shadow falling close, on
 * that).
 */
function drawHook(context, size, { x, from, pivot, radius, thickness = 0.0062, front = false }) {
    context.save();
    context.lineWidth = size * thickness;
    context.lineCap = 'round';
    context.lineJoin = 'round';
    context.strokeStyle = metal(context, pivot.x - radius, 0, pivot.x + radius, 0);
    context.shadowColor = `rgba(0,0,0,${front ? 0.3 : 0.25})`;
    context.shadowBlur = size * (front ? 0.003 : 0.006);
    context.shadowOffsetX = size * (front ? 0.0015 : 0.003);
    context.shadowOffsetY = size * (front ? 0.002 : 0.005);
    context.beginPath();
    if (front) {
        context.arc(pivot.x, pivot.y, radius, -Math.PI / 2, Math.PI, true);
    } else {
        context.moveTo(x, from);
        context.lineTo(x, pivot.y);
        context.arc(pivot.x, pivot.y, radius, 0, Math.PI, true);
    }
    context.lineTo(pivot.x - radius, pivot.y + radius * 0.2);
    context.stroke();
    context.restore();
}

/** The clothes rail's radius, a share of the scene. */
const RAIL_RADIUS = 0.011;

/** A chrome clothes rail across the scene at height `y`, on brackets up to the ceiling. */
function drawRail(context, size, y) {
    const radius = size * RAIL_RADIUS;
    context.save();
    // Brackets up to the ceiling.
    [0.06, 0.94].forEach((at) => {
        const x = size * at;
        context.fillStyle = metal(context, x - radius, 0, x + radius, 0);
        context.shadowColor = 'rgba(0,0,0,0.2)';
        context.shadowBlur = size * 0.01;
        context.shadowOffsetX = size * 0.004;
        context.fillRect(x - radius * 0.6, 0, radius * 1.2, y);
    });
    context.shadowColor = 'rgba(0,0,0,0.28)';
    context.shadowBlur = size * 0.012;
    context.shadowOffsetY = size * 0.008;
    context.fillStyle = metal(context, 0, y - radius, 0, y + radius);
    context.beginPath();
    context.roundRect(size * 0.03, y - radius, size * 0.94, radius * 2, radius);
    context.fill();
    context.restore();
}

/**
 * A shaped wooden hanger from the front: a flat top `flat` either side of `x` where the hook goes
 * in, `depth` deep in the middle, and arms sloping down at `slope` (drop per run) out to `reach`
 * either side.
 */
function drawShapedHanger(context, size, { x, top, flat, slope, reach, depth = size * 0.03 }) {
    const edgeAt = (offset) => top + (offset - flat) * slope;
    const path = new Path2D();
    path.moveTo(x - flat, top);
    path.lineTo(x + flat, top);
    path.lineTo(x + reach, edgeAt(reach));
    path.lineTo(x + reach, top + depth + reach * slope);
    path.lineTo(x, top + depth);
    path.lineTo(x - reach, top + depth + reach * slope);
    path.lineTo(x - reach, edgeAt(reach));
    path.closePath();

    context.save();
    context.shadowColor = 'rgba(0,0,0,0.2)';
    context.shadowBlur = size * 0.01;
    context.shadowOffsetY = size * 0.006;
    const body = context.createLinearGradient(x - reach, 0, x + reach, 0);
    body.addColorStop(0, '#e3bb8e');
    body.addColorStop(0.5, '#d8aa78');
    body.addColorStop(1, '#cc9c69');
    context.fillStyle = body;
    context.fill(path);
    context.restore();

    context.save();
    context.clip(path);
    // Grain along each arm.
    const random = seeded(31);
    const band = depth + flat * slope;
    [-1, 1].forEach((side) => {
        for (let i = 0; i < 16; i += 1) {
            const offset = random() * band;
            context.strokeStyle = `rgba(150, 95, 50, ${0.05 + random() * 0.09})`;
            context.lineWidth = Math.max(0.6, size * (0.0005 + random() * 0.0009));
            context.beginPath();
            context.moveTo(x, top + offset);
            context.lineTo(x + side * reach, top + offset + reach * slope + (random() - 0.5) * depth * 0.4);
            context.stroke();
        }
    });
    // The right arm turned a little away from the light, the crease where the arms meet, and
    // light caught along the top edges.
    context.fillStyle = 'rgba(110, 60, 20, 0.07)';
    context.fillRect(x, top, reach, depth + reach * slope);
    context.strokeStyle = 'rgba(120, 70, 30, 0.3)';
    context.lineWidth = size * 0.0012;
    context.beginPath();
    context.moveTo(x, top);
    context.lineTo(x, top + depth);
    context.stroke();
    context.strokeStyle = 'rgba(255, 244, 228, 0.5)';
    context.lineWidth = size * 0.003;
    context.beginPath();
    context.moveTo(x - reach, edgeAt(reach));
    context.lineTo(x - flat, top);
    context.lineTo(x + flat, top);
    context.lineTo(x + reach, edgeAt(reach));
    context.stroke();
    context.restore();
}

// ---------------------------------------------------------------------------------------------
// Scenes

function photoScene(side, background) {
    return squareFit(photoOn(side, background));
}

/** Close-up of the collar, front or back. */
function collarScene(side, background) {
    const metrics = garmentMetrics(side.cut);
    const size = metrics.torsoWidth * 0.82;
    return squareCrop(photoOn(side, background), {
        cx: side.cutBox.x + metrics.collarX,
        cy: side.cutBox.y + metrics.top + size * 0.42,
        size,
    });
}

/** Close-up of the print itself. */
function printScene(side, background) {
    const { ink } = side;
    const torso = side.cut ? garmentMetrics(side.cut).torsoWidth : side.photo.width * 0.5;
    const size = Math.max(Math.max(ink.width, ink.height) * 1.35, torso * 0.42);
    return squareCrop(photoOn(side, background), {
        cx: ink.x + ink.width / 2,
        cy: ink.y + ink.height / 2,
        size,
    });
}

/** Separable max (or min) filter over a square of `radius`, with clamped edges. */
function rankFilter(source, width, height, radius, max) {
    const temp = new Float32Array(source.length);
    const output = new Float32Array(source.length);
    for (let y = 0; y < height; y += 1) {
        const row = y * width;
        for (let x = 0; x < width; x += 1) {
            let best = source[row + x];
            const end = Math.min(width - 1, x + radius);
            for (let k = Math.max(0, x - radius); k <= end; k += 1) {
                const value = source[row + k];
                if (max ? value > best : value < best) best = value;
            }
            temp[row + x] = best;
        }
    }
    for (let x = 0; x < width; x += 1) {
        for (let y = 0; y < height; y += 1) {
            let best = temp[y * width + x];
            const end = Math.min(height - 1, y + radius);
            for (let k = Math.max(0, y - radius); k <= end; k += 1) {
                const value = temp[k * width + x];
                if (max ? value > best : value < best) best = value;
            }
            output[y * width + x] = best;
        }
    }
    return output;
}

/** Morphological closing: dark lines narrower than about 2 x `radius` are filled, edges stay put. */
const closing = (source, width, height, radius) => rankFilter(rankFilter(source, width, height, radius, true), width, height, radius, false);

const luminanceOf = (r, g, b) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

// Light levels (as a share of the fabric's typical light) the edge-aware estimate is made at.
const LIGHT_LEVEL_MIN = 0.15;
const LIGHT_LEVEL_MAX = 1.15;
const LIGHT_LEVEL_STEP = 0.1;

/**
 * `canvases` (one or several crops of the same garment, the size of `shadeFrom`) lit evenly, like a
 * flat 2D product shot: the photo's light and shadow (wrinkles, the shaded inside of the collar)
 * are brought to the fabric's own colour, while seams, ribbing, the knit and the print keep their
 * detail. The light is read from `shadeFrom` (the crop without the print), so the ink never counts
 * as shadow. `unit` sizes the filters (the garment's width).
 */
export function evenLight(canvases, shadeFrom, unit) { // DIAG-EXPORT
    const { width, height } = shadeFrom;
    const count = width * height;
    const shade = pixelsOf(shadeFrom).data;
    const solid = new Float32Array(count);
    const channels = [0, 1, 2].map(() => new Float32Array(count));
    for (let i = 0; i < count; i += 1) {
        const offset = i * 4;
        if (shade[offset + 3] < 128) continue;
        solid[i] = 1;
        for (let c = 0; c < 3; c += 1) channels[c][i] = shade[offset + c] / 255;
    }

    // Seams, ribbing and the knit filled in (per channel: shadows are cooler as well as darker).
    const peak = Math.max(1, Math.round(unit * 0.006));
    const closed = channels.map((channel) => closing(channel, width, height, peak));
    const level = new Float32Array(count);
    for (let i = 0; i < count; i += 1) level[i] = luminanceOf(closed[0][i], closed[1][i], closed[2][i]);

    // Everything is lit to the fabric's typical light: its colour where its brightness is the median.
    const histogram = new Uint32Array(256);
    let solidCount = 0;
    for (let i = 0; i < count; i += 1) {
        if (!solid[i]) continue;
        histogram[Math.min(255, Math.round(level[i] * 255))] += 1;
        solidCount += 1;
    }
    if (!solidCount) return;
    let median = 0;
    for (let seen = 0; median < 255 && seen + histogram[median] < solidCount / 2; median += 1) seen += histogram[median];
    const reference = [0, 0, 0];
    let referenceCount = 0;
    for (let i = 0; i < count; i += 1) {
        if (!solid[i] || Math.abs(Math.round(level[i] * 255) - median) > 1) continue;
        for (let c = 0; c < 3; c += 1) reference[c] += closed[c][i];
        referenceCount += 1;
    }
    for (let c = 0; c < 3; c += 1) reference[c] /= referenceCount;
    const referenceLuminance = luminanceOf(reference[0], reference[1], reference[2]);
    if (referenceLuminance <= 0) return;

    // The light around each pixel, edge-aware (a piecewise bilateral filter): averaged only over
    // fabric in about the same light, so a shaded area (the inside of the collar) is lifted evenly
    // right up to its edge, without a dark rim or a bright halo. Highlights are capped first, so
    // bright details (a neck label) stay details instead of being read as light.
    const shareOf = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        shareOf[i] = Math.min(LIGHT_LEVEL_MAX, Math.max(LIGHT_LEVEL_MIN, level[i] / referenceLuminance));
        for (let c = 0; c < 3; c += 1) closed[c][i] = Math.min(closed[c][i], reference[c] * LIGHT_LEVEL_MAX) * solid[i];
    }
    // The sums are smooth, so they're taken at half size (a quarter of the pixels to blur); each
    // pixel still picks its own light level at full size, which keeps the edges crisp.
    const halfWidth = Math.ceil(width / 2);
    const halfHeight = Math.ceil(height / 2);
    const halfCount = halfWidth * halfHeight;
    // The weights and the weighted channels summed at half size, in one pass.
    const halveWeighted = (weights) => {
        const total = new Float32Array(halfCount);
        const sums = [0, 1, 2].map(() => new Float32Array(halfCount));
        const [red, green, blue] = closed;
        const [sumRed, sumGreen, sumBlue] = sums;
        for (let y = 0; y < height; y += 1) {
            const row = y * width;
            const halfRow = (y >> 1) * halfWidth;
            for (let x = 0; x < width; x += 1) {
                const i = row + x;
                const weight = weights[i];
                if (weight === 0) continue;
                const cell = halfRow + (x >> 1);
                total[cell] += weight;
                sumRed[cell] += weight * red[i];
                sumGreen[cell] += weight * green[i];
                sumBlue[cell] += weight * blue[i];
            }
        }
        return { total, sums };
    };
    // Bilinear lookups back to full size: per column and per row, the two half-size cells and the
    // share of the second.
    const lookup = (length, halfLength) => {
        const first = new Int32Array(length);
        const second = new Int32Array(length);
        const share = new Float32Array(length);
        for (let i = 0; i < length; i += 1) {
            const at = Math.max(0, i / 2 - 0.25);
            first[i] = Math.min(halfLength - 1, Math.floor(at));
            second[i] = Math.min(halfLength - 1, first[i] + 1);
            share[i] = at - first[i];
        }
        return { first, second, share };
    };
    const columns = lookup(width, halfWidth);
    const rows = lookup(height, halfHeight);
    // A half-size value at a full-size pixel: bilinear between the four cells (the lookup's cells
    // and shares are worked out once per pixel and used for all four arrays).
    const bilinear = (half, top, bottom, left, right, across, down) => {
        const upper = half[top + left] + (half[top + right] - half[top + left]) * across;
        const lower = half[bottom + left] + (half[bottom + right] - half[bottom + left]) * across;
        return upper + (lower - upper) * down;
    };

    const radius = Math.max(1, Math.round(unit * 0.009));
    const spread = 2 * LIGHT_LEVEL_STEP * LIGHT_LEVEL_STEP;
    const light = [0, 1, 2].map(() => new Float32Array(count));
    const [lightRed, lightGreen, lightBlue] = light;
    const weights = new Float32Array(count);
    for (let at = LIGHT_LEVEL_MIN; at <= LIGHT_LEVEL_MAX + 1e-6; at += LIGHT_LEVEL_STEP) {
        let used = false;
        for (let i = 0; i < count; i += 1) {
            const distance = shareOf[i] - at;
            weights[i] = solid[i] ? Math.exp(-(distance * distance) / spread) : 0;
            if (solid[i] && Math.abs(distance) < LIGHT_LEVEL_STEP) used = true;
        }
        if (!used) continue;
        const halved = halveWeighted(weights);
        const total = blur(halved.total, halfWidth, halfHeight, radius);
        const [sumRed, sumGreen, sumBlue] = halved.sums.map((sum) => blur(sum, halfWidth, halfHeight, radius));
        for (let y = 0; y < height; y += 1) {
            const top = rows.first[y] * halfWidth;
            const bottom = rows.second[y] * halfWidth;
            const down = rows.share[y];
            const row = y * width;
            for (let x = 0; x < width; x += 1) {
                const i = row + x;
                const share = 1 - Math.abs(shareOf[i] - at) / LIGHT_LEVEL_STEP;
                if (share <= 0 || !solid[i]) continue;
                const left = columns.first[x];
                const right = columns.second[x];
                const across = columns.share[x];
                const weight = Math.max(bilinear(total, top, bottom, left, right, across, down), 1e-6);
                lightRed[i] += share * (bilinear(sumRed, top, bottom, left, right, across, down) / weight);
                lightGreen[i] += share * (bilinear(sumGreen, top, bottom, left, right, across, down) / weight);
                lightBlue[i] += share * (bilinear(sumBlue, top, bottom, left, right, across, down) / weight);
            }
        }
    }

    // Each pixel brought from its light to the fabric's. The knit's contrast grows only with the
    // square root of the lift, so a deep shadow doesn't come out grainy. The floor keeps dark
    // fabric, whose ratios swing on tiny changes in light, from blowing up, and no pixel is lit
    // past the fabric's brightness unless it already was.
    const floor = 0.02;
    const lifted = [0, 0, 0];
    [].concat(canvases).forEach((canvas) => {
        const image = pixelsOf(canvas);
        const { data } = image;
        for (let i = 0; i < count; i += 1) {
            if (!solid[i]) continue;
            const offset = i * 4;
            for (let c = 0; c < 3; c += 1) {
                const own = light[c][i];
                const gain = Math.min(3, Math.max(0.8, (reference[c] + floor) / (own + floor)));
                lifted[c] = (own * gain + (data[offset + c] / 255 - own) * Math.sqrt(gain)) * 255;
            }
            const before = luminanceOf(data[offset], data[offset + 1], data[offset + 2]);
            const after = luminanceOf(lifted[0], lifted[1], lifted[2]);
            const limit = Math.max(before, referenceLuminance * 255);
            const fit = after > limit ? limit / after : 1;
            for (let c = 0; c < 3; c += 1) data[offset + c] = Math.min(255, Math.max(0, lifted[c] * fit));
        }
        canvas.getContext('2d').putImageData(image, 0, 0);
    });
}

/**
 * A cut-out's outline made fit to lie on other fabric. The pixels along it still carry some of the
 * photo's backdrop (antialiased edge pixels, and on some photos a ragged light halo baked in): a
 * fringe unseen on a light surface but plain on a dark garment. The outline is pulled in past it by
 * `reach` (taking stray specks with it) and softened again, and what's left of the band takes the
 * colour of the solid fabric just inside it.
 *
 * It's pulled in along its smoothed course: the alpha blurred over `reach`, then cut where a
 * straight edge blurred so is `reach` inside it, with a soft step of about two pixels. Taking the
 * least alpha around each pixel instead would widen every nick in the outline (a cut-out's outline
 * wavers by a pixel or two where the fabric is close to the backdrop's colour) to the whole width
 * looked over, leaving it torn. A nick narrow enough to close over is filled (from the fabric
 * beside it, as the band is): left clear, it would show as a pinhole in from the outline.
 */
function cleanEdge(canvas, reach = 3) {
    const { width, height } = canvas;
    const count = width * height;
    const image = pixelsOf(canvas);
    const { data } = image;
    const source = new Uint8ClampedArray(data);
    const alpha = new Float32Array(count);
    const open = new Float32Array(count);
    for (let i = 0; i < count; i += 1) {
        alpha[i] = source[i * 4 + 3] / 255;
        open[i] = source[i * 4 + 3] < 250 ? 1 : 0;
    }
    // blur() is two box passes: a triangle twice the box's width. A straight edge's level that far
    // inside it, then the cut: a third opaque a pixel short of `reach`, two thirds at it.
    const box = reach * 2 + 1;
    const levelAt = (inside) => {
        let level = 0;
        for (let k = 1 - box; k < box; k += 1) if (inside + k >= 0) level += box - Math.abs(k);
        return level / (box * box);
    };
    const step = levelAt(reach) - levelAt(reach - 1);
    const low = levelAt(reach - 1) - step;
    const smoothed = blur(alpha, width, height, reach);
    for (let i = 0; i < count; i += 1) data[i * 4 + 3] = Math.round(clamp((smoothed[i] - low) / (step * 3), 0, 1) * 255);
    const near = rankFilter(open, width, height, reach, true);

    const span = reach * 2;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const i = y * width + x;
            if (!near[i] || !data[i * 4 + 3]) continue;
            let r = 0;
            let g = 0;
            let b = 0;
            let inside = 0;
            for (let ny = Math.max(0, y - span); ny <= Math.min(height - 1, y + span); ny += 1) {
                for (let nx = Math.max(0, x - span); nx <= Math.min(width - 1, x + span); nx += 1) {
                    const n = ny * width + nx;
                    if (near[n]) continue;
                    r += source[n * 4];
                    g += source[n * 4 + 1];
                    b += source[n * 4 + 2];
                    inside += 1;
                }
            }
            if (!inside) {
                data[i * 4 + 3] = 0;
                continue;
            }
            data[i * 4] = r / inside;
            data[i * 4 + 1] = g / inside;
            data[i * 4 + 2] = b / inside;
        }
    }
    canvas.getContext('2d').putImageData(image, 0, 0);
}

/** A garment's typical colour, [r, g, b]: each channel's median over its solid pixels (`data`). */
function fabricColour(data) {
    const histograms = [0, 1, 2].map(() => new Uint32Array(256));
    let solidCount = 0;
    for (let i = 0; i < data.length; i += 4) {
        if (data[i + 3] < 250) continue;
        for (let c = 0; c < 3; c += 1) histograms[c][data[i + c]] += 1;
        solidCount += 1;
    }
    return histograms.map((histogram) => {
        let value = 0;
        for (let seen = 0; value < 255 && seen + histogram[value] < solidCount / 2; value += 1) seen += histogram[value];
        return value;
    });
}

/**
 * The garment's weave on its typical colour: `fabric` with its light and shade left out (a sheen
 * on the shoulders, wrinkles, any print), only the fine texture of the knit kept. Opaque: where
 * there's no fabric it's the plain typical colour.
 */
function weaveOf(fabric) {
    const { width, height } = fabric;
    const count = width * height;
    const image = pixelsOf(fabric);
    const { data } = image;
    const typical = fabricColour(data);

    // The local light (alpha-weighted, so the outline doesn't darken it), taken out of each pixel.
    const radius = Math.max(2, Math.round(width * 0.012));
    const weight = new Float32Array(count);
    for (let i = 0; i < count; i += 1) weight[i] = data[i * 4 + 3] / 255;
    const total = blur(weight, width, height, radius);
    const local = [0, 1, 2].map((c) => {
        const channel = new Float32Array(count);
        for (let i = 0; i < count; i += 1) channel[i] = data[i * 4 + c] * weight[i];
        return blur(channel, width, height, radius);
    });
    for (let i = 0; i < count; i += 1) {
        const own = weight[i];
        const share = Math.max(total[i], 1e-3);
        for (let c = 0; c < 3; c += 1) {
            const texture = own ? data[i * 4 + c] - local[c][i] / share : 0;
            data[i * 4 + c] = typical[c] + texture * own;
        }
        data[i * 4 + 3] = 255;
    }
    const weave = createCanvas(width, height);
    weave.getContext('2d').putImageData(image, 0, 0);
    return weave;
}

/**
 * The folded garment made whole, filled with its weave (`weave`, see weaveOf()). The shoulders
 * are folded square, the way a garment's sleeves turned back leave them: the corners above the
 * sloping shoulders are filled up to a straight edge level with the shoulders beside the collar,
 * which rises above it. Any gap at the sides (a hem narrower than the fold) is filled too.
 */
function fillFold(canvas, weave) {
    const { width, height } = canvas;
    const { data } = pixelsOf(canvas);
    const topOf = (x) => {
        for (let y = 0; y < height; y += 1) if (data[(y * width + x) * 4 + 3] >= 128) return y;
        return height;
    };
    const line = Math.min(height * 0.25, (topOf(Math.round(width * 0.2)) + topOf(Math.round(width * 0.8))) / 2);
    const depth = Math.min(height * 0.3, Math.max(topOf(0), topOf(width - 1)) - line);

    const context = canvas.getContext('2d');
    context.save();
    context.globalCompositeOperation = 'destination-over';
    context.beginPath();
    context.roundRect(0, line, width, height - line, [width * 0.04, width * 0.04, 0, 0]);
    context.clip();
    // The corners take the weave from well below the shoulders (past the outline's soft edge),
    // then whatever is still open takes the weave in place.
    if (depth >= 1) context.drawImage(weave, 0, -Math.ceil(depth * 2));
    context.drawImage(weave, 0, 0);
    context.restore();
}

/**
 * The folded outline on a cropped garment: straight sides and a folded bottom edge with softly
 * rounded corners (the top is left as fillFold() made it), the folded edges shaded.
 */
function shapeFold(canvas) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d');
    const corner = width * 0.04;
    context.globalCompositeOperation = 'destination-in';
    context.beginPath();
    context.moveTo(0, 0);
    context.lineTo(width, 0);
    context.lineTo(width, height - corner);
    context.quadraticCurveTo(width, height, width - corner, height);
    context.lineTo(corner, height);
    context.quadraticCurveTo(0, height, 0, height - corner);
    context.closePath();
    context.fill();

    // The folds, on the fabric only: a narrow, even shade along the folded bottom and sides, just
    // enough to read as folded edges.
    context.globalCompositeOperation = 'source-atop';
    const edge = width * 0.03;
    const bottom = context.createLinearGradient(0, height - edge, 0, height);
    bottom.addColorStop(0, 'rgba(0,0,0,0)');
    bottom.addColorStop(1, 'rgba(0,0,0,0.12)');
    context.fillStyle = bottom;
    context.fillRect(0, height - edge, width, edge);
    [[0, 1], [width, -1]].forEach(([x, direction]) => {
        const shade = context.createLinearGradient(x, 0, x + direction * edge, 0);
        shade.addColorStop(0, 'rgba(0,0,0,0.08)');
        shade.addColorStop(1, 'rgba(0,0,0,0)');
        context.fillStyle = shade;
        context.fillRect(Math.min(x, x + direction * edge), 0, edge, height);
    });
    context.globalCompositeOperation = 'source-over';
}

/**
 * The garment folded the way a shop folds it, seen from above: sleeves turned back, sides
 * straight, the bottom folded under, the collar and chest (with the print) on top, evenly lit.
 * Returns it as `top` and, shaped alike, the same garment unprinted as `under` (the one beneath it
 * in the stack). `inkBottom` (in the cut-out's rows) keeps a low print above the fold.
 */
function foldGarment(side, inkBottom = 0) {
    const { cut } = side;
    const metrics = garmentMetrics(cut);
    const width = Math.round(metrics.torsoWidth * 0.92);
    const printRoom = inkBottom ? inkBottom - metrics.top + width * 0.1 : 0;
    const height = Math.round(Math.min(metrics.bottom - metrics.top + 1, Math.min(width * 1.45, Math.max(width * 1.2, printRoom))));
    const sourceX = Math.round(metrics.collarX - width / 2);
    const sourceY = metrics.top;
    const crop = (source) => {
        const cropped = createCanvas(width, height);
        cropped.getContext('2d', { willReadFrequently: true }).drawImage(source, -sourceX, -sourceY);
        return cropped;
    };

    // The cut-outs line up pixel for pixel, so the unprinted one shows where the light falls (and
    // is itself the garment beneath). Flat snapshots (older saves) have the print baked in and no
    // unprinted cut-out: their light can't be told from the ink, so they keep the photo's, and the
    // garment beneath is the printed one too (its chest is hidden under the top one).
    const top = crop(cut);
    const under = crop(side.plainCut || cut);
    if (side.plainCut) evenLight([top, under], under, width);
    cleanEdge(top);
    cleanEdge(under);
    const weave = weaveOf(under);
    [top, under].forEach((garment) => {
        fillFold(garment, weave);
        shapeFold(garment);
    });

    // The garment beneath sits a little lower, in the top one's shade.
    const context = under.getContext('2d');
    context.globalCompositeOperation = 'source-atop';
    context.fillStyle = 'rgba(0,0,0,0.035)';
    context.fillRect(0, 0, width, height);

    return { top, under };
}

/**
 * The folded stack's pose, like a shop's folded-garment shot: the printed garment turned well off
 * square, lying on a plain one turned a little, the pair centred (in the scene's share).
 */
const FOLDED_POSE = {
    top: { angle: 28, x: 0.5, y: 0.49 },
    under: { angle: 8, x: 0.528, y: 0.495 },
};

const foldedCache = new WeakMap();

function foldedScene(side, background) {
    const size = SCENE_SIZE;
    const canvas = createCanvas(size, size);
    const context = canvas.getContext('2d');
    paintBackdrop(context, size, size, background, paintStudioWhite);

    // The fold doesn't depend on the background: kept for when only that changes.
    let folded = foldedCache.get(side.cut);
    if (!folded) {
        folded = foldGarment(side, side.ink ? side.ink.y + side.ink.height - side.cutBox.y : 0);
        foldedCache.set(side.cut, folded);
    }
    const scale = Math.min((size * 0.52) / folded.top.width, (size * 0.66) / folded.top.height);
    const place = (garment, pose) => ({
        cx: size * pose.x,
        cy: size * pose.y,
        width: garment.width * scale,
        height: garment.height * scale,
        angle: pose.angle,
    });
    const under = place(folded.under, FOLDED_POSE.under);
    const top = place(folded.top, FOLDED_POSE.top);

    // Broad light from above: soft, wide shadows all round, and a tight one where each garment
    // touches down (the top one onto the one beneath, which it shades on every side).
    drawPlaced(context, folded.under, {
        ...under,
        shadows: [
            { color: 'rgba(0,0,0,0.11)', blur: size * 0.05, x: 0, y: size * 0.014 },
            { color: 'rgba(0,0,0,0.09)', blur: size * 0.012, x: 0, y: size * 0.004 },
            { color: 'rgba(0,0,0,0.12)', blur: size * 0.003, x: 0, y: size * 0.001 },
        ],
    });
    drawPlaced(context, folded.top, {
        ...top,
        shadows: [
            { color: 'rgba(0,0,0,0.1)', blur: size * 0.024, x: 0, y: size * 0.008 },
            { color: 'rgba(0,0,0,0.16)', blur: size * 0.01, x: 0, y: 0 },
            { color: 'rgba(0,0,0,0.16)', blur: size * 0.003, x: 0, y: size * 0.001 },
        ],
    });

    // The light across the stack: a soft sheen at the top right, falling off to a soft shade at the
    // bottom left (one gradient, its colour switched where it's clear, so the middle stays clean).
    const light = createCanvas(size, size);
    const lightContext = light.getContext('2d');
    drawPlaced(lightContext, folded.under, under);
    drawPlaced(lightContext, folded.top, top);
    lightContext.globalCompositeOperation = 'source-in';
    const gradient = lightContext.createLinearGradient(size * 0.85, size * 0.1, size * 0.15, size * 0.9);
    gradient.addColorStop(0, 'rgba(255,255,255,0.1)');
    gradient.addColorStop(0.45, 'rgba(255,255,255,0)');
    gradient.addColorStop(0.45, 'rgba(0,0,0,0)');
    gradient.addColorStop(1, 'rgba(0,0,0,0.08)');
    lightContext.fillStyle = gradient;
    lightContext.fillRect(0, 0, size, size);
    context.drawImage(light, 0, 0);

    return canvas;
}

/**
 * The hanging view: the garment's sway on its hook (degrees), where the top of its collar hangs
 * (`collarY`), how much of the scene it takes (`height`), its hook (the curl's radius and the
 * wire's thickness), and its shadows on the wall (all lengths shares of the scene).
 */
const HANGING = {
    sway: -1.2,
    collarY: 0.25,
    height: 0.66,
    hook: { radius: 0.018, thickness: 0.0045 },
    shadows: [{ alpha: 0.17, blur: 0.045, x: 0.014, y: 0.024 }, { alpha: 0.12, blur: 0.008, x: 0.002, y: 0.004 }],
};

/**
 * The collar of a garment seen from the front, in `cut`'s pixels. Its outline is highest at the
 * collar's outer corners, with the back of the neck dipping between them (on some photos the top
 * runs flat), and drops into the shoulders beyond. Returns the collar's outer half-width and the
 * row of the back of the neck at the middle.
 */
function collarOf(cut, metrics) {
    const torso = metrics.torsoWidth;
    const span = Math.round(torso * 0.36);
    const left = Math.max(0, Math.round(metrics.collarX) - span);
    const width = Math.min(cut.width - left, span * 2 + 1);
    const rows = Math.max(1, Math.min(cut.height - metrics.top, Math.round(torso * 0.2)));
    const { data } = cut.getContext('2d', { willReadFrequently: true }).getImageData(left, metrics.top, width, rows);
    // How far below the garment's top the outline is in column `x`.
    const dropAt = (x) => {
        const column = Math.round(x) - left;
        if (column < 0 || column >= width) return rows;
        for (let y = 0; y < rows; y += 1) if (data[(y * width + column) * 4 + 3] >= 128) return y;
        return rows;
    };

    // Each side: out to the collar's highest point, then on until the outline falls away.
    const step = Math.max(1, Math.round(torso * 0.005));
    const halves = [-1, 1].map((side) => {
        let peak = rows;
        let peakAt = 0;
        for (let u = 0; u <= span; u += step) {
            const drop = dropAt(metrics.collarX + side * u);
            if (drop < peak) {
                peak = drop;
                peakAt = u;
            }
        }
        let u = peakAt;
        while (u < span && dropAt(metrics.collarX + side * u) <= peak + torso * 0.02) u += step;
        return u;
    });
    return {
        halfWidth: (halves[0] + halves[1]) / 2,
        neckRow: metrics.top + dropAt(metrics.collarX),
    };
}

/**
 * Holes in the garment's neck opening filled with its shaded inside, in place: a cut-out can take
 * the shadowed inside of a light garment for backdrop, and the hanger must show in front of the
 * garment there, not the wall. Only holes are filled (fabric above and below them in the same
 * column), never the gap above the back of the neck. `opening` is a half-ellipse hanging from the
 * garment's top, in `canvas`'s pixels.
 */
function fillNeckOpening(canvas, metrics, opening, colour) {
    const { collarX, top } = metrics;
    const left = Math.max(0, Math.floor(collarX - opening.halfWidth));
    const right = Math.min(canvas.width - 1, Math.ceil(collarX + opening.halfWidth));
    const width = right - left + 1;
    const height = Math.max(1, Math.min(canvas.height - top, Math.ceil(opening.depth) + 1));
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const image = context.getImageData(left, top, width, height);
    const { data } = image;
    for (let x = 0; x < width; x += 1) {
        const u = (left + x - collarX) / opening.halfWidth;
        if (Math.abs(u) >= 1) continue;
        const bottom = Math.min(height - 1, Math.floor(opening.depth * Math.sqrt(1 - u * u)));
        let first = -1;
        let last = -1;
        for (let y = 0; y <= bottom; y += 1) {
            if (data[(y * width + x) * 4 + 3] < 128) continue;
            if (first < 0) first = y;
            last = y;
        }
        for (let y = Math.max(first, 0); y < last; y += 1) {
            const i = (y * width + x) * 4;
            const alpha = data[i + 3] / 255;
            if (alpha >= 1) continue;
            for (let c = 0; c < 3; c += 1) data[i + c] = data[i + c] * alpha + colour[c] * (1 - alpha);
            data[i + 3] = 255;
        }
    }
    context.putImageData(image, left, top);
}

/** Per column of `canvas`, the row its outline starts at (its height where there's no fabric). */
function outlineTops(canvas, left, right) {
    const width = right - left + 1;
    const { data } = canvas.getContext('2d', { willReadFrequently: true }).getImageData(left, 0, width, canvas.height);
    const tops = new Float32Array(width).fill(canvas.height);
    for (let x = 0; x < width; x += 1) {
        for (let y = 0; y < canvas.height; y += 1) {
            if (data[(y * width + x) * 4 + 3] >= 128) {
                tops[x] = y;
                break;
            }
        }
    }
    return tops;
}

/**
 * Sets pixel (x, row) of `data` to `source`'s pixel at (x, from), a fractional row (both images
 * `width` wide and `rows` tall; rows above the top are clear): its two nearest rows mixed by
 * coverage, so a soft edge stays soft without a dark rim.
 */
function copyFromRow(data, source, width, rows, x, row, from) {
    const above = Math.floor(from);
    const share = from - above;
    const a = above >= 0 && above < rows ? (above * width + x) * 4 : -1;
    const b = above + 1 >= 0 && above + 1 < rows ? ((above + 1) * width + x) * 4 : -1;
    const weightA = a >= 0 ? source[a + 3] * (1 - share) : 0;
    const weightB = b >= 0 ? source[b + 3] * share : 0;
    const alpha = weightA + weightB;
    const at = (row * width + x) * 4;
    for (let c = 0; c < 3; c += 1) {
        data[at + c] = alpha > 0 ? ((a >= 0 ? source[a + c] * weightA : 0) + (b >= 0 ? source[b + c] * weightB : 0)) / alpha : 0;
    }
    data[at + 3] = alpha;
}

/**
 * The back of the collar lifted onto the hanger, the way a hanger takes a garment's weight: in
 * each of `columns` where the garment's top (`tops`, from column `left`) is below the hanger's
 * underside (`underAt(column)`, a row), the top of the garment is stretched up to it, easing out
 * over `reach` rows below (the front of the collar, further down, stays put). Returns a copy with
 * `pad` rows of room added at the top.
 */
function liftCollar(canvas, { tops, left, columns, underAt, reach, pad }) {
    const { width } = canvas;
    const rows = canvas.height + pad;
    const lifted = createCanvas(width, rows);
    const context = lifted.getContext('2d', { willReadFrequently: true });
    context.drawImage(canvas, 0, pad);
    const image = context.getImageData(0, 0, width, rows);
    const { data } = image;
    const source = new Uint8ClampedArray(data);

    for (let x = Math.max(0, columns[0]); x <= Math.min(width - 1, columns[1]); x += 1) {
        const top = tops[x - left] + pad;
        const target = underAt(x) + pad;
        if (!(target < top - 0.5)) continue;
        const anchor = Math.min(rows - 1, top + reach);
        const ratio = (anchor - top) / (anchor - target);
        for (let row = Math.max(0, Math.floor(target)); row <= anchor; row += 1) {
            copyFromRow(data, source, width, rows, x, row, Math.max(0, top + (row - target) * ratio));
        }
    }
    context.putImageData(image, 0, 0);
    return lifted;
}

/**
 * The shoulders and sleeves let down, in place, the way a hanging garment's fall along the
 * hanger's arms. Outside the collar (`half` either side of `collarX`) the shoulders move down by
 * `slope` per pixel out from the collar's edge; beyond the body (`body`, its half-width) the
 * sleeves hang: drawn in towards the body (`inwards`: how much narrower they become) and down by
 * `sleeves` per pixel more. Fully so down to row `from`, easing off to nothing by row `to`, so the
 * body below hangs as it was. One smooth warp: no seams cut through the fabric.
 */
function dropShoulders(canvas, { collarX, half, body, slope, sleeves, inwards, from, to }) {
    const { width, height } = canvas;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    const image = context.getImageData(0, 0, width, height);
    const { data } = image;
    const source = new Uint8ClampedArray(data);
    const held = new Float32Array(height);
    for (let y = 0; y < height; y += 1) held[y] = 1 - smoothstep(from, to, y);

    // Each pixel takes the source at a fractional point: its four neighbours mixed by coverage
    // (bilinear, weighted by alpha so a soft edge stays soft without a dark rim; neighbours off the
    // image count as clear). Written out in one loop: this runs on most of the garment's pixels.
    for (let y = 0; y < height; y += 1) {
        const hold = held[y];
        if (hold <= 0) continue;
        const grow = 1 + inwards * hold;
        for (let x = 0; x < width; x += 1) {
            const offset = x - collarX;
            const out = Math.abs(offset);
            if (out <= half) continue;
            const reach = out > body ? body + (out - body) * grow : out;
            const drop = (Math.max(0, Math.min(reach, body) - half) * slope + Math.max(0, reach - body) * sleeves) * hold;
            const sx = collarX + Math.sign(offset) * reach;
            const sy = y - drop;
            const left = Math.floor(sx);
            const top = Math.floor(sy);
            const across = sx - left;
            const down = sy - top;
            let r = 0;
            let g = 0;
            let b = 0;
            let alpha = 0;
            for (let k = 0; k < 4; k += 1) {
                const px = left + (k & 1);
                const py = top + (k >> 1);
                if (px < 0 || px >= width || py < 0 || py >= height) continue;
                const at = (py * width + px) * 4;
                const weight = (k & 1 ? across : 1 - across) * (k >> 1 ? down : 1 - down) * source[at + 3];
                if (weight === 0) continue;
                r += source[at] * weight;
                g += source[at + 1] * weight;
                b += source[at + 2] * weight;
                alpha += weight;
            }
            const at = (y * width + x) * 4;
            if (alpha > 0) {
                data[at] = r / alpha;
                data[at + 1] = g / alpha;
                data[at + 2] = b / alpha;
            } else {
                data[at] = 0;
                data[at + 1] = 0;
                data[at + 2] = 0;
            }
            data[at + 3] = alpha;
        }
    }
    context.putImageData(image, 0, 0);
}

/**
 * Whether the garment's top is a hood standing up above its shoulders (a hoodie photographed with
 * its hood up): highest in the middle, with no neck opening dipping there (a T-shirt's or a tank
 * top's), and well above the shoulders either side (a T-shirt's or a polo's collar stands only a
 * little above them). `outlineAt(column)` is the outline's row there.
 */
function isHooded(outlineAt, { collarX, top, torsoWidth: torso }) {
    const below = (offset) => (outlineAt(collarX - offset) + outlineAt(collarX + offset)) / 2 - top;
    return below(0) <= torso * 0.02 && below(torso * 0.45) >= torso * 0.24;
}

/**
 * A standing hood seen from the front, in shares of the torso's width down from the top of the hood
 * and out from its middle: the band of lining across its top is `band` deep, and its front edges,
 * folded over its opening, are `edge` either side of the middle there, coming in to `edgeLow` at
 * `low` (measured on the store's ghost-mannequin hoodie photos).
 */
const HOOD = { band: 0.095, edge: 0.21, low: 0.26, edgeLow: 0.165 };

/**
 * The hanger inside a hood, on a scene-sized layer: just under the band of lining across the top of
 * the hood, in front of its back, shown only in its opening (its arms go in under the hood's front
 * edges, shaded there, on into the shoulders) and nowhere off the garment. `x` and `top` are the
 * hanger's middle and top in the scene, `toScene(offset, depth)` places a point given in shares of
 * the torso's width (see HOOD), and `placed` is where the garment is drawn.
 */
function hangerInHood(size, { x, top, torso, toScene, garment, placed }) {
    const layer = createCanvas(size, size);
    const context = layer.getContext('2d');

    // The front edges, run on below `low` as far as the hanger could reach.
    const end = HOOD.low + 0.12;
    const edgeEnd = HOOD.edgeLow + ((HOOD.edgeLow - HOOD.edge) * (end - HOOD.low)) / (HOOD.low - HOOD.band);
    const edges = [-1, 1].map((side) => [toScene(side * HOOD.edge, 0), toScene(side * HOOD.edge, HOOD.band), toScene(side * edgeEnd, end)]);

    context.save();
    context.beginPath();
    context.moveTo(...edges[0][0]);
    context.lineTo(...edges[0][1]);
    context.lineTo(...edges[0][2]);
    context.lineTo(...edges[1][2]);
    context.lineTo(...edges[1][1]);
    context.lineTo(...edges[1][0]);
    context.closePath();
    context.clip();
    drawShapedHanger(context, size, {
        x,
        top,
        flat: torso * 0.035,
        // Slim enough to clear the neck label below it.
        depth: torso * 0.048,
        slope: Math.tan(toRadians(27)),
        reach: torso * 0.45,
    });
    context.restore();

    // A little darker inside the hood, more so where the arms go in under its edges (strokes of
    // growing width, so the shade deepens smoothly towards each edge).
    context.globalCompositeOperation = 'source-atop';
    context.fillStyle = 'rgba(40, 25, 10, 0.06)';
    context.fillRect(0, 0, size, size);
    context.strokeStyle = 'rgba(0, 0, 0, 0.035)';
    edges.forEach(([, from, to]) => {
        context.beginPath();
        context.moveTo(...from);
        context.lineTo(...to);
        for (let step = 1; step <= 12; step += 1) {
            context.lineWidth = size * 0.0024 * step;
            context.stroke();
        }
    });

    context.globalCompositeOperation = 'destination-in';
    context.drawImage(garment, placed.cx - placed.width / 2, placed.cy - placed.height / 2, placed.width, placed.height);
    return layer;
}

const hangingGarments = new WeakMap();

/** How far a shaped hanger's arms reach out from its middle, in collar half-widths. */
const HANGER_REACH = 1.8;

/**
 * The garment made ready to hang on a shaped hanger: holes in its neck opening filled, its outline
 * cleaned for lying against the hanger (see cleanEdge()), the hanger sized to its collar, and the
 * back of its collar lifted onto the hanger.
 *
 * The hanger (in the garment's pixels) spans the collar: its arms' top edges meet the collar's outer
 * corners, sloping down at up to 38° (less where that would lift the back of the collar more than
 * a hanger does), and run on into the shoulders.
 *
 * A hooded garment hangs as it is (`hooded`): its hanger is inside it, in the hood (see
 * hangerInHood()).
 */
function hangingGarmentOf(cut) {
    let garment = hangingGarments.get(cut);
    if (garment) return garment;

    const metrics = garmentMetrics(cut);
    const { collarX, torsoWidth: torso } = metrics;
    const collar = collarOf(cut, metrics);
    const filled = createCanvas(cut.width, cut.height);
    filled.getContext('2d', { willReadFrequently: true }).drawImage(cut, 0, 0);
    const fabric = fabricColour(pixelsOf(filled).data);
    const opening = { halfWidth: collar.halfWidth * 0.76, depth: collar.halfWidth * 0.72 };
    fillNeckOpening(filled, metrics, opening, fabric.map((value) => value * 0.88));
    cleanEdge(filled);

    const left = Math.max(0, Math.round(collarX - torso * 0.5));
    const right = Math.min(cut.width - 1, Math.round(collarX + torso * 0.5));
    const tops = outlineTops(filled, left, right);
    const outlineAt = (column) => tops[clamp(Math.round(column), left, right) - left];
    if (isHooded(outlineAt, metrics)) {
        garment = { canvas: filled, pad: 0, metrics, hooded: true };
        hangingGarments.set(cut, garment);
        return garment;
    }

    const half = collar.halfWidth;
    const corner = (outlineAt(collarX - half) + outlineAt(collarX + half)) / 2;
    const flat = torso * 0.035;
    const depth = torso * 0.06;
    const slope = clamp(
        (corner + depth - collar.neckRow + torso * 0.1) / Math.max(half - flat, 1),
        Math.tan(toRadians(20)),
        Math.tan(toRadians(38)),
    );
    const hanger = { half, corner, flat, depth, slope, top: corner - (half - flat) * slope };

    const pad = Math.max(0, Math.ceil(-(hanger.top + depth))) + 2;
    const canvas = liftCollar(filled, {
        tops,
        left,
        columns: [Math.ceil(collarX - half), Math.floor(collarX + half)],
        underAt: (column) => hanger.top + depth + Math.abs(column - collarX) * slope,
        reach: torso * 0.12,
        pad,
    });

    // The shoulders let down to fall along the hanger's arms (a touch above them, so the arms stay
    // inside), and the sleeves further, hanging down beside the body, which hangs straight from
    // below them. A garment without sloping shoulders (a tank top's straps drop straight into
    // the armholes) stays as it is.
    const out = torso * 0.15;
    const shoulder = ((outlineAt(collarX - half - out) + outlineAt(collarX + half + out)) / 2 - corner) / out;
    const drop = clamp(slope - 0.04 - shoulder, 0, 0.6);
    const length = metrics.bottom - metrics.top;
    if (drop > 0) {
        dropShoulders(canvas, {
            collarX,
            half,
            body: torso * 0.5,
            slope: drop,
            sleeves: 0.45,
            inwards: 0.5,
            from: pad + metrics.top + length * 0.5,
            to: pad + metrics.top + length * 0.9,
        });
    }

    // The shoulders resting on the arms: where a shoulder lies a little below an arm's top edge (a
    // polo's shoulders step down from its collar points), its top is lifted onto the arm, a touch
    // above it, so the arm stays under the fabric instead of showing over the shoulder. A real
    // drop, like a tank top's armhole, is left as it is: the arm's end shows there.
    const reach = half * HANGER_REACH;
    const armTop = (column) => pad + hanger.top + (Math.abs(column - collarX) - flat) * slope;
    const shoulderTops = outlineTops(canvas, left, right);
    const onArms = liftCollar(canvas, {
        tops: shoulderTops,
        left,
        columns: [Math.max(left, Math.ceil(collarX - reach)), Math.min(right, Math.floor(collarX + reach))],
        underAt: (column) => {
            if (Math.abs(column - collarX) <= half) return Infinity; // the collar: lifted above
            const target = armTop(column) - torso * 0.01;
            const gap = shoulderTops[column - left] - target;
            return gap > 0 && gap <= torso * 0.06 ? target : Infinity;
        },
        reach: torso * 0.12,
        pad: 0,
    });
    canvas.getContext('2d').clearRect(0, 0, canvas.width, canvas.height);
    canvas.getContext('2d').drawImage(onArms, 0, 0);

    // The outline the hanger shows above, without narrow notches (a cut-out can open a crease
    // near the collar): only a real drop, like a tank top's armhole, lets the arms' ends show.
    const lifted = outlineTops(canvas, left, right);
    const notch = Math.max(1, Math.round(torso * 0.015));
    const over = (values, pick) => values.map((_, x) => {
        let best = values[x];
        for (let k = Math.max(0, x - notch); k <= Math.min(values.length - 1, x + notch); k += 1) best = pick(best, values[k]);
        return best;
    });
    const bridged = over(over(lifted, Math.min), Math.max);

    garment = { canvas, pad, metrics, hanger, outline: { left, right, tops: bridged } };
    hangingGarments.set(cut, garment);
    return garment;
}

/**
 * The garment on a shaped wooden hanger, hooked over a clothes rail, the way a shop hangs it: the
 * hook goes up behind the rail, its curl sits on the rail's top and its tip comes down in front,
 * the hanger spans the collar in front of the back of it, which it lifts, and its arms go in under
 * the fabric at the collar's outer corners, into the shoulders. A hooded garment's hanger is inside
 * the hood, its hook coming up in front of the hood (see hangerInHood()).
 */
function hangOnShapedHanger(context, size, cut) {
    const style = HANGING;
    const { canvas: garment, pad, metrics, hanger, outline, hooded } = hangingGarmentOf(cut);
    const scale = Math.min((size * style.height) / (metrics.bottom - metrics.top + 1), (size * 0.8) / cut.width);
    const collarX = size / 2;
    const collarY = size * style.collarY;
    const sceneX = (column) => collarX + (column - metrics.collarX) * scale;
    const sceneY = (row) => collarY + (row - metrics.top) * scale;
    const torso = metrics.torsoWidth;
    const top = sceneY(hooded ? metrics.top + HOOD.band * torso : hanger.top);

    // Everything hanging from the hook sways a little about its curl, the inside of which rests on
    // the rail's top. The rail goes in front of the hook (drawn after it), then the side of the
    // curl the tip comes down again, over the rail.
    const radius = size * style.hook.radius;
    const pivot = { x: collarX - radius, y: top - size * 0.055 };
    const railY = pivot.y - radius + (size * style.hook.thickness) / 2 + size * RAIL_RADIUS;
    const hook = { x: collarX, from: top + size * 0.01, pivot, radius, thickness: style.hook.thickness };
    const sway = () => {
        context.translate(pivot.x, pivot.y);
        context.rotate(toRadians(style.sway));
        context.translate(-pivot.x, -pivot.y);
    };

    context.save();
    sway();
    // In a hood, the hook comes up in front of the garment instead of behind it.
    if (!hooded) drawHook(context, size, hook);

    const width = garment.width * scale;
    const height = garment.height * scale;
    const placed = { cx: collarX - metrics.collarX * scale + width / 2, cy: sceneY(-pad) + height / 2, width, height };
    drawPlaced(context, garment, {
        ...placed,
        shadows: style.shadows.map((shadow) => ({
            color: `rgba(0,0,0,${shadow.alpha})`,
            blur: size * shadow.blur,
            x: size * shadow.x,
            y: size * shadow.y,
        })),
    });

    if (hooded) {
        drawHook(context, size, hook);
        context.drawImage(hangerInHood(size, {
            x: collarX,
            top,
            torso: torso * scale,
            toScene: (offset, depth) => [collarX + offset * torso * scale, sceneY(metrics.top + depth * torso)],
            garment,
            placed,
        }), 0, 0);
    } else {
        // The hanger, shaded where its arms go in under the fabric at the collar's outer edge.
        const neck = { x: collarX, y: sceneY(hanger.corner), half: hanger.half * scale };
        const layer = createCanvas(size, size);
        const layerContext = layer.getContext('2d');
        drawShapedHanger(layerContext, size, {
            x: collarX,
            top,
            flat: hanger.flat * scale,
            depth: hanger.depth * scale,
            slope: hanger.slope,
            reach: neck.half * HANGER_REACH,
        });
        layerContext.globalCompositeOperation = 'source-atop';
        layerContext.strokeStyle = 'rgba(0,0,0,0.07)';
        layerContext.beginPath();
        layerContext.ellipse(neck.x, neck.y, neck.half, neck.half, 0, 0, Math.PI);
        [6, 4.5, 3, 1.5].forEach((lineWidth) => {
            layerContext.lineWidth = size * 0.004 * lineWidth;
            layerContext.stroke();
        });

        // Shown across the collar (out to its outer edge, curving in below its corners) and
        // anywhere above the garment; elsewhere it's inside the garment. (Both outlined the same
        // way round, so the clip is their union.)
        context.save();
        context.beginPath();
        context.moveTo(sceneX(outline.left), 0);
        outline.tops.forEach((row, x) => context.lineTo(sceneX(outline.left + x), sceneY(row - pad)));
        context.lineTo(sceneX(outline.right), 0);
        context.closePath();
        context.moveTo(neck.x - neck.half, 0);
        context.lineTo(neck.x - neck.half, neck.y);
        context.ellipse(neck.x, neck.y, neck.half, neck.half, 0, Math.PI, 0, true);
        context.lineTo(neck.x + neck.half, 0);
        context.closePath();
        context.clip();
        context.drawImage(layer, 0, 0);
        context.restore();
    }
    context.restore();

    drawRail(context, size, railY);
    context.save();
    context.beginPath();
    context.rect(0, railY - size * RAIL_RADIUS, size, size * RAIL_RADIUS * 2);
    context.clip();
    sway();
    drawHook(context, size, { ...hook, front: true });
    context.restore();
}

/** The garment on a hanger, hooked over a clothes rail. */
function hangingScene(side, background) {
    const size = SCENE_SIZE;
    const canvas = createCanvas(size, size);
    const context = canvas.getContext('2d');
    paintBackdrop(context, size, size, background, paintStudioWall);
    hangOnShapedHanger(context, size, side.cut);
    return canvas;
}

function flatLayScene(side, background) {
    const size = SCENE_SIZE;
    const canvas = createCanvas(size, size);
    const context = canvas.getContext('2d');
    paintBackdrop(context, size, size, background, paintWood);

    const { cut } = side;
    const scale = Math.min((size * 0.8) / cut.height, (size * 0.84) / cut.width);
    drawPlaced(context, cut, {
        cx: size / 2,
        cy: size / 2,
        width: cut.width * scale,
        height: cut.height * scale,
        angle: -3,
        shadows: [
            { color: 'rgba(0,0,0,0.16)', blur: size * 0.035, x: size * 0.008, y: size * 0.016 },
            { color: 'rgba(0,0,0,0.22)', blur: size * 0.005, x: 0, y: size * 0.003 },
        ],
    });
    return canvas;
}

/**
 * Draws one scene.
 *
 * @param {string} sceneId  One of SCENES' ids (not a special one).
 * @param {object} kit  mockupStudio.buildKit() result.
 * @param {{key: string, type: 'color'|'image', value?: string, image?: HTMLImageElement}|null} background
 *     The mockup background; null keeps each scene's own.
 * @returns {HTMLCanvasElement}
 */
export function renderScene(sceneId, kit, background) {
    const scene = SCENES.find((item) => item.id === sceneId);
    const side = kit[scene.side];

    switch (sceneId) {
        case 'front':
        case 'back':
            return photoScene(side, background);
        case 'front-collar':
        case 'back-collar':
            return collarScene(side, background);
        case 'front-print':
        case 'back-print':
            return printScene(side, background);
        case 'folded':
            return foldedScene(side, background);
        case 'flat-lay':
            return flatLayScene(side, background);
        default:
            return hangingScene(side, background);
    }
}

/** A finished scene as an image URL (JPEG: the scenes are opaque photos). */
export function sceneToObjectUrl(canvas) {
    return new Promise((resolve, reject) => {
        canvas.toBlob((blob) => {
            if (blob) resolve(URL.createObjectURL(blob));
            else reject(new Error('Unable to export the mockup.'));
        }, 'image/jpeg', 0.92);
    });
}

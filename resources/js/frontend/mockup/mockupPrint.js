/**
 * Prints the customer's design onto garment photos for the mockup preview, entirely in the
 * browser: the design takes on the fabric's folds, shadows and knit texture, and bends slightly
 * with the folds, so it reads as printed rather than pasted on.
 *
 * Also holds the image helpers shared with the on-model mockups (modelMockup.js).
 */

// How far a margin pixel may drift from the corner colour and still count as canvas margin.
const MARGIN_TOLERANCE = 12;
// The personalizer editor's backdrop colour: the garment layer is flattened onto it to read folds
// and shadows, as it was shown while designing.
export const EDITOR_BACKDROP = '#f6f3ee';

// A photo with at least this many (nearly) transparent pixels is already cut out: its alpha is
// the product's exact outline.
const MIN_TRANSPARENT_PIXELS = 32;
const MIN_TRANSPARENT_SHARE = 0.002;
// A plain backdrop: at least this share of the photo's border is (close to) one colour.
const BACKDROP_MIN_BORDER_SHARE = 0.5;
const BACKDROP_MAX_DIFFERENCE = 40;
// A soft shadow cast on the backdrop (see peelSoftShadow()): at most this far from the plain
// backdrop (a share of the photo's longer side), still getting darker within this distance (the
// same share), no darker than this share of the backdrop's brightness, at most this many levels off
// the backdrop's colour darkened, and getting at most this many levels darker from one pixel to the
// next (an outline steps much further).
const SHADOW_MAX_REACH = 0.06;
const SHADOW_MAX_LEVEL_RUN = 0.008;
const SHADOW_MIN_LIGHT = 0.6;
const SHADOW_MAX_TINT = 6;
const SHADOW_MAX_STEP = 10;
// A stretch of "shadow" kept from going on by those limits, rather than by the product's outline,
// along over this share of its inner edge is the product's own shading instead.
const SHADOW_MAX_STOPPED_SHARE = 0.02;
// Less shadow than this share of the photo isn't a cast shadow.
const SHADOW_MIN_AREA = 0.002;
// The backdrop's own colour beside the product (see localBackdrop()): read from backdrop outside
// the product's outline closed over gaps up to twice this wide (the notches the removal can bite
// into it), averaged over about this radius, and only that far from such backdrop.
const LOCAL_BACKDROP_CLOSING = 8;
const LOCAL_BACKDROP_RADIUS = 5;

export function loadImage(src) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.decoding = 'async';

        // Pixels are read back from a canvas, so cross-origin images must be CORS-enabled.
        // Same-origin and data:/blob: URLs never need it.
        try {
            const url = new URL(src, window.location.href);
            if (/^https?:$/.test(url.protocol) && url.origin !== window.location.origin) {
                image.crossOrigin = 'anonymous';
            }
        } catch {
            // Unparseable src: let the browser try it as-is.
        }

        image.onload = () => resolve(image);
        image.onerror = () => reject(new Error(`Unable to load image: ${src}`));
        image.src = src;
    });
}

export function createCanvas(width, height) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    return canvas;
}

export function imageToCanvas(image, width = image.naturalWidth, height = image.naturalHeight) {
    const canvas = createCanvas(width, height);
    canvas.getContext('2d', { willReadFrequently: true }).drawImage(image, 0, 0, width, height);
    return canvas;
}

export const pixelsOf = (canvas) => canvas.getContext('2d', { willReadFrequently: true })
    .getImageData(0, 0, canvas.width, canvas.height);

/** `canvas` drawn over a solid `color`: an opaque copy. */
export function flattenOnto(canvas, color) {
    const flat = createCanvas(canvas.width, canvas.height);
    const context = flat.getContext('2d', { willReadFrequently: true });
    context.fillStyle = color;
    context.fillRect(0, 0, flat.width, flat.height);
    context.drawImage(canvas, 0, 0);
    return flat;
}

export function cropCanvas(canvas, bounds) {
    const cropped = createCanvas(bounds.width, bounds.height);
    cropped.getContext('2d', { willReadFrequently: true })
        .drawImage(canvas, bounds.x, bounds.y, bounds.width, bounds.height, 0, 0, bounds.width, bounds.height);
    return cropped;
}

/**
 * Bounds of the product photo inside the snapshot, i.e. without the flat canvas margins (a solid
 * colour, or transparent when the product image itself has a transparent background).
 */
export function findPhotoBounds(canvas) {
    const { width, height } = canvas;
    const { data } = pixelsOf(canvas);
    const ref = [data[0], data[1], data[2], data[3]];
    const transparentMargin = ref[3] < 8;
    const isMargin = (offset) => (transparentMargin
        ? data[offset + 3] < 8
        : Math.abs(data[offset + 3] - ref[3]) <= MARGIN_TOLERANCE
            && Math.abs(data[offset] - ref[0]) <= MARGIN_TOLERANCE
            && Math.abs(data[offset + 1] - ref[1]) <= MARGIN_TOLERANCE
            && Math.abs(data[offset + 2] - ref[2]) <= MARGIN_TOLERANCE
    );
    const columnIsMargin = (x) => {
        for (let y = 0; y < height; y += 2) {
            if (!isMargin((y * width + x) * 4)) return false;
        }
        return true;
    };
    const rowIsMargin = (y) => {
        for (let x = 0; x < width; x += 2) {
            if (!isMargin((y * width + x) * 4)) return false;
        }
        return true;
    };

    let left = 0;
    while (left < width - 1 && columnIsMargin(left)) left += 1;
    let right = width - 1;
    while (right > left && columnIsMargin(right)) right -= 1;
    let top = 0;
    while (top < height - 1 && rowIsMargin(top)) top += 1;
    let bottom = height - 1;
    while (bottom > top && rowIsMargin(bottom)) bottom -= 1;

    const bounds = { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };

    // Nothing sensible found (blank or unusual image): keep the whole snapshot.
    if (bounds.width < width * 0.1 || bounds.height < height * 0.1) {
        return { x: 0, y: 0, width, height };
    }

    return bounds;
}

/** Separable box blur with clamped edges; two passes approximate a Gaussian. */
function boxBlur(source, width, height, radius) {
    const temp = new Float32Array(source.length);
    const output = new Float32Array(source.length);
    const size = radius * 2 + 1;
    const clampIndex = (value, max) => (value < 0 ? 0 : value > max ? max : value);

    for (let y = 0; y < height; y += 1) {
        const row = y * width;
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) sum += source[row + clampIndex(k, width - 1)];
        for (let x = 0; x < width; x += 1) {
            temp[row + x] = sum / size;
            sum += source[row + clampIndex(x + radius + 1, width - 1)] - source[row + clampIndex(x - radius, width - 1)];
        }
    }

    for (let x = 0; x < width; x += 1) {
        let sum = 0;
        for (let k = -radius; k <= radius; k += 1) sum += temp[clampIndex(k, height - 1) * width + x];
        for (let y = 0; y < height; y += 1) {
            output[y * width + x] = sum / size;
            sum += temp[clampIndex(y + radius + 1, height - 1) * width + x] - temp[clampIndex(y - radius, height - 1) * width + x];
        }
    }

    return output;
}

export const blur = (source, width, height, radius) => boxBlur(boxBlur(source, width, height, radius), width, height, radius);
export const clamp = (value, min, max) => (value < min ? min : value > max ? max : value);
export const smoothstep = (edge0, edge1, value) => {
    const t = clamp((value - edge0) / (edge1 - edge0), 0, 1);
    return t * t * (3 - 2 * t);
};

/**
 * Composites the design onto the garment photo so it reads as printed rather than pasted:
 * - shading: the fabric's folds and shadows darken/lighten the ink,
 * - grain: the knit texture shows through the ink,
 * - displacement: the design bends slightly with the folds,
 * - ink: a touch of the fabric colour shows through.
 *
 * `designCanvas` must be the same size as `baseCanvas`, lined up with it.
 */
export function printOnFabric(baseCanvas, designCanvas) {
    const { width, height } = baseCanvas;
    const base = pixelsOf(baseCanvas);
    const design = pixelsOf(designCanvas).data;
    const output = new ImageData(new Uint8ClampedArray(base.data), width, height);
    const out = output.data;

    const luminance = new Float32Array(width * height);
    for (let i = 0; i < luminance.length; i += 1) {
        const o = i * 4;
        luminance[i] = (0.299 * base.data[o] + 0.587 * base.data[o + 1] + 0.114 * base.data[o + 2]) / 255;
    }

    const foldRadius = Math.max(2, Math.round(width * 0.006));
    const folds = blur(luminance, width, height, foldRadius); // folds/shadows without the knit
    const broad = blur(luminance, width, height, foldRadius * 3); // drives the displacement

    // Brightness of the fabric under the design: shading is relative to it, so flat fabric leaves
    // the ink colours unchanged.
    let weighted = 0;
    let weights = 0;
    for (let i = 0; i < folds.length; i += 1) {
        const alpha = design[i * 4 + 3];
        if (alpha) {
            weighted += folds[i] * alpha;
            weights += alpha;
        }
    }
    if (!weights) return output; // nothing designed on this view
    const reference = weighted / weights;
    // On dark fabric the folds' brightness ratios are large even though the light barely changes
    // (0.04 vs 0.08 is "twice as bright"); this floor keeps ink on dark garments from blotching.
    const SHADE_FLOOR = 0.12;

    const displacement = width * 0.012;
    const sample = (x, y, channel) => {
        // Bilinear sample of the design layer.
        const x0 = clamp(Math.floor(x), 0, width - 1);
        const y0 = clamp(Math.floor(y), 0, height - 1);
        const x1 = Math.min(x0 + 1, width - 1);
        const y1 = Math.min(y0 + 1, height - 1);
        const fx = clamp(x - x0, 0, 1);
        const fy = clamp(y - y0, 0, 1);
        const at = (px, py) => design[(py * width + px) * 4 + channel];
        const top = at(x0, y0) + (at(x1, y0) - at(x0, y0)) * fx;
        const bottom = at(x0, y1) + (at(x1, y1) - at(x0, y1)) * fx;
        return top + (bottom - top) * fy;
    };

    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            const i = y * width + x;
            const shift = (broad[i] - reference) * displacement;
            const sx = x - shift;
            const sy = y - shift;
            const alpha = (sample(sx, sy, 3) / 255) * 0.94;
            if (alpha <= 0.002) continue;

            const shade = clamp((folds[i] + SHADE_FLOOR) / (reference + SHADE_FLOOR), 0.45, 1.25);
            const grain = (luminance[i] - folds[i]) * 255 * 0.9;
            const o = i * 4;
            for (let c = 0; c < 3; c += 1) {
                const ink = clamp(sample(sx, sy, c) * shade + grain, 0, 255);
                out[o + c] = out[o + c] * (1 - alpha) + ink * alpha;
            }
        }
    }

    return output;
}

/** Whether the design layer has anything on it. */
export function hasInk(designCanvas) {
    const { data } = pixelsOf(designCanvas);
    for (let i = 3; i < data.length; i += 4) {
        if (data[i] > 8) return true;
    }
    return false;
}

/**
 * Prepares one product view: the garment photo with the design printed on (when the separate
 * layers are available; older saves only have the flat image, which is used as-is), cropped to
 * the photo.
 *
 * Returns `photo` (the mockup) and, for layered sources, the layers themselves in the
 * personalizer canvas frame: `base` (garment photo), `design` (design only, scaled to `base`),
 * `artwork` (the design layer at its own, higher resolution) and `bounds` (where the photo sits in
 * that frame). The on-model mockups are built from those.
 *
 * @param {{baseSrc?: string, designSrc?: string, flatSrc?: string}} source
 */
export async function composeView({ baseSrc, designSrc, flatSrc }) {
    if (baseSrc && designSrc) {
        const [baseImage, designImage] = await Promise.all([loadImage(baseSrc), loadImage(designSrc)]);
        const base = imageToCanvas(baseImage);
        const artwork = imageToCanvas(designImage);
        const design = imageToCanvas(designImage, base.width, base.height);
        // Folds and shadows are read from the garment as it looked in the editor.
        const printedPixels = printOnFabric(flattenOnto(base, EDITOR_BACKDROP), design);
        // The printed photo keeps the garment layer's own transparency, if it has any.
        const baseAlpha = pixelsOf(base).data;
        for (let i = 3; i < printedPixels.data.length; i += 4) printedPixels.data[i] = baseAlpha[i];
        const printed = createCanvas(base.width, base.height);
        printed.getContext('2d').putImageData(printedPixels, 0, 0);

        const bounds = findPhotoBounds(base);
        return { photo: cropCanvas(printed, bounds), base, design, artwork, bounds };
    }

    const flat = imageToCanvas(await loadImage(flatSrc));
    return { photo: cropCanvas(flat, findPhotoBounds(flat)) };
}

/**
 * The photo's own transparency, when it has some: a product image uploaded with a transparent
 * background is already cut out along its exact outline.
 */
function ownTransparency(data, count) {
    let transparent = 0;
    for (let i = 0; i < count; i += 1) {
        if (data[i * 4 + 3] < 250) transparent += 1;
    }
    if (transparent < Math.max(MIN_TRANSPARENT_PIXELS, count * MIN_TRANSPARENT_SHARE)) return null;

    const alpha = new Uint8ClampedArray(count);
    for (let i = 0; i < count; i += 1) alpha[i] = data[i * 4 + 3];
    return alpha;
}

/**
 * Specks the backdrop removal left standing apart from the product (a fleck of dust or
 * compression noise on the backdrop) turned to backdrop, in place: parts of the product under a
 * five-hundredth the size of its largest one.
 */
function dropSpecks(background, width, height) {
    const count = width * height;
    const part = new Int32Array(count).fill(-1);
    const queue = new Int32Array(count);
    const sizes = [];
    for (let start = 0; start < count; start += 1) {
        if (background[start] || part[start] >= 0) continue;
        const id = sizes.length;
        let head = 0;
        let tail = 0;
        queue[tail] = start;
        tail += 1;
        part[start] = id;
        while (head < tail) {
            const i = queue[head];
            head += 1;
            const x = i % width;
            const neighbours = [x > 0 ? i - 1 : -1, x < width - 1 ? i + 1 : -1, i >= width ? i - width : -1, i < count - width ? i + width : -1];
            for (const n of neighbours) {
                if (n < 0 || background[n] || part[n] >= 0) continue;
                part[n] = id;
                queue[tail] = n;
                tail += 1;
            }
        }
        sizes.push(tail);
    }
    if (sizes.length < 2) return;
    const minimum = Math.max(...sizes) / 500;
    for (let i = 0; i < count; i += 1) {
        if (part[i] >= 0 && sizes[part[i]] < minimum) background[i] = 1;
    }
}

/**
 * A soft shadow the studio light casts on the backdrop beside the product (a drop shadow along
 * its lower right, say) turned to backdrop, in place. Kept, it would show as a pale band around
 * the cut-out on any other surface.
 *
 * Such a shadow is the backdrop's own colour darkened, deepening smoothly away from the plain
 * backdrop until the product's outline cuts it off with a sharp step. It's followed in from the
 * `background` for as long as it stays like that: never lighter than the darkest of it on the way
 * in and still deepening (so it can't wander across fabric of about the same shade), with no
 * sudden step, and no further than a soft shadow reaches. Fabric shaded softly towards its outline
 * (a grey garment on a light grey backdrop) can look the same for a while, but it isn't cut off by
 * an outline: a stretch that only those limits held back is left alone, and so is everything when
 * most of it was, or when too little was found to be a cast shadow. Returns the pixels taken (1
 * each), or null when none were.
 */
function peelSoftShadow(data, width, height, background, backdrop) {
    const count = width * height;
    const light = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    const backdropLight = 0.299 * backdrop[0] + 0.587 * backdrop[1] + 0.114 * backdrop[2];
    if (backdropLight <= 0) return null;
    // The backdrop's colour at the pixel's brightness, and how far the pixel is off it.
    const isShadowColour = (i, own) => {
        const share = own / backdropLight;
        if (share < SHADOW_MIN_LIGHT || share > 1) return false;
        for (let c = 0; c < 3; c += 1) {
            if (Math.abs(data[i * 4 + c] - backdrop[c] * share) > SHADOW_MAX_TINT) return false;
        }
        return true;
    };

    const reach = Math.max(2, Math.round(Math.max(width, height) * SHADOW_MAX_REACH));
    const levelRun = Math.max(2, Math.round(Math.max(width, height) * SHADOW_MAX_LEVEL_RUN));
    const shadow = new Uint8Array(count);
    const darkest = new Float32Array(count);
    const depth = new Uint16Array(count);
    // How far in since the shadow last got darker (by over a level).
    const level = new Uint16Array(count);
    const queue = new Int32Array(count);
    let head = 0;
    let tail = 0;
    // From the backdrop along the product's outline.
    for (let i = 0; i < count; i += 1) {
        if (!background[i]) continue;
        const x = i % width;
        if ((x > 0 && !background[i - 1]) || (x < width - 1 && !background[i + 1])
            || (i >= width && !background[i - width]) || (i < count - width && !background[i + width])) {
            darkest[i] = light(i);
            queue[tail] = i;
            tail += 1;
        }
    }
    // Where it was stopped only by how far a shadow reaches or keeps deepening, not by the product's
    // outline: it would have gone on there.
    const stopped = new Uint8Array(count);
    const visit = (from, i) => {
        if (background[i] || shadow[i]) return;
        const own = light(i);
        if (own > darkest[from] + 2 || light(from) - own > SHADOW_MAX_STEP || !isShadowColour(i, own)) return;
        const run = own < darkest[from] - 1 ? 0 : level[from] + 1;
        if (depth[from] >= reach || run > levelRun) {
            stopped[i] = 1;
            return;
        }
        shadow[i] = 1;
        darkest[i] = Math.min(darkest[from], own);
        depth[i] = depth[from] + 1;
        level[i] = run;
        queue[tail] = i;
        tail += 1;
    };
    const neighbours = (i, each) => {
        const x = i % width;
        if (x > 0) each(i - 1);
        if (x < width - 1) each(i + 1);
        if (i >= width) each(i - width);
        if (i < count - width) each(i + width);
    };
    while (head < tail) {
        const i = queue[head];
        head += 1;
        neighbours(i, (n) => visit(i, n));
    }

    // A stretch of it stopped that way along much of its inner edge is the product's own shading
    // (a grey garment lit softly towards its outline) rather than a shadow: it stays.
    const inPart = new Uint8Array(count);
    // The stretch that last counted each pixel along an inner edge.
    const counted = new Int32Array(count).fill(-1);
    let parts = 0;
    let taken = 0;
    let refused = 0;
    for (let start = 0; start < count; start += 1) {
        if (!shadow[start] || inPart[start]) continue;
        const id = parts;
        parts += 1;
        head = 0;
        tail = 1;
        queue[0] = start;
        inPart[start] = 1;
        let edge = 0;
        let cut = 0;
        while (head < tail) {
            const i = queue[head];
            head += 1;
            neighbours(i, (n) => {
                if (shadow[n]) {
                    if (!inPart[n]) {
                        inPart[n] = 1;
                        queue[tail] = n;
                        tail += 1;
                    }
                } else if (!background[n] && counted[n] !== id) {
                    counted[n] = id;
                    edge += 1;
                    if (stopped[n]) cut += 1;
                }
            });
        }
        if (cut > edge * SHADOW_MAX_STOPPED_SHARE) {
            for (let k = 0; k < tail; k += 1) shadow[queue[k]] = 0;
            refused += tail;
        } else {
            taken += tail;
        }
    }
    // Mostly the product's own shading: then what's left of it most likely is too. And a cast shadow
    // runs along much of the outline: a few small patches are more likely soft spots of the outline.
    if (refused > taken / 2 || taken < count * SHADOW_MIN_AREA) return null;
    for (let i = 0; i < count; i += 1) {
        if (shadow[i]) background[i] = 1;
    }
    return shadow;
}

/**
 * The backdrop's brightness right beside the product, which drifts across a studio photo (light
 * falling off towards its corners, a glow along the outline where the photo was sharpened) by more
 * than a garment close to its colour stands out from it. Read from the `background` outside the
 * product's outline closed over narrow gaps (see LOCAL_BACKDROP_CLOSING), so fabric the removal bit
 * out of it doesn't count, and spread into those gaps. `lights` holds each pixel's brightness.
 *
 * Returns `{ light, clear, tolerance }`: per pixel, the backdrop's brightness there (NaN with no
 * clear backdrop near) and whether it's backdrop outside the closed outline (1), and how far
 * brightness strays from it on the backdrop along the outline (its noise, from the compression
 * too); or null when there's no clear backdrop.
 */
function localBackdrop(lights, width, height, background) {
    const count = width * height;
    const reach = LOCAL_BACKDROP_CLOSING;
    // The outline closed: the product grown by `reach` (any of it in the square around), then
    // shrunk back (all of the square grown).
    const mask = new Float32Array(count);
    for (let i = 0; i < count; i += 1) mask[i] = background[i] ? 0 : 1;
    const grownShare = boxBlur(mask, width, height, reach);
    for (let i = 0; i < count; i += 1) mask[i] = grownShare[i] > 1e-4 ? 1 : 0;
    const closedShare = boxBlur(mask, width, height, reach);
    const clear = new Float32Array(count);
    const lit = new Float32Array(count);
    let clearCount = 0;
    for (let i = 0; i < count; i += 1) {
        if (!background[i] || closedShare[i] > 0.998) continue;
        clear[i] = 1;
        lit[i] = lights[i];
        clearCount += 1;
    }
    if (!clearCount) return null;

    const weight = blur(clear, width, height, LOCAL_BACKDROP_RADIUS);
    const sum = blur(lit, width, height, LOCAL_BACKDROP_RADIUS);
    const light = new Float32Array(count);
    let spread = 0;
    let ringCount = 0;
    for (let i = 0; i < count; i += 1) {
        light[i] = weight[i] > 0.02 ? sum[i] / weight[i] : NaN;
        // The noise along the outline: clear backdrop with the product within `reach`.
        if (clear[i] && grownShare[i] > 1e-4 && !Number.isNaN(light[i])) {
            spread += Math.abs(lit[i] - light[i]);
            ringCount += 1;
        }
    }
    // Three times the mean deviation covers the noise (about 2.4 standard deviations).
    const noise = ringCount ? spread / ringCount : 1;
    return { light, clear, tolerance: clamp(noise * 3 + 1.5, 2.5, 6) };
}

/**
 * Removes a plain studio backdrop (one colour around the border) pixel-exactly: everything of
 * (nearly) the backdrop colour that's connected to the border becomes transparent, and with it
 * any soft shadow cast on it (see peelSoftShadow()). Enclosed areas are kept, and the product's
 * own pixels are never reshaped. Returns null when the border isn't mostly one colour (a
 * real-world scene).
 */
function plainBackdropAlpha(data, width, height) {
    const count = width * height;
    const border = [];
    for (let x = 0; x < width; x += 1) border.push(x, (height - 1) * width + x);
    for (let y = 1; y < height - 1; y += 1) border.push(y * width, y * width + width - 1);

    const median = (channel) => {
        const values = border.map((i) => data[i * 4 + channel]).sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)];
    };
    const backdrop = [median(0), median(1), median(2)];
    const difference = (i) => Math.max(
        Math.abs(data[i * 4] - backdrop[0]),
        Math.abs(data[i * 4 + 1] - backdrop[1]),
        Math.abs(data[i * 4 + 2] - backdrop[2]),
    );
    // How unevenly the channels moved off the backdrop: a shadow or a soft edge on the backdrop
    // shifts them alike, fabric of another hue (however faintly tinted) doesn't.
    const tint = (i) => {
        const r = data[i * 4] - backdrop[0];
        const g = data[i * 4 + 1] - backdrop[1];
        const b = data[i * 4 + 2] - backdrop[2];
        return Math.max(r, g, b) - Math.min(r, g, b);
    };

    let onBackdrop = 0;
    let noise = 0;
    let tintNoise = 0;
    for (const i of border) {
        const d = difference(i);
        if (d <= BACKDROP_MAX_DIFFERENCE) {
            onBackdrop += 1;
            noise += d;
            tintNoise += tint(i);
        }
    }
    if (onBackdrop < border.length * BACKDROP_MIN_BORDER_SHARE) return null;
    // Tight on a clean backdrop (so light garments aren't eaten into), looser on a noisy one.
    const tolerance = clamp((noise / onBackdrop) * 3 + 6, 8, 26);
    // Everything of the backdrop's colour reached from the border.
    const queue = new Int32Array(count);
    const flood = (isBackdrop) => {
        const background = new Uint8Array(count);
        let head = 0;
        let tail = 0;
        const visit = (i) => {
            if (background[i] || !isBackdrop(i)) return;
            background[i] = 1;
            queue[tail] = i;
            tail += 1;
        };
        border.forEach(visit);
        while (head < tail) {
            const i = queue[head];
            head += 1;
            const x = i % width;
            if (x > 0) visit(i - 1);
            if (x < width - 1) visit(i + 1);
            if (i >= width) visit(i - width);
            if (i < count - width) visit(i + width);
        }
        return background;
    };
    let background = flood((i) => difference(i) <= tolerance);

    // A garment close to the backdrop's colour (a white T-shirt on light grey) has shading within
    // that tolerance of it, which the removal eats into: there it's told apart by being tinted
    // unlike the backdrop, however faintly. Not otherwise: compression bleeds a coloured garment's
    // tint into the backdrop beside it, which would then stay as a pale fringe.
    let product = 0;
    let close = 0;
    for (let i = 0; i < count; i += 1) {
        if (background[i]) continue;
        product += 1;
        if (difference(i) <= tolerance * 2) close += 1;
    }
    const light = (i) => 0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2];
    let local = null;
    if (product && close >= product * 0.05) {
        const tintTolerance = clamp((tintNoise / onBackdrop) * 3 + 2, 2.5, tolerance);
        background = flood((i) => difference(i) <= tolerance && tint(i) <= tintTolerance);
        dropSpecks(background, width, height);

        // Along the side turned from the light, the fabric can shade to the backdrop's own grey,
        // within the tolerance (which has to allow for the backdrop's drift across the photo): the
        // removal bites into it unevenly, leaving a ragged outline. Next to the backdrop right
        // beside it, it's still lighter: that's given back to the product, out from its edge, as
        // far as such a bite goes. Lighter by more than the backdrop's noise, or, where it's only a
        // level or two lighter, by half that over the pixels around it (which evens out the noise:
        // the plain backdrop's neighbourhoods stay within a fraction of a level of it).
        const lights = new Float32Array(count);
        for (let i = 0; i < count; i += 1) lights[i] = light(i);
        local = localBackdrop(lights, width, height, background);
        const patches = local ? boxBlur(lights, width, height, 1) : null;
        const standsOut = (i) => lights[i] - local.light[i] > local.tolerance
            || patches[i] - local.light[i] > local.tolerance / 2;
        if (local) {
            let head = 0;
            let tail = 0;
            const take = (i) => {
                if (!background[i] || local.clear[i] || !standsOut(i)) return;
                background[i] = 0;
                queue[tail] = i;
                tail += 1;
            };
            for (let i = 0; i < count; i += 1) {
                if (background[i]) continue;
                const x = i % width;
                if (x > 0) take(i - 1);
                if (x < width - 1) take(i + 1);
                if (i >= width) take(i - width);
                if (i < count - width) take(i + width);
            }
            while (head < tail) {
                const i = queue[head];
                head += 1;
                const x = i % width;
                if (x > 0) take(i - 1);
                if (x < width - 1) take(i + 1);
                if (i >= width) take(i - width);
                if (i < count - width) take(i + width);
            }
        }

        // The faintly tinted halo around the garment peeled off its outline, as the backdrop it
        // nearly is (as deep as such a halo goes, never into the garment the test kept, nor into
        // fabric lighter than the backdrop beside it).
        for (let round = 0; round < 3; round += 1) {
            const peel = [];
            for (let i = 0; i < count; i += 1) {
                if (background[i] || difference(i) > tolerance || (local && standsOut(i))) continue;
                const x = i % width;
                if ((x > 0 && background[i - 1]) || (x < width - 1 && background[i + 1])
                    || (i >= width && background[i - width]) || (i < count - width && background[i + width])) peel.push(i);
            }
            peel.forEach((i) => { background[i] = 1; });
        }
    }

    // Any soft shadow on the backdrop goes with it, and so do specks of it left standing apart.
    const shadow = peelSoftShadow(data, width, height, background, backdrop);
    if (shadow) dropSpecks(background, width, height);

    const alpha = new Uint8ClampedArray(count);
    const edge = new Uint8Array(count);
    for (let i = 0; i < count; i += 1) {
        if (background[i]) continue;
        const x = i % width;
        edge[i] = (x > 0 && background[i - 1]) || (x < width - 1 && background[i + 1])
            || (i >= width && background[i - width]) || (i < count - width && background[i + width]) ? 1 : 0;
        alpha[i] = 255;
    }

    // Antialiased edge pixels are part product, part backdrop: their opacity is how far their
    // colour has moved from the backdrop towards the solid product beside them. Beside a shadow
    // peeled off (see above), their other part is that shadow, not the plain backdrop; for a
    // garment close to the backdrop's colour, the backdrop as bright as it is right beside it.
    const backdropLight = 0.299 * backdrop[0] + 0.587 * backdrop[1] + 0.114 * backdrop[2];
    const edgeTolerance = local ? local.tolerance : tolerance;
    const base = [0, 0, 0];
    const away = (i) => Math.max(
        Math.abs(data[i * 4] - base[0]),
        Math.abs(data[i * 4 + 1] - base[1]),
        Math.abs(data[i * 4 + 2] - base[2]),
    );
    for (let i = 0; i < count; i += 1) {
        if (!edge[i]) continue;
        const x = i % width;
        const y = Math.floor(i / width);
        const x0 = Math.max(0, x - 2);
        const x1 = Math.min(width - 1, x + 2);
        const y0 = Math.max(0, y - 2);
        const y1 = Math.min(height - 1, y + 2);
        base[0] = 0;
        base[1] = 0;
        base[2] = 0;
        let shadowCount = 0;
        if (shadow) {
            for (let ny = y0; ny <= y1; ny += 1) {
                for (let nx = x0; nx <= x1; nx += 1) {
                    const n = ny * width + nx;
                    if (!shadow[n]) continue;
                    for (let c = 0; c < 3; c += 1) base[c] += data[n * 4 + c];
                    shadowCount += 1;
                }
            }
        }
        const beside = local && backdropLight > 0 && !Number.isNaN(local.light[i]) ? local.light[i] / backdropLight : 1;
        for (let c = 0; c < 3; c += 1) base[c] = shadowCount ? base[c] / shadowCount : backdrop[c] * beside;

        let solid = 0;
        let solidCount = 0;
        for (let ny = y0; ny <= y1; ny += 1) {
            for (let nx = x0; nx <= x1; nx += 1) {
                const n = ny * width + nx;
                if (background[n] || edge[n]) continue;
                solid += away(n);
                solidCount += 1;
            }
        }
        const reference = solidCount ? solid / solidCount : 0;
        alpha[i] = reference > edgeTolerance
            ? Math.round(255 * clamp(away(i) / reference, 0, 1))
            : Math.round(255 * smoothstep(edgeTolerance, edgeTolerance * 4, away(i)));
    }
    return alpha;
}

/**
 * The product's outline in a garment photo as alpha (one value per pixel): the image's own
 * transparency, or else its plain studio backdrop removed. Null when it can't be told apart.
 */
export function productAlpha(photo) {
    const { width, height } = photo;
    const { data } = pixelsOf(photo);
    return ownTransparency(data, width * height) || plainBackdropAlpha(data, width, height);
}

/**
 * Removes a thin strip hanging below the garment, in place: a floor shadow or reflection that the
 * backdrop removal kept as product. In a cut-out it would show as a pale, smeared band joining
 * the cuffs and hem.
 *
 * The signature is that the gaps between hem and cuffs (or between a pair of legs) close up in a
 * few rows at the very bottom into one run as wide as the whole garment. A real hem or cuff
 * narrower than that, or a garment with no such gaps, is left alone.
 */
function trimFloorStrip(alpha, width, height) {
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
    if (bottom < 0) return;

    const boxWidth = right - left + 1;
    const boxHeight = bottom - top + 1;
    const minGap = boxWidth * 0.03;
    const MAX_STRIP = 0.08; // of the garment's height
    const MIN_RELATIVE_WIDTH = 0.85; // of the garment's width where the gaps end

    // The row's outer extent, and whether solid garment on it is split by a wide gap.
    const measure = (y) => {
        let first = -1;
        let last = -1;
        let gapStart = -1;
        let gap = false;
        for (let x = left; x <= right; x += 1) {
            if (alpha[y * width + x] >= 128) {
                if (first < 0) first = x;
                else if (gapStart >= 0 && x - gapStart >= minGap) gap = true;
                gapStart = -1;
                last = x;
            } else if (first >= 0 && gapStart < 0) {
                gapStart = x;
            }
        }
        return { first, last, gap };
    };

    // The lowest row split by a wide gap, searched in the bottom quarter only.
    let gapRow = -1;
    for (let y = bottom; y >= bottom - boxHeight * 0.25 && y >= top; y -= 1) {
        if (measure(y).gap) {
            gapRow = y;
            break;
        }
    }
    if (gapRow < 0) return;

    const stripRows = bottom - gapRow;
    if (stripRows < 1 || stripRows > boxHeight * MAX_STRIP) return;

    const at = measure(gapRow);
    let belowWidth = 0;
    for (let y = gapRow + 1; y <= bottom; y += 1) {
        const row = measure(y);
        belowWidth += row.last >= row.first && row.first >= 0 ? row.last - row.first + 1 : 0;
    }
    belowWidth /= stripRows;
    if (belowWidth < (at.last - at.first + 1) * MIN_RELATIVE_WIDTH) return;

    alpha.fill(0, (gapRow + 1) * width);
}

/**
 * Cuts the garment out of `photo` and the same outline out of each of `layers` (canvases the size
 * of `photo`, e.g. the photo with the design printed on), all cropped to the same box, so they stay
 * lined up. The outline comes from `photo` alone: a design can't change it.
 *
 * @returns {{canvases: HTMLCanvasElement[], box: {x: number, y: number, width: number, height: number}}|null}
 *     `canvases[0]` is `photo`'s cut-out, then one per layer; `box` is where they sit in `photo`.
 */
export function cutOutLayers(photo, ...layers) {
    const alpha = productAlpha(photo);
    if (!alpha) return null;

    const { width, height } = photo;
    trimFloorStrip(alpha, width, height);
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (alpha[y * width + x] < 16) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    if (right < left || bottom < top) return null;

    const pad = Math.round(Math.max(right - left, bottom - top) * 0.01);
    const x = Math.max(0, left - pad);
    const y = Math.max(0, top - pad);
    const box = {
        x,
        y,
        width: Math.min(width, right + pad + 1) - x,
        height: Math.min(height, bottom + pad + 1) - y,
    };

    const canvases = [photo, ...layers].map((source) => {
        const pixels = pixelsOf(source);
        for (let i = 0; i < alpha.length; i += 1) {
            pixels.data[i * 4 + 3] = Math.min(pixels.data[i * 4 + 3], alpha[i]);
        }
        const full = createCanvas(width, height);
        full.getContext('2d').putImageData(pixels, 0, 0);
        return cropCanvas(full, box);
    });
    return { canvases, box };
}

/**
 * A CSS `background` continuing the photo's left and right edges outwards, each side from its
 * own edge, top to bottom (studio backdrops are rarely one flat colour): fills the space beside
 * the photo when it's shown letterboxed, so the photo has no visible edge. More `bands` follow
 * the edge more closely (e.g. a shelf running off the side).
 */
export function backdropFill(canvas, bands = 4) {
    const { width, height } = canvas;
    const strip = Math.max(1, Math.min(4, Math.floor(width / 50)));
    const context = canvas.getContext('2d', { willReadFrequently: true });

    const gradientOf = (x) => {
        const { data } = context.getImageData(x, 0, strip, height);
        const colours = [];
        for (let band = 0; band < bands; band += 1) {
            const sum = [0, 0, 0];
            let count = 0;
            for (let y = Math.floor((band * height) / bands); y < Math.floor(((band + 1) * height) / bands); y += 1) {
                for (let column = 0; column < strip; column += 1) {
                    const o = (y * strip + column) * 4;
                    if (data[o + 3] < 200) continue;
                    for (let c = 0; c < 3; c += 1) sum[c] += data[o + c];
                    count += 1;
                }
            }
            if (!count) return null;
            colours.push(`rgb(${sum.map((value) => Math.round(value / count)).join(' ')})`);
        }
        return `linear-gradient(to bottom, ${colours.join(', ')})`;
    };

    const left = gradientOf(0);
    const right = gradientOf(width - strip);
    if (!left || !right) return null;
    return `${left} left top / 50.5% 100% no-repeat, ${right} right top / 50.5% 100% no-repeat`;
}

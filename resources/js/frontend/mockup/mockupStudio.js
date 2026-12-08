/**
 * Prepares everything the mockup scenes are drawn from, for one garment colour and colour mode:
 * per side (front, back), the garment photo with the design printed into the fabric, the same
 * photo without the design, and both cut out of their backdrop.
 *
 * The garment photos are loaded at their own resolution (sharper than the editor snapshot), and
 * the design layer saved by the editor is lined up with them the way the editor showed it: the
 * photo fitted (contained, centred) into the editor's frame.
 */
import { loadMockupLayers } from './mockupLayerStore';
import {
    createCanvas,
    cropCanvas,
    cutOutLayers,
    EDITOR_BACKDROP,
    findPhotoBounds,
    flattenOnto,
    hasInk,
    imageToCanvas,
    loadImage,
    printOnFabric,
} from './mockupPrint';
import { proofDesign } from './mockupProof';

export const SIDES = ['front', 'back'];
// Garment photos are worked on at most this size (product photos are usually 1600 px).
const MAX_PHOTO_SIDE = 1600;

/** Lets the browser paint (spinners, progress) between heavy steps. */
export const yieldToBrowser = () => new Promise((resolve) => { setTimeout(resolve, 0); });

/**
 * What the order saved: the design layers (per side) and, for designs saved before layers were
 * kept, the flat snapshots. Object URLs made here are revoked by `release()`.
 */
export async function loadDesignSources({ layersKey, frontImageUrl, backImageUrl }) {
    const layers = await loadMockupLayers(layersKey).catch(() => null);
    const urls = [];
    const track = (blob) => {
        const url = URL.createObjectURL(blob);
        urls.push(url);
        return url;
    };

    const sides = {};
    for (const side of SIDES) {
        const layer = layers?.[side];
        if (layer?.design) {
            const [design, storedBase] = await Promise.all([
                loadImage(track(layer.design)),
                layer.base ? loadImage(track(layer.base)).catch(() => null) : null,
            ]);
            sides[side] = { design, storedBase };
            continue;
        }

        const flatSrc = side === 'front' ? frontImageUrl : backImageUrl;
        if (flatSrc) {
            const flat = await loadImage(flatSrc).catch(() => null);
            if (flat) sides[side] = { flat };
        }
    }

    return {
        sides,
        layered: SIDES.some((side) => sides[side]?.design),
        release: () => urls.forEach((url) => URL.revokeObjectURL(url)),
    };
}

/** The photo as a canvas, scaled down to MAX_PHOTO_SIDE when larger. */
function photoCanvas(image) {
    const scale = Math.min(1, MAX_PHOTO_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
    const width = Math.round(image.naturalWidth * scale);
    const height = Math.round(image.naturalHeight * scale);
    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.drawImage(image, 0, 0, width, height);
    return canvas;
}

/**
 * The editor's design layer redrawn over a `width` x `height` garment photo. The layer covers the
 * editor's whole frame, where the photo was fitted (contained and centred); the fit doesn't depend
 * on the frame's scale, so the layer's own size stands in for the frame.
 */
function designOverPhoto(design, width, height) {
    const frameWidth = design.naturalWidth || design.width;
    const frameHeight = design.naturalHeight || design.height;
    const scale = Math.min(frameWidth / width, frameHeight / height);
    const offsetX = (frameWidth - width * scale) / 2;
    const offsetY = (frameHeight - height * scale) / 2;

    const canvas = createCanvas(width, height);
    const context = canvas.getContext('2d', { willReadFrequently: true });
    context.imageSmoothingQuality = 'high';
    context.setTransform(1 / scale, 0, 0, 1 / scale, -offsetX / scale, -offsetY / scale);
    context.drawImage(design, 0, 0);
    return canvas;
}

/** The design printed into the garment photo's fabric, keeping the photo's own transparency. */
function printDesign(plain, design) {
    const printedPixels = printOnFabric(flattenOnto(plain, EDITOR_BACKDROP), design);
    const plainAlpha = plain.getContext('2d', { willReadFrequently: true })
        .getImageData(0, 0, plain.width, plain.height).data;
    for (let i = 3; i < printedPixels.data.length; i += 4) printedPixels.data[i] = plainAlpha[i];
    const printed = createCanvas(plain.width, plain.height);
    printed.getContext('2d').putImageData(printedPixels, 0, 0);
    return printed;
}

/** Bounding box of the design's ink (in its own pixels), or null when it's empty. */
function inkBounds(design) {
    const { width, height } = design;
    const { data } = design.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, width, height);
    let left = width;
    let right = -1;
    let top = height;
    let bottom = -1;
    for (let y = 0; y < height; y += 1) {
        for (let x = 0; x < width; x += 1) {
            if (data[(y * width + x) * 4 + 3] <= 8) continue;
            if (x < left) left = x;
            if (x > right) right = x;
            if (y < top) top = y;
            if (y > bottom) bottom = y;
        }
    }
    return right < left ? null : { x: left, y: top, width: right - left + 1, height: bottom - top + 1 };
}

/**
 * One side of the garment for the mockups.
 *
 * @returns {Promise<object|null>} `{ side, photo, plain, design, ink, cut, plainCut, cutBox }`:
 *   `photo` the printed garment photo (as shot, on its backdrop), `plain` the photo without the
 *   design (null for flat snapshots), `design` the design layer lined up with the photo, `ink` the
 *   design's bounds in the photo, `cut`/`plainCut` both cut out of the backdrop (null when the
 *   backdrop can't be told apart) and `cutBox` where the cut-outs sit in the photo.
 */
async function buildSide({ side, source, photoUrl, mode, onPhoto }) {
    let plain = null;
    let design = null;

    if (source?.design && (photoUrl || source.storedBase)) {
        if (photoUrl) {
            plain = photoCanvas(await loadImage(photoUrl));
            design = designOverPhoto(source.design, plain.width, plain.height);
        } else {
            // No photo URL (an older save): the editor's own snapshot of the garment, without the
            // empty frame around it.
            const base = imageToCanvas(source.storedBase);
            const bounds = findPhotoBounds(base);
            plain = cropCanvas(base, bounds);
            design = cropCanvas(imageToCanvas(source.design, base.width, base.height), bounds);
        }
        await yieldToBrowser();
        if (mode === 'cmyk') design = proofDesign(design);
        await yieldToBrowser();
    } else if (photoUrl && !source) {
        // Nothing designed on this side: the plain garment.
        plain = photoCanvas(await loadImage(photoUrl));
    } else if (source?.flat) {
        const flat = imageToCanvas(source.flat);
        const flatPhoto = cropCanvas(flat, findPhotoBounds(flat));
        onPhoto?.({ side, photo: flatPhoto });
        await yieldToBrowser();
        const cut = cutOutLayers(flatPhoto);
        return {
            side,
            photo: flatPhoto,
            plain: null,
            design: null,
            ink: null,
            cut: cut?.canvases[0] || null,
            plainCut: null,
            cutBox: cut?.box || null,
        };
    } else {
        return null;
    }

    const photo = design && hasInk(design) ? printDesign(plain, design) : plain;
    onPhoto?.({ side, photo, plain, design });
    await yieldToBrowser();
    const cut = cutOutLayers(plain, photo);
    await yieldToBrowser();

    return {
        side,
        photo,
        plain,
        design,
        ink: design ? inkBounds(design) : null,
        cut: cut?.canvases[1] || null,
        plainCut: cut?.canvases[0] || null,
        cutBox: cut?.box || null,
    };
}

/**
 * Everything the scenes need for one colour and colour mode.
 *
 * @param {object} options
 * @param {Awaited<ReturnType<typeof loadDesignSources>>} options.sources
 * @param {{views?: {id: string, url: string}[]}|null} options.color  The garment colour's photos
 *     (none for older saves: their stored snapshots are used).
 * @param {'cmyk'|'rgb'} options.mode
 * @param {string} [options.selectedSide] Prepared first for a faster initial preview.
 * @param {(side: object) => void} [options.onSide]  Called as each side is ready.
 * @param {(side: object) => void} [options.onPhoto]  Called before cutout processing finishes.
 */
export async function buildKit({ sources, color, mode, selectedSide, onSide, onPhoto }) {
    const kit = {};
    const orderedSides = SIDES.includes(selectedSide)
        ? [selectedSide, ...SIDES.filter((side) => side !== selectedSide)]
        : SIDES;
    for (const side of orderedSides) {
        const photoUrl = color?.views?.find((view) => view.id === side)?.url || null;
        const source = sources.sides[side] || null;
        // With colour photos, a side is shown when the colour has a photo of it.
        if (color?.views?.length && !photoUrl) continue;

        try {
            const built = await buildSide({ side, source, photoUrl, mode, onPhoto });
            if (built) {
                kit[side] = built;
                onSide?.(built);
            }
        } catch (error) {
            console.warn(`Unable to prepare the ${side} of the mockup:`, error);
        }
    }
    return kit;
}

/**
 * The side's layers in the form the on-model mockups (modelMockup.dressModel) take: the garment
 * photo and the design in the same frame.
 */
export function modelViewOf(side) {
    if (!side?.plain || !side.design) return null;
    return {
        base: side.plain,
        design: side.design,
        artwork: side.design,
        bounds: { x: 0, y: 0, width: side.plain.width, height: side.plain.height },
    };
}

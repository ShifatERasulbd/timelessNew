export const CANVAS_WIDTH = 555;
export const CANVAS_HEIGHT = 422;
export const PRODUCT_PRICE = '$49.99';
export const HISTORY_LIMIT = 40;
export const SERIALIZED_PROPS = ['objectId', 'viewId', 'layerType', 'layerName', 'designId', 'sourceName', 'imageSource', 'shapeKind', 'isBaseImage', 'hiddenByUser', 'curveEnabled', 'curveAmount'];

export const FONT_OPTIONS = ['Bebas Neue', 'Montserrat', 'Oswald', 'Poppins', 'Georgia', 'Arial'];

export const PRODUCT_COLORS = [
    { id: 'black', label: 'Black', value: '#111111' },
    { id: 'navy', label: 'Navy', value: '#17336f' },
    { id: 'red', label: 'Red', value: '#c91d3b' },
    { id: 'gray', label: 'Gray', value: '#c7c7cc' },
    { id: 'white', label: 'White', value: '#ffffff' },
];

export const PRODUCT_VIEWS = [
    {
        id: 'front',
        label: 'Front',
        url: '/storage/product_personalization/product_1/front.jpeg',
    },
    {
        id: 'back',
        label: 'Back',
        url: '/storage/product_personalization/product_1/back.jpeg',
    },
];

export const DESIGN_AREAS = {
    front: {
        left: 0.41,
        top: 0.35,
        width: 0.19,
        height: 0.438,
    },
    back: {
        
         left: 0.41,
        top: 0.35,
        width: 0.19,
        height: 0.438,
    },
};

// The product's own print areas from the admin: { front, back }, each a list of boxes (or, as first
// stored, a single box) as fractions of the canvas. A box with `exclude: true` is a no-print zone
// (e.g. a polo's button placket) that designs must stay out of; a box with an `angle` (degrees,
// clockwise) is turned by it about its centre (e.g. along a shorts leg). Returns { view: [box, ...] };
// a view with no valid box is left out, and a view with no printable box uses the default DESIGN_AREAS box.
export function normalizeDesignAreas(value) {
    const areas = {};
    if (!value || typeof value !== 'object' || Array.isArray(value)) return areas;

    ['front', 'back'].forEach((viewId) => {
        const boxes = (Array.isArray(value[viewId]) ? value[viewId] : [value[viewId]])
            .map((box) => {
                const [left, top, width, height] = ['left', 'top', 'width', 'height'].map((key) => Number(box?.[key]));
                if (![left, top, width, height].every(Number.isFinite) || width <= 0 || height <= 0) return null;
                const normalized = { left, top, width, height };
                const angle = Number(box.angle);
                if (Number.isFinite(angle) && Math.abs(angle) >= 0.05) normalized.angle = Math.max(-90, Math.min(90, angle));
                if (box.exclude === true) normalized.exclude = true;
                return normalized;
            })
            .filter(Boolean);
        if (boxes.length) areas[viewId] = boxes;
    });

    return areas;
}

/**
 * A point in a box's own frame: relative to its centre, along its sides (undoing its `angle`).
 * Works in whatever units the box and point are in (canvas pixels, or fractions on a square stage).
 */
export function toBoxFrame(box, x, y) {
    const radians = ((box.angle || 0) * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    const dx = x - (box.left + box.width / 2);
    const dy = y - (box.top + box.height / 2);
    return { x: dx * cos + dy * sin, y: -dx * sin + dy * cos };
}

/** A move in a box's own frame (along its sides) as a move on the canvas. */
export function fromBoxFrame(box, dx, dy) {
    const radians = ((box.angle || 0) * Math.PI) / 180;
    const cos = Math.cos(radians);
    const sin = Math.sin(radians);
    return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
}

/** A view's printable boxes and no-print zones, from normalizeDesignAreas output (fractions). */
export function splitDesignAreas(boxes = []) {
    return {
        printable: boxes.filter((box) => !box.exclude),
        excluded: boxes.filter((box) => box.exclude),
    };
}

const DESIGN_GUIDE_AREAS = {
    front: {
        left: 0.41,
        top: 0.35,
        width: 0.19,
        height: 0.438,
    },
    back: {
         left: 0.41,
        top: 0.35,
        width: 0.19,
        height: 0.438,
    },
};

const RESPONSIVE_GUIDE_AREAS = {
    mobile: {
            front: {
            left: 0.41,
            top: 0.35,
            width: 0.19,
            height: 0.438,
        },
        back: {
            left: 0.41,
            top: 0.35,
            width: 0.19,
            height: 0.438,
        },
    },
    tablet: {
        front: {
            left: 0.41,
            top: 0.35,
            width: 0.19,
            height: 0.438,
        },
        back: {
            left: 0.41,
            top: 0.35,
            width: 0.19,
            height: 0.438,
        },
    },
    desktop: {
        front: DESIGN_GUIDE_AREAS.front,
        back: DESIGN_GUIDE_AREAS.back,
    },
};

function getGuideBreakpoint(canvasWidth = CANVAS_WIDTH) {
    if (canvasWidth <= 420) {
        return 'mobile';
    }

    if (canvasWidth <= 700) {
        return 'tablet';
    }

    return 'desktop';
}

export function getDesignGuideArea(viewId, canvasWidth = CANVAS_WIDTH) {
    const breakpoint = getGuideBreakpoint(canvasWidth);
    const responsiveSet = RESPONSIVE_GUIDE_AREAS[breakpoint] || RESPONSIVE_GUIDE_AREAS.desktop;

    return responsiveSet[viewId] || responsiveSet.front || DESIGN_GUIDE_AREAS.front;
}


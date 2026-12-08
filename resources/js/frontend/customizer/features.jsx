import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Canvas, Circle, FabricImage, IText, Path, Polygon, Rect, Triangle } from 'fabric';
import { toast } from 'sonner';

import CanvasStage from './components/CanvasStage';
import CustomizePanel from './components/CustomizePanel';
import LeftToolbar from './components/LeftToolbar';
import PageHeader from './components/PageHeader';
import { saveMockupLayers } from '../mockup/mockupLayerStore';
import { analyzeImage, printQuality, PRINT_DPI_GOOD } from './printQuality';
import PrintQualityDialog from './components/PrintQualityDialog';
import { addCartItem, startCheckoutNow } from '../../utils/cart';
import { rememberDesign } from '../../utils/savedDesigns';
import { PENDING_ORDER_STORAGE_KEY } from './pendingOrder';
import {
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    DESIGN_AREAS,
    FONT_OPTIONS,
    fromBoxFrame,
    normalizeDesignAreas,
    splitDesignAreas,
    toBoxFrame,
    HISTORY_LIMIT,
    PRODUCT_COLORS,
    PRODUCT_PRICE as DEFAULT_PRODUCT_PRICE,
    PRODUCT_VIEWS as DEFAULT_PRODUCT_VIEWS,
    SERIALIZED_PROPS,
} from './config';

function normalizeImageUrl(image) {
    if (!image) return null;
    if (/^https?:\/\//i.test(image)) {
        const imageUrl = new URL(image);
        if (['localhost', '127.0.0.1'].includes(imageUrl.hostname)) {
            return `${imageUrl.pathname}${imageUrl.search}`;
        }
        return image;
    }
    return image.startsWith('/') ? image : `/${image}`;
}

function buildProductViewsFromPayload(payload) {
    const gallery = Array.isArray(payload.image_gallery) ? payload.image_gallery : [];
    const frontUrl = normalizeImageUrl(payload.cover_image_url || gallery[0]);
    if (!frontUrl) return null;

    const backUrl = normalizeImageUrl(gallery.find((image) => normalizeImageUrl(image) !== frontUrl));

    return backUrl
        ? [
            { id: 'front', label: 'Front', url: frontUrl },
            { id: 'back', label: 'Back', url: backUrl },
        ]
        : [{ id: 'front', label: 'Front', url: frontUrl }];
}

// Both maps are keyed by each color option's raw `token` (see ApiProductController::buildColorOptions):
// `color_personalizer_images` holds the admin's dedicated { front, back } personalizer picks, and
// `color_variant_images` the color's gallery images (1st = front, 2nd = back), used as a fallback.
// Builds a front/back view pair per color so switching colors swaps the canvas base image + thumbnails.
function buildColorViewsMap(payload) {
    const asObject = (value) => (value && typeof value === 'object' && !Array.isArray(value) ? value : {});
    const variantImages = asObject(payload.color_variant_images);
    const personalizerImages = asObject(payload.color_personalizer_images);

    const map = {};
    const tokens = new Set([...Object.keys(variantImages), ...Object.keys(personalizerImages)]);
    tokens.forEach((token) => {
        const picks = asObject(personalizerImages[token]);
        const pickedFront = normalizeImageUrl(picks.front);
        const pickedBack = normalizeImageUrl(picks.back);
        const hasPicks = Boolean(pickedFront || pickedBack);
        const colorImages = (Array.isArray(variantImages[token]) ? variantImages[token] : [])
            .map(normalizeImageUrl)
            .filter(Boolean);

        const frontUrl = pickedFront || colorImages[0];
        if (!frontUrl) return;

        // Once the admin picks personalizer images, don't borrow a gallery photo as the back.
        const backCandidate = hasPicks ? pickedBack : colorImages[1];
        // Only add a distinct 'back' thumbnail when it differs from the front — otherwise a
        // single image would show up duplicated as both front and back.
        const backUrl = backCandidate && backCandidate !== frontUrl ? backCandidate : null;
        map[token] = backUrl
            ? [
                { id: 'front', label: 'Front', url: frontUrl },
                { id: 'back', label: 'Back', url: backUrl },
            ]
            : [{ id: 'front', label: 'Front', url: frontUrl }];
    });

    return map;
}

// Each color's own gallery photos (`color_variant_images`, keyed by the color option's `token`),
// usually a model wearing that color: the mockup preview prints the design onto them.
function buildColorPhotosMap(payload) {
    const variantImages = payload.color_variant_images;
    if (!variantImages || typeof variantImages !== 'object' || Array.isArray(variantImages)) return {};

    return Object.fromEntries(Object.entries(variantImages).map(([token, images]) => [
        token,
        (Array.isArray(images) ? images : []).map(normalizeImageUrl).filter(Boolean),
    ]));
}

// Picks the price tier whose quantity range contains the selected quantity, preferring the
// "Guest" status tier since there's no logged-in customer distinction on the storefront.
function resolveUnitPrice(stagePrices, quantity, basePrice) {
    if (!Array.isArray(stagePrices) || stagePrices.length === 0) return basePrice;

    const matches = stagePrices.filter((row) => (
        Number(quantity) >= Number(row.minimum_quantity)
        && Number(quantity) <= Number(row.maximum_quantity)
    ));

    if (matches.length === 0) return basePrice;

    const preferred = matches.find((row) => row.status === 'Guest') || matches[0];
    return Number(preferred.price);
}

// The largest a single design element may be, in square inches: the top of the admin's
// personalizer price list (the largest print it prices), else DEFAULT_MAX_ELEMENT_AREA_SQIN (no
// tiers, or not loaded yet). The product's print areas set where elements go; this, how big.
function maxElementAreaSqIn(tiers) {
    const largest = Math.max(0, ...(Array.isArray(tiers) ? tiers : [])
        .map((tier) => Number(tier.maximum_size))
        .filter(Number.isFinite));
    return largest > 0 ? largest : DEFAULT_MAX_ELEMENT_AREA_SQIN;
}

// Picks the personalizer-price tier whose area range (square inches) contains the given
// component's area. If no configured tier covers it exactly (gaps or edges in admin setup),
// falls back to the tier with the closest boundary so pricing degrades gracefully instead of
// silently returning $0. Only returns 0 when no tiers are configured at all.
function resolveComponentPrice(areaSqIn, tiers) {
    if (!Array.isArray(tiers) || tiers.length === 0) return 0;

    const exactMatch = tiers.find((tier) => (
        areaSqIn >= Number(tier.minimum_size)
        && areaSqIn <= Number(tier.maximum_size)
    ));
    if (exactMatch) return Number(exactMatch.price);

    let closest = null;
    let closestDistance = Infinity;

    tiers.forEach((tier) => {
        const min = Number(tier.minimum_size);
        const max = Number(tier.maximum_size);
        const distance = areaSqIn < min ? min - areaSqIn : areaSqIn - max;

        if (distance < closestDistance) {
            closestDistance = distance;
            closest = tier;
        }
    });

    return closest ? Number(closest.price) : 0;
}

async function ensureCsrfCookie() {
    await fetch('/sanctum/csrf-cookie', {
        credentials: 'include',
        headers: {
            Accept: 'application/json',
            'X-Requested-With': 'XMLHttpRequest',
        },
    });
}

function readXsrfTokenFromCookie() {
    const match = document.cookie.match(/(?:^|; )XSRF-TOKEN=([^;]*)/);
    return match ? decodeURIComponent(match[1]) : '';
}

function isTextObject(object) {
    return object?.type === 'i-text' || object?.type === 'text';
}

function getLayerType(object) {
    if (isTextObject(object)) return 'text';
    if (object?.type === 'image') return 'image';
    return 'shape';
}

function getLayerLabel(object) {
    if (isTextObject(object)) {
        return object.text || 'Text layer';
    }

    if (object?.type === 'image') {
        return object.get?.('sourceName') || 'Image layer';
    }

    if (object?.type === 'circle') {
        return 'Circle';
    }

    if (object?.type === 'rect') {
        return 'Rectangle';
    }

    if (object?.type === 'triangle') {
        return 'Triangle';
    }

    if (object?.type === 'polygon' && object?.get?.('shapeKind') === 'star') {
        return 'Star';
    }

    return object?.get?.('layerName') || 'Shape';
}

function createStarPoints(outerRadius = 70, innerRadius = 32, points = 5) {
    const result = [];
    const step = Math.PI / points;

    for (let i = 0; i < points * 2; i += 1) {
        const radius = i % 2 === 0 ? outerRadius : innerRadius;
        const angle = i * step - Math.PI / 2;

        result.push({
            x: Math.cos(angle) * radius,
            y: Math.sin(angle) * radius,
        });
    }

    return result;
}

function clampCurveAmount(value) {
    return Math.max(-160, Math.min(160, Number(value) || 0));
}

function applyCurvedText(textObject) {
    if (!isTextObject(textObject)) return;

    const curveEnabled = textObject.get?.('curveEnabled') === true;
    const curveAmount = clampCurveAmount(textObject.get?.('curveAmount'));

    if (!curveEnabled || Math.abs(curveAmount) < 2) {
        textObject.set({ path: undefined });
        return;
    }

    const baseWidth = Math.max(40, Number(textObject.width || 0));
    const halfChord = baseWidth / 2;
    const sagitta = Math.max(8, Math.abs(curveAmount));
    const radius = (halfChord * halfChord) / (2 * sagitta) + sagitta / 2;
    const sweep = curveAmount > 0 ? 0 : 1;

    const curvePath = new Path(
        `M ${-halfChord} 0 A ${radius} ${radius} 0 0 ${sweep} ${halfChord} 0`,
        { visible: false, evented: false }
    );

    textObject.set({
        path: curvePath,
        pathAlign: 'center',
        pathSide: 'left',
        pathStartOffset: 0,
        curveAmount,
    });
}

function normalizeCurvedTextScale(textObject, action = 'scale') {
    if (!isTextObject(textObject) || textObject.get?.('curveEnabled') !== true) return;

    const scaleX = Math.max(0.1, Number(textObject.scaleX || 1));
    const scaleY = Math.max(0.1, Number(textObject.scaleY || 1));
    let resizeRatio = (scaleX + scaleY) / 2;

    if (action === 'scaleY') {
        resizeRatio = scaleY;
    }

    resizeRatio = Math.max(0.25, Math.min(4, resizeRatio));

    const nextFontSize = Math.max(6, Math.min(320, Math.round(Number(textObject.fontSize || 24) * resizeRatio)));

    textObject.set({
        fontSize: nextFontSize,
        scaleX: 1,
        scaleY: 1,
    });
}

const UPLOADED_DESIGNS_STORAGE_KEY = 'personalizer:uploadedDesigns';
const CANVAS_DRAFT_STORAGE_KEY = 'personalizer:canvasDraft';
const IMAGE_LAYERS_STORAGE_KEY = 'personalizer:imageLayersDraft';

// Canvas drafts are kept per product, so a design started on one product doesn't appear on another.
function productDraftKey(baseKey, productSlug) {
    return productSlug ? `${baseKey}:${productSlug}` : baseKey;
}

// Cached base64 previews can be several MB each (2x-scaled PNGs for both views), which can push
// the combined payload past the browser's storage quota. Try the full payload first (so previews
// render instantly without waiting on the server-hosted URLs); if that throws, fall back to a
// stripped payload that relies on the server URLs instead of failing the whole save.
function persistPendingOrder(orderDetails) {
    const fullPayload = JSON.stringify(orderDetails);
    const strippedPayload = JSON.stringify({
        ...orderDetails,
        cachedImageUrl: '',
        cachedFrontImageUrl: '',
        cachedBackImageUrl: '',
    });

    [sessionStorage, localStorage].forEach((storage) => {
        try {
            storage.setItem(PENDING_ORDER_STORAGE_KEY, fullPayload);
        } catch {
            try {
                storage.setItem(PENDING_ORDER_STORAGE_KEY, strippedPayload);
            } catch {
                // Give up silently for this storage - the order is already saved server-side.
            }
        }
    });
}
const PIXELS_PER_INCH = 96;
// Real-world size of the printable area on the garment, used to calibrate on-canvas measurements.
// Real size of the DEFAULT print area (config DESIGN_AREAS, the box used when a product has none of
// its own); it sets the garment's inch scale for every product. The box is portrait, 8:14, so it's
// 8 in wide by 14 in tall; with the two the other way round, widths read 1.75x too large and
// heights 1.75x too small (areas, and so prices, were unaffected).
const PRINT_AREA_WIDTH_IN = 8;
const PRINT_AREA_HEIGHT_IN = 14;
// Uploads are placed no larger than they print sharp at, unless that would be smaller than this.
const MIN_SHARP_PLACEMENT_WIDTH_IN = 2.5;
// Size limit of one design element when there's no price list to take it from (see
// maxElementAreaSqIn()).
const DEFAULT_MAX_ELEMENT_AREA_SQIN = 14;

function isBlobObjectUrl(url) {
    return typeof url === 'string' && url.startsWith('blob:');
}

// Long side, in pixels, of an image that has to be rasterized for upload (e.g. an SVG logo).
const RASTERIZED_IMAGE_SIDE = 4000;

/** `source` drawn as a large PNG: at least RASTERIZED_IMAGE_SIDE on its long side. */
function rasterizeImage(source) {
    return new Promise((resolve, reject) => {
        const image = new Image();
        image.onload = () => {
            const width = image.naturalWidth || RASTERIZED_IMAGE_SIDE;
            const height = image.naturalHeight || RASTERIZED_IMAGE_SIDE;
            const scale = Math.max(1, RASTERIZED_IMAGE_SIDE / Math.max(width, height));
            const canvas = document.createElement('canvas');
            canvas.width = Math.round(width * scale);
            canvas.height = Math.round(height * scale);
            canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height);
            canvas.toBlob((blob) => (blob ? resolve(blob) : reject(new Error('Unable to convert the image.'))), 'image/png');
        };
        image.onerror = () => reject(new Error('Unable to read the image.'));
        image.src = source;
    });
}

function readFileAsDataUrl(file) {
    return new Promise((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () => resolve(typeof reader.result === 'string' ? reader.result : '');
        reader.onerror = () => reject(new Error('Failed to read uploaded file.'));
        reader.readAsDataURL(file);
    });
}

function readStoredUploadedDesigns() {
    try {
        const storedDesigns = localStorage.getItem(UPLOADED_DESIGNS_STORAGE_KEY);
        if (!storedDesigns) return [];

        const parsed = JSON.parse(storedDesigns);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function normalizeSnapshotImageSources(snapshot) {
    const parsed = JSON.parse(snapshot);
    const objects = parsed?.canvas?.objects;

    if (!Array.isArray(objects)) {
        return snapshot;
    }

    const uploadedDesigns = readStoredUploadedDesigns();
    const uploadedDesignMap = new Map(
        uploadedDesigns
            .filter((design) => design && typeof design.id === 'string' && typeof design.url === 'string')
            .map((design) => [design.id, design.url])
    );

    let didChange = false;

    objects.forEach((object) => {
        if (object?.type !== 'image') return;

        const source = object.imageSource || object.src || uploadedDesignMap.get(object.designId) || '';
        const resolvedSource = isBlobObjectUrl(source) ? (uploadedDesignMap.get(object.designId) || '') : source;
        if (!resolvedSource || object.src === resolvedSource) return;

        object.src = resolvedSource;
        object.imageSource = resolvedSource;
        didChange = true;
    });

    // Drop only the specific images whose blob source couldn't be recovered; keep every other
    // object (text, shapes, other images) so a stale upload never wipes the whole design.
    const survivingObjects = objects.filter((object) => object?.type !== 'image' || !isBlobObjectUrl(object.src));
    if (survivingObjects.length !== objects.length) {
        parsed.canvas.objects = survivingObjects;
        didChange = true;
    }

    return didChange ? JSON.stringify(parsed) : snapshot;
}

function readStoredImageLayerDrafts(storageKey = IMAGE_LAYERS_STORAGE_KEY) {
    try {
        const storedLayers = localStorage.getItem(storageKey);
        if (!storedLayers) return [];

        const parsed = JSON.parse(storedLayers);
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

function normalizeColorForInput(value, fallback = '#ffffff') {
    if (typeof value !== 'string') return fallback;

    const trimmed = value.trim();
    if (/^#[0-9a-fA-F]{6}$/.test(trimmed)) {
        return trimmed;
    }

    const shortHex = trimmed.match(/^#[0-9a-fA-F]{3}$/);
    if (shortHex) {
        const [, hex] = shortHex;
        return `#${hex[0]}${hex[0]}${hex[1]}${hex[1]}${hex[2]}${hex[2]}`;
    }

    const rgbMatch = trimmed.match(/^rgba?\(([^)]+)\)$/i);
    if (!rgbMatch) return fallback;

    const [r = 255, g = 255, b = 255] = rgbMatch[1]
        .split(',')
        .map((part) => Number(part.trim()));

    const toHex = (channel) => {
        const clamped = Math.max(0, Math.min(255, Number.isFinite(channel) ? channel : 255));
        return Math.round(clamped).toString(16).padStart(2, '0');
    };

    return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

/**
 * The colour the shopper picked on the product page (`requested`, { token, label }) among the
 * product's `colors`, when it has its own personalizer front/back photos (in `colorViews`); else
 * null.
 */
function findRequestedColor(colors, colorViews, requested) {
    if (!requested) return null;
    const label = String(requested.label || '').toLowerCase();
    const color = colors.find((item) => String(item.token) === String(requested.token))
        || colors.find((item) => label && String(item.label || '').toLowerCase() === label);
    return color && colorViews?.[color.token]?.length ? color : null;
}

/**
 * Product customizer, shown on the storefront product page (ProductCustomizerSection) for the
 * product `productSlug`. It's the only place the personalizer runs. It opens on `requestedColor`
 * ({ token, label }, the colour picked on the page) when given, a saved draft's design carried
 * over onto it, and switches to it when it changes.
 *
 * With `bulkOrder`, it was opened from the bulk order popup to make a design: a bar offers to save
 * it and go back, calling `onReturnToBulkOrder(designId)` (null when going back without saving).
 */
export default function Features({ productSlug, requestedColor = null, bulkOrder = false, onReturnToBulkOrder } = {}) {
    const navigate = useNavigate();
    const canvasDraftKey = productDraftKey(CANVAS_DRAFT_STORAGE_KEY, productSlug);
    const imageLayersDraftKey = productDraftKey(IMAGE_LAYERS_STORAGE_KEY, productSlug);
    const canvasRef = useRef(null);
    const fabricRef = useRef(null);
    const productRef = useRef(null);
    const fileInputRef = useRef(null);
    const activeViewRef = useRef('front');
    const historyRef = useRef([]);
    const redoRef = useRef([]);
    const isRestoringRef = useRef(false);
    const uploadedDesignsRef = useRef([]);
    const sizeLabelRef = useRef(null);
    const hasInitializedRef = useRef(false);
    const baseLoadIdRef = useRef(0);
    // Read through a ref: the fabric event handlers are bound once, before the product loads.
    const designAreasRef = useRef({});
    // Read through a ref by the product load and the first canvas load, which finish later.
    const requestedColorRef = useRef(requestedColor);
    requestedColorRef.current = requestedColor;
    const personalizerPriceTiersRef = useRef([]);
    // Print-quality analysis per uploaded image (keyed by design id or image source); the
    // measurement is size-independent, so it's done once and re-graded as the image is resized.
    const printAnalysisRef = useRef(new Map());

    const [isReady, setIsReady] = useState(false);
    const [activeTool, setActiveTool] = useState('upload');
    const [activeView, setActiveView] = useState('front');
    const [productColor, setProductColor] = useState('black');
    const [productInfo, setProductInfo] = useState(null);
    const [selectedSize, setSelectedSize] = useState('');
    const [isProductLoading, setIsProductLoading] = useState(Boolean(productSlug));
    const [draftText, setDraftText] = useState('THE UNKNOWN');
    const [draftFontFamily, setDraftFontFamily] = useState('Montserrat');
    const [draftFontSize, setDraftFontSize] = useState(34);
    const [draftTextColor, setDraftTextColor] = useState('#ffffff');
    const [draftShapeColor, setDraftShapeColor] = useState('#ffffff');
    const [uploadedDesigns, setUploadedDesigns] = useState([]);
    const [selectedDesignId, setSelectedDesignId] = useState(null);
    const [layers, setLayers] = useState([]);
    const [usedDesignIds, setUsedDesignIds] = useState(new Set());
    const [selectedObjectId, setSelectedObjectId] = useState(null);
    const [isSaving, setIsSaving] = useState(false);
    const [savedUrl, setSavedUrl] = useState('');
    // Image the customer is being asked to replace (too low quality to print), or null.
    const [qualityReview, setQualityReview] = useState(null);
    const [orderQuantity, setOrderQuantity] = useState(1);
    const [canUndo, setCanUndo] = useState(false);
    const [canRedo, setCanRedo] = useState(false);
    const [personalizerPriceTiers, setPersonalizerPriceTiers] = useState([]);
    const [designPrice, setDesignPrice] = useState(0);
    const [designBreakdown, setDesignBreakdown] = useState([]);

    useEffect(() => {
        const controller = new AbortController();

        fetch('/api/public/personalizer-prices', {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
        })
            .then((response) => (response.ok ? response.json() : []))
            .then((payload) => setPersonalizerPriceTiers(Array.isArray(payload) ? payload : []))
            .catch((error) => {
                if (error.name !== 'AbortError') setPersonalizerPriceTiers([]);
            });

        return () => controller.abort();
    }, []);

    useEffect(() => {
        personalizerPriceTiersRef.current = personalizerPriceTiers;
    }, [personalizerPriceTiers]);

    const productPrice = useMemo(() => {
        if (!productInfo?.basePrice && productInfo?.basePrice !== 0) return DEFAULT_PRODUCT_PRICE;

        const unitPrice = resolveUnitPrice(productInfo.stagePrices, orderQuantity, productInfo.basePrice);
        return `$${unitPrice.toFixed(2)}`;
    }, [productInfo, orderQuantity]);
    const productName = productInfo?.name || '';
    const productColors = productInfo?.colors?.length ? productInfo.colors : PRODUCT_COLORS;

    // The canvas always works on a color's front/back personalizer set: the selected color's own,
    // else the first color that has one. The cover/gallery pair is only a last resort — it is
    // usually two different colors' fronts, not a front and a back.
    const colorViewsByToken = productInfo?.colorViews || {};
    const getViewsForColor = (colorId) => {
        const token = productColors.find((color) => color.id === colorId)?.token;
        return token && colorViewsByToken[token]?.length ? colorViewsByToken[token] : null;
    };
    const resolveProductViews = (colorId) => getViewsForColor(colorId)
        || productColors.map((color) => getViewsForColor(color.id)).find(Boolean)
        || productInfo?.views
        || DEFAULT_PRODUCT_VIEWS;
    const productViews = resolveProductViews(productColor);
    const getColorPhotos = (colorId) => {
        const token = productColors.find((color) => color.id === colorId)?.token;
        return (token && productInfo?.colorPhotos?.[token]) || [];
    };

    useEffect(() => {
        if (!productSlug) {
            setIsProductLoading(false);
            return undefined;
        }

        const controller = new AbortController();
        setIsProductLoading(true);

        fetch(`/api/public/products/${encodeURIComponent(productSlug)}`, {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
        })
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error('Product not found.'))))
            .then((payload) => {
                const views = buildProductViewsFromPayload(payload);
                const colors = Array.isArray(payload.colors) ? payload.colors : [];
                const sizes = (Array.isArray(payload.size_options) ? payload.size_options : [])
                    .slice()
                    .sort((a, b) => (Number(a.position) || 0) - (Number(b.position) || 0))
                    .map((option) => String(option.label || option.token || '').trim())
                    .filter(Boolean);
                const colorViews = buildColorViewsMap(payload);
                const designAreas = normalizeDesignAreas(payload.personalizer_design_areas);
                designAreasRef.current = designAreas;
                setProductInfo({
                    id: Number(payload.id || payload.product_id) || 0,
                    name: payload.name || '',
                    price: payload.price ? `$${Number(payload.price).toFixed(2)}` : '',
                    basePrice: Number(payload.price || 0),
                    stagePrices: Array.isArray(payload.stage_prices) ? payload.stage_prices : [],
                    views,
                    colors,
                    colorViews,
                    colorPhotos: buildColorPhotosMap(payload),
                    designAreas,
                    sizes,
                });
                // Start on the colour picked on the product page, else the first color that has
                // its own front/back set, so the selected swatch matches the garment shown on the
                // canvas.
                const initialColor = findRequestedColor(colors, colorViews, requestedColorRef.current)
                    || colors.find((color) => colorViews[color.token]?.length)
                    || colors[0];
                if (initialColor) setProductColor(initialColor.id);
                setSelectedSize(sizes[0] || '');
            })
            .catch((error) => {
                if (error.name !== 'AbortError') setProductInfo(null);
            })
            .finally(() => {
                if (!controller.signal.aborted) setIsProductLoading(false);
            });

        return () => controller.abort();
    }, [productSlug]);

    // "Start Personalizing" clicked again, with another colour picked: switch to it (the design
    // stays). The first one is handled by the product load and the first canvas load.
    useEffect(() => {
        if (!hasInitializedRef.current) return;
        const color = findRequestedColor(productColors, colorViewsByToken, requestedColor);
        if (color) setProductColor(color.id);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [requestedColor]);

    const activeTextLayers = useMemo(
        () => layers.filter((layer) => layer.type === 'text'),
        [layers]
    );

    const activeImageLayers = useMemo(
        () => layers.filter((layer) => layer.type === 'image'),
        [layers]
    );

    const activeShapeLayers = useMemo(
        () => layers.filter((layer) => layer.type === 'shape'),
        [layers]
    );

    // Print quality per uploaded design on this side (the worst of its placements), for the
    // uploads list.
    const uploadPrintQuality = useMemo(() => {
        const byDesign = {};
        activeImageLayers.forEach((layer) => {
            if (!layer.designId || !layer.printQuality) return;
            const current = byDesign[layer.designId];
            if (!current || layer.printQuality.dpi < current.dpi) byDesign[layer.designId] = layer.printQuality;
        });
        return byDesign;
    }, [activeImageLayers]);

    const selectedTextLayer = useMemo(
        () => activeTextLayers.find((layer) => layer.id === selectedObjectId) || null,
        [activeTextLayers, selectedObjectId]
    );

    const selectedShapeLayer = useMemo(
        () => activeShapeLayers.find((layer) => layer.id === selectedObjectId) || null,
        [activeShapeLayers, selectedObjectId]
    );

    useEffect(() => {
        if (!selectedTextLayer) return;

        setDraftText(selectedTextLayer.text || '');
        setDraftFontFamily(selectedTextLayer.fontFamily || 'Montserrat');
        setDraftFontSize(Number(selectedTextLayer.fontSize || 24));
        setDraftTextColor(selectedTextLayer.fill || '#111111');
    }, [selectedTextLayer]);

    useEffect(() => {
        if (!selectedShapeLayer) return;

        setDraftShapeColor(normalizeColorForInput(selectedShapeLayer.fill, '#ffffff'));
    }, [selectedShapeLayer]);

    const updateHistoryFlags = () => {
        setCanUndo(historyRef.current.length > 1);
        setCanRedo(redoRef.current.length > 0);
    };

    const getCanvas = () => fabricRef.current;

    const toCanvasBox = (box) => ({
        left: box.left * CANVAS_WIDTH,
        top: box.top * CANVAS_HEIGHT,
        width: box.width * CANVAS_WIDTH,
        height: box.height * CANVAS_HEIGHT,
        ...(box.angle ? { angle: box.angle } : {}),
    });

    // A view can have several print areas (e.g. a vest's two chest panels either side of the zip, or
    // a shorts' legs, each turned along its leg), in canvas pixels: the product's own, else the
    // default box.
    const getDesignAreas = (viewId = activeViewRef.current) => {
        const { printable } = splitDesignAreas(designAreasRef.current[viewId]);
        const areas = printable.length ? printable : [DESIGN_AREAS[viewId]].filter(Boolean);
        if (!areas.length) {
            return [{ left: 0, top: 0, width: CANVAS_WIDTH, height: CANVAS_HEIGHT }];
        }

        return areas.map(toCanvasBox);
    };

    // No-print zones inside the print areas (e.g. a polo's button placket), in canvas pixels.
    const getExcludedAreas = (viewId = activeViewRef.current) => (
        splitDesignAreas(designAreasRef.current[viewId]).excluded.map(toCanvasBox)
    );

    /** The element's on-canvas bounding box (rotation included), or null before it has coords. */
    const getObjectBounds = (object) => {
        object.setCoords();
        const coords = object.getCoords?.();
        if (!coords || coords.length === 0) return null;

        const xs = coords.map((point) => point.x);
        const ys = coords.map((point) => point.y);
        return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    };

    // Half a pixel of slack, so an element resting exactly on an edge doesn't count as crossing it.
    const EDGE_TOLERANCE = 0.5;
    const overlapsBox = (bounds, box) => bounds.right > box.left + EDGE_TOLERANCE
        && bounds.left < box.left + box.width - EDGE_TOLERANCE
        && bounds.bottom > box.top + EDGE_TOLERANCE
        && bounds.top < box.top + box.height - EDGE_TOLERANCE;
    /** The extent of `points` in a print area's own frame (around its centre, along its sides). */
    const boundsInArea = (points, area) => {
        const local = points.map((point) => toBoxFrame(area, point.x, point.y));
        const xs = local.map((point) => point.x);
        const ys = local.map((point) => point.y);
        return { left: Math.min(...xs), right: Math.max(...xs), top: Math.min(...ys), bottom: Math.max(...ys) };
    };

    /** Whether all of `points` (an element's corners) lie in a print area, turned or not. */
    const pointsWithinArea = (points, area) => {
        const bounds = boundsInArea(points, area);
        return bounds.left >= -area.width / 2 - EDGE_TOLERANCE
            && bounds.right <= area.width / 2 + EDGE_TOLERANCE
            && bounds.top >= -area.height / 2 - EDGE_TOLERANCE
            && bounds.bottom <= area.height / 2 + EDGE_TOLERANCE;
    };

    /** The element's corners on the canvas (rotation included), or null before it has coords. */
    const getObjectCorners = (object) => {
        object.setCoords();
        const coords = object.getCoords?.();
        return coords?.length ? coords : null;
    };

    // Pushes the element off any no-print zone it overlaps: the shortest way (left, right, up or
    // down) that keeps it inside its print area. Left where it is if it can't fit beside the zone.
    const moveOutOfExcludedAreas = (object, area, viewId) => {
        getExcludedAreas(viewId).forEach((zone) => {
            const bounds = getObjectBounds(object);
            if (!bounds || !overlapsBox(bounds, zone)) return;

            const corners = getObjectCorners(object);
            const move = [
                { x: zone.left - bounds.right, y: 0 },
                { x: zone.left + zone.width - bounds.left, y: 0 },
                { x: 0, y: zone.top - bounds.bottom },
                { x: 0, y: zone.top + zone.height - bounds.top },
            ]
                .filter(({ x, y }) => pointsWithinArea(corners.map((point) => ({ x: point.x + x, y: point.y + y })), area))
                .sort((first, second) => (Math.abs(first.x) + Math.abs(first.y)) - (Math.abs(second.x) + Math.abs(second.y)))[0];
            if (!move) return;

            object.left += move.x;
            object.top += move.y;
            object.setCoords();
        });
    };

    // The print area an element belongs to: the one nearest its centre (`target` is a canvas object
    // or a { left, top } point), so dragging a design across the gap moves it into the other area.
    // Without a target (a new element), the view's first area.
    const getDesignArea = (viewId = activeViewRef.current, target = null) => {
        const areas = getDesignAreas(viewId);
        const point = typeof target?.getCenterPoint === 'function'
            ? target.getCenterPoint()
            : { x: target?.left, y: target?.top };
        if (areas.length === 1 || !Number.isFinite(point?.x) || !Number.isFinite(point?.y)) return areas[0];

        const distance = (area) => {
            const local = toBoxFrame(area, point.x, point.y);
            return Math.hypot(
                Math.max(Math.abs(local.x) - area.width / 2, 0),
                Math.max(Math.abs(local.y) - area.height / 2, 0),
            );
        };
        return areas.reduce((nearest, area) => (distance(area) < distance(nearest) ? area : nearest));
    };

    // An element dragged into another print area while still turned along the one it came from (e.g.
    // from one shorts leg to the other) is turned along this one instead. One the customer turned
    // themselves is left as it is.
    const turnAlongArea = (object) => {
        if (!object || object.get?.('isBaseImage')) return;
        const viewId = object.get?.('viewId') || activeViewRef.current;
        const areas = getDesignAreas(viewId);
        if (areas.length < 2) return;

        const area = getDesignArea(viewId, object);
        const angle = ((((object.angle || 0) + 180) % 360) + 360) % 360 - 180;
        const matches = (other) => Math.abs((other.angle || 0) - angle) < 0.5;
        if (matches(area) || !areas.some((other) => other !== area && matches(other))) return;

        object.set('angle', area.angle || 0);
        object.setCoords();
    };

    // Where a new element goes: the middle of the view's first print area, turned along it.
    const getDesignAreaCenter = (viewId = activeViewRef.current) => {
        const area = getDesignArea(viewId);
        if (!area) {
            return { left: CANVAS_WIDTH / 2, top: CANVAS_HEIGHT / 2, angle: 0 };
        }

        return {
            left: area.left + area.width / 2,
            top: area.top + area.height / 2,
            angle: area.angle || 0,
        };
    };

    const fitObjectToArea = (object, viewId = activeViewRef.current, area = getDesignArea(viewId, object)) => {
        if (!object || object.get?.('isBaseImage')) return;
        if (!area) return;

        const padding = 0;
        const maxWidth = Math.max(24, area.width - padding * 2);
        const maxHeight = Math.max(24, area.height - padding * 2);
        // In a turned area, the element's extent along the area's sides (as it's turned itself).
        const turned = area.angle ? getObjectCorners(object) : null;
        const extent = turned ? boundsInArea(turned, area) : null;
        const scaledWidth = extent ? extent.right - extent.left : (object.getScaledWidth?.() || object.getBoundingRect().width);
        const scaledHeight = extent ? extent.bottom - extent.top : (object.getScaledHeight?.() || object.getBoundingRect().height);

        if (!scaledWidth || !scaledHeight) return;

        const ratio = Math.min(maxWidth / scaledWidth, maxHeight / scaledHeight, 1);
        if (ratio < 0.9999) {
            object.scaleX = (object.scaleX || 1) * ratio;
            object.scaleY = (object.scaleY || 1) * ratio;
            object.setCoords();
        }
    };
    const clampObjectToArea = (object, options = {}) => {
        const { shouldFit = false } = options;
        if (!object || object.get?.('isBaseImage')) return;

        const viewId = object.get?.('viewId') || activeViewRef.current;
        // Picked before fitting, so shrinking the element can't switch it to another area.
        const area = getDesignArea(viewId, object);
        if (!area) return;

        if (shouldFit) {
            fitObjectToArea(object, viewId, area);
        }

        const coords = getObjectCorners(object);
        if (!coords) return;

        // Worked out along the area's sides (around its centre), so a turned area holds it too.
        const { left, right, top, bottom } = boundsInArea(coords, area);
        const halfWidth = area.width / 2;
        const halfHeight = area.height / 2;

        let deltaX = 0;
        let deltaY = 0;

        if (left < -halfWidth) {
            deltaX = -halfWidth - left;
        } else if (right > halfWidth) {
            deltaX = halfWidth - right;
        }

        if (top < -halfHeight) {
            deltaY = -halfHeight - top;
        } else if (bottom > halfHeight) {
            deltaY = halfHeight - bottom;
        }

        if (deltaX || deltaY) {
            const move = fromBoxFrame(area, deltaX, deltaY);
            object.left += move.x;
            object.top += move.y;
            object.setCoords();
        }

        moveOutOfExcludedAreas(object, area, viewId);
    };

    const getFittedFontSize =(object, requestedFontSize, viewId = activeViewRef.current) => {
        const area = getDesignArea(viewId, object);
        if (!area) return requestedFontSize;

        const previousFontSize = object.fontSize;
        const previousScaleX = object.scaleX;
        const previousScaleY = object.scaleY;

        // Measure at scale 1 so growth is limited by fontSize itself, not a compounding scale factor.
        object.set({ fontSize: requestedFontSize, scaleX: 1, scaleY: 1 });
        const width = object.getScaledWidth?.() || object.width || 0;
        const height = object.getScaledHeight?.() || object.height || 0;
        object.set({ fontSize: previousFontSize, scaleX: previousScaleX, scaleY: previousScaleY });

        if (!width || !height) return requestedFontSize;

        const { pxPerInchX, pxPerInchY } = getPxPerInch(viewId);
        const areaSqIn = (width / pxPerInchX) * (height / pxPerInchY);
        const maxAreaSqIn = maxElementAreaSqIn(personalizerPriceTiersRef.current);
        const areaRatio = areaSqIn > maxAreaSqIn ? Math.sqrt(maxAreaSqIn / areaSqIn) : 1;

        const ratio = Math.min(area.width / width, area.height / height, areaRatio, 1);
        if (ratio >= 1) return requestedFontSize;

        return Math.max(6, Math.floor(requestedFontSize * ratio));
    };

    const hideSizeLabel = () => {
        const canvas = getCanvas();
        const label = sizeLabelRef.current;
        if (!label) return;

        sizeLabelRef.current = null;
        canvas?.remove(label);
        canvas?.renderAll();
    };

    // Calibrated on the default box, not the product's own print area: a bigger print area covers
    // more of the garment, it doesn't make an inch smaller (which would shrink sizes and prices).
    const getPxPerInch = (viewId = activeViewRef.current) => {
        const area = DESIGN_AREAS[viewId] || DESIGN_AREAS.front;
        return {
            pxPerInchX: area?.width ? (area.width * CANVAS_WIDTH) / PRINT_AREA_WIDTH_IN : PIXELS_PER_INCH,
            pxPerInchY: area?.height ? (area.height * CANVAS_HEIGHT) / PRINT_AREA_HEIGHT_IN : PIXELS_PER_INCH,
        };
    };

    /** Measured detail of a picture (cached per design / source), or null if it can't be read. */
    const getCachedAnalysis = (key, element) => {
        if (!key || !element) return null;

        if (!printAnalysisRef.current.has(key)) {
            let analysis = null;
            try {
                analysis = analyzeImage(element);
            } catch {
                // Unreadable (e.g. cross-origin without CORS): no grade rather than a wrong one.
            }
            printAnalysisRef.current.set(key, analysis);
        }

        return printAnalysisRef.current.get(key);
    };

    const getImageAnalysis = (object) => {
        if (!object || object.get?.('layerType') !== 'image') return null;
        return getCachedAnalysis(object.get?.('designId') || object.get?.('imageSource'), object.getElement?.());
    };

    /** Print quality of an image layer at its current size on the garment, or null. */
    const getImagePrintQuality = (object) => {
        const analysis = getImageAnalysis(object);
        if (!analysis) return null;

        const { pxPerInchX, pxPerInchY } = getPxPerInch(object.get?.('viewId') || activeViewRef.current);
        return printQuality(
            analysis,
            (object.getScaledWidth?.() || 0) / pxPerInchX,
            (object.getScaledHeight?.() || 0) / pxPerInchY,
        );
    };

    /**
     * Opens the "too low quality" prompt for an image layer when it would print blurry (and warns
     * when it may print a little soft, unless `quiet`).
     */
    const reviewPrintQuality = (object, { beforeOrder = false, quiet = false } = {}) => {
        const quality = getImagePrintQuality(object);
        if (!quality) return quality;

        if (quality.level === 'poor') {
            const { pxPerInchX, pxPerInchY } = getPxPerInch(object.get?.('viewId') || activeViewRef.current);
            setQualityReview({
                objectId: object.get?.('objectId'),
                designId: object.get?.('designId') || null,
                name: object.get?.('sourceName') || 'Uploaded image',
                url: object.get?.('imageSource') || '',
                view: object.get?.('viewId') || activeViewRef.current,
                analysis: getImageAnalysis(object),
                quality,
                widthIn: (object.getScaledWidth?.() || 0) / pxPerInchX,
                heightIn: (object.getScaledHeight?.() || 0) / pxPerInchY,
                beforeOrder,
            });
        } else if (quality.level === 'fair' && !beforeOrder && !quiet) {
            toast.warning(`This image may print slightly soft at this size (${quality.dpi} DPI). A larger, sharper image will look better.`);
        }

        return quality;
    };

    /**
     * Images that would print blurry at their current size (only ones that will actually be
     * printed: visible and inside the print area). Ordering is blocked until they're fixed.
     */
    const findUnprintableImages = () => productViews.flatMap((view) => getViewObjects(view.id)
        .filter((object) => object.get?.('layerType') === 'image'
            && object.get?.('hiddenByUser') !== true
            && object.get?.('outOfBounds') !== true)
        .filter((object) => getImagePrintQuality(object)?.level === 'poor'));

    /** True when every printed image is sharp enough; otherwise prompts about the first that isn't. */
    const ensurePrintableImages = () => {
        const [first] = findUnprintableImages();
        if (!first) return true;
        reviewPrintQuality(first, { beforeOrder: true });
        return false;
    };

    // Prices each design element (across both views) by its own area in square inches (same
    // metric as the maxElementAreaSqIn() limit), looked up against the admin-configured
    // personalizer price tiers, then sums them for the design total. Also groups same-size
    // components together (e.g. "14 in² x2 = $30") for the breakdown display.
    const computeDesignPrice = () => {
        const components = productViews.flatMap((view) => getViewObjects(view.id).map((object) => {
            const widthPx = object.getScaledWidth?.() || 0;
            const heightPx = object.getScaledHeight?.() || 0;
            const { pxPerInchX, pxPerInchY } = getPxPerInch(view.id);
            const widthIn = widthPx / pxPerInchX;
            const heightIn = heightPx / pxPerInchY;
            const areaSqIn = Number((widthIn * heightIn).toFixed(2));
            const price = resolveComponentPrice(areaSqIn, personalizerPriceTiersRef.current);

            return {
                view: view.id,
                type: getLayerType(object),
                label: getLayerLabel(object),
                area_sq_in: areaSqIn,
                price,
            };
        }));

        const total = components.reduce((sum, component) => sum + component.price, 0);

        const groupsBySize = new Map();
        components.forEach((component) => {
            const sizeKey = Math.round(component.area_sq_in);
            const existing = groupsBySize.get(sizeKey);

            if (existing) {
                existing.count += 1;
                existing.lineTotal += component.price;
            } else {
                groupsBySize.set(sizeKey, { size: sizeKey, count: 1, unitPrice: component.price, lineTotal: component.price });
            }
        });

        const breakdown = Array.from(groupsBySize.values()).sort((a, b) => b.size - a.size);

        return { total, components, breakdown };
    };

    const clampObjectAreaToLimit = (object, viewId = activeViewRef.current) => {
        if (!object) return;

        const widthPx = object.getScaledWidth?.() || 0;
        const heightPx = object.getScaledHeight?.() || 0;
        if (!widthPx || !heightPx) return;

        const { pxPerInchX, pxPerInchY } = getPxPerInch(viewId);
        const areaSqIn = (widthPx / pxPerInchX) * (heightPx / pxPerInchY);

        const maxAreaSqIn = maxElementAreaSqIn(personalizerPriceTiersRef.current);
        if (areaSqIn <= maxAreaSqIn) return;

        // Shrink uniformly (keeps aspect ratio) so the total area matches the limit exactly.
        const ratio = Math.sqrt(maxAreaSqIn / areaSqIn);
        object.set({
            scaleX: (object.scaleX || 1) * ratio,
            scaleY: (object.scaleY || 1) * ratio,
        });
        object.setCoords();
    };

    const showSizeLabel = (object) => {
        const canvas = getCanvas();
        if (!canvas || !object || object.get?.('isBaseImage')) return;

        object.setCoords();
        const widthPx = object.getScaledWidth?.() || 0;
        const heightPx = object.getScaledHeight?.() || 0;

        const viewId = object.get?.('viewId') || activeViewRef.current;
        const { pxPerInchX, pxPerInchY } = getPxPerInch(viewId);

        const widthIn = widthPx / pxPerInchX;
        const heightIn = heightPx / pxPerInchY;
        const areaSqIn = widthIn * heightIn;

        const bounds = object.getBoundingRect();
        // Images also show their print resolution at this size, coloured by quality.
        const quality = getImagePrintQuality(object);
        const text = `${widthIn.toFixed(2)} × ${heightIn.toFixed(2)} in  •  ${areaSqIn.toFixed(2)} in²`
            + (quality ? `  •  ${quality.dpi} DPI${quality.level === 'poor' ? ' (too low)' : ''}` : '');
        const labelColor = quality?.level === 'poor' ? '#b91c1c' : quality?.level === 'fair' ? '#b45309' : '#18181b';

        let label = sizeLabelRef.current;
        if (!label) {
            label = new IText(text, {
                fontSize: 13,
                fontFamily: 'sans-serif',
                fill: '#ffffff',
                backgroundColor: '#18181b',
                selectable: false,
                evented: false,
                hasControls: false,
                hasBorders: false,
                originX: 'center',
                originY: 'top',
                excludeFromExport: true,
            });
            label.set({ objectId: 'size-label', isSizeLabel: true });
            sizeLabelRef.current = label;
            canvas.add(label);
        }

        label.set({
            text,
            backgroundColor: labelColor,
            left: bounds.left + bounds.width / 2,
            top: bounds.top + bounds.height + 8,
        });
        label.setCoords();
        canvas.bringObjectToFront(label);
        canvas.renderAll();
    };

    // Images aren't held inside the print area (they hide when dragged out of it), but one that is
    // inside is kept off no-print zones, so it slides around them instead of vanishing.
    const keepImageOffExcludedAreas = (object) => {
        const viewId = object.get?.('viewId') || activeViewRef.current;
        const area = getDesignArea(viewId, object);
        const corners = getObjectCorners(object);
        if (!area || !corners || !pointsWithinArea(corners, area)) return;

        moveOutOfExcludedAreas(object, area, viewId);
    };

    /** Whether the element lies wholly inside one of the view's print areas, clear of no-print zones. */
    const isObjectInsideArea = (object, viewId = activeViewRef.current) => {
        if (!object) return true;

        const corners = getObjectCorners(object);
        const bounds = getObjectBounds(object);
        if (!corners || !bounds) return true;

        return getDesignAreas(viewId).some((area) => pointsWithinArea(corners, area))
            && !getExcludedAreas(viewId).some((zone) => overlapsBox(bounds, zone));
    };

    const updateImageVisibilityByArea = (object, viewId = activeViewRef.current) => {
        if (!object || object.get?.('layerType') !== 'image') return;

        const objectViewId = object.get?.('viewId') || activeViewRef.current;
        if (objectViewId !== viewId) {
            object.set('visible', false);
            object.set('opacity', 0);
            object.set('outOfBounds', false);
            return;
        }

        const inArea = isObjectInsideArea(object, viewId);
        const manuallyHidden = object.get?.('hiddenByUser') === true;

        object.set('outOfBounds', !inArea);
        object.set('visible', !manuallyHidden);
        object.set('opacity', inArea ? 1 : 0);
    };

    const getAllDesignObjects = () => {
        const canvas = getCanvas();
        if (!canvas) return [];

        return canvas
            .getObjects()
            .filter((object) => !object.get?.('isBaseImage') && !object.get?.('isDesignAreaGuide') && !object.get?.('isSizeLabel'));
    };

    const getViewObjects = (viewId = activeViewRef.current) => {
        return getAllDesignObjects().filter((object) => object.get?.('viewId') === viewId);
    };

    const getObjectById = (objectId) => {
        if (!objectId) return null;

        return getAllDesignObjects().find((object) => object.get?.('objectId') === objectId) || null;
    };

    const persistImageLayerDrafts = () => {
        const imageLayers = getAllDesignObjects()
            .filter((object) => object.get?.('layerType') === 'image')
            .map((object) => ({
                objectId: object.get?.('objectId') || crypto.randomUUID(),
                designId: object.get?.('designId') || null,
                sourceName: object.get?.('sourceName') || 'Uploaded image',
                imageSource: object.get?.('imageSource') || object.get?.('src') || object.src || '',
                viewId: object.get?.('viewId') || 'front',
                left: Number(object.left || 0),
                top: Number(object.top || 0),
                scaleX: Number(object.scaleX || 1),
                scaleY: Number(object.scaleY || 1),
                angle: Number(object.angle || 0),
                hiddenByUser: object.get?.('hiddenByUser') === true,
            }))
            .filter((layer) => typeof layer.imageSource === 'string' && layer.imageSource.length > 0);

        if (imageLayers.length === 0) {
            localStorage.removeItem(imageLayersDraftKey);
            return;
        }

        localStorage.setItem(imageLayersDraftKey, JSON.stringify(imageLayers));
    };

    const restoreImageLayerDrafts = async () => {
        const canvas = getCanvas();
        if (!canvas) return;

        const cachedLayers = readStoredImageLayerDrafts(imageLayersDraftKey);
        if (cachedLayers.length === 0) return;

        const existingObjectIds = new Set(
            getAllDesignObjects()
                .filter((object) => object.get?.('layerType') === 'image')
                .map((object) => object.get?.('objectId'))
                .filter(Boolean)
        );

        for (const layer of cachedLayers) {
            if (!layer || !layer.imageSource || existingObjectIds.has(layer.objectId)) {
                continue;
            }

            const image = await FabricImage.fromURL(layer.imageSource);

            image.set({
                originX: 'center',
                originY: 'center',
                left: Number(layer.left || 0),
                top: Number(layer.top || 0),
                scaleX: Number(layer.scaleX || 1),
                scaleY: Number(layer.scaleY || 1),
                angle: Number(layer.angle || 0),
                selectable: true,
                evented: true,
                hasControls: true,
                hasBorders: true,
                cornerStyle: 'circle',
                borderColor: '#2563eb',
                cornerColor: '#2563eb',
                transparentCorners: false,
                objectId: layer.objectId || crypto.randomUUID(),
                designId: layer.designId || null,
                sourceName: layer.sourceName || 'Uploaded image',
                imageSource: layer.imageSource,
                viewId: layer.viewId || 'front',
                layerType: 'image',
                layerName: layer.sourceName || 'Uploaded image',
                hiddenByUser: layer.hiddenByUser === true,
                lockScalingFlip: true,
            });

            image.setControlsVisibility({
                mtr: true,
                ml: false,
                mr: false,
                mt: false,
                mb: false,
            });

            image.setCoords();
            clampObjectAreaToLimit(image, layer.viewId || activeViewRef.current);
            updateImageVisibilityByArea(image, layer.viewId || activeViewRef.current);
            canvas.add(image);
            existingObjectIds.add(layer.objectId);
        }

        canvas.renderAll();
        refreshLayers(activeViewRef.current);
    };

    const serializeCanvasState = () => {
        const canvas = getCanvas();
        if (!canvas) return null;

        return JSON.stringify({
            activeView: activeViewRef.current,
            productColor,
            canvas: canvas.toJSON(SERIALIZED_PROPS),
        });
    };

    const recordHistory = () => {
        if (isRestoringRef.current) return;

        const snapshot = serializeCanvasState();
        if (!snapshot) return;

        const currentHistory = historyRef.current;
        if (currentHistory[currentHistory.length - 1] === snapshot) return;

        currentHistory.push(snapshot);
        if (currentHistory.length > HISTORY_LIMIT) {
            currentHistory.shift();
        }

        redoRef.current = [];
        updateHistoryFlags();

        try {
            localStorage.setItem(canvasDraftKey, snapshot);
            persistImageLayerDrafts();
        } catch {
            // Ignore storage quota failures and keep in-memory history working.
        }
    };

    const syncSelectionState = () => {
        const canvas = getCanvas();
        const activeObject = canvas?.getActiveObject() || null;
        const activeObjectId = activeObject?.get?.('objectId') || null;

        setSelectedObjectId(activeObjectId);

        if (activeObject && isTextObject(activeObject)) {
            setActiveTool('text');
        }
    };

    const refreshLayers = (viewId = activeViewRef.current) => {
        const canvas = getCanvas();
        if (!canvas) return;

        const activeObjectId = canvas.getActiveObject()?.get?.('objectId') || null;
        const { pxPerInchX, pxPerInchY } = getPxPerInch(viewId);

        const nextLayers = getViewObjects(viewId)
            .slice()
            .reverse()
            .map((object) => {
                // Positions are relative to the print area this element sits in.
                const designArea = getDesignArea(viewId, object);
                const currentLeft = Number(object.left || 0);
                const currentTop = Number(object.top || 0);
                const scaleX = Number(object.scaleX || 1);
                const scaleY = Number(object.scaleY || 1);
                const baseWidth = Number(object.width || 0);
                const baseHeight = Number(object.height || 0);
                const areaSqIn = Number((
                    ((object.getScaledWidth?.() || 0) / pxPerInchX)
                    * ((object.getScaledHeight?.() || 0) / pxPerInchY)
                ).toFixed(2));

                return {
                    id: object.get?.('objectId'),
                    designId: object.get?.('designId') || null,
                    printQuality: getImagePrintQuality(object),
                    type: getLayerType(object),
                    label: getLayerLabel(object),
                    visible: object.visible !== false,
                    selected: object.get?.('objectId') === activeObjectId,
                    text: object.text || '',
                    fontFamily: object.fontFamily || 'Montserrat',
                    fontSize: Number(object.fontSize || 24),
                    fill: object.fill || '#111111',
                    fontWeight: object.fontWeight || '400',
                    fontStyle: object.fontStyle || 'normal',
                    underline: Boolean(object.underline),
                    curveEnabled: object.get?.('curveEnabled') === true,
                    curveAmount: Number(object.get?.('curveAmount') || 0),
                    textAlign: object.textAlign || 'center',
                    left: Number(currentLeft.toFixed(2)),
                    top: Number(currentTop.toFixed(2)),
                    leftPercent: designArea?.width
                        ? Number((((currentLeft - designArea.left) / designArea.width) * 100).toFixed(2))
                        : 0,
                    topPercent: designArea?.height
                        ? Number((((currentTop - designArea.top) / designArea.height) * 100).toFixed(2))
                        : 0,
                    angle: Number(Number(object.angle || 0).toFixed(2)),
                    scalePercent: Number((((scaleX + scaleY) / 2) * 100).toFixed(2)),
                    width: Number((baseWidth * scaleX).toFixed(2)),
                    height: Number((baseHeight * scaleY).toFixed(2)),
                    areaSqIn,
                    price: resolveComponentPrice(areaSqIn, personalizerPriceTiersRef.current),
                };
            });

        setLayers(nextLayers);
        setSelectedObjectId(activeObjectId);

        const presentDesignIds = new Set(
            getAllDesignObjects()
                .map((object) => object.get?.('designId'))
                .filter(Boolean)
        );
        setUsedDesignIds(presentDesignIds);

        const nextDesignPrice = computeDesignPrice();
        setDesignPrice(nextDesignPrice.total);
        setDesignBreakdown(nextDesignPrice.breakdown);
    };

    const applyViewVisibility = (viewId) => {
        const canvas = getCanvas();
        if (!canvas) return;

        const activeObject = canvas.getActiveObject();
        if (activeObject && activeObject.get?.('viewId') !== viewId) {
            canvas.discardActiveObject();
        }

        getAllDesignObjects().forEach((object) => {
            const isActiveView = object.get?.('viewId') === viewId;
            const manuallyHidden = object.get('hiddenByUser') === true;

            if (!isActiveView || manuallyHidden) {
                object.set('visible', false);
                return;
            }

            object.set('visible', true);

            if (object.get?.('layerType') === 'image') {
                updateImageVisibilityByArea(object, viewId);
            } else {
                object.set('opacity', 1);
            }
        });

        canvas.renderAll();
        syncSelectionState();
        refreshLayers(viewId);
    };

    // Puts `view`'s garment photo on the canvas; resolves true once it's there (not when a newer
    // load took over, or there's no canvas).
    const loadProductBase = async (view, options = {}) => {
        const canvas = getCanvas();
        if (!canvas) return;

        const loadId = ++baseLoadIdRef.current;
        const image = await FabricImage.fromURL(view.url);
        // A newer view/color load started while this one was fetching: let that one win, or two
        // base images end up stacked with the stale one showing.
        if (loadId !== baseLoadIdRef.current || getCanvas() !== canvas) return;

        canvas.getObjects()
            .filter((object) => object.get?.('isBaseImage') || object.get?.('isDesignAreaGuide'))
            .forEach((object) => canvas.remove(object));
        const scale = Math.min(CANVAS_WIDTH / image.width, CANVAS_HEIGHT / image.height);
        const scaledWidth = image.width * scale;
        const scaledHeight = image.height * scale;

        image.set({
            left: (CANVAS_WIDTH - scaledWidth) / 2,
            top: (CANVAS_HEIGHT - scaledHeight) / 2,
            scaleX: scale,
            scaleY: scale,
            selectable: false,
            evented: false,
            originX: 'left',
            originY: 'top',
            isBaseImage: true,
        });

        productRef.current = image;
        canvas.add(image);
        canvas.sendObjectToBack(image);
        canvas.renderAll();

        if (options.resetHistory) {
            historyRef.current = [serializeCanvasState()].filter(Boolean);
            redoRef.current = [];
            updateHistoryFlags();
        }
        return true;
    };

    // Reloads the base garment image if it was somehow dropped from the canvas objects.
    const ensureProductBasePresent = async () => {
        const canvas = getCanvas();
        if (!canvas) return;

        const isPresent = productRef.current && canvas.getObjects().includes(productRef.current);
        if (isPresent) {
            canvas.sendObjectToBack(productRef.current);
            return;
        }

        const view = productViews.find((item) => item.id === activeViewRef.current) || productViews[0];
        if (view) await loadProductBase(view);
    };

    const restoreHistorySnapshot = async (snapshot) => {
        const canvas = getCanvas();
        if (!canvas || !snapshot) return;

        const normalizedSnapshot = normalizeSnapshotImageSources(snapshot);
        const parsed = JSON.parse(normalizedSnapshot);
        // Keep the current color when the saved one isn't offered by this product (e.g. a stale
        // draft), otherwise the canvas would lose the personalizer front/back images.
        const restoredColor = productColors.some((color) => color.id === parsed.productColor)
            ? parsed.productColor
            : productColor;
        const restoredViews = resolveProductViews(restoredColor);
        const view = restoredViews.find((item) => item.id === parsed.activeView) || restoredViews[0];

        isRestoringRef.current = true;
        canvas.discardActiveObject();
        await canvas.loadFromJSON(parsed.canvas);

        setProductColor(restoredColor);
        activeViewRef.current = view.id;
        setActiveView(view.id);

        await loadProductBase(view);
        applyViewVisibility(view.id);
        await restoreImageLayerDrafts();
        getViewObjects(view.id).forEach((object) => {
            if (object.get?.('layerType') === 'image') {
                updateImageVisibilityByArea(object, view.id);
            } else {
                clampObjectToArea(object, { shouldFit: true });
            }
        });
        canvas.renderAll();

        isRestoringRef.current = false;
        syncSelectionState();
        refreshLayers(view.id);
        updateHistoryFlags();
    };

    useEffect(() => {
        const canvas = new Canvas(canvasRef.current, {
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            backgroundColor: '#f6f3ee',
            selection: true,
            preserveObjectStacking: true,
        });

        const handleKeyDown = (event) => {
            if ((event.key === 'Delete' || event.key === 'Backspace') && document.activeElement?.tagName !== 'INPUT' && document.activeElement?.tagName !== 'TEXTAREA') {
                const activeObject = canvas.getActiveObject();
                if (!activeObject || activeObject.get?.('isBaseImage')) return;

                canvas.remove(activeObject);
                canvas.discardActiveObject();
                canvas.renderAll();
                refreshLayers();
                syncSelectionState();
                recordHistory();
            }
        };

        const handleSelectionChange = () => {
            hideSizeLabel();
            syncSelectionState();
            refreshLayers();
        };

        const handleObjectTransforming = (event) => {
            const target = event?.target;
            if (!target || target.get?.('isBaseImage')) return;

            const action = event?.transform?.action;

            if (isTextObject(target) && target.get?.('curveEnabled') === true) {
                if (action === 'scaleX') {
                    const delta = (Number(target.scaleX || 1) - 1) * 120;
                    const nextCurveAmount = clampCurveAmount(Number(target.get?.('curveAmount') || 0) + delta);

                    target.set({
                        curveAmount: nextCurveAmount,
                        scaleX: 1,
                    });
                    applyCurvedText(target);
                } else if (action === 'scale' || action === 'scaleY') {
                    // For curved text: corner/top-bottom handles resize the text.
                    normalizeCurvedTextScale(target, action);
                    target.set({ fontSize: getFittedFontSize(target, target.fontSize, target.get?.('viewId') || activeViewRef.current) });
                    applyCurvedText(target);
                }
            }

            if (action === 'drag') turnAlongArea(target);

            if (target.get?.('layerType') === 'image') {
                clampObjectAreaToLimit(target);
                keepImageOffExcludedAreas(target);
                updateImageVisibilityByArea(target);
            } else {
                let shouldFit = action === 'scale' || action === 'scaleX' || action === 'scaleY';

                // Keep text sizing under user control; do not auto-shrink while resizing.
                if (isTextObject(target)) {
                    shouldFit = false;

                    // Plain (non-curved) text resizes via scale, so cap it like any other object.
                    if (target.get?.('curveEnabled') !== true && (action === 'scale' || action === 'scaleX' || action === 'scaleY')) {
                        clampObjectAreaToLimit(target);
                    }
                } else if (target.get?.('layerType') === 'shape' && (action === 'scale' || action === 'scaleX' || action === 'scaleY')) {
                    clampObjectAreaToLimit(target);
                }

                clampObjectToArea(target, { shouldFit });
            }

            if (action === 'scale' || action === 'scaleX' || action === 'scaleY') {
                showSizeLabel(target);
            }

            canvas.renderAll();
        };

        const handleObjectModified = (event) => {
            hideSizeLabel();
            const activeObject = event?.target || canvas.getActiveObject();
            if (activeObject) {
                if (activeObject.get?.('layerType') === 'image') {
                    clampObjectAreaToLimit(activeObject);
                    keepImageOffExcludedAreas(activeObject);
                    updateImageVisibilityByArea(activeObject);
                } else {
                    const action = event?.transform?.action;

                    if (isTextObject(activeObject) && activeObject.get?.('curveEnabled') === true) {
                        if (action === 'scale' || action === 'scaleY') {
                            normalizeCurvedTextScale(activeObject, action);
                            activeObject.set({ fontSize: getFittedFontSize(activeObject, activeObject.fontSize, activeObject.get?.('viewId') || activeViewRef.current) });
                        }
                        applyCurvedText(activeObject);
                    }

                    let shouldFit = action === 'scale' || action === 'scaleX' || action === 'scaleY';

                    if (isTextObject(activeObject)) {
                        if (activeObject.get?.('curveEnabled') !== true && (action === 'scale' || action === 'scaleX' || action === 'scaleY')) {
                            clampObjectAreaToLimit(activeObject);
                        }

                        // Enforce fit once the resize ends so text never remains outside design bounds.
                        shouldFit = shouldFit || !isObjectInsideArea(activeObject);
                    } else if (activeObject.get?.('layerType') === 'shape' && (action === 'scale' || action === 'scaleX' || action === 'scaleY')) {
                        clampObjectAreaToLimit(activeObject);
                    }

                    clampObjectToArea(activeObject, { shouldFit });
                }
            }

            refreshLayers();
            syncSelectionState();
            recordHistory();
        };

        canvas.on('selection:created', handleSelectionChange);
        canvas.on('selection:updated', handleSelectionChange);
        canvas.on('selection:cleared', handleSelectionChange);
        canvas.on('object:moving', handleObjectTransforming);
        canvas.on('object:scaling', handleObjectTransforming);
        canvas.on('object:rotating', handleObjectTransforming);
        canvas.on('object:modified', handleObjectModified);

        window.addEventListener('keydown', handleKeyDown);

        fabricRef.current = canvas;
        setIsReady(true);

        return () => {
            window.removeEventListener('keydown', handleKeyDown);
            canvas.dispose();
            fabricRef.current = null;
            productRef.current = null;
        };
    }, []);

    useEffect(() => {
        // Wait for product data to resolve (if any) before doing the one-time initial load, so we
        // never briefly load placeholder views then swap to the real ones mid-session.
        if (!isReady || isProductLoading || hasInitializedRef.current) return;
        hasInitializedRef.current = true;

        const initialize = async () => {
            const persistedSnapshot = localStorage.getItem(canvasDraftKey);

            if (persistedSnapshot) {
                try {
                    const normalizedSnapshot = normalizeSnapshotImageSources(persistedSnapshot);
                    historyRef.current = [normalizedSnapshot];
                    redoRef.current = [];
                    await restoreHistorySnapshot(normalizedSnapshot);
                    // A colour picked on the product page wins over the draft's; the design
                    // carries over onto it.
                    const requested = findRequestedColor(productColors, colorViewsByToken, requestedColorRef.current);
                    if (requested) setProductColor(requested.id);
                    return;
                } catch {
                    localStorage.removeItem(canvasDraftKey);
                    historyRef.current = [];
                    redoRef.current = [];
                }
            }

            await loadProductBase(productViews[0], { resetHistory: true });
            applyViewVisibility(productViews[0].id);
            await restoreImageLayerDrafts();
        };

        initialize();
    }, [isReady, isProductLoading]);

    useEffect(() => {
        uploadedDesignsRef.current = uploadedDesigns;
    }, [uploadedDesigns]);

    useEffect(() => {
        try {
            const storedDesigns = localStorage.getItem(UPLOADED_DESIGNS_STORAGE_KEY);
            if (!storedDesigns) return;

            const parsed = JSON.parse(storedDesigns);
            if (!Array.isArray(parsed)) return;

            const hydratedDesigns = parsed
                .filter((design) => design && typeof design.id === 'string' && typeof design.name === 'string' && typeof design.url === 'string')
                .map((design) => ({
                    id: design.id,
                    name: design.name,
                    url: design.url,
                }));

            if (hydratedDesigns.length > 0) {
                setUploadedDesigns(hydratedDesigns);
            }
        } catch {
            localStorage.removeItem(UPLOADED_DESIGNS_STORAGE_KEY);
        }
    }, []);

    useEffect(() => {
        try {
            const serializedDesigns = uploadedDesigns.map((design) => ({
                id: design.id,
                name: design.name,
                url: design.url,
            }));

            localStorage.setItem(UPLOADED_DESIGNS_STORAGE_KEY, JSON.stringify(serializedDesigns));
        } catch {
            // Ignore quota/storage errors and continue with in-memory state.
        }
    }, [uploadedDesigns]);

    useEffect(() => {
        return () => {
            uploadedDesignsRef.current.forEach((design) => {
                if (isBlobObjectUrl(design.url)) {
                    URL.revokeObjectURL(design.url);
                }
            });
        };
    }, []);

    const selectObject = (objectId) => {
        const canvas = getCanvas();
        const object = getObjectById(objectId);
        if (!canvas || !object) return;

        canvas.setActiveObject(object);
        canvas.renderAll();
        syncSelectionState();
        refreshLayers();
    };

    const handleSwitchView = async (view) => {
        activeViewRef.current = view.id;
        setActiveView(view.id);
        await loadProductBase(view);
        applyViewVisibility(view.id);
        getViewObjects(view.id).forEach((object) => {
            if (object.get?.('layerType') === 'image') {
                updateImageVisibilityByArea(object, view.id);
            } else {
                clampObjectToArea(object, { shouldFit: true });
            }
        });
    };

    // Swaps the base garment image to match the newly selected color, keeping the user's design
    // layers untouched (mirrors handleSwitchView, but reloads the SAME view id with a new url).
    // A new color is recorded (so the saved draft, which "Edit design" comes back to, has it),
    // unless it came from undo/redo restoring a snapshot that already has it.
    useEffect(() => {
        if (!hasInitializedRef.current) return;

        const view = productViews.find((item) => item.id === activeViewRef.current) || productViews[0];
        if (!view) return;
        loadProductBase(view).then((loaded) => {
            // Not when a newer color's load took over (that one records).
            if (!loaded) return;
            const last = historyRef.current[historyRef.current.length - 1];
            let lastColor = null;
            try {
                lastColor = last ? JSON.parse(last).productColor : null;
            } catch {
                // An unreadable snapshot: record the new color.
            }
            if (lastColor !== productColor) recordHistory();
        });
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [productColor]);

    const addImageToCanvas = async (
    imageUrl,
    designId = null,
    sourceName = 'Uploaded image',
    placement = null
) => {
    const canvas = getCanvas();

    if (!canvas) return;

    await ensureProductBasePresent();

    const image = await FabricImage.fromURL(imageUrl);

    const objectId = crypto.randomUUID();

    // Dropped onto the canvas: size it for the print area it was dropped in.
    const area = getDesignArea(
        placement?.viewId || activeViewRef.current,
        Number.isFinite(placement?.left) && Number.isFinite(placement?.top) ? placement : null,
    );

    const center = getDesignAreaCenter();

    /**
     * DESIGN AREA SIZE
     */
    const maxWidth = Math.max(60, (area?.width || CANVAS_WIDTH * 0.45) - 10);

    const maxHeight = Math.max(60, (area?.height || CANVAS_HEIGHT * 0.45) - 10);

    /**
     * ORIGINAL IMAGE SIZE
     */
    const imageWidth = image.width || 1;
    const imageHeight = image.height || 1;

    /**
     * PERFECT CONTAIN SCALE
     *
     * Keeps entire image inside box.
     * No overflow.
     * No cropping.
     */
    let scale = Math.min(
        maxWidth / imageWidth,
        maxHeight / imageHeight
    );

    /**
     * PRINT QUALITY
     *
     * Don't blow a picture up past the size it prints sharp at (when that's still a useful size);
     * the customer can enlarge it, with the live DPI readout showing when quality drops.
     */
    let placedForSharpness = false;
    const analysis = getCachedAnalysis(designId || imageUrl, image.getElement());
    if (analysis) {
        const { pxPerInchX } = getPxPerInch(placement?.viewId || activeViewRef.current);
        const sharpWidthIn = analysis.effectiveWidth / PRINT_DPI_GOOD;
        const sharpScale = (sharpWidthIn * pxPerInchX) / imageWidth;
        if (sharpScale < scale && sharpWidthIn >= MIN_SHARP_PLACEMENT_WIDTH_IN) {
            scale = sharpScale;
            placedForSharpness = true;
        }
    }

    /**
     * FINAL RENDER SIZE
     */
    const finalWidth = imageWidth * scale;
    const finalHeight = imageHeight * scale;

    /**
     * CENTER INSIDE DESIGN AREA
     */
    const left = Number.isFinite(placement?.left)
        ? placement.left
        : (area ? area.left + area.width / 2 : center.left);

    const top = Number.isFinite(placement?.top)
        ? placement.top
        : (area ? area.top + area.height / 2 : center.top);

    image.set({
        originX: 'center',
        originY: 'center',

        left,
        top,
        // Turned along its print area (e.g. down a shorts leg).
        angle: area?.angle || 0,

        scaleX: scale,
        scaleY: scale,

        selectable: true,
        evented: true,

        hasControls: true,
        hasBorders: true,

        cornerStyle: 'circle',

        borderColor: '#2563eb',
        cornerColor: '#2563eb',

        transparentCorners: false,

        objectId,
        designId,
        sourceName,
        imageSource: imageUrl,

        viewId: placement?.viewId || activeViewRef.current,

        layerType: 'image',
        layerName: sourceName,

        // Lock flip for better UX
        lockScalingFlip: true,
    });

    /**
     * IMPORTANT
     * Prevent oversized images after scaling
     */
    image.setControlsVisibility({
        mtr: true,
        ml: false,
        mr: false,
        mt: false,
        mb: false,
    });

    image.setCoords();

    /**
     * FINAL SAFETY CLAMP
     */
    clampObjectToArea(image, {
        shouldFit: true,
    });
    clampObjectAreaToLimit(image, placement?.viewId || activeViewRef.current);
    updateImageVisibilityByArea(image);

    canvas.add(image);

    canvas.setActiveObject(image);

    await ensureProductBasePresent();

    canvas.renderAll();

    setActiveTool('images');

    syncSelectionState();

    refreshLayers();

    recordHistory();

    // Check the picture is sharp enough to print at the size it was placed.
    const quality = reviewPrintQuality(image, { quiet: placedForSharpness });
    if (placedForSharpness && quality?.level === 'good') {
        toast.info(`Sized to print sharp. It can go up to ${quality.maxGoodWidthIn.toFixed(1)} in wide before the print quality drops.`);
    }

    return image;
};

    const handleCanvasDropDesign = async (designPayload, dropPoint) => {
        const canvas = getCanvas();
        if (!canvas || !designPayload?.url) return;

        const rect = canvas.upperCanvasEl?.getBoundingClientRect?.();
        const hasPoint = rect
            && Number.isFinite(dropPoint?.clientX)
            && Number.isFinite(dropPoint?.clientY)
            && rect.width > 0
            && rect.height > 0;

        const placement = hasPoint
            ? {
                left: ((dropPoint.clientX - rect.left) / rect.width) * CANVAS_WIDTH,
                top: ((dropPoint.clientY - rect.top) / rect.height) * CANVAS_HEIGHT,
                viewId: activeViewRef.current,
            }
            : null;

        await addImageToCanvas(
            designPayload.url,
            designPayload.id || null,
            designPayload.name || 'Uploaded image',
            placement
        );
    };
    const handleDesignUpload = async (event) => {
        const files = Array.from(event.target.files || []);
        if (files.length === 0) return;

        try {
            const designs = await Promise.all(
                files.map(async (file) => ({
                    id: crypto.randomUUID(),
                    name: file.name,
                    url: await readFileAsDataUrl(file),
                }))
            );

            setUploadedDesigns((previous) => [...previous, ...designs]);

            const firstDesign = designs[0];
            setSelectedDesignId(firstDesign.id);
            await addImageToCanvas(firstDesign.url, firstDesign.id, firstDesign.name);
        } catch {
            toast.error('Unable to process one or more uploaded images.');
        } finally {
            event.target.value = '';
        }
    };

    const handleUseUploadedDesign = async (design) => {
        setSelectedDesignId(design.id);
        await addImageToCanvas(design.url, design.id, design.name);
    };

    const handleRemoveUploadedDesign = (designId) => {
        const canvas = getCanvas();
        const objectMatches = getAllDesignObjects().filter((object) => object.get?.('designId') === designId);

        if (canvas) {
            objectMatches.forEach((object) => canvas.remove(object));
            canvas.discardActiveObject();
            canvas.renderAll();
        }

        setUploadedDesigns((previous) => {
            const target = previous.find((item) => item.id === designId);
            if (target?.url && isBlobObjectUrl(target.url)) {
                URL.revokeObjectURL(target.url);
            }

            return previous.filter((item) => item.id !== designId);
        });

        if (selectedDesignId === designId) {
            setSelectedDesignId(null);
        }

        syncSelectionState();
        refreshLayers();
        recordHistory();
    };

    const handleClearUploadedDesigns = () => {
        uploadedDesigns.forEach((design) => {
            if (isBlobObjectUrl(design.url)) {
                URL.revokeObjectURL(design.url);
            }
        });

        const canvas = getCanvas();
        if (canvas) {
            getAllDesignObjects()
                .filter((object) => object.get?.('layerType') === 'image')
                .forEach((object) => canvas.remove(object));

            canvas.discardActiveObject();
            canvas.renderAll();
        }

        setUploadedDesigns([]);
        localStorage.removeItem(UPLOADED_DESIGNS_STORAGE_KEY);
        setSelectedDesignId(null);
        refreshLayers();
        syncSelectionState();
        recordHistory();
    };

    const handleAddText = () => {
        const canvas = getCanvas();
        if (!canvas || !draftText.trim()) return;
        const center = getDesignAreaCenter();

        const textObject = new IText(draftText.trim(), {
            originX: 'center',
            originY: 'center',
            left: center.left,
            top: center.top,
            angle: center.angle,
            fill: draftTextColor,
            fontSize: draftFontSize,
            fontWeight: '700',
            fontFamily: draftFontFamily,
            textAlign: 'center',
            selectable: true,
            evented: true,
            hasControls: true,
            hasBorders: true,
            borderColor: '#2563eb',
            cornerColor: '#2563eb',
            transparentCorners: false,
        });

        textObject.set({
            objectId: crypto.randomUUID(),
            layerType: 'text',
            layerName: draftText.trim(),
            viewId: activeViewRef.current,
            curveEnabled: false,
            curveAmount: 0,
        });

        textObject.set({ fontSize: getFittedFontSize(textObject, draftFontSize, activeViewRef.current) });

        clampObjectToArea(textObject, { shouldFit: false });

        canvas.add(textObject);
        canvas.setActiveObject(textObject);
        canvas.renderAll();

        setActiveTool('text');
        syncSelectionState();
        refreshLayers();
        recordHistory();
    };

    const addShape = (shapeKind) => {
        const canvas = getCanvas();
        if (!canvas) return;
        const center = getDesignAreaCenter();
        const shapeLabels = {
            circle: 'Circle',
            rect: 'Rectangle',
            triangle: 'Triangle',
            star: 'Star',
        };

        const commonProps = {
            originX: 'center',
            originY: 'center',
            left: center.left,
            top: center.top,
            angle: center.angle,
            fill: draftShapeColor,
            stroke: '#111111',
            strokeWidth: 2,
            selectable: true,
            evented: true,
            objectId: crypto.randomUUID(),
            layerType: 'shape',
            layerName: shapeLabels[shapeKind] || 'Rectangle',
            shapeKind,
            viewId: activeViewRef.current,
        };

        let shape;

        if (shapeKind === 'circle') {
            shape = new Circle({ ...commonProps, radius: 60 });
        } else if (shapeKind === 'triangle') {
            shape = new Triangle({ ...commonProps, width: 140, height: 130 });
        } else if (shapeKind === 'star') {
            shape = new Polygon(createStarPoints(), { ...commonProps });
        } else {
            shape = new Rect({ ...commonProps, width: 140, height: 140, rx: 24, ry: 24 });
        }

        clampObjectToArea(shape, { shouldFit: true });
        clampObjectAreaToLimit(shape, activeViewRef.current);

        canvas.add(shape);
        canvas.setActiveObject(shape);
        canvas.renderAll();

        setActiveTool('shapes');
        syncSelectionState();
        refreshLayers();
        recordHistory();
    };

    const updateShapeLayer = (layerId, updates, shouldRecord = true) => {
        const canvas = getCanvas();
        const object = getObjectById(layerId);
        if (!canvas || !object || object.get?.('layerType') !== 'shape') return;

        object.set({
            ...updates,
            layerName: object.get?.('layerName') || getLayerLabel(object),
        });

        clampObjectAreaToLimit(object, object.get?.('viewId') || activeViewRef.current);
        clampObjectToArea(object, { shouldFit: true });

        canvas.renderAll();
        refreshLayers();

        if (shouldRecord) {
            recordHistory();
        }
    };

    const updateTextLayer = (layerId, updates, shouldRecord = true) => {
        const canvas = getCanvas();
        const object = getObjectById(layerId);
        if (!canvas || !object || !isTextObject(object)) return;

        const nextUpdates = { ...updates };
        const isFontSizeUpdate = typeof nextUpdates.fontSize === 'number';

        if (isFontSizeUpdate) {
            const viewId = object.get?.('viewId') || activeViewRef.current;
            nextUpdates.fontSize = getFittedFontSize(object, nextUpdates.fontSize, viewId);
            nextUpdates.scaleX = 1;
            nextUpdates.scaleY = 1;
        }

        const nextCurveEnabled = nextUpdates.curveEnabled ?? object.get?.('curveEnabled') === true;
        const nextCurveAmount = clampCurveAmount(nextUpdates.curveAmount ?? object.get?.('curveAmount'));

        object.set({
            ...nextUpdates,
            curveEnabled: nextCurveEnabled,
            curveAmount: nextCurveAmount,
            layerName: nextUpdates.text || object.text || object.get?.('layerName'),
        });

        if (typeof nextUpdates.text === 'string') {
            object.set('text', nextUpdates.text);
        }

        applyCurvedText(object);

        // Font-size changes are already fitted to the box above; avoid re-scaling them.
        clampObjectToArea(object, { shouldFit: !isFontSizeUpdate });

        canvas.renderAll();
        refreshLayers();

        if (shouldRecord) {
            recordHistory();
        }
    };

    const updateImageLayer = (layerId, updates, shouldRecord = true) => {
        const canvas = getCanvas();
        const object = getObjectById(layerId);
        if (!canvas || !object || object.get?.('layerType') !== 'image') return;

        const baseWidth = Number(object.width || 1);
        const baseHeight = Number(object.height || 1);
        const viewId = object.get?.('viewId') || activeViewRef.current;
        const designArea = getDesignArea(viewId, object);

        if (typeof updates.left === 'number' && Number.isFinite(updates.left)) {
            object.set('left', updates.left);
        }

        if (typeof updates.top === 'number' && Number.isFinite(updates.top)) {
            object.set('top', updates.top);
        }

        if (typeof updates.leftPercent === 'number' && Number.isFinite(updates.leftPercent) && designArea?.width) {
            object.set('left', designArea.left + (updates.leftPercent / 100) * designArea.width);
        }

        if (typeof updates.topPercent === 'number' && Number.isFinite(updates.topPercent) && designArea?.height) {
            object.set('top', designArea.top + (updates.topPercent / 100) * designArea.height);
        }

        if (typeof updates.width === 'number' && Number.isFinite(updates.width) && updates.width > 0) {
            object.set('scaleX', Math.max(0.05, updates.width / baseWidth));
        }

        if (typeof updates.height === 'number' && Number.isFinite(updates.height) && updates.height > 0) {
            object.set('scaleY', Math.max(0.05, updates.height / baseHeight));
        }

        if (typeof updates.scalePercent === 'number' && Number.isFinite(updates.scalePercent)) {
            const uniformScale = Math.max(0.05, updates.scalePercent / 100);
            object.set({ scaleX: uniformScale, scaleY: uniformScale });
        }

        if (typeof updates.angle === 'number' && Number.isFinite(updates.angle)) {
            object.set('angle', updates.angle);
        }

        clampObjectToArea(object, { shouldFit: true });
        updateImageVisibilityByArea(object, viewId);

        canvas.renderAll();
        refreshLayers();

        if (shouldRecord) {
            recordHistory();
        }
    };

    const handleDraftFontFamilyChange = (fontFamily) => {
        setDraftFontFamily(fontFamily);

        if (selectedTextLayer) {
            updateTextLayer(selectedTextLayer.id, { fontFamily });
        }
    };

    const handleDraftFontSizeChange = (fontSize) => {
        setDraftFontSize(fontSize);

        if (selectedTextLayer) {
            updateTextLayer(selectedTextLayer.id, { fontSize });
        }
    };

    const handleDraftTextColorChange = (fill) => {
        setDraftTextColor(fill);

        if (selectedTextLayer) {
            updateTextLayer(selectedTextLayer.id, { fill });
        }
    };

    const handleDraftShapeColorChange = (fill) => {
        setDraftShapeColor(fill);

        if (selectedShapeLayer) {
            updateShapeLayer(selectedShapeLayer.id, { fill });
        }
    };

    const toggleLayerVisibility = (layerId) => {
        const canvas = getCanvas();
        const object = getObjectById(layerId);
        if (!canvas || !object) return;

        const nextVisible = object.visible === false;
        object.set('hiddenByUser', !nextVisible);

        if (object.get?.('layerType') === 'image') {
            if (nextVisible) {
                updateImageVisibilityByArea(object);
            } else {
                object.set('visible', false);
            }
        } else {
            object.set('visible', nextVisible);
        }

        if (!nextVisible && canvas.getActiveObject() === object) {
            canvas.discardActiveObject();
        }

        canvas.renderAll();
        syncSelectionState();
        refreshLayers();
        recordHistory();
    };

    const handleBringForward = () => {
        const canvas = getCanvas();
        const activeObject = canvas?.getActiveObject();
        if (!canvas || !activeObject) return;

        if (typeof canvas.bringObjectForward === 'function') {
            canvas.bringObjectForward(activeObject);
        } else if (typeof activeObject.bringForward === 'function') {
            activeObject.bringForward();
        }

        canvas.renderAll();
        refreshLayers();
        recordHistory();
    };

    const handleSendBackward = () => {
        const canvas = getCanvas();
        const activeObject = canvas?.getActiveObject();
        if (!canvas || !activeObject) return;

        if (typeof canvas.sendObjectBackwards === 'function') {
            canvas.sendObjectBackwards(activeObject);
        } else if (typeof activeObject.sendBackwards === 'function') {
            activeObject.sendBackwards();
        }

        if (productRef.current) {
            canvas.sendObjectToBack(productRef.current);
        }

        canvas.renderAll();
        refreshLayers();
        recordHistory();
    };

    const handleDeleteSelected = () => {
        const canvas = getCanvas();
        const activeObject = canvas?.getActiveObject();
        if (!canvas || !activeObject || activeObject.get?.('isBaseImage')) return;

        canvas.remove(activeObject);
        canvas.discardActiveObject();
        canvas.renderAll();

        syncSelectionState();
        refreshLayers();
        recordHistory();
    };

    // layer: 'all' = garment photo + design (the saved order image), 'base' = garment photo only,
    // 'design' = design only on a transparent background. The last two feed the mockup preview,
    // which blends the design into the fabric. 'base' keeps the product image's own transparency,
    // so the preview can cut the product out along its exact outline.
    const renderViewDataUrl = async (view, layer = 'all') => {
        const sourceCanvas = getCanvas();
        // `view` is missing for the back of a colour that only has a front photo.
        if (!sourceCanvas || !view) return null;

        const tempCanvasElement = document.createElement('canvas');
        const tempCanvas = new Canvas(tempCanvasElement, {
            width: CANVAS_WIDTH,
            height: CANVAS_HEIGHT,
            backgroundColor: layer === 'all' ? '#f6f3ee' : '',
            selection: false,
            preserveObjectStacking: true,
        });

        if (layer !== 'design') {
            const baseImage = await FabricImage.fromURL(view.url);
            const scale = Math.min(CANVAS_WIDTH / baseImage.width, CANVAS_HEIGHT / baseImage.height);
            const scaledWidth = baseImage.width * scale;
            const scaledHeight = baseImage.height * scale;

            baseImage.set({
                left: (CANVAS_WIDTH - scaledWidth) / 2,
                top: (CANVAS_HEIGHT - scaledHeight) / 2,
                scaleX: scale,
                scaleY: scale,
                selectable: false,
                evented: false,
                originX: 'left',
                originY: 'top',
            });

            tempCanvas.add(baseImage);
            tempCanvas.sendObjectToBack(baseImage);
        }

        const overlays = layer === 'base' ? [] : sourceCanvas
            .getObjects()
            .filter((object) => !object.get?.('isBaseImage')
                && !object.get?.('isSizeLabel')
                && object.get?.('viewId') === view.id
                && object.get?.('hiddenByUser') !== true
                && (object.get?.('layerType') !== 'image' || object.get?.('outOfBounds') !== true));

        for (const object of overlays) {
            const cloned = await object.clone();
            cloned.set('visible', true);
            tempCanvas.add(cloned);
        }

        tempCanvas.renderAll();
        const dataUrl = tempCanvas.toDataURL({
            format: 'png',
            // The design alone is enlarged onto the model photos, so it's kept sharper.
            multiplier: layer === 'design' ? 3 : 2,
        });
        tempCanvas.dispose();

        return dataUrl;
    };

    const handleDownloadBoth = async () => {
        try {
            for (const view of productViews) {
                const dataUrl = await renderViewDataUrl(view);
                if (!dataUrl) continue;

                const anchor = document.createElement('a');
                anchor.href = dataUrl;
                anchor.download = `design-${view.id}-${Date.now()}.png`;
                anchor.click();
            }
        } catch {
            toast.error('Failed to download the design files.');
        }
    };

    // Stores each view's garment photo and design as separate layers, so the mockup preview can
    // blend the design into the fabric instead of showing it pasted on top.
    const saveMockupViewLayers = async (key) => {
        const views = {};

        for (const view of productViews.slice(0, 2)) {
            if (!view) continue;

            const [base, design] = await Promise.all([
                renderViewDataUrl(view, 'base'),
                renderViewDataUrl(view, 'design'),
            ]);
            if (!base || !design) continue;

            const [baseBlob, designBlob] = await Promise.all([
                fetch(base).then((response) => response.blob()),
                fetch(design).then((response) => response.blob()),
            ]);
            views[view.id] = { base: baseBlob, design: designBlob };
        }

        if (!Object.keys(views).length) return false;

        await saveMockupLayers(key, views);
        return true;
    };

    // The customer's original images placed in the design (as uploaded, full resolution), once
    // each: hidden images and ones left outside the print area aren't printed, so aren't sent.
    const collectOriginalImages = () => {
        const originals = new Map();
        productViews.forEach((view) => getViewObjects(view.id).forEach((object) => {
            const isImage = object.get?.('layerType') === 'image' || object.type === 'image';
            if (!isImage || object.get?.('hiddenByUser') === true || object.get?.('outOfBounds') === true) return;

            const source = object.get?.('imageSource') || object.getSrc?.() || '';
            if (source && !originals.has(source)) {
                originals.set(source, object.get?.('sourceName') || 'Uploaded image');
            }
        }));
        return [...originals].map(([source, name]) => ({ source, name }));
    };

    // Uploads each original image to the saved design (one request each, so a large file never
    // holds up the others). Returns how many failed.
    const uploadOriginalImages = async (personalizationId) => {
        let failed = 0;
        for (const { source, name } of collectOriginalImages()) {
            try {
                let blob = await (await fetch(source)).blob();
                // Vector and other formats are kept as a large PNG (the site only stores raster images).
                if (!/^image\/(png|jpe?g|webp|gif)$/.test(blob.type)) blob = await rasterizeImage(source);

                const form = new FormData();
                form.append('file', blob, name);
                form.append('name', name);
                const response = await fetch(`/api/personalizations/${personalizationId}/artwork`, {
                    method: 'POST',
                    credentials: 'include',
                    headers: {
                        Accept: 'application/json',
                        'X-Requested-With': 'XMLHttpRequest',
                        'X-XSRF-TOKEN': readXsrfTokenFromCookie(),
                    },
                    body: form,
                });
                if (!response.ok) throw new Error(`Upload failed (${response.status}).`);
            } catch (error) {
                failed += 1;
                console.warn(`Unable to upload the original image "${name}":`, error);
            }
        }
        return failed;
    };

    // `silent` skips the "saved" toast when the caller shows its own message (also safe when
    // used directly as a click handler: the event has no `silent` property).
    const handleSaveOrderDesign = async ({ silent = false } = {}) => {
        const canvas = getCanvas();
        if (!canvas) return null;

        setIsSaving(true);
        try {
            await ensureCsrfCookie();

            // Runs alongside the save; it never blocks or fails it (the preview falls back to the
            // flat images when layers are missing).
            const mockupLayersKey = `layers-${Date.now()}`;
            const mockupLayersSaved = saveMockupViewLayers(mockupLayersKey).catch((error) => {
                console.warn('Unable to store mockup layers:', error);
                return false;
            });

            const [frontImageData, backImageData] = await Promise.all([
                renderViewDataUrl(productViews[0]),
                renderViewDataUrl(productViews[1]),
            ]);

            const imageData = frontImageData || backImageData || canvas.toDataURL({
                format: 'png',
                multiplier: 2,
            });

            const productPriceNumber = Number((productPrice || '').replace(/[^0-9.]/g, '')) || 0;
            const unitPriceNumber = productPriceNumber + computeDesignPrice().total;
            const totalPrice = unitPriceNumber * orderQuantity;

            const response = await fetch('/api/personalizations', {
                method: 'POST',
                credentials: 'include',
                headers: {
                    Accept: 'application/json',
                    'Content-Type': 'application/json',
                    'X-Requested-With': 'XMLHttpRequest',
                    'X-XSRF-TOKEN': readXsrfTokenFromCookie(),
                },
                body: JSON.stringify({
                    image: imageData,
                    front_image: frontImageData,
                    back_image: backImageData,
                    title: 'Customized Product Design',
                    quantity: orderQuantity,
                    unit_price: unitPriceNumber,
                    total_price: totalPrice,
                    order_status: 'pending',
                    meta: {
                        product_color: productColor,
                        active_view: activeViewRef.current,
                        component_prices: computeDesignPrice().components,
                        image_layers: productViews.flatMap((view) =>
                            getViewObjects(view.id)
                                .filter((obj) => obj.get?.('layerType') === 'image' || obj.type === 'image')
                                .map((obj) => {
                                    const scaleX = Number(obj.scaleX || 1);
                                    const scaleY = Number(obj.scaleY || 1);
                                    const baseWidth = Number(obj.width || 0);
                                    const baseHeight = Number(obj.height || 0);
                                    const designArea = getDesignArea(view.id, obj);
                                    const left = Number(obj.left || 0);
                                    const top = Number(obj.top || 0);
                                    const { pxPerInchX, pxPerInchY } = getPxPerInch(view.id);
                                    return {
                                        view: view.id,
                                        name: obj.get?.('sourceName') || 'Uploaded image',
                                        width_px: Number((baseWidth * scaleX).toFixed(2)),
                                        height_px: Number((baseHeight * scaleY).toFixed(2)),
                                        // Printed size, as priced (same inch scale as computeDesignPrice).
                                        width_in: Number(((baseWidth * scaleX) / pxPerInchX).toFixed(2)),
                                        height_in: Number(((baseHeight * scaleY) / pxPerInchY).toFixed(2)),
                                        rotate_deg: Number(Number(obj.angle || 0).toFixed(2)),
                                        scale_percent: Number((((scaleX + scaleY) / 2) * 100).toFixed(2)),
                                        position_left_percent: designArea?.width
                                            ? Number((((left - designArea.left) / designArea.width) * 100).toFixed(2))
                                            : 0,
                                        position_top_percent: designArea?.height
                                            ? Number((((top - designArea.top) / designArea.height) * 100).toFixed(2))
                                            : 0,
                                    };
                                })
                        ),
                    },
                }),
            });

            const data = await response.json();
            if (!response.ok) {
                throw new Error(data?.message || 'Failed to save design.');
            }

            // The original images go with the design, for printing. The design is saved either
            // way; an image that didn't upload is still visible in the design previews.
            const failedOriginals = data?.data?.id ? await uploadOriginalImages(data.data.id) : 0;
            if (failedOriginals) {
                toast.warning(failedOriginals === 1
                    ? 'One of your original images couldn’t be uploaded. Please try saving again.'
                    : `${failedOriginals} of your original images couldn’t be uploaded. Please try saving again.`);
            }

            const imageUrl = data?.data?.image_url || '';
            setSavedUrl(imageUrl);

            const orderDetails = {
                id: data?.data?.id,
                imageUrl,
                frontImageUrl: data?.data?.front_image_url || imageUrl,
                backImageUrl: data?.data?.back_image_url || '',
                cachedImageUrl: imageData || '',
                cachedFrontImageUrl: frontImageData || imageData || '',
                cachedBackImageUrl: backImageData || '',
                quantity: orderQuantity,
                unitPrice: `$${unitPriceNumber.toFixed(2)}`,
                totalPrice: `$${totalPrice.toFixed(2)}`,
                orderStatus: data?.data?.order_status || 'pending',
                productColor,
                view: activeViewRef.current,
                mockupLayersKey: (await mockupLayersSaved) ? mockupLayersKey : '',
                // The selected color's gallery photos (a model wearing it), for the on-model mockups.
                modelPhotos: getColorPhotos(productColor),
                productName,
                productSlug: productSlug || '',
                // The mockup preview can show the design on every color: each color's front/back
                // photos (the design layer is lined up with them as on this canvas) and model photos.
                colorOptions: productColors.map((color) => ({
                    id: color.id,
                    label: color.label || color.id,
                    value: color.value || '',
                    views: (color.id === productColor ? productViews : getViewsForColor(color.id) || [])
                        .map(({ id, url }) => ({ id, url })),
                    modelPhotos: getColorPhotos(color.id),
                })),
                // Where the editor keeps this design, so the preview can reopen it in another color.
                canvasDraftKey,
                createdAt: new Date().toISOString(),
                // Where "Edit design" returns to: this product page, with the personalizer open.
                editUrl: `${window.location.pathname}#customize`,
            };

            // Once something is designed, it goes on this product's list of designs ("Design N"),
            // which the bulk order popup offers for any colour, size and number of pieces.
            const hasDesign = computeDesignPrice().components.length > 0;
            if (hasDesign && data?.data?.id) {
                const hosted = (url) => (url && !url.startsWith('data:') ? url : '');
                try {
                    orderDetails.savedDesign = rememberDesign({
                        id: data.data.id,
                        productId: productInfo?.id,
                        image: hosted(orderDetails.frontImageUrl) || hosted(orderDetails.imageUrl),
                        backImage: hosted(orderDetails.backImageUrl),
                        unitPrice: computeDesignPrice().total,
                        editUrl: orderDetails.editUrl,
                    });
                } catch (error) {
                    console.warn('Unable to remember the design for bulk orders:', error);
                }
            }

            // The line /checkout takes ("Order now" here, "Continue to order" on the mockup
            // preview); none until something is designed.
            orderDetails.cartItem = hasDesign ? cartItemFor(orderDetails) : null;

            persistPendingOrder(orderDetails);
            if (!silent) toast.success('Design saved successfully.');
            return orderDetails;
        } catch (error) {
            toast.error(error.message || 'Unable to save design.');
            return null;
        } finally {
            setIsSaving(false);
        }
    };

    // The cart line for a saved design: one line per design, so different designs never merge.
    // The cart lives in localStorage, so only hosted image URLs go in, never multi-MB data URLs.
    const cartItemFor = (orderDetails) => {
        const hosted = (url) => (url && !url.startsWith('data:') ? url : '');
        const designImage = hosted(orderDetails.frontImageUrl) || hosted(orderDetails.imageUrl);
        const color = productColors.find((option) => option.id === productColor);
        const basePrice = productInfo?.basePrice ?? (Number(String(productPrice).replace(/[^0-9.]/g, '')) || 0);
        const unitPrice = resolveUnitPrice(productInfo?.stagePrices, orderQuantity, basePrice);

        return {
            id: `personalized-${orderDetails.id || Date.now()}`,
            productId: productInfo?.id || 0,
            name: productName || 'Personalized product',
            price: `$${unitPrice.toFixed(2)}`,
            basePrice,
            stagePrices: productInfo?.stagePrices ?? [],
            color: color?.label || '',
            colorValue: color?.value || '',
            size: selectedSize,
            quantity: orderQuantity,
            image: designImage || productViews[0]?.url || '',
            design: {
                title: orderDetails.savedDesign?.title || 'Custom design',
                image: designImage,
                backImage: hosted(orderDetails.backImageUrl),
                unitPrice: computeDesignPrice().total,
                personalizationId: orderDetails.id || null,
                editUrl: orderDetails.editUrl,
            },
        };
    };

    // Checks the design can be bought (size chosen, something designed, images sharp enough),
    // saves it and returns its cart line; null when it can't be bought yet.
    const prepareCartItem = async (action) => {
        const productSizes = productInfo?.sizes || [];
        if (productSizes.length && !selectedSize) {
            toast.error('Choose a size first.');
            return null;
        }
        if (computeDesignPrice().components.length === 0) {
            toast.error(`Add a design (image, text or shape) before ${action}.`);
            return null;
        }
        if (!ensurePrintableImages()) return null;

        const orderDetails = await handleSaveOrderDesign({ silent: true });
        return orderDetails?.cartItem || null;
    };

    // Straight to the store checkout with just this design (the cart is left as it is).
    const handleOrderNow = async () => {
        const item = await prepareCartItem('ordering it');
        if (!item) return;

        startCheckoutNow([item]);
        navigate('/checkout');
    };

    // Bulk order: saves the design onto the product's list and goes back to the bulk order with it.
    const handleUseInBulkOrder = async () => {
        if (computeDesignPrice().components.length === 0) {
            toast.error('Add a design (image, text or shape) first.');
            return;
        }
        if (!ensurePrintableImages()) return;

        const orderDetails = await handleSaveOrderDesign({ silent: true });
        if (!orderDetails) return;
        if (!orderDetails.savedDesign) {
            toast.error('Unable to add this design to your bulk order. Please try again.');
            return;
        }
        onReturnToBulkOrder?.(orderDetails.savedDesign.id);
    };

    // The mockup page opens with a full page load; it reads the order handleSaveOrderDesign stored.
    const handlePreviewMockups = async () => {
        const orderDetails = await handleSaveOrderDesign();
        if (!orderDetails) return;

        window.location.assign('/personalizer/mockup-preview');
    };

    // "Too low quality" prompt actions.
    const handleReplaceLowQualityImage = () => {
        const review = qualityReview;
        setQualityReview(null);
        if (!review) return;

        // Remove the blurry picture (and its upload, if nothing else uses it), then pick a new one.
        if (review.designId) {
            handleRemoveUploadedDesign(review.designId);
        } else {
            const object = getObjectById(review.objectId);
            if (object) {
                getCanvas()?.remove(object);
                getCanvas()?.renderAll();
                refreshLayers();
                recordHistory();
            }
        }
        fileInputRef.current?.click();
    };

    const handleShrinkLowQualityImage = () => {
        const review = qualityReview;
        setQualityReview(null);
        const object = review && getObjectById(review.objectId);
        if (!object) return;

        // DPI scales inversely with size: shrink just enough to reach a sharp print.
        const factor = Math.min(1, (review.quality.dpi / PRINT_DPI_GOOD) * 0.98);
        object.set({ scaleX: (object.scaleX || 1) * factor, scaleY: (object.scaleY || 1) * factor });
        object.setCoords();
        clampObjectToArea(object);
        getCanvas()?.renderAll();
        refreshLayers();
        recordHistory();

        const quality = getImagePrintQuality(object);
        toast.success(`Resized so it prints sharp${quality ? ` (${quality.dpi} DPI)` : ''}.`);
    };

    // Saves the design, then adds the personalised product to the storefront cart as its own line
    // (product price with its quantity tiers + the design's per-unit price).
    const handleAddToCart = async () => {
        const item = await prepareCartItem('adding it to the cart');
        if (!item) return;

        try {
            addCartItem(item);
        } catch {
            toast.error('Unable to add to cart right now. Please try again.');
            return;
        }

        toast.success(`${item.name} added to cart.`, {
            action: {
                label: 'View cart',
                onClick: () => navigate('/cart'),
            },
        });
    };

    const handleShare = async () => {
        try {
            if (navigator.share) {
                await navigator.share({
                    title: 'Personalizer',
                    url: window.location.href,
                });
                return;
            }

            await navigator.clipboard.writeText(savedUrl || window.location.href);
            toast.success('Link copied to clipboard.');
        } catch {
            toast.error('Unable to share this design right now.');
        }
    };

    const handleUndo = async () => {
        if (historyRef.current.length <= 1) return;

        const current = historyRef.current.pop();
        redoRef.current.push(current);
        await restoreHistorySnapshot(historyRef.current[historyRef.current.length - 1]);
    };

    const handleRedo = async () => {
        if (redoRef.current.length === 0) return;

        const snapshot = redoRef.current.pop();
        historyRef.current.push(snapshot);
        await restoreHistorySnapshot(snapshot);
    };

    const handleToolbarSelect = async (toolId) => {
        if (toolId === 'undo') {
            await handleUndo();
            return;
        }

        if (toolId === 'redo') {
            await handleRedo();
            return;
        }

        setActiveTool(toolId);
    };

    const selectedColor = productColors.find((color) => color.id === productColor) || productColors[0];
    return (
        <div className="bg-[#f7f5ef] text-zinc-950">
            <input
                ref={fileInputRef}
                type="file"
                accept="image/*"
                multiple
                className="hidden"
                onChange={handleDesignUpload}
            />

            <PrintQualityDialog
                review={qualityReview}
                onReplace={handleReplaceLowQualityImage}
                onShrink={handleShrinkLowQualityImage}
                onDismiss={() => setQualityReview(null)}
            />

            <div className="mx-auto flex max-w-[1600px] flex-col px-4 py-4 lg:px-6 xl:px-8">
                {bulkOrder ? (
                    <div className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-2xl bg-zinc-900 px-5 py-3.5 text-white">
                        <p className="text-sm">
                            <span className="font-semibold">Designing for your bulk order.</span>{' '}
                            <span className="text-zinc-300">Save it, then choose which colours, sizes and how many pieces get it.</span>
                        </p>
                        <div className="flex flex-wrap gap-2">
                            <button
                                type="button"
                                onClick={() => onReturnToBulkOrder?.(null)}
                                className="h-10 rounded-lg border border-white/40 px-4 text-sm font-medium transition-colors hover:bg-white/10"
                            >
                                Back without saving
                            </button>
                            <button
                                type="button"
                                onClick={handleUseInBulkOrder}
                                disabled={isSaving}
                                className="h-10 rounded-lg bg-white px-4 text-sm font-semibold text-zinc-950 transition-colors hover:bg-zinc-200 disabled:opacity-60"
                            >
                                {isSaving ? 'Saving…' : 'Save & use in bulk order'}
                            </button>
                        </div>
                    </div>
                ) : null}

                <PageHeader
                    isSaving={isSaving}
                    onSaveDesign={handleSaveOrderDesign}
                    onShare={handleShare}
                    onPreview={handlePreviewMockups}
                    productName={productName}
                />

                <div className="grid flex-1 grid-cols-1 gap-4 lg:grid-cols-[88px_minmax(0,1fr)] xl:grid-cols-[88px_minmax(0,1.35fr)_360px]">
                    <div className="order-1 lg:order-1">
                        <LeftToolbar
                            activeTool={activeTool}
                            canUndo={canUndo}
                            canRedo={canRedo}
                            onSelectTool={handleToolbarSelect}
                            uploadedDesigns={uploadedDesigns}
                            uploadPrintQuality={uploadPrintQuality}
                            onUseUploadedDesign={handleUseUploadedDesign}
                            onRemoveUploadedDesign={handleRemoveUploadedDesign}
                            onOpenUpload={() => fileInputRef.current?.click()}
                            productColors={productColors}
                            productColor={productColor}
                            onSelectProductColor={setProductColor}
                            draftText={draftText}
                            onDraftTextChange={setDraftText}
                            draftFontFamily={draftFontFamily}
                            onDraftFontFamilyChange={setDraftFontFamily}
                            draftFontSize={draftFontSize}
                            onDraftFontSizeChange={setDraftFontSize}
                            draftTextColor={draftTextColor}
                            onDraftTextColorChange={setDraftTextColor}
                            onAddText={handleAddText}
                            fontOptions={FONT_OPTIONS}
                            activeTextLayers={activeTextLayers}
                            onSelectObject={selectObject}
                            onUpdateTextLayer={updateTextLayer}
                            onDeleteSelected={handleDeleteSelected}
                            selectedObjectId={selectedObjectId}
                            draftShapeColor={draftShapeColor}
                            onDraftShapeColorChange={handleDraftShapeColorChange}
                            activeShapeLayers={activeShapeLayers}
                            onUpdateShapeLayer={updateShapeLayer}
                            onAddShape={addShape}
                            onBringForward={handleBringForward}
                            onSendBackward={handleSendBackward}
                        />
                    </div>

                    <div className="order-2 lg:order-2 lg:col-start-2 xl:col-start-2">
                        <CanvasStage
                            canvasRef={canvasRef}
                            productViews={productViews}
                            activeView={activeView}
                            designAreas={productInfo?.designAreas}
                            onSwitchView={handleSwitchView}
                            onDropDesign={handleCanvasDropDesign}
                        />
                    </div>

                    <div className="order-3 lg:order-3 lg:col-span-2 xl:col-span-1 xl:col-start-3">
                        <CustomizePanel
                            activeTool={activeTool}
                            productName={productName}
                            productPrice={productPrice}
                            designPrice={`$${designPrice.toFixed(2)}`}
                            designBreakdown={designBreakdown}
                            selectedColor={selectedColor}
                            productColors={productColors}
                            productColor={productColor}
                            onSelectProductColor={setProductColor}
                            onOpenUpload={() => fileInputRef.current?.click()}
                            uploadedDesigns={uploadedDesigns}
                            selectedDesignId={selectedDesignId}
                            onClearUploadedDesigns={handleClearUploadedDesigns}
                            usedDesignIds={usedDesignIds}
                            onUseUploadedDesign={handleUseUploadedDesign}
                            onRemoveUploadedDesign={handleRemoveUploadedDesign}
                            draftText={draftText}
                            onDraftTextChange={setDraftText}
                            draftFontFamily={draftFontFamily}
                            onDraftFontFamilyChange={handleDraftFontFamilyChange}
                            draftFontSize={draftFontSize}
                            onDraftFontSizeChange={handleDraftFontSizeChange}
                            draftTextColor={draftTextColor}
                            onDraftTextColorChange={handleDraftTextColorChange}
                            draftShapeColor={draftShapeColor}
                            onDraftShapeColorChange={handleDraftShapeColorChange}
                            onAddText={handleAddText}
                            fontOptions={FONT_OPTIONS}
                            activeImageLayers={activeImageLayers}
                            activeTextLayers={activeTextLayers}
                            activeShapeLayers={activeShapeLayers}
                            selectedObjectId={selectedObjectId}
                            onSelectObject={selectObject}
                            onUpdateImageLayer={updateImageLayer}
                            onUpdateTextLayer={updateTextLayer}
                            onUpdateShapeLayer={updateShapeLayer}
                            onAddShape={addShape}
                            onBringForward={handleBringForward}
                            onSendBackward={handleSendBackward}
                            onDeleteSelected={handleDeleteSelected}
                            orderQuantity={orderQuantity}
                            onDecreaseQuantity={() => setOrderQuantity((prev) => Math.max(1, prev - 1))}
                            onIncreaseQuantity={() => setOrderQuantity((prev) => Math.min(99, prev + 1))}
                            onDownload={handleDownloadBoth}
                            onPreviewMockups={handlePreviewMockups}
                            onOrderNow={handleOrderNow}
                            onAddToCart={handleAddToCart}
                            productSizes={productInfo?.sizes || []}
                            selectedSize={selectedSize}
                            onSelectSize={setSelectedSize}
                            isSaving={isSaving}
                            savedUrl={savedUrl}
                        />
                    </div>
                </div>
            </div>
        </div>
    );
}

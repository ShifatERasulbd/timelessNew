import { Check, Minus, Plus, Shirt, ShoppingCart, X } from 'lucide-react';
import { useEffect, useId, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Link } from 'react-router-dom';

import { resolveUnitPrice } from '../../utils/cart';
import { isVariantInStock, productSizes } from '../../utils/productDisplay';
import { forgetDesign, readSavedDesigns, SAVED_DESIGNS_EVENT } from '../../utils/savedDesigns';
import ProductImage from './ProductImage.jsx';

const FOCUSABLE = 'a[href], button:not([disabled]), input:not([disabled]), select, textarea, [tabindex]:not([tabindex="-1"])';

const money = (value) => `$${Number(value).toFixed(2)}`;

// Open-ended last tiers (e.g. 7 – 10000) read as "7+".
const OPEN_ENDED = 10000;

export function tierLabel({ minimum, maximum }) {
    if (maximum >= OPEN_ENDED) return `${minimum}+ pieces`;
    return minimum === maximum ? `${minimum} pieces` : `${minimum} – ${maximum} pieces`;
}

// Pieces are counted per design + colour + size. No design is ''; a design is its saved id.
const NO_DESIGN = '';
const SEPARATOR = '\u0000';
const lineKey = (designId, color, size) => [designId, color, size].join(SEPARATOR);
const designOf = (key) => key.split(SEPARATOR)[0];

// The selection is kept for this browser tab while the shopper goes off to make a design.
const draftKey = (product) => `timeless_bulk_draft:${product.id || product.slug || product.name}`;

function readDraft(product) {
    try {
        return JSON.parse(sessionStorage.getItem(draftKey(product)) || 'null');
    } catch {
        return null;
    }
}

/**
 * Bulk order popup: the shopper splits an order across colours, sizes and designs, and the price
 * option follows the total (adding past one option's maximum moves to the next, removing moves
 * back), so the only limits are the first option's minimum and the last option's maximum.
 *
 * Designs are the product's saved designs (utils/savedDesigns): pick one, then enter its pieces in
 * the grid; each adds its own price per piece. `onCreateDesign(colorLabel)` (when the product can
 * be personalized) goes off to make a new one; the selection is kept until it comes back.
 *
 * Opens on the clicked option (`initialTier`) with its minimum filled in, or on the kept selection,
 * with `initialDesignId` picked when given. Every line is charged the price for the total, since
 * the cart prices a product's lines by their combined quantity.
 *
 * `onAdd(lines)` gets [{ color, size, quantity, design }] (design null or a saved design) and
 * throws if the cart couldn't be saved. `onClose` should be a stable callback.
 */
export default function BulkOrderModal({
    product,
    tiers,
    initialTier = null,
    initialDesignId = null,
    initialColor,
    initialSize,
    onAdd,
    onCreateDesign = null,
    onClose,
}) {
    const titleId = useId();
    const dialogRef = useRef(null);
    const colors = useMemo(() => product.colors || [], [product.colors]);
    // Size tokens let us check stock per variant; the labels are what the cart stores.
    const sizes = useMemo(() => {
        const options = productSizes(product);
        if (options.length) return options.map((option) => ({ token: option.token, label: String(option.label ?? option.token) }));
        return (product.sizes || []).map((label) => ({ token: label, label }));
    }, [product]);
    // Without colours (or sizes) there's a single row (or column).
    const colorRows = colors.length ? colors : [{ label: '', value: '', token: '' }];
    const sizeColumns = sizes.length ? sizes : [{ token: '', label: '' }];

    // The product's saved designs, kept in step when one is saved or removed.
    const [designs, setDesigns] = useState(() => readSavedDesigns(product.id));
    useEffect(() => {
        const refresh = () => setDesigns(readSavedDesigns(product.id));
        window.addEventListener(SAVED_DESIGNS_EVENT, refresh);
        return () => window.removeEventListener(SAVED_DESIGNS_EVENT, refresh);
    }, [product.id]);
    const findDesign = (id) => designs.find((design) => String(design.id) === id) || null;
    const isKnownDesign = (id) => id === NO_DESIGN || designs.some((design) => String(design.id) === id);
    const offersDesigns = Boolean(onCreateDesign) || designs.length > 0;

    // The colour + size picked on the page (or the first in stock), for the first pieces and photo.
    const [start] = useState(() => {
        const cells = colorRows.flatMap((color) => (
            sizeColumns.map((size) => ({ color, size }))
        ));
        const available = cells.filter(({ color, size }) => !size.token || isVariantInStock(product, color.token, size.token));
        return available.find(({ color, size }) => color.label === initialColor && size.label === (sizes.length ? initialSize : ''))
            || available.find(({ color }) => color.label === initialColor)
            || available[0]
            || null;
    });
    // The selection kept from last time (its pieces of designs still on the list), or null.
    const [draft] = useState(() => {
        const saved = readDraft(product);
        const kept = Object.entries(saved?.counts || {})
            .filter(([key, count]) => Number(count) > 0 && isKnownDesign(designOf(key)));
        if (!kept.length) return null;
        const savedDesign = String(saved.activeDesign ?? NO_DESIGN);
        return { counts: Object.fromEntries(kept), activeDesign: isKnownDesign(savedDesign) ? savedDesign : NO_DESIGN };
    });
    const [activeDesign, setActiveDesign] = useState(() => (
        initialDesignId && isKnownDesign(String(initialDesignId)) ? String(initialDesignId) : draft?.activeDesign ?? NO_DESIGN
    ));
    // The kept selection, else the clicked option's minimum on the starting colour + size.
    const [counts, setCounts] = useState(() => {
        if (draft) return draft.counts;
        return start && initialTier
            ? { [lineKey(activeDesign, start.color.label, start.size.label)]: initialTier.minimum }
            : {};
    });
    const [status, setStatus] = useState('idle'); // 'idle' | 'added' | 'error'

    // Kept once the shopper has changed something (not for the pieces filled in on opening), so
    // another price option clicked later starts from its own minimum.
    const touchedRef = useRef(Boolean(draft));
    useEffect(() => {
        if (!touchedRef.current) return;
        try {
            if (Object.keys(counts).length) {
                sessionStorage.setItem(draftKey(product), JSON.stringify({ counts, activeDesign }));
            } else {
                sessionStorage.removeItem(draftKey(product));
            }
        } catch {
            // Storage full or blocked: the selection just isn't kept.
        }
    }, [counts, activeDesign, product]);

    // The model photo follows the colour being ordered: the last one picked or changed.
    const [viewColor, setViewColor] = useState(() => start?.color.label ?? colorRows[0].label);
    const [imageIndex, setImageIndex] = useState(0);
    const gallery = useMemo(() => {
        const own = product.colorImages?.[viewColor];
        return (own?.length ? own : product.images || []).filter(Boolean);
    }, [product.colorImages, product.images, viewColor]);
    const image = gallery[Math.min(imageIndex, gallery.length - 1)];
    const viewSwatch = colors.find((color) => color.label === viewColor)?.value;
    // No photo column for a product without any photos.
    const showsPhotos = Boolean(product.images?.length || Object.keys(product.colorImages || {}).length);
    // With more than one colour, a colour's name switches the photo to it.
    const switchesPhotos = showsPhotos && colors.length > 1;
    const activeDesignInfo = findDesign(activeDesign);

    function showColor(label) {
        if (label === viewColor) return;
        setViewColor(label);
        setImageIndex(0);
    }

    // Pieces of designs that were removed meanwhile don't count.
    const entries = Object.entries(counts).filter(([key, count]) => count > 0 && isKnownDesign(designOf(key)));
    const total = entries.reduce((sum, [, count]) => sum + count, 0);
    const piecesOf = (designId) => entries.reduce((sum, [key, count]) => (designOf(key) === designId ? sum + count : sum), 0);
    const designCharges = entries.reduce((sum, [key, count]) => sum + count * (Number(findDesign(designOf(key))?.unitPrice) || 0), 0);

    // The price option for the total; it changes by itself as pieces are added or removed.
    const tier = tiers.find((option) => total >= option.minimum && total <= option.maximum) || null;
    const minimumOrder = tiers[0].minimum;
    const maximumOrder = Math.max(...tiers.map((option) => option.maximum));
    const canOrder = total >= minimumOrder && total <= maximumOrder;
    // What the cart will charge per piece (a gap between options pays the regular price).
    const unitPrice = tier ? tier.price : resolveUnitPrice(product.stagePrices, total, product.basePrice ?? 0);
    const reference = tiers[0].price;
    const savedOf = (price) => (reference > 0 && price < reference ? Math.round((1 - price / reference) * 100) : 0);
    const saved = canOrder ? savedOf(unitPrice) : 0;
    const nextTier = tiers.find((option) => option.minimum > total && (!canOrder || option.price < unitPrice));
    const isBestPrice = canOrder && unitPrice <= Math.min(...tiers.map((option) => option.price));

    // Briefly marks the price option when the total moves into another one.
    const [changedTier, setChangedTier] = useState(null);
    const tierKey = tier ? `${tier.minimum}-${tier.maximum}` : '';
    const previousTierKey = useRef(tierKey);
    useEffect(() => {
        if (previousTierKey.current === tierKey) return undefined;
        previousTierKey.current = tierKey;
        setChangedTier(tierKey);
        const timer = window.setTimeout(() => setChangedTier(null), 1400);
        return () => window.clearTimeout(timer);
    }, [tierKey]);

    // Lock page scroll, focus the dialog, close on Escape, and give focus back when it closes.
    useEffect(() => {
        const previouslyFocused = document.activeElement;
        const previousOverflow = document.body.style.overflow;
        document.body.style.overflow = 'hidden';
        dialogRef.current?.focus();

        function handleKeyDown(event) {
            if (event.key === 'Escape') onClose();
        }

        document.addEventListener('keydown', handleKeyDown);
        return () => {
            document.removeEventListener('keydown', handleKeyDown);
            document.body.style.overflow = previousOverflow;
            if (previouslyFocused?.isConnected) previouslyFocused.focus();
        };
    }, [onClose]);

    // Keep Tab / Shift+Tab inside the dialog.
    function trapFocus(event) {
        if (event.key !== 'Tab' || !dialogRef.current) return;
        const focusable = dialogRef.current.querySelectorAll(FOCUSABLE);
        if (!focusable.length) return;

        const first = focusable[0];
        const last = focusable[focusable.length - 1];
        if (event.shiftKey && (document.activeElement === first || document.activeElement === dialogRef.current)) {
            event.preventDefault();
            last.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
            event.preventDefault();
            first.focus();
        }
    }

    /**
     * Sets one design + colour + size quantity. Only the last price option's maximum caps it: past
     * that there's no price, so it's the most one order can take.
     */
    function setCount(key, value) {
        touchedRef.current = true;
        setCounts((previous) => {
            const others = Object.entries(previous).reduce((sum, [otherKey, count]) => (otherKey === key ? sum : sum + count), 0);
            const wanted = Math.max(0, Math.floor(Number(value)) || 0);
            const next = { ...previous };
            const clamped = Math.min(wanted, Math.max(0, maximumOrder - others));
            if (clamped > 0) next[key] = clamped;
            else delete next[key];
            return next;
        });
        setStatus('idle');
    }

    function selectDesign(id) {
        touchedRef.current = true;
        setActiveDesign(id);
        setStatus('idle');
    }

    // Takes a design off the product's list, with its pieces in this order.
    function removeDesign(design) {
        const id = String(design.id);
        const pieces = piecesOf(id);
        if (pieces && !window.confirm(`Remove ${design.title} and its ${pieces} ${pieces === 1 ? 'piece' : 'pieces'} from this order?`)) return;

        touchedRef.current = true;
        forgetDesign(design.id);
        setCounts((previous) => Object.fromEntries(Object.entries(previous).filter(([key]) => designOf(key) !== id)));
        if (activeDesign === id) setActiveDesign(NO_DESIGN);
    }

    function handleAdd() {
        if (!canOrder) return;

        const lines = [];
        [NO_DESIGN, ...designs.map((design) => String(design.id))].forEach((designId) => {
            colorRows.forEach((color) => {
                sizeColumns.forEach((size) => {
                    const quantity = counts[lineKey(designId, color.label, size.label)] || 0;
                    if (quantity > 0) lines.push({ color: color.label, size: size.label, quantity, design: findDesign(designId) });
                });
            });
        });

        try {
            onAdd(lines);
            touchedRef.current = true;
            setCounts({});
            setStatus('added');
        } catch {
            setStatus('error');
        }
    }

    return createPortal(
        <div
            className="fixed inset-0 z-[100] flex items-center justify-center bg-zinc-900/50 p-4 font-poppins backdrop-blur-sm"
            onMouseDown={(event) => {
                if (event.target === event.currentTarget) onClose();
            }}
        >
            <div
                ref={dialogRef}
                role="dialog"
                aria-modal="true"
                aria-labelledby={titleId}
                tabIndex={-1}
                onKeyDown={trapFocus}
                className={`relative flex max-h-[92vh] w-full flex-col overflow-hidden bg-white shadow-2xl outline-none ${
                    showsPhotos ? 'max-w-[1080px]' : 'max-w-[760px]'
                }`}
            >
                <header className="border-b border-zinc-200 px-5 pb-4 pt-5 sm:px-7 sm:pt-6">
                    <button
                        type="button"
                        onClick={onClose}
                        aria-label="Close"
                        className="absolute right-3 top-3 inline-flex size-10 items-center justify-center rounded-full text-zinc-900 transition-colors hover:bg-zinc-100 sm:right-4 sm:top-4"
                    >
                        <X className="size-6" strokeWidth={1.75} />
                    </button>

                    <p className="text-[0.78rem] font-semibold uppercase tracking-[0.12em] text-zinc-500">Bulk order</p>
                    <h2 id={titleId} className="mt-1 pr-10 text-[1.35rem] font-semibold leading-tight text-zinc-950 sm:text-[1.5rem]">
                        {product.name}
                    </h2>

                    {/* The price options, with the one for the current total highlighted. It moves by itself
                        as pieces are added or removed, and flashes when it does. */}
                    <ol aria-label="Price options" className="mt-4 flex flex-wrap gap-2">
                        {tiers.map((option) => {
                            const key = `${option.minimum}-${option.maximum}`;
                            const isActive = key === tierKey;
                            return (
                                <li
                                    key={key}
                                    aria-current={isActive ? 'true' : undefined}
                                    className={`border px-3 py-1.5 text-[0.82rem] leading-tight transition-[background-color,border-color,color,box-shadow] duration-300 ${
                                        isActive ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 text-zinc-700'
                                    } ${changedTier === key ? 'shadow-[0_0_0_4px_rgba(16,185,129,0.35)]' : ''}`}
                                >
                                    <span className="block font-semibold uppercase tracking-[0.03em]">{tierLabel(option)}</span>
                                    <span className={isActive ? 'text-zinc-300' : 'text-zinc-500'}>{money(option.price)} each</span>
                                </li>
                            );
                        })}
                    </ol>

                    <p className="mt-3 text-[0.9rem] text-zinc-600">
                        Choose {offersDesigns ? 'colours, sizes and designs' : 'colours and sizes'}. Every piece counts toward
                        the total, and the price per piece drops automatically as you add more.
                    </p>
                </header>

                <div
                    className={`min-h-0 flex-1 overflow-y-auto ${
                        showsPhotos ? 'md:grid md:grid-cols-[230px_minmax(0,1fr)] lg:grid-cols-[270px_minmax(0,1fr)]' : ''
                    }`}
                >
                    {showsPhotos ? (
                        // Beside the grid from tablet width up; a smaller photo above it on phones.
                        <div className="border-b border-zinc-200 px-5 py-4 sm:px-7 md:border-b-0 md:border-r md:py-5 md:pr-5">
                            <div className="flex gap-4 md:block">
                                <div className="relative aspect-[4/5] w-28 shrink-0 overflow-hidden bg-[#f4f4f4] md:w-full">
                                    <ProductImage
                                        src={image}
                                        alt={[product.name, viewColor].filter(Boolean).join(' in ')}
                                        className="h-full w-full object-cover"
                                    />
                                    {/* The design being ordered, pinned to the corner of the photo. */}
                                    {activeDesignInfo?.image ? (
                                        <figure className="absolute bottom-1.5 right-1.5 w-[40%] border border-zinc-200 bg-white p-1 shadow-md md:bottom-2 md:right-2">
                                            <img
                                                src={activeDesignInfo.image}
                                                alt={`${activeDesignInfo.title} preview`}
                                                className="aspect-square w-full object-contain"
                                            />
                                            <figcaption className="mt-0.5 hidden truncate text-center text-[0.65rem] font-semibold uppercase tracking-[0.04em] text-zinc-700 md:block">
                                                {activeDesignInfo.title}
                                            </figcaption>
                                        </figure>
                                    ) : null}
                                </div>
                                <div className="min-w-0">
                                    {viewColor ? (
                                        <p className="flex items-center gap-2 text-[0.8rem] font-semibold uppercase tracking-[0.06em] text-zinc-900 md:mt-3">
                                            {viewSwatch ? (
                                                <span
                                                    className="size-4 shrink-0 rounded-full border border-zinc-300"
                                                    style={{ backgroundColor: viewSwatch }}
                                                    aria-hidden="true"
                                                />
                                            ) : null}
                                            {viewColor}
                                        </p>
                                    ) : null}
                                    {gallery.length > 1 ? (
                                        <div className="mt-2.5 flex flex-wrap gap-2">
                                            {gallery.slice(0, 8).map((thumbnail, index) => (
                                                <button
                                                    key={thumbnail}
                                                    type="button"
                                                    onClick={() => setImageIndex(index)}
                                                    aria-label={`Show photo ${index + 1}`}
                                                    aria-pressed={image === thumbnail}
                                                    className={`size-12 shrink-0 overflow-hidden border-2 bg-[#f4f4f4] transition-colors md:size-14 ${
                                                        image === thumbnail ? 'border-zinc-900' : 'border-transparent hover:border-zinc-300'
                                                    }`}
                                                >
                                                    <img src={thumbnail} alt="" className="h-full w-full object-cover" />
                                                </button>
                                            ))}
                                        </div>
                                    ) : null}
                                </div>
                            </div>
                        </div>
                    ) : null}

                    <div className="min-w-0">
                        {offersDesigns ? (
                            <div className="border-b border-zinc-100 px-5 pb-4 pt-4 sm:px-7">
                                <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                                    <p className="text-[0.78rem] font-semibold uppercase tracking-[0.06em] text-zinc-500">Design</p>
                                    <p className="text-[0.75rem] text-zinc-500">Pick a design, then enter how many pieces get it.</p>
                                </div>
                                <div role="radiogroup" aria-label="Design" className="mt-2 flex flex-wrap gap-2">
                                    <DesignOption
                                        title="No design"
                                        detail="Plain"
                                        pieces={piecesOf(NO_DESIGN)}
                                        selected={activeDesign === NO_DESIGN}
                                        onSelect={() => selectDesign(NO_DESIGN)}
                                    />
                                    {designs.map((design) => (
                                        <DesignOption
                                            key={design.id}
                                            image={design.image}
                                            title={design.title}
                                            detail={`+${money(design.unitPrice)} / piece`}
                                            pieces={piecesOf(String(design.id))}
                                            selected={activeDesign === String(design.id)}
                                            onSelect={() => selectDesign(String(design.id))}
                                            onRemove={() => removeDesign(design)}
                                        />
                                    ))}
                                    {onCreateDesign ? (
                                        <button
                                            type="button"
                                            onClick={() => onCreateDesign(viewColor)}
                                            className="inline-flex h-[52px] items-center gap-2 border border-dashed border-zinc-400 px-3.5 text-[0.82rem] font-semibold text-zinc-800 transition-colors hover:border-zinc-900 hover:bg-zinc-50"
                                        >
                                            <Plus className="size-4" strokeWidth={2} />
                                            Create a design
                                        </button>
                                    ) : null}
                                </div>
                            </div>
                        ) : null}

                        {/* Side padding sits on the first and last cells, so the pinned colour column keeps it. */}
                        <div className="overflow-x-auto py-4">
                            <table className="w-full border-collapse text-[0.9rem] [&_tr>*:first-child]:pl-5 [&_tr>*:last-child]:pr-5 sm:[&_tr>*:first-child]:pl-7 sm:[&_tr>*:last-child]:pr-7">
                                <caption className="sr-only">
                                    Quantity for each colour and size{offersDesigns ? `, with ${activeDesignInfo?.title || 'no design'}` : ''}
                                </caption>
                                <thead>
                                    <tr className="text-[0.78rem] uppercase tracking-[0.06em] text-zinc-500">
                                        <th scope="col" className="sticky left-0 z-10 bg-white pb-2 pr-3 text-left font-semibold">Colour</th>
                                        {sizeColumns.map((size) => (
                                            <th key={size.token || 'qty'} scope="col" className="px-1 pb-2 text-center font-semibold">
                                                {size.label || 'Quantity'}
                                            </th>
                                        ))}
                                    </tr>
                                </thead>
                                <tbody className="divide-y divide-zinc-100">
                                    {colorRows.map((color) => {
                                        const rowTotal = sizeColumns.reduce(
                                            (sum, size) => sum + (counts[lineKey(activeDesign, color.label, size.label)] || 0),
                                            0,
                                        );
                                        const isViewed = switchesPhotos && color.label === viewColor;
                                        return (
                                            <tr key={color.label || 'pieces'}>
                                                {/* Pinned while the sizes scroll sideways on narrow screens, where the
                                                    name goes under the swatch to keep the column slim. */}
                                                <th scope="row" className="sticky left-0 z-10 bg-white py-2.5 pr-3 text-left font-medium text-zinc-900">
                                                    <ColorName
                                                        interactive={switchesPhotos}
                                                        isViewed={isViewed}
                                                        onClick={() => showColor(color.label)}
                                                    >
                                                        {color.value ? (
                                                            <span
                                                                className={`size-6 shrink-0 rounded-full border border-zinc-300 ${
                                                                    isViewed ? 'ring-2 ring-zinc-900 ring-offset-2' : ''
                                                                }`}
                                                                style={{ backgroundColor: color.value }}
                                                                aria-hidden="true"
                                                            />
                                                        ) : null}
                                                        <span className="text-[0.72rem] leading-tight sm:text-[0.9rem]">{color.label || 'Pieces'}</span>
                                                        {rowTotal ? (
                                                            <span className="hidden rounded-full bg-zinc-100 px-2 text-[0.75rem] font-semibold tabular-nums text-zinc-700 sm:inline">
                                                                {rowTotal}
                                                            </span>
                                                        ) : null}
                                                    </ColorName>
                                                </th>
                                                {sizeColumns.map((size) => {
                                                    const key = lineKey(activeDesign, color.label, size.label);
                                                    const count = counts[key] || 0;
                                                    const inStock = !size.token || isVariantInStock(product, color.token, size.token);
                                                    const name = [color.label, size.label].filter(Boolean).join(' ') || 'pieces';
                                                    return (
                                                        <td key={size.token || 'qty'} className="px-1 py-2.5 text-center">
                                                            {inStock ? (
                                                                <Stepper
                                                                    value={count}
                                                                    canIncrease={total < maximumOrder}
                                                                    label={name}
                                                                    onChange={(value) => {
                                                                        showColor(color.label);
                                                                        setCount(key, value);
                                                                    }}
                                                                />
                                                            ) : (
                                                                <span className="text-[0.75rem] text-zinc-400">Sold out</span>
                                                            )}
                                                        </td>
                                                    );
                                                })}
                                            </tr>
                                        );
                                    })}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <footer className="border-t border-zinc-200 bg-zinc-50 px-5 py-4 sm:px-7">
                    {status === 'added' ? (
                        <div role="status" className="flex flex-wrap items-center gap-3">
                            <span className="flex size-7 shrink-0 items-center justify-center rounded-full bg-emerald-600 text-white">
                                <Check className="size-4" strokeWidth={3} />
                            </span>
                            <p className="flex-1 text-[0.95rem] font-medium text-emerald-700">Bulk order added to your cart.</p>
                            <Link
                                to="/cart"
                                onClick={onClose}
                                className="inline-flex h-11 items-center gap-2 border border-zinc-900 bg-white px-5 text-[0.9rem] font-medium text-zinc-950 transition-colors hover:bg-zinc-100"
                            >
                                View cart
                                <ShoppingCart className="size-4" strokeWidth={1.75} />
                            </Link>
                            <button
                                type="button"
                                onClick={onClose}
                                className="inline-flex h-11 items-center bg-zinc-900 px-5 text-[0.9rem] font-medium text-white transition-colors hover:bg-black"
                            >
                                Continue shopping
                            </button>
                        </div>
                    ) : (
                        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                            <div className="min-w-[14rem] flex-1">
                                <p className="text-[0.95rem] text-zinc-900" aria-live="polite">
                                    Selected:{' '}
                                    <strong className="font-semibold tabular-nums">
                                        {total} {total === 1 ? 'piece' : 'pieces'}
                                    </strong>
                                    {canOrder ? (
                                        <span className="text-zinc-600">
                                            {' '}· {total} × {money(unitPrice)}
                                            {designCharges ? ` + ${money(designCharges)} designs` : ''} ={' '}
                                            <strong className="font-semibold text-zinc-950">{money(total * unitPrice + designCharges)}</strong>
                                            {saved ? <span className="font-semibold text-emerald-700"> · Save {saved}%</span> : null}
                                        </span>
                                    ) : null}
                                </p>
                                <p
                                    aria-live="polite"
                                    className={`text-[0.82rem] ${status === 'error' || !canOrder ? 'text-amber-700' : 'text-emerald-700'}`}
                                >
                                    {status === 'error' ? (
                                        "Couldn't add this order right now. Please try again."
                                    ) : !canOrder ? (
                                        minimumOrder > 1
                                            ? `Add ${minimumOrder - total} more to reach the ${minimumOrder}-piece price.`
                                            : 'Choose at least one piece.'
                                    ) : nextTier ? (
                                        <>
                                            Add <strong>{nextTier.minimum - total}</strong> more to pay{' '}
                                            <strong>{money(nextTier.price)}</strong> each
                                            {savedOf(nextTier.price) ? ` (save ${savedOf(nextTier.price)}%)` : ''}.
                                        </>
                                    ) : total >= maximumOrder ? (
                                        `That's the most for one order (${maximumOrder} pieces).`
                                    ) : isBestPrice ? (
                                        "You're getting our best price."
                                    ) : null}
                                </p>
                            </div>
                            {total ? (
                                <button
                                    type="button"
                                    onClick={() => {
                                        touchedRef.current = true;
                                        setCounts({});
                                        setStatus('idle');
                                    }}
                                    className="text-[0.85rem] text-zinc-600 underline underline-offset-4 transition-colors hover:text-zinc-950"
                                >
                                    Clear all
                                </button>
                            ) : null}
                            <button
                                type="button"
                                onClick={handleAdd}
                                disabled={!canOrder}
                                className="inline-flex h-12 w-full items-center justify-center gap-2 bg-zinc-900 px-6 text-[0.95rem] font-semibold uppercase tracking-[0.04em] text-white transition-colors hover:bg-black disabled:cursor-not-allowed disabled:bg-zinc-300 sm:w-auto"
                            >
                                <ShoppingCart className="size-5" strokeWidth={1.75} />
                                Add {total || ''} to cart
                            </button>
                        </div>
                    )}
                </footer>
            </div>
        </div>,
        document.body,
    );
}

/** One design to pick in the popup: its preview, name, price per piece and pieces so far. */
function DesignOption({ image, title, detail, pieces, selected, onSelect, onRemove }) {
    return (
        <div className="relative">
            <button
                type="button"
                role="radio"
                aria-checked={selected}
                onClick={onSelect}
                className={`flex h-[52px] items-center gap-2.5 border pl-1.5 text-left text-[0.82rem] leading-tight transition-colors ${
                    onRemove ? 'pr-7' : 'pr-3.5'
                } ${selected ? 'border-zinc-900 bg-zinc-900 text-white' : 'border-zinc-300 text-zinc-800 hover:border-zinc-900'}`}
            >
                {image ? (
                    <img src={image} alt="" className="size-10 shrink-0 bg-white object-contain" />
                ) : (
                    <span className={`flex size-10 shrink-0 items-center justify-center ${selected ? 'bg-white/10' : 'bg-zinc-100'}`}>
                        <Shirt className="size-5" strokeWidth={1.5} aria-hidden="true" />
                    </span>
                )}
                <span>
                    <span className="flex items-center gap-1.5 font-semibold">
                        {title}
                        {pieces ? (
                            <span className={`rounded-full px-1.5 text-[0.72rem] tabular-nums ${selected ? 'bg-white/20' : 'bg-zinc-100 text-zinc-700'}`}>
                                <span className="sr-only">, pieces: </span>
                                {pieces}
                            </span>
                        ) : null}
                    </span>
                    <span className={selected ? 'text-zinc-300' : 'text-zinc-500'}>{detail}</span>
                </span>
            </button>
            {onRemove ? (
                <button
                    type="button"
                    onClick={onRemove}
                    aria-label={`Remove ${title}`}
                    title={`Remove ${title}`}
                    className={`absolute right-1 top-1 flex size-5 items-center justify-center rounded-full transition-colors ${
                        selected ? 'text-zinc-400 hover:text-white' : 'text-zinc-400 hover:text-zinc-900'
                    }`}
                >
                    <X className="size-3.5" strokeWidth={2} />
                </button>
            ) : null}
        </div>
    );
}

const colorNameClass = 'flex w-[4.75rem] flex-col items-start gap-1 text-left sm:w-auto sm:flex-row sm:items-center sm:gap-2.5 sm:whitespace-nowrap';

/** A colour row's swatch and name: a button that shows the colour's photos, or plain text. */
function ColorName({ interactive, isViewed, onClick, children }) {
    if (!interactive) return <span className={colorNameClass}>{children}</span>;

    return (
        <button
            type="button"
            onClick={onClick}
            aria-pressed={isViewed}
            title="Show photos of this colour"
            className={`${colorNameClass} font-medium uppercase transition-opacity hover:opacity-75`}
        >
            {children}
        </button>
    );
}

function Stepper({ value, canIncrease, label, onChange }) {
    return (
        <div className={`inline-flex h-9 items-center border ${value ? 'border-zinc-900' : 'border-zinc-300'} bg-white`}>
            <button
                type="button"
                onClick={() => onChange(value - 1)}
                disabled={value <= 0}
                aria-label={`Fewer ${label}`}
                className="flex h-full w-7 items-center justify-center text-zinc-700 transition-colors hover:text-zinc-950 disabled:text-zinc-300"
            >
                <Minus className="size-3.5" strokeWidth={2} />
            </button>
            <input
                type="number"
                min="0"
                inputMode="numeric"
                value={value || ''}
                placeholder="0"
                onChange={(event) => onChange(event.target.value)}
                onFocus={(event) => event.target.select()}
                aria-label={`${label} quantity`}
                className="h-full w-9 bg-transparent text-center text-[0.9rem] tabular-nums text-zinc-950 outline-none placeholder:text-zinc-300 [appearance:textfield] [&::-webkit-inner-spin-button]:appearance-none [&::-webkit-outer-spin-button]:appearance-none"
            />
            <button
                type="button"
                onClick={() => onChange(value + 1)}
                disabled={!canIncrease}
                aria-label={`More ${label}`}
                className="flex h-full w-7 items-center justify-center text-zinc-700 transition-colors hover:text-zinc-950 disabled:text-zinc-300"
            >
                <Plus className="size-3.5" strokeWidth={2} />
            </button>
        </div>
    );
}

import { useCallback, useEffect, useState } from 'react';

import { quantityPriceTiers, resolveUnitPrice } from '../../utils/cart';
import { colorBrand, hasAnyBrand } from '../../utils/productDisplay';
import BulkOrderModal, { tierLabel } from './BulkOrderModal.jsx';

const money = (value) => `$${Number(value).toFixed(2)}`;

/** Whole-percent saving of `price` against `reference` (0 when there's nothing to compare). */
function savedPercent(price, reference) {
    return reference > 0 && price < reference ? Math.round((1 - price / reference) * 100) : 0;
}

/**
 * The product's quantity price tiers (from its price variations), one column per price option:
 * its quantity range on top, the price per piece, then the saving. The selected quantity's option is
 * highlighted, and a line says how many more to add for the next lower price. Clicking an option opens
 * the bulk order popup for it, to split that many pieces across colours and sizes.
 */
function QuantityPricing({ tiers, quantity, unitPrice, onSelectTier }) {
    const reference = tiers[0].price;
    const bestPrice = Math.min(...tiers.map((tier) => tier.price));
    const activeTier = tiers.find((tier) => quantity >= tier.minimum && quantity <= tier.maximum);
    const nextTier = tiers.find((tier) => tier.minimum > quantity && tier.price < unitPrice);

    return (
        <section aria-labelledby="quantity-pricing-heading" className="max-w-2xl border border-zinc-200">
            <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 border-b border-zinc-200 bg-zinc-50 px-4 py-2.5">
                <h2 id="quantity-pricing-heading" className="text-[0.9rem] font-semibold uppercase tracking-[0.05em] text-zinc-900">
                    Buy more, save more
                </h2>
                <p className="text-[0.8rem] text-zinc-500">Pick a price to mix colours &amp; sizes</p>
            </div>

            {/* Each option is a column (a button over three subgrid rows, so the rows line up across
                columns even when a label wraps). Many options scroll sideways on narrow screens. */}
            <div className="grid auto-cols-[minmax(6.5rem,1fr)] grid-flow-col grid-rows-[auto_auto_auto] overflow-x-auto">
                {tiers.map((tier) => {
                    const isActive = tier === activeTier;
                    const saved = savedPercent(tier.price, reference);

                    return (
                        <button
                            key={`${tier.minimum}-${tier.maximum}`}
                            type="button"
                            onClick={() => onSelectTier(tier)}
                            aria-haspopup="dialog"
                            className={`row-span-3 grid grid-rows-subgrid text-center transition-colors [&:not(:first-child)]:border-l [&>*]:px-2 [&>*+*]:border-t ${
                                isActive
                                    ? 'bg-zinc-900 text-white [&:not(:first-child)]:border-zinc-900 [&>*+*]:border-zinc-700'
                                    : 'text-zinc-800 hover:bg-zinc-50 [&:not(:first-child)]:border-zinc-200 [&>*+*]:border-zinc-100'
                            }`}
                        >
                            <span
                                className={`flex items-center justify-center py-2.5 text-[0.85rem] font-semibold uppercase tracking-[0.04em] sm:text-[0.9rem] ${
                                    isActive ? 'bg-zinc-800' : 'bg-zinc-50/60'
                                }`}
                            >
                                {tierLabel(tier)}
                                {isActive ? <span className="sr-only"> (your current quantity)</span> : null}
                            </span>
                            <span className="flex flex-col items-center justify-center py-3">
                                <span className="text-[1.25rem] font-semibold leading-tight tabular-nums">{money(tier.price)}</span>
                                <span className={`text-[0.75rem] ${isActive ? 'text-zinc-300' : 'text-zinc-500'}`}>per piece</span>
                            </span>
                            <span
                                className={`flex items-center justify-center py-2.5 text-[0.88rem] font-semibold ${
                                    saved ? (isActive ? 'text-emerald-300' : 'text-emerald-700') : isActive ? 'text-zinc-300' : 'text-zinc-400'
                                }`}
                            >
                                {saved ? `Save ${saved}%` : 'Regular price'}
                            </span>
                        </button>
                    );
                })}
            </div>

            <p aria-live="polite" className="border-t border-zinc-200 bg-emerald-50 px-4 py-2.5 text-[0.92rem] text-emerald-900 empty:hidden">
                {nextTier ? (
                    <>
                        Add <strong>{nextTier.minimum - quantity}</strong> more to pay{' '}
                        <strong>{money(nextTier.price)}</strong> each
                        {savedPercent(nextTier.price, reference) ? ` (save ${savedPercent(nextTier.price, reference)}%)` : ''}.
                    </>
                ) : activeTier && activeTier.price === bestPrice ? (
                    <>You&apos;re getting our best price: <strong>{money(unitPrice)}</strong> each.</>
                ) : null}
            </p>
        </section>
    );
}

function RulerIcon() {
    return (
        <svg viewBox="0 0 24 24" className="size-4" aria-hidden="true">
            <path
                d="M6 18 18 6m-8 0 1.5 1.5M8 8l1.5 1.5m1.5-4.5L13 6.5m1.5-4.5L16 3.5M4.5 19.5l-1-1a1.4 1.4 0 0 1 0-2l11-11a1.4 1.4 0 0 1 2 0l1 1a1.4 1.4 0 0 1 0 2l-11 11a1.4 1.4 0 0 1-2 0Z"
                fill="none"
                stroke="currentColor"
                strokeWidth="1.7"
                strokeLinecap="round"
                strokeLinejoin="round"
            />
        </svg>
    );
}

export default function SingleProductDetailsPanel({
    product,
    productSlug,
    selectedColor,
    onSelectColor,
    selectedSize,
    onSelectSize,
    quantity,
    onDecreaseQuantity,
    onIncreaseQuantity,
    onAddBulkOrder,
    onCreateBulkDesign,
    bulkOrderRequest,
    onAddToCart,
    onBuyNow,
    onStartPersonalizing,
    cartNotice,
}) {
    // Brand is set per colour in the admin, so it follows the selected colour.
    const selectedColorToken = (product.colors || []).find((color) => color.label === selectedColor)?.token;
    const brand = colorBrand(product, selectedColorToken);
    const showsBrand = hasAnyBrand(product);

    // Quantity price tiers from the admin's price variations ([] when buying more doesn't lower the price).
    const priceTiers = quantityPriceTiers(product.stagePrices, product.basePrice ?? 0);
    const unitPrice = resolveUnitPrice(product.stagePrices, quantity, product.basePrice ?? 0);
    const inTier = priceTiers.some((tier) => quantity >= tier.minimum && quantity <= tier.maximum);
    // Against the price of a single piece, once the selected quantity earns a lower one.
    const regularPrice = priceTiers[0]?.price ?? 0;
    const bulkSaving = inTier ? savedPercent(unitPrice, regularPrice) : 0;

    // The bulk order popup, when open: { initialTier, initialDesignId }.
    const [bulkOrder, setBulkOrder] = useState(null);
    const closeBulkOrder = useCallback(() => setBulkOrder(null), []);
    const hasPriceTiers = priceTiers.length > 0;

    // Back from making a design for it in the personalizer: open it again on that design.
    useEffect(() => {
        if (bulkOrderRequest && hasPriceTiers) {
            setBulkOrder({ initialTier: null, initialDesignId: bulkOrderRequest.designId });
        }
    }, [bulkOrderRequest, hasPriceTiers]);

    // "Create a design" in the popup: close it and open the personalizer on the colour shown there.
    function createBulkDesign(colorLabel) {
        setBulkOrder(null);
        onCreateBulkDesign?.(colorLabel);
    }

    return (
        <div>
            {/* The line stays (empty) on a colour without a brand, so picking a colour doesn't shift the panel. */}
            {showsBrand ? (
                <p className="mb-2 min-h-[1.25rem] text-[0.82rem] font-medium uppercase tracking-[0.16em] text-zinc-500">
                    {brand}
                </p>
            ) : null}
            <h1 className="font-serif text-[2.1rem] uppercase leading-tight tracking-[0.03em] text-zinc-900 sm:text-[2.2rem]">
                {product.name}
            </h1>

            <div className="mt-3 flex items-center gap-2.5 text-[0.95rem] text-zinc-600">
                <span className="text-[1.05rem] tracking-[0.05em] text-amber-500">★★★★★</span>
                <span>(5.0)</span>
            </div>

            <div className="mt-3 flex flex-wrap items-baseline gap-x-3 gap-y-2">
                <p className="text-[2.05rem] font-medium leading-none text-zinc-900">{product.price}</p>
                {bulkSaving ? (
                    <>
                        <p className="text-[1.2rem] leading-none text-zinc-400 line-through">
                            <span className="sr-only">Regular price </span>
                            {money(regularPrice)}
                        </p>
                        <p className="self-center bg-emerald-600 px-2 py-1 text-[0.78rem] font-semibold uppercase tracking-[0.05em] text-white">
                            Bulk price · Save {bulkSaving}%
                        </p>
                    </>
                ) : null}
            </div>

            <p className="mt-3.5 max-w-[52ch] text-[0.98rem] leading-7 text-zinc-600">
                {product.description}
            </p>

            <div className="mt-5 space-y-4.5">
                <div>
                    <h2 className="text-[1.05rem] font-semibold uppercase tracking-[0.05em] text-zinc-900">Color</h2>
                    <div className="mt-2.5 flex items-center gap-2.5">
                        {product.colors.map((color) => (
                            <button
                                key={color.label}
                                type="button"
                                onClick={() => onSelectColor(color.label)}
                                aria-label={`Select ${color.label} color`}
                                className={`inline-flex size-10 items-center justify-center rounded-full border-2 ${
                                    selectedColor === color.label
                                        ? 'border-zinc-950'
                                        : 'border-zinc-200 hover:border-zinc-500'
                                }`}
                            >
                                <span
                                    className="size-7 rounded-full border border-zinc-300"
                                    style={{ backgroundColor: color.value }}
                                />
                            </button>
                        ))}
                    </div>
                </div>

                <div>
                    <h2 className="text-[1.05rem] font-semibold uppercase tracking-[0.05em] text-zinc-900">Size</h2>
                    <div className="mt-2.5 flex flex-wrap gap-2">
                        {product.sizes.map((size) => (
                            <button
                                key={size}
                                type="button"
                                onClick={() => onSelectSize(size)}
                                className={`inline-flex min-w-[60px] items-center justify-center border px-3 py-2.5 text-[0.95rem] font-medium uppercase ${
                                    selectedSize === size
                                        ? 'border-zinc-950 bg-zinc-950 text-white'
                                        : 'border-zinc-300 bg-white text-zinc-700 hover:border-zinc-900 hover:text-zinc-900'
                                }`}
                            >
                                {size}
                            </button>
                        ))}
                    </div>

                    <p className="mt-2.5 inline-flex items-center gap-2 text-[1rem] font-medium text-zinc-800">
                        SIZE Chart <RulerIcon />
                    </p>
                </div>

                {priceTiers.length ? (
                    <QuantityPricing
                        tiers={priceTiers}
                        quantity={quantity}
                        unitPrice={unitPrice}
                        onSelectTier={(tier) => setBulkOrder({ initialTier: tier, initialDesignId: null })}
                    />
                ) : null}

                {bulkOrder && hasPriceTiers ? (
                    <BulkOrderModal
                        product={product}
                        tiers={priceTiers}
                        initialTier={bulkOrder.initialTier}
                        initialDesignId={bulkOrder.initialDesignId}
                        initialColor={selectedColor}
                        initialSize={selectedSize}
                        onAdd={onAddBulkOrder}
                        onCreateDesign={product.has_personalizer ? createBulkDesign : null}
                        onClose={closeBulkOrder}
                    />
                ) : null}

                <div className="flex flex-wrap items-center gap-2.5">
                    <div className="inline-flex h-[52px] border border-zinc-300 bg-white">
                        <button
                            type="button"
                            onClick={onDecreaseQuantity}
                            className="inline-flex w-[46px] items-center justify-center text-[1.3rem] text-zinc-700"
                        >
                            -
                        </button>
                        <span className="inline-flex w-[46px] items-center justify-center border-x border-zinc-300 text-[1.2rem] text-zinc-900">
                            {quantity}
                        </span>
                        <button
                            type="button"
                            onClick={onIncreaseQuantity}
                            className="inline-flex w-[46px] items-center justify-center text-[1.3rem] text-zinc-700"
                        >
                            +
                        </button>
                    </div>

                    <button
                        type="button"
                        onClick={onAddToCart}
                        className="inline-flex h-[52px] flex-1 min-w-[240px] cursor-pointer items-center justify-center bg-zinc-900 px-6 text-[1.2rem] font-semibold uppercase tracking-[0.05em] text-white shadow-sm transition-all duration-200 hover:bg-black hover:shadow-md active:translate-y-px focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
                    >
                        Add To Cart
                    </button>

                    <button
                        type="button"
                        className="inline-flex size-[52px] items-center justify-center border border-zinc-300 text-[1.65rem] text-zinc-700 hover:border-zinc-600"
                        aria-label="Add to wishlist"
                    >
                        ♡
                    </button>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                    <button
                        type="button"
                        onClick={onBuyNow}
                        className="inline-flex h-[50px] flex-1 min-w-[220px] items-center justify-center bg-black text-[1.05rem] font-medium text-white"
                    >
                        Buy Now
                    </button>

                    {/* Loads the customizer under the description (it isn't loaded until now) and scrolls to it.
                        Only for products the admin marked "Has Personalizer". */}
                    {product.has_personalizer ? (
                        <button
                            type="button"
                            onClick={onStartPersonalizing}
                            className="inline-flex h-[50px] flex-1 min-w-[220px] items-center justify-center bg-[#4f3ed8] text-[0.95rem] font-semibold uppercase tracking-[0.08em] text-white"
                        >
                            Start Personalizing
                        </button>
                    ) : null}
                </div>

                <p className="border-t border-zinc-200 pt-2.5 text-[0.98rem] text-zinc-500">
                    SKU: {product.sku || 'N/A'}
                </p>
                {cartNotice ? (
                    <p className="text-[0.9rem] font-medium text-emerald-700">{cartNotice}</p>
                ) : null}
            </div>
        </div>
    );
}

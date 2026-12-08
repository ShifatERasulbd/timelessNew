export const CART_STORAGE_KEY = 'timeless_cart';
export const CART_UPDATED_EVENT = 'timeless-cart-updated';
// Lines checked out directly ("Buy now", the personalizer's "Order now"): /checkout uses these
// instead of the cart, and leaves the rest of the cart as it is.
export const CHECKOUT_NOW_KEY = 'timeless_checkout_now';

/** Sends `items` straight to /checkout (navigate there after calling this). */
export function startCheckoutNow(items) {
    localStorage.setItem(CHECKOUT_NOW_KEY, JSON.stringify(items));
}

export function readCart() {
    try {
        const raw = localStorage.getItem(CART_STORAGE_KEY);
        const parsed = raw ? JSON.parse(raw) : [];
        return Array.isArray(parsed) ? parsed : [];
    } catch {
        return [];
    }
}

// Persists the cart and notifies listeners in the same tab (storage events only fire cross-tab).
// Each tiered line's stored `price` is refreshed for its product's combined quantity (see tierQuantity).
export function writeCart(items) {
    const priced = items.map((item) => (
        hasStagePrices(item) ? { ...item, price: `$${cartItemUnitPrice(item, items).toFixed(2)}` } : item
    ));
    localStorage.setItem(CART_STORAGE_KEY, JSON.stringify(priced));
    window.dispatchEvent(new CustomEvent(CART_UPDATED_EVENT));
}

export function getCartCount(items = readCart()) {
    return items.reduce((sum, item) => sum + (Number(item.quantity) || 0), 0);
}

/** Cart line id: one line per product + colour + size, so re-adding the same choice merges. */
export function cartItemId(productId, productName, color, size) {
    return `${productId || productName}-${color}-${size}`;
}

/** Adds an item to the cart, merging quantities into an existing line with the same id. */
export function addCartItem(item) {
    return addCartItems([item]);
}

/** Adds several items at once (one cart update), each merged into an existing line with the same id. */
export function addCartItems(items) {
    const cart = readCart();

    items.forEach((item) => {
        const existingIndex = cart.findIndex((cartEntry) => cartEntry.id === item.id);

        if (existingIndex >= 0) {
            const existing = cart[existingIndex];
            // Keep the newest pricing data, then re-price for the combined quantity.
            cart[existingIndex] = withQuantity({ ...existing, ...item }, (Number(existing.quantity) || 0) + item.quantity);
        } else {
            cart.push(withQuantity(item, item.quantity));
        }
    });

    writeCart(cart);
    return cart;
}

function priceToNumber(price) {
    return Number(String(price ?? '').replace(/[^0-9.]/g, '')) || 0;
}

function hasStagePrices(item) {
    return Array.isArray(item.stagePrices) && item.stagePrices.length > 0;
}

function productKey(item) {
    return Number(item.productId) ? `id:${Number(item.productId)}` : `name:${item.name}`;
}

/**
 * The quantity that picks an item's price tier. Lines of one product (any colour, size or design)
 * share a tier, so 2 white + 2 black tees pay the 4-piece price: with `items` (the lines being
 * bought together) it's the product's total across them; without, just the item's own quantity.
 */
export function tierQuantity(item, items) {
    const own = Number(item.quantity) || 1;
    if (!Array.isArray(items)) return own;

    const key = productKey(item);
    const total = items.reduce((sum, line) => (productKey(line) === key ? sum + (Number(line.quantity) || 0) : sum), 0);
    return Math.max(total, own);
}

/**
 * Product price per unit. Items saved with `stagePrices` (quantity price tiers) are priced for
 * their tier quantity (see tierQuantity; pass the cart's lines as `items`), so changing quantities
 * in the cart moves between tiers; older items just use their stored `price`.
 */
export function cartItemUnitPrice(item, items) {
    if (hasStagePrices(item)) {
        return resolveUnitPrice(item.stagePrices, tierQuantity(item, items), Number(item.basePrice ?? priceToNumber(item.price)) || 0);
    }
    return priceToNumber(item.price);
}

/** Per-unit charge for a personalised design on the item (0 when there is no design). */
export function cartItemDesignPrice(item) {
    return Number(item.design?.unitPrice) || 0;
}

/** Everything charged for one cart line: (product unit price + design per unit) × quantity. */
export function cartItemLineTotal(item, items) {
    return (cartItemUnitPrice(item, items) + cartItemDesignPrice(item)) * (Number(item.quantity) || 0);
}

/** Returns the item with a new quantity and its stored `price` updated to the matching tier. */
export function withQuantity(item, quantity) {
    const next = { ...item, quantity: Math.max(1, Number(quantity) || 1) };
    return { ...next, price: `$${cartItemUnitPrice(next).toFixed(2)}` };
}

export const SHIPPING_FLAT_RATE = 10;
export const TAX_RATE = 0.1;

/** Order totals shown on the cart page and charged at checkout. */
export function orderTotals(items) {
    const { total: subtotal, ...rest } = summarizeCart(items);
    const shipping = items.length > 0 ? SHIPPING_FLAT_RATE : 0;
    const tax = Number((subtotal * TAX_RATE).toFixed(2));

    return { ...rest, subtotal, shipping, tax, total: subtotal + (subtotal > 0 ? shipping + tax : 0) };
}

/** Totals for the cart summary and checkout. */
export function summarizeCart(items) {
    return items.reduce((summary, item) => {
        const quantity = Number(item.quantity) || 0;
        const products = cartItemUnitPrice(item, items) * quantity;
        const designs = cartItemDesignPrice(item) * quantity;

        return {
            units: summary.units + quantity,
            products: summary.products + products,
            designs: summary.designs + designs,
            total: summary.total + products + designs,
        };
    }, { units: 0, products: 0, designs: 0, total: 0 });
}

// Picks the price tier whose quantity range contains the selected quantity, preferring the
// "Guest" status tier since the storefront has no logged-in customer accounts.
export function resolveUnitPrice(stagePrices, quantity, basePrice) {
    if (!Array.isArray(stagePrices) || stagePrices.length === 0) return basePrice;

    const matches = stagePrices.filter((row) => (
        Number(quantity) >= Number(row.minimum_quantity)
        && Number(quantity) <= Number(row.maximum_quantity)
    ));

    if (matches.length === 0) return basePrice;

    const preferred = matches.find((row) => row.status === 'Guest') || matches[0];
    return Number(preferred.price);
}

/**
 * The product's quantity price tiers for "buy more, pay less" offers, as [{ minimum, maximum, price }]
 * sorted by quantity. Each price comes from resolveUnitPrice, so it's what the cart will charge.
 * Quantities below the first stage pay the base price, so that range comes first when there is one.
 * [] unless buying more actually lowers the unit price.
 */
export function quantityPriceTiers(stagePrices, basePrice) {
    if (!Array.isArray(stagePrices) || stagePrices.length === 0) return [];

    const tiers = [];
    stagePrices.forEach((row) => {
        const minimum = Math.max(1, Number(row.minimum_quantity) || 0);
        const maximum = Number(row.maximum_quantity);
        if (!Number.isFinite(maximum) || maximum < minimum) return;
        if (tiers.some((tier) => tier.minimum === minimum && tier.maximum === maximum)) return;
        tiers.push({ minimum, maximum, price: resolveUnitPrice(stagePrices, minimum, basePrice) });
    });
    tiers.sort((a, b) => a.minimum - b.minimum);

    const base = Number(basePrice) || 0;
    if (tiers.length && tiers[0].minimum > 1 && base > 0) {
        tiers.unshift({ minimum: 1, maximum: tiers[0].minimum - 1, price: base });
    }

    const firstPrice = tiers[0]?.price;
    return tiers.some((tier) => tier.price < firstPrice) ? tiers : [];
}

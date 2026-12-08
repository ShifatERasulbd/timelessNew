// Designs saved in the personalizer, kept per product in this browser, so a bulk order can put
// each one on as many colours, sizes and pieces as the shopper wants. Each is a saved
// personalization on the server (`id`), which the order links to for its print files.
export const SAVED_DESIGNS_KEY = 'timeless_saved_designs';
export const SAVED_DESIGNS_EVENT = 'timeless-designs-updated';

// Oldest are dropped past this many per product.
const MAX_PER_PRODUCT = 12;

function readAll() {
    try {
        const parsed = JSON.parse(localStorage.getItem(SAVED_DESIGNS_KEY) || '[]');
        return Array.isArray(parsed) ? parsed.filter((design) => design && design.id) : [];
    } catch {
        return [];
    }
}

function writeAll(designs) {
    localStorage.setItem(SAVED_DESIGNS_KEY, JSON.stringify(designs));
    window.dispatchEvent(new CustomEvent(SAVED_DESIGNS_EVENT));
}

const sameProduct = (design, productId) => Number(design.productId) === Number(productId);

/** The product's saved designs, oldest first: [{ id, productId, title, image, backImage, unitPrice, editUrl, createdAt }]. */
export function readSavedDesigns(productId) {
    if (!Number(productId)) return [];
    return readAll().filter((design) => sameProduct(design, productId));
}

/**
 * Adds a saved design (or updates the one with the same id) and returns it. New designs are
 * named "Design N", numbered after the product's highest.
 */
export function rememberDesign({ id, productId, image = '', backImage = '', unitPrice = 0, editUrl = '' }) {
    if (!id || !Number(productId)) return null;

    const all = readAll();
    const existing = all.find((design) => String(design.id) === String(id));
    if (existing) {
        Object.assign(existing, { image, backImage, unitPrice: Number(unitPrice) || 0, editUrl });
        writeAll(all);
        return existing;
    }

    const own = all.filter((design) => sameProduct(design, productId));
    const highest = own.reduce((max, design) => Math.max(max, Number(String(design.title).match(/(\d+)$/)?.[1]) || 0), 0);
    const design = {
        id,
        productId: Number(productId),
        title: `Design ${highest + 1}`,
        image,
        backImage,
        unitPrice: Number(unitPrice) || 0,
        editUrl,
        createdAt: new Date().toISOString(),
    };

    const dropped = new Set(own.slice(0, Math.max(0, own.length + 1 - MAX_PER_PRODUCT)).map((entry) => entry.id));
    writeAll([...all.filter((entry) => !dropped.has(entry.id)), design]);
    return design;
}

/** Takes a design off the product's list (the saved personalization itself stays on the server). */
export function forgetDesign(id) {
    writeAll(readAll().filter((design) => String(design.id) !== String(id)));
}

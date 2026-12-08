/**
 * Category page URL straight off the site root: /{category}/{sub-category}/{grand-child},
 * e.g. /best-sellers or /shop/top. With no category it falls back to the all-products page.
 */
export function categoryShopPath(category, subCategory, grandChild) {
    const slugs = [category, subCategory, grandChild]
        .filter(Boolean)
        .map((item) => encodeURIComponent(item.slug));
    return slugs.length ? `/${slugs.join('/')}` : '/shop';
}

/** Shop page showing only the products listed under a home-page "Shop by Industry" tile. */
export function industryShopPath(industryId) {
    return industryId ? `/shop?industry=${encodeURIComponent(industryId)}` : '/shop';
}

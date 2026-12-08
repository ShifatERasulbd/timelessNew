import { ChevronDown, ChevronRight, House, SlidersHorizontal } from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';

import useCategories from '../hooks/useCategories';
import {
    colorBrand,
    colorImageUrl,
    formatPrice,
    hasAnyBrand,
    priceAmount,
    productBrands,
    productColors,
    productImageUrl,
    productSizes,
} from '../../utils/productDisplay';
import { categoryShopPath, industryShopPath } from '../../utils/shopPaths';
import ProductImage from './ProductImage.jsx';
import ShopSidebar from './ShopSidebar.jsx';

const PRODUCTS_PER_PAGE = 12;
// Grey cards shown while the products load, so no stand-in products or images flash up first.
const LOADING_CARD_COUNT = 6;

const sortOptions = [
    { value: 'name-asc', label: 'Alphabetically, A-Z' },
    { value: 'name-desc', label: 'Alphabetically, Z-A' },
    { value: 'price-low', label: 'Price, low to high' },
    { value: 'price-high', label: 'Price, high to low' },
];

const filterKey = (label) => String(label ?? '').trim().toLowerCase();

// Readable fallback label when the category tree hasn't loaded or doesn't contain the slug.
function labelFromSlug(slug) {
    return slug.replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function ProductCard({ product, initialColorIndex = 0 }) {
    const productPath = `/singleProduct/${encodeURIComponent(product.slug || product.id)}`;
    const colors = productColors(product);
    const [selectedColorIndex, setSelectedColorIndex] = useState(initialColorIndex);
    const selectedToken = colors[selectedColorIndex]?.token;
    const displayImage = colorImageUrl(product, selectedToken) || productImageUrl(product);
    // Brand is set per colour, so it follows the selected swatch.
    const brand = colorBrand(product, selectedToken);
    const showsBrand = hasAnyBrand(product);

    return (
        <article className="group flex flex-col">
            <Link
                to={productPath}
                aria-label={`Open ${product.name} details`}
                className="block aspect-[2/3] w-full overflow-hidden bg-[#f4f4f4]"
            >
                <ProductImage
                    src={displayImage}
                    alt={product.name}
                    loading="lazy"
                    className={`h-full w-full object-cover ${product.position || 'object-center'} transition-transform duration-500 group-hover:scale-[1.03]`}
                />
            </Link>

            <div className="mt-4 flex flex-1 flex-col items-center px-2 text-center">
                {/* The line stays (empty) on a colour without a brand, so switching swatches doesn't shift the card. */}
                {showsBrand ? (
                    <p className="mb-1 min-h-[1.1rem] text-[0.72rem] font-medium uppercase tracking-[0.12em] text-zinc-500">
                        {brand}
                    </p>
                ) : null}
                <Link
                    to={productPath}
                    className="text-[1.02rem] leading-6 text-zinc-900 transition-colors hover:text-zinc-500"
                >
                    {product.name}
                </Link>
                <p className="mt-1 text-[0.9rem] text-zinc-600">{formatPrice(product.price)}</p>

                {colors.length ? (
                    <>
                        <p className="mt-1 text-[0.72rem] text-zinc-400">
                            {colors.length} {colors.length === 1 ? 'colour' : 'colours'}
                        </p>
                        <div className="mt-2 flex max-w-[200px] flex-wrap justify-center gap-1.5">
                            {colors.map((color, index) => (
                                <button
                                    key={`${color.value}-${index}`}
                                    type="button"
                                    onClick={() => setSelectedColorIndex(index)}
                                    aria-label={`Show ${color.label} colour`}
                                    aria-pressed={selectedColorIndex === index}
                                    title={color.label}
                                    className={`size-[18px] rounded-full border transition-transform hover:scale-110 ${
                                        selectedColorIndex === index
                                            ? 'border-zinc-900 ring-1 ring-zinc-900 ring-offset-1'
                                            : 'border-zinc-300'
                                    }`}
                                    style={{ backgroundColor: color.value }}
                                />
                            ))}
                        </div>
                    </>
                ) : null}
            </div>
        </article>
    );
}

function Breadcrumbs({ crumbs }) {
    // The last crumb is the current page; everything before it is a link.
    const items = [{ label: 'Products', to: '/shop' }, ...crumbs];

    return (
        <nav aria-label="Breadcrumb" className="mt-8">
            <ol className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[0.95rem] italic text-zinc-900">
                <li className="flex items-center gap-1.5">
                    <House className="size-4 fill-zinc-900" strokeWidth={1.5} aria-hidden="true" />
                    <Link to="/" className="transition-colors hover:text-zinc-500">Home</Link>
                </li>
                {items.map((item, index) => {
                    const isCurrent = index === items.length - 1;

                    return (
                        <li key={`${item.label}-${index}`} className="flex items-center gap-3">
                            <ChevronRight className="size-4 text-zinc-500" strokeWidth={1.5} aria-hidden="true" />
                            {isCurrent ? (
                                <span aria-current="page" className="font-semibold">{item.label}</span>
                            ) : (
                                <Link to={item.to} className="transition-colors hover:text-zinc-500">{item.label}</Link>
                            )}
                        </li>
                    );
                })}
            </ol>
        </nav>
    );
}

function ShopToolbar({ count, isLoading, showFilters, onToggleFilters, sort, onSortChange }) {
    return (
        <div className="mb-6 flex flex-wrap items-center justify-between gap-4">
            <p className="text-[1.15rem] text-zinc-400">
                {isLoading ? 'Loading products...' : `${count} ${count === 1 ? 'Product' : 'Products'} Found`}
            </p>

            <div className="flex flex-wrap items-center gap-5">
                <button
                    type="button"
                    onClick={onToggleFilters}
                    aria-pressed={showFilters}
                    className="inline-flex items-center gap-3 text-[1.05rem] text-zinc-900 transition-opacity hover:opacity-70"
                >
                    {showFilters ? 'Hide Filters' : 'Show Filters'}
                    <SlidersHorizontal className="size-5" strokeWidth={1.75} />
                </button>

                <span className="hidden h-7 w-px bg-zinc-300 sm:block" aria-hidden="true" />

                <label className="flex items-center gap-3 text-[1.05rem] text-zinc-900">
                    Sort by:
                    <span className="relative">
                        <select
                            value={sort}
                            onChange={(event) => onSortChange(event.target.value)}
                            className="h-11 min-w-[200px] appearance-none border border-zinc-900 bg-white pl-4 pr-10 text-[0.9rem] text-zinc-900 outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2"
                        >
                            {sortOptions.map((option) => (
                                <option key={option.value} value={option.value}>{option.label}</option>
                            ))}
                        </select>
                        <ChevronDown className="pointer-events-none absolute right-3 top-1/2 size-4 -translate-y-1/2" strokeWidth={1.5} />
                    </span>
                </label>
            </div>
        </div>
    );
}

function ShopProductsGrid({
    products,
    isLoading,
    loadFailed,
    page,
    onPageChange,
    hasActiveFilters,
    onClearAll,
    initialColorIndexOf = () => 0,
    brandFilterKey = '',
}) {
    const totalPages = Math.max(1, Math.ceil(products.length / PRODUCTS_PER_PAGE));
    const visibleProducts = products.slice((page - 1) * PRODUCTS_PER_PAGE, page * PRODUCTS_PER_PAGE);
    // At most three products per row, with or without the filter column.
    const gridClass = 'grid grid-cols-2 gap-x-6 gap-y-12 md:grid-cols-3 2xl:grid-cols-4';

    if (isLoading) {
        return (
            <div className={gridClass} aria-hidden="true">
                {Array.from({ length: LOADING_CARD_COUNT }, (_, index) => (
                    <div key={index} className="flex flex-col items-center">
                        <div className="aspect-[2/3] w-full animate-pulse bg-zinc-100" />
                        <div className="mt-4 h-4 w-2/3 animate-pulse bg-zinc-100" />
                        <div className="mt-2 h-3 w-1/4 animate-pulse bg-zinc-100" />
                    </div>
                ))}
            </div>
        );
    }

    if (products.length === 0) {
        return (
            <div className="border border-dashed border-zinc-300 px-6 py-16 text-center">
                <p className="text-[0.95rem] text-zinc-700">
                    {loadFailed
                        ? 'We couldn’t load the products right now. Please refresh the page.'
                        : 'No products match these filters yet.'}
                </p>
                {hasActiveFilters ? (
                    <button
                        type="button"
                        onClick={onClearAll}
                        className="mt-4 border-b border-zinc-400 pb-0.5 text-[0.85rem] text-zinc-700 transition-colors hover:text-zinc-950"
                    >
                        View all products
                    </button>
                ) : null}
            </div>
        );
    }

    return (
        <>
            <div className={gridClass}>
                {visibleProducts.map((product) => (
                    // Keyed by the brand filter too, so a card starts again on a colour of the brands picked.
                    <ProductCard
                        key={`${product.id}-${brandFilterKey}`}
                        product={product}
                        initialColorIndex={initialColorIndexOf(product)}
                    />
                ))}
            </div>

            {totalPages > 1 ? (
                <div className="mt-12 flex items-center justify-center gap-2">
                    {Array.from({ length: totalPages }, (_, index) => index + 1).map((pageNumber) => (
                        <button
                            key={pageNumber}
                            type="button"
                            onClick={() => onPageChange(pageNumber)}
                            aria-current={pageNumber === page ? 'page' : undefined}
                            className={`inline-flex h-10 min-w-10 items-center justify-center border px-3 text-[0.85rem] ${
                                pageNumber === page
                                    ? 'border-zinc-900 bg-zinc-900 text-white'
                                    : 'border-zinc-300 bg-white text-zinc-700 hover:border-zinc-900'
                            }`}
                        >
                            {pageNumber}
                        </button>
                    ))}
                </div>
            ) : null}
        </>
    );
}

// Count products per option (by case-insensitive label) for the sidebar filters.
function collectOptions(products, getOptions) {
    const options = new Map();
    products.forEach((product) => {
        const seen = new Set();
        getOptions(product).forEach((option) => {
            const key = filterKey(option.label);
            if (!key || seen.has(key)) return;
            seen.add(key);
            const existing = options.get(key);
            if (existing) existing.count += 1;
            else options.set(key, { ...option, key, count: 1 });
        });
    });
    return [...options.values()];
}

function toggleValue(list, value) {
    return list.includes(value) ? list.filter((item) => item !== value) : [...list, value];
}

export default function ShopCatalogSection() {
    const [products, setProducts] = useState([]);
    const [isLoading, setIsLoading] = useState(true);
    const [loadFailed, setLoadFailed] = useState(false);
    const [sort, setSort] = useState('name-asc');
    const [page, setPage] = useState(1);
    const [showFilters, setShowFilters] = useState(true);
    const [selectedColours, setSelectedColours] = useState([]);
    const [selectedSizes, setSelectedSizes] = useState([]);
    const [selectedBrands, setSelectedBrands] = useState([]);
    const categories = useCategories();

    // Category hierarchy is encoded in the path; query parameters remain supported for old links.
    const { categorySlug: pathCategorySlug, subCategorySlug: pathSubCategorySlug, grandChildSlug: pathGrandChildSlug } = useParams();
    const navigate = useNavigate();
    const [searchParams] = useSearchParams();
    const categorySlug = pathCategorySlug || searchParams.get('category') || '';
    const subCategorySlug = pathSubCategorySlug || searchParams.get('subcategory') || '';
    const grandChildSlug = pathGrandChildSlug || searchParams.get('grandchild') || '';
    // A home-page "Shop by Industry" tile (?industry=<id>): only the products listed under it.
    const industryId = searchParams.get('industry') || '';
    const [industryTitle, setIndustryTitle] = useState('');

    // A new category or industry has its own colours/sizes, so start its filters fresh.
    useEffect(() => {
        setPage(1);
        setSelectedColours([]);
        setSelectedSizes([]);
    }, [categorySlug, subCategorySlug, grandChildSlug, industryId]);

    // The industry's name, for the heading and breadcrumb.
    useEffect(() => {
        setIndustryTitle('');
        if (!industryId) return undefined;

        let ignore = false;
        fetch('/api/public/shop-by-industry', { headers: { Accept: 'application/json' } })
            .then((response) => response.ok ? response.json() : Promise.reject())
            .then((payload) => {
                const industry = (Array.isArray(payload?.items) ? payload.items : [])
                    .find((item) => String(item.id) === industryId);
                if (!ignore && industry?.title) setIndustryTitle(industry.title);
            })
            .catch(() => {});

        return () => {
            ignore = true;
        };
    }, [industryId]);

    useEffect(() => {
        let ignore = false;

        fetch('/api/public/products', { headers: { Accept: 'application/json' } })
            .then((response) => response.ok ? response.json() : Promise.reject())
            .then((payload) => {
                if (!ignore) setProducts(Array.isArray(payload) ? payload : []);
            })
            .catch(() => {
                if (!ignore) setLoadFailed(true);
            })
            .finally(() => {
                if (!ignore) setIsLoading(false);
            });

        return () => {
            ignore = true;
        };
    }, []);

    // Breadcrumb trail for the selected category level(s), named from the category tree.
    const crumbs = useMemo(() => {
        const industryCrumb = industryId
            ? [{ label: industryTitle || 'Industry', to: industryShopPath(industryId) }]
            : [];
        if (!categorySlug) return industryCrumb;

        const category = categories.find((item) => item.slug === categorySlug);
        const subCategory = subCategorySlug
            ? category?.sub_categories?.find((item) => item.slug === subCategorySlug)
            : null;
        const grandChild = grandChildSlug
            ? subCategory?.grand_childs?.find((item) => item.slug === grandChildSlug)
            : null;

        const categoryRef = { slug: categorySlug };
        const subCategoryRef = { slug: subCategorySlug };
        const trail = [{ label: category?.name || labelFromSlug(categorySlug), to: categoryShopPath(categoryRef) }];
        if (subCategorySlug) {
            trail.push({ label: subCategory?.name || labelFromSlug(subCategorySlug), to: categoryShopPath(categoryRef, subCategoryRef) });
        }
        if (subCategorySlug && grandChildSlug) {
            trail.push({ label: grandChild?.name || labelFromSlug(grandChildSlug), to: categoryShopPath(categoryRef, subCategoryRef, { slug: grandChildSlug }) });
        }
        return [...trail, ...industryCrumb];
    }, [categories, categorySlug, subCategorySlug, grandChildSlug, industryId, industryTitle]);

    const inCategory = useMemo(() => products.filter((product) =>
        (!categorySlug || product.category?.slug === categorySlug)
        && (!subCategorySlug || product.subcategory?.slug === subCategorySlug)
        && (!grandChildSlug || product.grand_child?.slug === grandChildSlug)
        && (!industryId || (Array.isArray(product.industry_ids) && product.industry_ids.some((id) => String(id) === industryId)))),
    [products, categorySlug, subCategorySlug, grandChildSlug, industryId]);

    // Products in each category level, keyed 'category', 'category/sub' and 'category/sub/grand-child',
    // for the Product Type counts. Null until the products have loaded.
    const productTypeCounts = useMemo(() => {
        if (isLoading || loadFailed) return null;
        const counts = new Map();
        const add = (key) => counts.set(key, (counts.get(key) ?? 0) + 1);
        products.forEach((product) => {
            const category = product.category?.slug;
            if (!category) return;
            add(category);
            const subCategory = product.subcategory?.slug;
            if (!subCategory) return;
            add(`${category}/${subCategory}`);
            const grandChild = product.grand_child?.slug;
            if (grandChild) add(`${category}/${subCategory}/${grandChild}`);
        });
        return counts;
    }, [products, isLoading, loadFailed]);

    // Filter options reflect the products in the selected category.
    const colourOptions = useMemo(
        () => collectOptions(inCategory, productColors).sort((first, second) => first.label.localeCompare(second.label)),
        [inCategory],
    );
    const sizeOptions = useMemo(
        () => collectOptions(inCategory, productSizes)
            .sort((first, second) => (first.position ?? Infinity) - (second.position ?? Infinity) || first.label.localeCompare(second.label)),
        [inCategory],
    );

    // Brand is set per colour: a product is in a brand when any of its colours is.
    const brandOptions = useMemo(
        () => collectOptions(inCategory, productBrands).sort((first, second) => first.label.localeCompare(second.label)),
        [inCategory],
    );

    // With brands picked, a card opens on its first colour of those brands (one also in the
    // colours picked, if there is one), so its photo and brand line match the filter.
    const initialColorIndexOf = useCallback((product) => {
        if (!selectedBrands.length) return 0;
        const colors = productColors(product);
        const ofBrand = colors
            .map((color, index) => ({ color, index }))
            .filter(({ color }) => selectedBrands.includes(filterKey(colorBrand(product, color.token))));
        const ofColour = ofBrand.find(({ color }) => selectedColours.includes(filterKey(color.label)));
        return (ofColour ?? ofBrand[0])?.index ?? 0;
    }, [selectedBrands, selectedColours]);

    const visibleProducts = useMemo(() => {
        const filtered = inCategory.filter((product) =>
            (!selectedBrands.length || productBrands(product).some((brand) => selectedBrands.includes(filterKey(brand.label))))
            && (!selectedColours.length || productColors(product).some((color) => selectedColours.includes(filterKey(color.label))))
            && (!selectedSizes.length || productSizes(product).some((size) => selectedSizes.includes(filterKey(size.label)))));

        const byName = (first, second) => String(first.name).localeCompare(String(second.name));
        if (sort === 'name-asc') filtered.sort(byName);
        if (sort === 'name-desc') filtered.sort((first, second) => byName(second, first));
        if (sort === 'price-low') filtered.sort((first, second) => priceAmount(first.price) - priceAmount(second.price));
        if (sort === 'price-high') filtered.sort((first, second) => priceAmount(second.price) - priceAmount(first.price));
        return filtered;
    }, [inCategory, selectedBrands, selectedColours, selectedSizes, sort]);

    const hasActiveFilters = Boolean(categorySlug || industryId || selectedBrands.length || selectedColours.length || selectedSizes.length);

    function clearAll() {
        setSelectedBrands([]);
        setSelectedColours([]);
        setSelectedSizes([]);
        setPage(1);
        const next = new URLSearchParams(searchParams);
        ['category', 'subcategory', 'grandchild', 'industry'].forEach((key) => next.delete(key));
        const query = next.toString();
        navigate({ pathname: '/shop', search: query ? `?${query}` : '' });
    }

    return (
        <section className="bg-white px-5 py-10 font-poppins sm:px-8 lg:px-12 lg:py-14">
            <div className="w-full">
                {/* The title sits in the filter column, so the products start at the top beside it instead
                    of under a full-width title row. With filters hidden it stays above the products. */}
                <div className={`grid grid-cols-1 gap-10 ${showFilters ? 'lg:grid-cols-[330px_minmax(0,1fr)] lg:gap-11' : ''}`}>
                    <div className="min-w-0">
                        <h1 className="text-[1.9rem] font-normal leading-tight text-zinc-950 sm:text-[2.1rem]">
                            {crumbs.length ? crumbs[crumbs.length - 1].label : 'Products'}
                        </h1>
                        <Breadcrumbs crumbs={crumbs} />

                        {showFilters ? (
                            <div className="mt-10">
                                <ShopSidebar
                                    categories={categories}
                                    categorySlug={categorySlug}
                                    subCategorySlug={subCategorySlug}
                                    grandChildSlug={grandChildSlug}
                                    productTypeCounts={productTypeCounts}
                                    brandOptions={brandOptions}
                                    selectedBrands={selectedBrands}
                                    onToggleBrand={(key) => {
                                        setSelectedBrands((previous) => toggleValue(previous, key));
                                        setPage(1);
                                    }}
                                    colourOptions={colourOptions}
                                    selectedColours={selectedColours}
                                    onToggleColour={(key) => {
                                        setSelectedColours((previous) => toggleValue(previous, key));
                                        setPage(1);
                                    }}
                                    sizeOptions={sizeOptions}
                                    selectedSizes={selectedSizes}
                                    onToggleSize={(key) => {
                                        setSelectedSizes((previous) => toggleValue(previous, key));
                                        setPage(1);
                                    }}
                                    hasActiveFilters={hasActiveFilters}
                                    onClearAll={clearAll}
                                />
                            </div>
                        ) : null}
                    </div>

                    <div className="min-w-0">
                        <ShopToolbar
                            count={visibleProducts.length}
                            isLoading={isLoading}
                            showFilters={showFilters}
                            onToggleFilters={() => setShowFilters((previous) => !previous)}
                            sort={sort}
                            onSortChange={(value) => {
                                setSort(value);
                                setPage(1);
                            }}
                        />
                        <ShopProductsGrid
                            products={visibleProducts}
                            isLoading={isLoading}
                            loadFailed={loadFailed}
                            page={page}
                            onPageChange={setPage}
                            hasActiveFilters={hasActiveFilters}
                            onClearAll={clearAll}
                            initialColorIndexOf={initialColorIndexOf}
                            brandFilterKey={selectedBrands.join('|')}
                        />
                    </div>
                </div>
            </div>
        </section>
    );
}

import { useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';

import { formatPrice, productImageUrl } from '../../utils/productDisplay';
import { featuresFontClass } from '../../utils/typography';
import ProductImage from './ProductImage.jsx';

const RELATED_COUNT = 4;

/**
 * Other real products, closest first: same grand-child, then sub-category, then category, then the rest.
 * The product being viewed is left out.
 */
function pickRelated(products, currentSlug) {
    const current = products.find((product) => product.slug === currentSlug);
    const others = products.filter((product) => product.slug !== currentSlug);
    if (!current) return others.slice(0, RELATED_COUNT);

    const closeness = (product) => {
        if (current.grand_child?.slug && product.grand_child?.slug === current.grand_child.slug) return 3;
        if (current.subcategory?.slug && product.subcategory?.slug === current.subcategory.slug) return 2;
        if (current.category?.slug && product.category?.slug === current.category.slug) return 1;
        return 0;
    };

    return others
        .map((product, index) => ({ product, index, score: closeness(product) }))
        .sort((first, second) => second.score - first.score || first.index - second.index)
        .slice(0, RELATED_COUNT)
        .map(({ product }) => product);
}

function RelatedProductCard({ product }) {
    return (
        <Link to={`/singleProduct/${encodeURIComponent(product.slug || product.id)}`} className="group block">
            <div className="relative overflow-hidden bg-[#f6f6f6]">
                <ProductImage
                    src={productImageUrl(product)}
                    alt={product.name}
                    loading="lazy"
                    className="h-[280px] w-full object-cover object-top transition-transform duration-700 ease-out group-hover:scale-102 sm:h-[340px] lg:h-[440px]"
                />
            </div>

            <div className="pt-3 text-left">
                <h3 className="text-[0.92rem] font-medium tracking-wide text-zinc-800 transition-colors group-hover:text-zinc-600 sm:text-[0.98rem]">
                    {product.name}
                </h3>
                <p className="mt-1 text-sm font-semibold text-zinc-950">{formatPrice(product.price ?? 0)}</p>
            </div>
        </Link>
    );
}

export default function RelatedProductsSection() {
    const { productSlug } = useParams();
    const [related, setRelated] = useState([]);

    useEffect(() => {
        let ignore = false;

        fetch('/api/public/products', { headers: { Accept: 'application/json' } })
            .then((response) => (response.ok ? response.json() : Promise.reject()))
            .then((payload) => {
                if (!ignore) setRelated(pickRelated(Array.isArray(payload) ? payload : [], productSlug));
            })
            .catch(() => {
                if (!ignore) setRelated([]);
            });

        return () => {
            ignore = true;
        };
    }, [productSlug]);

    // Nothing else to suggest (or not loaded yet): no section.
    if (!related.length) return null;

    return (
        <section className={`${featuresFontClass} bg-white border-t border-zinc-100 py-16 sm:py-20 lg:py-24`}>
            <div className="mx-auto w-full max-w-[1540px] px-5 sm:px-8 lg:px-12">
                <div className="mb-10 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
                    <div>
                        <h2 className="font-serif text-[1.8rem] uppercase tracking-wide text-zinc-900 sm:text-[2.2rem]">
                            You May Also Like
                        </h2>
                        <p className="mt-2 text-xs text-zinc-500 sm:text-sm">
                            Top picks loved for their comfort, quality, and timeless style.
                        </p>
                    </div>

                    <Link
                        to="/shop"
                        className="inline-flex items-center self-start border-b border-zinc-900 pb-0.5 text-xs font-semibold uppercase tracking-wider text-zinc-900 transition-opacity hover:opacity-70"
                    >
                        View all products
                    </Link>
                </div>

                <div className="grid grid-cols-2 gap-x-4 gap-y-8 md:grid-cols-3 lg:grid-cols-4 lg:gap-x-6">
                    {related.map((product) => (
                        <RelatedProductCard key={product.id} product={product} />
                    ))}
                </div>
            </div>
        </section>
    );
}

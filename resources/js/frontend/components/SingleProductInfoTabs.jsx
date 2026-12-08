import { useEffect, useState } from 'react';
import { useParams } from 'react-router-dom';

import { productColors, productSizes } from '../../utils/productDisplay';
import { featuresFontClass } from '../../utils/typography';

// The product's own text from the admin (Description, Fit, Fabric & Care, Product Composition…) is
// rich-text HTML; this styles its paragraphs and lists like the rest of the tab.
const richTextClass =
    '[&_p]:my-0 [&_p+p]:mt-3 [&_ul]:mt-2 [&_ul]:list-disc [&_ul]:space-y-1.5 [&_ul]:pl-7 [&_ol]:mt-2 [&_ol]:list-decimal [&_ol]:space-y-1.5 [&_ol]:pl-7 [&_a]:underline [&_strong]:text-zinc-800';
const sectionTitleClass = 'text-[1.6rem] font-medium leading-none text-zinc-900';

/** True when rich text has something to read (the editor saves "<p><br></p>" for an empty field). */
function hasText(html) {
    return Boolean(String(html ?? '').replace(/<[^>]*>/g, '').replace(/&nbsp;/gi, ' ').trim());
}

function RichText({ html, className = '' }) {
    return <div className={`${richTextClass} ${className}`} dangerouslySetInnerHTML={{ __html: html }} />;
}

function EmptyNote({ children }) {
    return <p className="text-[1.05rem] leading-8 text-slate-500 sm:text-[1.08rem]">{children}</p>;
}

function DescriptionContent({ product }) {
    const features = (Array.isArray(product.product_features) ? product.product_features : [])
        .map((feature) => String(feature?.text || '').trim())
        .filter(Boolean);
    // Each heading appears only when its admin field has text.
    const sections = [
        { title: 'Fabric & Care', html: product.fabric_and_care || product.additional_information },
        { title: 'Fit & Measurement', html: product.fit || product.long_description },
    ].filter((section) => hasText(section.html));

    if (!hasText(product.description) && !features.length && !sections.length) {
        return <EmptyNote>No description has been added for this product yet.</EmptyNote>;
    }

    return (
        <div className="space-y-7 text-[1.05rem] leading-9 text-slate-600 sm:text-[1.08rem]">
            {hasText(product.description) ? <RichText html={product.description} /> : null}

            {features.length ? (
                <div>
                    <h3 className={sectionTitleClass}>Features</h3>
                    <ul className="mt-4 list-disc space-y-1.5 pl-7">
                        {features.map((feature, index) => (
                            <li key={`${feature}-${index}`}>{feature}</li>
                        ))}
                    </ul>
                </div>
            ) : null}

            {sections.map((section) => (
                <div key={section.title}>
                    <h3 className={sectionTitleClass}>{section.title}</h3>
                    <RichText html={section.html} className="mt-4" />
                </div>
            ))}
        </div>
    );
}

function AdditionalInformationContent({ product }) {
    const category = [product.category?.name, product.subcategory?.name, product.grand_child?.name]
        .filter(Boolean)
        .join(' › ');
    const colours = productColors(product).map((color) => color.label).filter(Boolean).join(', ');
    const sizes = productSizes(product).map((size) => size.label).filter(Boolean).join(', ');
    // A row shows only when the product has a value for it.
    const rows = [
        { label: 'Material', html: hasText(product.product_composition) ? product.product_composition : '' },
        { label: 'Category', text: category },
        { label: 'Colours', text: colours },
        { label: 'Sizes', text: sizes },
    ].filter((row) => row.html || row.text);

    if (!rows.length) {
        return <EmptyNote>No additional information has been added for this product yet.</EmptyNote>;
    }

    return (
        <dl className="space-y-4 text-[1.05rem] leading-8 text-slate-600 sm:text-[1.08rem]">
            {rows.map((row) => (
                <div key={row.label} className="flex flex-wrap gap-x-2">
                    <dt className="font-medium text-zinc-800">{row.label}:</dt>
                    <dd>{row.html ? <RichText html={row.html} /> : row.text}</dd>
                </div>
            ))}
        </dl>
    );
}

function ShippingReturnsContent() {
    return (
        <div className="space-y-4 text-[1.05rem] leading-8 text-slate-600 sm:text-[1.08rem]">
            <p>Shipping usually takes 3-7 business days depending on your location.</p>
            <p>Bulk and customized orders may require additional preparation time.</p>
            <p>Returns accepted within 14 days for non-customized products in original condition.</p>
        </div>
    );
}

function ReviewsContent() {
    return (
        <p className="text-[1.05rem] leading-8 text-slate-600 sm:text-[1.08rem]">
            There are no reviews yet. Be the first to review this product.
        </p>
    );
}

// Description and Additional Information come from the product; Shipping & Returns and Reviews are the same for all.
const tabs = [
    { id: 'description', label: 'Description', Content: DescriptionContent },
    { id: 'additional', label: 'Additional Information', Content: AdditionalInformationContent },
    { id: 'shipping', label: 'Shipping & Returns', Content: ShippingReturnsContent },
    { id: 'reviews', label: 'Reviews (0)', Content: ReviewsContent },
];

export default function SingleProductInfoTabs() {
    const { productSlug } = useParams();
    const [activeTab, setActiveTab] = useState('description');
    // null until the product loads; the product-based tabs stay empty until then.
    const [product, setProduct] = useState(null);

    useEffect(() => {
        setProduct(null);
        if (!productSlug) return undefined;

        const controller = new AbortController();
        fetch(`/api/public/products/${encodeURIComponent(productSlug)}`, {
            headers: { Accept: 'application/json' },
            signal: controller.signal,
        })
            .then((response) => (response.ok ? response.json() : Promise.reject(new Error('Product not found.'))))
            .then((payload) => setProduct(payload && typeof payload === 'object' ? payload : {}))
            .catch((error) => {
                if (error.name !== 'AbortError') setProduct({});
            });

        return () => controller.abort();
    }, [productSlug]);

    const currentTab = tabs.find((tab) => tab.id === activeTab) || tabs[0];
    const needsProduct = currentTab.id === 'description' || currentTab.id === 'additional';
    const CurrentContent = currentTab.Content;

    return (
        <section className={`${featuresFontClass} bg-white px-5 pb-14 pt-4 sm:px-8 lg:px-12 lg:pb-20`}>
            <div className="mx-auto w-full max-w-[1480px]">
                <div className="flex flex-wrap gap-x-9 gap-y-3 border-b border-zinc-200 pb-2">
                    {tabs.map((tab) => {
                        const isActive = tab.id === currentTab.id;

                        return (
                            <button
                                key={tab.id}
                                type="button"
                                onClick={() => setActiveTab(tab.id)}
                                className={`relative pb-3 text-[0.98rem] font-medium uppercase tracking-[0.04em] transition-colors sm:text-[1.05rem] ${
                                    isActive
                                        ? 'text-zinc-900 after:absolute after:bottom-[-9px] after:left-0 after:h-[2px] after:w-full after:bg-zinc-900'
                                        : 'text-slate-500 hover:text-zinc-800'
                                }`}
                            >
                                {tab.label}
                            </button>
                        );
                    })}
                </div>

                <div className="min-h-[120px] pt-8">
                    {needsProduct && !product ? null : <CurrentContent product={product || {}} />}
                </div>
            </div>
        </section>
    );
}

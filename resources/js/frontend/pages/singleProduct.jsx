import { Suspense, lazy, useCallback, useState } from 'react';
import { useLocation, useParams } from 'react-router-dom';
import SectionSkeleton from '../components/SectionSkeleton.jsx';

const SingleProductMainSection = lazy(() => import('../components/SingleProductMainSection.jsx'));
const SingleProductInfoTabs = lazy(() => import('../components/SingleProductInfoTabs.jsx'));
const ProductCustomizerSection = lazy(() => import('../components/ProductCustomizerSection.jsx'));
const RelatedProductsSection = lazy(() => import('../components/RelatedProductsSection.jsx'));

// Matches CUSTOMIZER_SECTION_ID in ProductCustomizerSection (not imported, so the customizer
// chunk stays out of this page's bundle until it's needed).
const CUSTOMIZER_SECTION_ID = 'customize';

function LazySection({ children, heightClass }) {
    return <Suspense fallback={<SectionSkeleton heightClass={heightClass} />}>{children}</Suspense>;
}

export default function SingleProductPage() {
    const { productSlug } = useParams();
    const { hash } = useLocation();

    // The customizer is only loaded after "Start Personalizing" is clicked, or when returning
    // from "Edit design" (…#customize). Tracked per slug so it closes again on another product.
    const [customizerSlug, setCustomizerSlug] = useState(() =>
        hash === `#${CUSTOMIZER_SECTION_ID}` ? productSlug : null,
    );
    const isCustomizerOpen = customizerSlug === productSlug;
    // The colour "Start Personalizing" was clicked with ({ token, label }), for this product. A new
    // object on every click, so clicking again with another colour switches the open personalizer.
    const [requested, setRequested] = useState(null);
    const requestedColor = requested?.slug === productSlug ? requested.color : null;

    // Designing from the bulk order popup: the personalizer offers to save and go back to it.
    const [bulkDesignSlug, setBulkDesignSlug] = useState(null);
    // Asks the bulk order popup to open again ({ slug, designId, at }), after designing for it.
    const [bulkOrderRequest, setBulkOrderRequest] = useState(null);

    const startPersonalizing = useCallback((color = null, { forBulkOrder = false } = {}) => {
        setBulkDesignSlug(forBulkOrder ? productSlug : null);
        setRequested({ slug: productSlug, color: color ? { ...color } : null });
        if (isCustomizerOpen) {
            document
                .getElementById(CUSTOMIZER_SECTION_ID)
                ?.scrollIntoView({ behavior: 'smooth', block: 'start' });
            return;
        }

        setCustomizerSlug(productSlug);
    }, [isCustomizerOpen, productSlug]);

    // Back from the personalizer to the bulk order, with the design just saved (or null).
    const returnToBulkOrder = useCallback((designId = null) => {
        setBulkDesignSlug(null);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        setBulkOrderRequest({ slug: productSlug, designId, at: Date.now() });
    }, [productSlug]);

    return (
        <div className="bg-white">
            <LazySection heightClass="h-[760px]">
                <SingleProductMainSection
                    onStartPersonalizing={startPersonalizing}
                    bulkOrderRequest={bulkOrderRequest?.slug === productSlug ? bulkOrderRequest : null}
                />
            </LazySection>
            <LazySection heightClass="h-[320px]">
                <SingleProductInfoTabs />
            </LazySection>
            {isCustomizerOpen ? (
                <LazySection heightClass="h-[720px]">
                    <ProductCustomizerSection
                        requestedColor={requestedColor}
                        bulkOrder={bulkDesignSlug === productSlug}
                        onReturnToBulkOrder={returnToBulkOrder}
                    />
                </LazySection>
            ) : null}
            <LazySection heightClass="h-[640px]">
                <RelatedProductsSection />
            </LazySection>
        </div>
    );
}

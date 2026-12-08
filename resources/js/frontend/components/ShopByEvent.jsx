import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';

import { featuresFontClass } from '../../utils/typography';
import { industryShopPath } from '../../utils/shopPaths';

// Stagger between each card starting its fade-in.
const CARD_STAGGER_MS = 140;

// Cards are laid out in groups of up to 5 (desktop).
const GROUP_SIZE = 5;

// Bento layouts keyed by how many cards the group holds. Groups of other sizes use a plain row.
const BENTO_LAYOUTS = {
    // [ 1 ][ 2 ][ 4 ][ 5 ]
    // [ 1 ][ 3 ][ 4 ][ 5 ]
    // Cards 1, 4 and 5 are tall; cards 2 and 3 are stacked in the second column.
    5: {
        grid: 'lg:h-[clamp(460px,38vw,720px)] lg:grid-cols-4 lg:grid-rows-2',
        slots: [
            'lg:col-start-1 lg:row-span-2',
            'lg:col-start-2 lg:row-start-1',
            'lg:col-start-2 lg:row-start-2',
            'lg:col-start-3 lg:row-span-2',
            'lg:col-start-4 lg:row-span-2',
        ],
    },
    // [ 1 ][ 2 ][ 4 ]
    // [ 1 ][ 3 ][ 4 ]
    // Cards 1 and 4 are tall; cards 2 and 3 are stacked in the middle column.
    4: {
        grid: 'lg:h-[clamp(480px,42vw,760px)] lg:grid-cols-3 lg:grid-rows-2',
        slots: [
            'lg:col-start-1 lg:row-span-2',
            'lg:col-start-2 lg:row-start-1',
            'lg:col-start-2 lg:row-start-2',
            'lg:col-start-3 lg:row-span-2',
        ],
    },
};

function chunk(items, size) {
    const groups = [];
    for (let i = 0; i < items.length; i += size) {
        groups.push(items.slice(i, i + size));
    }
    return groups;
}

// Each card opens the shop showing the products listed under that industry in the product admin.
function IndustryCard({ industryId, title, image, ready, delayMs, className = '' }) {
    return (
        <Link
            to={industryShopPath(industryId)}
            className={`industry-card${ready ? ' industry-card--ready' : ''} group relative block aspect-[4/5] min-h-0 w-full overflow-hidden bg-zinc-200 focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-zinc-900 lg:aspect-auto ${className}`}
            style={{ '--industry-card-delay': `${delayMs}ms` }}
        >
            {image ? (
                <img
                    src={image}
                    alt={title || 'Industry image'}
                    className="absolute inset-0 h-full w-full object-cover object-top"
                />
            ) : null}

            {/* Label tag: bottom-left, slides to the centre and grows on hover/focus (see .industry-card__label) */}
            <span className="industry-card__label absolute z-10 whitespace-nowrap bg-zinc-700/80 px-3 py-1.5 text-[0.8rem] font-normal uppercase tracking-[0.06em] text-white group-hover:bg-zinc-900/90 group-focus-visible:bg-zinc-900/90">
                {title || ''}
            </span>
        </Link>
    );
}

export default function ShopByIndustry() {
    const [section, setSection] = useState({
        title: '',
        subtitle: '',
        items: [],
    });
    const [itemsReady, setItemsReady] = useState(false);
    const sectionRef = useRef(null);

    useEffect(() => {
        let ignore = false;

        async function loadSection() {
            try {
                const response = await fetch('/api/public/shop-by-industry', {
                    headers: { Accept: 'application/json' },
                });

                if (!response.ok) {
                    return;
                }

                const payload = await response.json();
                if (!ignore && payload) {
                    setSection({
                        title: payload.title || '',
                        subtitle: payload.subtitle || '',
                        items: Array.isArray(payload.items) ? payload.items : [],
                    });
                }
            } catch {
                // Keep section stable if API is unavailable.
            }
        }

        loadSection();

        return () => {
            ignore = true;
        };
    }, []);

    // Reveal cards one after another whenever the section enters the viewport.
    useEffect(() => {
        const node = sectionRef.current;
        if (!node || section.items.length === 0) {
            return;
        }

        const observer = new IntersectionObserver(
            ([entry]) => {
                if (entry.isIntersecting) {
                    setItemsReady(false);
                    requestAnimationFrame(() => {
                        requestAnimationFrame(() => setItemsReady(true));
                    });
                } else {
                    setItemsReady(false);
                }
            },
            { threshold: 0.15 }
        );

        observer.observe(node);

        return () => observer.disconnect();
    }, [section.items]);

    if (!section.title && !section.subtitle && !section.items.length) {
        return <section id="home-shop-by-industry-section" className="py-1" />;
    }

    const groups = chunk(section.items, GROUP_SIZE);

    return (
        <section
            id="home-shop-by-industry-section"
            ref={sectionRef}
            className={`${featuresFontClass} w-full bg-white py-6 sm:py-8`}
        >
            <style>{`
                @keyframes industryCardFadeIn {
                    0% {
                        opacity: 0;
                        transform: translateY(20px);
                    }
                    100% {
                        opacity: 1;
                        transform: translateY(0);
                    }
                }
                .industry-card {
                    opacity: 0;
                    transform: translateY(20px);
                }
                .industry-card.industry-card--ready {
                    animation: industryCardFadeIn 0.6s cubic-bezier(0.22, 1, 0.36, 1) forwards;
                    animation-delay: var(--industry-card-delay, 0ms);
                }
                .industry-card__label {
                    left: 0.75rem;
                    bottom: 0.75rem;
                    transform: translate(0, 0) scale(1);
                    transform-origin: center;
                    transition:
                        left 0.5s cubic-bezier(0.22, 1, 0.36, 1),
                        bottom 0.5s cubic-bezier(0.22, 1, 0.36, 1),
                        transform 0.5s cubic-bezier(0.22, 1, 0.36, 1),
                        background-color 0.3s ease;
                }
                @media (min-width: 640px) {
                    .industry-card__label {
                        left: 1rem;
                        bottom: 1rem;
                    }
                }
                @media (hover: hover) {
                    .industry-card:hover .industry-card__label {
                        left: 50%;
                        bottom: 50%;
                        transform: translate(-50%, 50%) scale(1.35);
                    }
                }
                .industry-card:focus-visible .industry-card__label {
                    left: 50%;
                    bottom: 50%;
                    transform: translate(-50%, 50%) scale(1.35);
                }
                @media (prefers-reduced-motion: reduce) {
                    .industry-card,
                    .industry-card.industry-card--ready {
                        opacity: 1;
                        transform: none;
                        animation: none;
                    }
                    .industry-card__label {
                        transition: background-color 0.3s ease;
                    }
                }
            `}</style>

            <div className="mx-auto w-full max-w-[1700px] px-6 sm:px-8 lg:px-12">
                {/* Header */}
                <div className="mb-5 flex items-start justify-between gap-4">
                    <div>
                        <h2 className="text-[1.5rem] font-normal uppercase leading-tight tracking-[0.04em] text-zinc-900 sm:text-[1.75rem]">
                            {section.title || ''}
                        </h2>
                        {section.subtitle ? (
                            <p className="mt-1.5 text-[0.8rem] leading-snug text-zinc-600 sm:text-[0.85rem]">
                                {section.subtitle}
                            </p>
                        ) : null}
                    </div>

                    <Link
                        to="/shop"
                        className="mt-2 inline-flex items-center whitespace-nowrap border-b border-zinc-300 pb-0.5 text-[0.65rem] font-normal uppercase tracking-[0.12em] text-zinc-800 transition-colors hover:border-zinc-900 hover:text-zinc-950 sm:text-[0.7rem]"
                    >
                        View all products
                    </Link>
                </div>

                {/* Bento grid(s) */}
                <div className="flex flex-col gap-2.5">
                    {groups.map((group, groupIndex) => {
                        const layout = BENTO_LAYOUTS[group.length];

                        return (
                            <div
                                key={groupIndex}
                                className={`grid grid-cols-2 gap-2.5 ${layout ? layout.grid : 'lg:grid-cols-4'}`}
                            >
                                {group.map((item, index) => (
                                    <IndustryCard
                                        key={item.id}
                                        industryId={item.id}
                                        title={item.title}
                                        image={item.image_url || item.image}
                                        ready={itemsReady}
                                        delayMs={(groupIndex * GROUP_SIZE + index) * CARD_STAGGER_MS}
                                        className={layout ? layout.slots[index] : 'lg:aspect-[4/5]'}
                                    />
                                ))}
                            </div>
                        );
                    })}
                </div>
            </div>
        </section>
    );
}

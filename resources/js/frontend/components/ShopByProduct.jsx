import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';

import { categoryShopPath } from '../../utils/shopPaths';
import { featuresFontClass } from '../../utils/typography';

// /{category}/{sub-category}/{grand-child}, trimmed to whatever levels the card is linked to.
function productShopPath(item) {
    if (!item.category?.slug) return '/shop';
    const subCategory = item.sub_category?.slug ? item.sub_category : null;
    const grandChild = subCategory && item.grand_child?.slug ? item.grand_child : null;
    return categoryShopPath(item.category, subCategory, grandChild);
}

// Per-channel median of a list of [r, g, b] colours; null for an empty list.
function medianColor(colors) {
    if (!colors.length) return null;
    return [0, 1, 2].map((channel) => {
        const values = colors.map((color) => color[channel]).sort((a, b) => a - b);
        return values[Math.floor(values.length / 2)];
    });
}

const colorDistance = (a, b) => Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
const rgb = (color) => `rgb(${color.join(', ')})`;

// Card backdrop matching an image's own backdrop. The card images are flat-lays on plain studio
// backdrops, often slightly darker towards the bottom, so this returns a top-to-bottom gradient
// read from the image's left and right edges. Strip by strip it uses whichever side looks like
// backdrop (closest to the median of the whole edge), so a garment touching one side is ignored.
// The strips beside a contained image then blend into the photo. Null when the pixels can't be
// read (an image from another origin taints the canvas).
function backdropFromImage(img) {
    try {
        const width = 80;
        const height = 100;
        const strips = 10;
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const context = canvas.getContext('2d', { willReadFrequently: true });
        context.drawImage(img, 0, 0, width, height);
        const { data } = context.getImageData(0, 0, width, height);

        const pixel = (x, y) => {
            const offset = (y * width + x) * 4;
            return data[offset + 3] < 128 ? null : [data[offset], data[offset + 1], data[offset + 2]];
        };

        const edge = [];
        for (let x = 0; x < width; x += 1) edge.push(pixel(x, 0), pixel(x, height - 1));
        for (let y = 0; y < height; y += 1) edge.push(pixel(0, y), pixel(width - 1, y));
        const overall = medianColor(edge.filter(Boolean));
        if (!overall) return null;

        const stops = [];
        for (let strip = 0; strip < strips; strip += 1) {
            const left = [];
            const right = [];
            for (let y = Math.floor((strip * height) / strips); y < Math.floor(((strip + 1) * height) / strips); y += 1) {
                left.push(pixel(0, y), pixel(1, y));
                right.push(pixel(width - 2, y), pixel(width - 1, y));
            }
            const sides = [medianColor(left.filter(Boolean)), medianColor(right.filter(Boolean))].filter(Boolean);
            sides.sort((a, b) => colorDistance(a, overall) - colorDistance(b, overall));
            stops.push(`${rgb(sides[0] || overall)} ${Math.round(((strip + 0.5) * 100) / strips)}%`);
        }

        return { backgroundColor: rgb(overall), backgroundImage: `linear-gradient(to bottom, ${stops.join(', ')})` };
    } catch {
        return null;
    }
}

// Cards come in different shapes (tall, wide, small), so the image is absolutely positioned and
// object-contain shows the whole picture (never cropped); the card's backdrop colour fills the rest.
function ProductCard({ title, image, to, className = '' }) {
    const [backdrop, setBackdrop] = useState(null);

    return (
        <Link
            to={to}
            className={`group relative block w-full overflow-hidden bg-[#ececee] ${className}`}
            style={backdrop || undefined}
        >
            {image ? (
                <img
                    src={image}
                    alt=""
                    onLoad={(event) => setBackdrop(backdropFromImage(event.currentTarget))}
                    className="absolute inset-0 h-full w-full object-contain transition-transform duration-500 group-hover:scale-105"
                />
            ) : null}
            <div className="pointer-events-none absolute inset-x-0 bottom-0 h-2/5 bg-gradient-to-t from-black/50 to-transparent" />

            <div className="absolute inset-x-0 bottom-0 z-10 p-5 sm:p-6">
                <h3 className="text-sm font-medium uppercase tracking-[0.14em] text-white underline decoration-1 underline-offset-[6px] [text-shadow:0_1px_3px_rgba(0,0,0,0.35)] sm:text-base">
                    {title}
                </h3>
            </div>
        </Link>
    );
}

// Five-card mosaic. Phones: one wide card over a 2x2 grid. Tablets: a tall card beside four
// squares. Desktop: tall | wide card over two small ones | tall. On desktop the two tall 4:5
// cards set the row heights and the middle cards stretch to fill them.
const MOSAIC_GRID_CLASS =
    'grid grid-cols-2 gap-2 sm:grid-cols-[1.6fr_1fr_1fr] sm:gap-2.5 lg:grid-flow-dense lg:grid-cols-[1.35fr_1fr_1fr_1.35fr]';

const MOSAIC_CARD_CLASSES = [
    'col-span-2 aspect-[4/3] sm:col-span-1 sm:row-span-2 sm:aspect-auto lg:col-start-1 lg:aspect-[4/5]',
    'aspect-[4/5] sm:aspect-square lg:col-start-2 lg:col-span-2 lg:aspect-auto',
    'aspect-[4/5] sm:aspect-square lg:col-start-2 lg:aspect-auto',
    'aspect-[4/5] sm:aspect-square lg:col-start-3 lg:aspect-auto',
    'aspect-[4/5] sm:aspect-square lg:col-start-4 lg:row-span-2 lg:aspect-[4/5]',
];

export default function ShopByProduct() {
    const [section, setSection] = useState({ title: '', subtitle: '', items: [] });

    useEffect(() => {
        let ignore = false;

        async function loadSection() {
            try {
                const response = await fetch('/api/public/shop-by-product', {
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
                // Keep the section stable if the API is unavailable.
            }
        }

        loadSection();

        return () => {
            ignore = true;
        };
    }, []);

    const useMosaic = section.items.length === MOSAIC_CARD_CLASSES.length;

    if (!section.title && !section.subtitle && !section.items.length) {
        return <section id="home-shop-by-product-section" className="py-1" />;
    }

    return (
        <section
            id="home-shop-by-product-section"
            className={`${featuresFontClass} bg-[#F9F9F8] py-14 sm:py-20`}
        >
            <div className="mx-auto w-full max-w-[1700px] px-6 sm:px-8 lg:px-12">
                <div className="mb-10 flex flex-col gap-4 sm:mb-12 sm:flex-row sm:items-start sm:justify-between">
                    <div>
                        <h2 className="text-[2.7rem] font-light uppercase leading-none tracking-[0.04em] text-zinc-900 sm:text-[3rem]">
                            {section.title}
                        </h2>
                        <p className="mt-3 text-[1rem] leading-7 text-zinc-700 sm:text-[1.1rem]">
                            {section.subtitle}
                        </p>
                    </div>

                    <Link
                        to="/shop"
                        className="inline-flex items-center self-start whitespace-nowrap border-b border-zinc-400 pb-1 text-[0.85rem] font-medium uppercase tracking-[0.15em] text-zinc-700 transition-colors hover:text-zinc-950"
                    >
                        View all products
                    </Link>
                </div>

                {/* The mosaic is laid out for exactly five cards; any other count uses a plain grid. */}
                <div
                    className={
                        useMosaic
                            ? MOSAIC_GRID_CLASS
                            : 'grid grid-cols-2 gap-2 sm:grid-cols-3 sm:gap-2.5 lg:grid-cols-5'
                    }
                >
                    {section.items.map((item, index) => (
                        <ProductCard
                            key={item.id}
                            title={item.title}
                            image={item.image_url || item.image}
                            to={productShopPath(item)}
                            className={useMosaic ? MOSAIC_CARD_CLASSES[index] : 'aspect-[4/5]'}
                        />
                    ))}
                </div>
            </div>
        </section>
    );
}
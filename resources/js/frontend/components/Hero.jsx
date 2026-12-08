import { useEffect, useState } from 'react';

import { timelessFontClass } from '../../utils/typography';
import {
    resolveHeroFontFamily,
} from '../../utils/heroTypography';

const defaultHeroData = {
    title: '',
    ticker_text: '',
    sub_title: '',
    description: '',
    image_url: null,
    video_url: null,
    button_enabled: false,
    button_text: '',
    slides: [],
    title_font_size: 124,
    title_font_family: 'instrument-sans',
    description_font_size: 24,
    description_font_family: 'instrument-sans',
};

// Splits off a trailing period ("Everyday Essentials.") so the period can be
// rendered in the accent color (like the reference design). The title is kept
// on one line; long titles wrap naturally within the text column.
function parseTitle(rawTitle) {
    const title = (rawTitle || '').trim();
    if (!title) {
        return { lines: [], hasPeriod: false };
    }

    const hasPeriod = title.endsWith('.');
    const clean = hasPeriod ? title.slice(0, -1).trim() : title;

    return { lines: [clean], hasPeriod };
}

export default function Hero() {
    const [heroData, setHeroData] = useState(defaultHeroData);
    // Width / height of the hero photo or video, measured once it loads.
    const [mediaRatio, setMediaRatio] = useState(null);

    const rememberMediaRatio = (width, height) => {
        if (width > 0 && height > 0) {
            setMediaRatio(width / height);
        }
    };

    useEffect(() => {
        let ignore = false;

        async function loadHero() {
            try {
                const response = await fetch('/api/public/hero', {
                    headers: { Accept: 'application/json' },
                });

                if (!response.ok) {
                    return;
                }

                const payload = await response.json();
                if (!ignore && payload) {
                    setHeroData((previous) => ({ ...previous, ...payload }));
                }
            } catch {
                // Keep default hero when public endpoint is unavailable.
            }
        }

        loadHero();

        return () => {
            ignore = true;
        };
    }, []);

    const titleFamily = resolveHeroFontFamily(heroData.title_font_family, 'instrument-sans');
    const descriptionFamily = resolveHeroFontFamily(
        heroData.description_font_family,
        'instrument-sans'
    );

    const descriptionValue = heroData.description || '';
    const hasRichDescription = /<[^>]+>/.test(descriptionValue);

    // Background image: main hero image first, then fall back to the first slide image.
    const firstSlide = Array.isArray(heroData.slides) ? heroData.slides[0] : null;
    const backgroundImage =
        heroData.image_url || firstSlide?.image_url || firstSlide?.image || null;

    const { lines: titleLines, hasPeriod } = parseTitle(heroData.title);

    return (
        <section
            id="home-hero-section"
            // Below lg the hero stacks: text first, then the photo as its own block (a wide photo
            // behind the text would put the people right under the headline). From lg up the
            // photo is the background and the text sits over its empty left side.
            className={`${timelessFontClass} relative isolate flex flex-col overflow-hidden bg-[#f3f3f6] text-zinc-900 lg:flex-row lg:bg-white`}
        >
            {/* Invisible spacer (lg up): its percentage padding-top follows the section's width,
                so the hero is at least as tall as the media's own proportions and the whole
                photo shows (nothing cut off at the top or bottom). The text block beside it
                keeps its own minimum height, so on narrower screens the hero stays tall enough
                for the text and the photo's sides are cropped instead. */}
            {mediaRatio ? (
                <div
                    aria-hidden="true"
                    className="hidden w-0 shrink-0 lg:block"
                    style={{ paddingTop: `${100 / mediaRatio}%` }}
                />
            ) : null}

            {/* Media: below lg a block under the text, cropped from the right, where hero photos
                keep their subject (the left is left empty for the desktop text). From lg up it
                fills the hero behind the text. */}
            {heroData.video_url ? (
                <video
                    className="order-last aspect-[7/5] w-full object-cover object-right sm:aspect-[2/1] lg:absolute lg:inset-0 lg:-z-20 lg:aspect-auto lg:h-full lg:object-[70%_center]"
                    src={heroData.video_url}
                    poster={backgroundImage || undefined}
                    onLoadedMetadata={(event) =>
                        rememberMediaRatio(event.currentTarget.videoWidth, event.currentTarget.videoHeight)
                    }
                    autoPlay
                    muted
                    loop
                    playsInline
                />
            ) : backgroundImage ? (
                <img
                    src={backgroundImage}
                    alt=""
                    onLoad={(event) =>
                        rememberMediaRatio(event.currentTarget.naturalWidth, event.currentTarget.naturalHeight)
                    }
                    className="order-last aspect-[7/5] w-full object-cover object-right sm:aspect-[2/1] lg:absolute lg:inset-0 lg:-z-20 lg:aspect-auto lg:h-full lg:object-center"
                />
            ) : null}

            {/* Soft light fade on the left so the headline stays readable over the photo (lg up,
                where the text sits over it) */}
            <div className="absolute inset-0 -z-10 hidden bg-gradient-to-r from-white/55 via-white/15 to-transparent lg:block" />

            {/* From xl up the text sits in the upper part of the hero and further in from
                the left. pt is a % of the hero's width, and so is the hero's height on wide
                screens, so the text keeps the same spot relative to the photo as it scales. */}
            <div className="mx-auto flex w-full max-w-[1920px] items-center px-6 py-10 sm:px-10 sm:py-12 lg:min-h-[540px] lg:px-16 lg:py-14 xl:items-start xl:pt-[4.8%] xl:pl-[min(14.25vw,17.125rem)]">
                <div className="flex max-w-[560px] flex-col items-start xl:max-w-[min(40vw,780px)]">
                    {/* Optional small tag */}
                    {heroData.sub_title ? (
                        <div className="mb-5 inline-flex items-center gap-2 rounded-full bg-white/90 px-4 py-1.5 shadow-sm">
                            <span className="size-1.5 rounded-full bg-zinc-900" />
                            <span className="text-[0.7rem] font-semibold uppercase tracking-[0.2em] text-zinc-900">
                                {heroData.sub_title}
                            </span>
                        </div>
                    ) : null}

                    {/* Title */}
                    {titleLines.length > 0 ? (
                        <h1
                            className="text-5xl font-extrabold leading-[1.05] tracking-tight text-[#14171f] sm:text-6xl lg:text-7xl"
                            style={{ fontFamily: titleFamily }}
                        >
                            {titleLines.map((line, index) => {
                                const isLast = index === titleLines.length - 1;
                                return (
                                    <span key={`${line}-${index}`} className="block">
                                        {line}
                                        {isLast && hasPeriod ? (
                                            <span className="text-[#d6202f]">.</span>
                                        ) : null}
                                    </span>
                                );
                            })}
                        </h1>
                    ) : null}

                    {/* Description */}
                    {descriptionValue ? (
                        hasRichDescription ? (
                            <div
                                className="mt-5 max-w-[360px] text-base xl:max-w-[min(38vw,740px)] leading-snug text-zinc-700 sm:text-lg [&_p]:mb-1"
                                style={{ fontFamily: descriptionFamily }}
                                dangerouslySetInnerHTML={{ __html: descriptionValue }}
                            />
                        ) : (
                            <p
                                className="mt-5 max-w-[360px] text-base xl:max-w-[min(38vw,740px)] leading-snug text-zinc-700 sm:text-lg"
                                style={{ fontFamily: descriptionFamily }}
                            >
                                {descriptionValue}
                            </p>
                        )
                    ) : null}

                    {/* CTA Button */}
                    {heroData.button_enabled && heroData.button_text ? (
                        <a
                            href="#shop"
                            className="mt-7 inline-flex items-center justify-center gap-2 rounded-sm bg-[#14171f] px-6 py-3.5 text-sm font-semibold text-white transition-colors hover:bg-black focus-visible:outline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#14171f]"
                        >
                            {heroData.button_text}
                            <span aria-hidden="true">→</span>
                        </a>
                    ) : null}
                </div>
            </div>
        </section>
    );
}

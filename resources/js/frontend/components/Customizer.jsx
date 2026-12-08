import { Palette, PenLine, Zap } from 'lucide-react';
import { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';

import { timelessFontClass } from '../../utils/typography';

// Icons used for feature rows that don't have their own uploaded icon.
const FALLBACK_ICONS = [Palette, PenLine, Zap];

// Shown when the admin hasn't set their own eyebrow / button.
const DEFAULT_EYEBROW = 'Product Personalizer';

const TAGLINE = ['Your Style,', 'Our Quality'];

const DEFAULT_BUTTON_URL = '/shop';

// A short line with no closing punctuation reads as a feature ("Personalized Printing"), not prose.
const FEATURE_LINE_MAX_CHARS = 60;

function resolveImage(path, updatedAt) {
    if (!path) return null;

    const resolved = path.startsWith('uploads/') ? `/${path}` : `/storage/${path}`;
    return updatedAt ? `${resolved}?v=${encodeURIComponent(updatedAt)}` : resolved;
}

function plainText(node) {
    return node.textContent.replace(/\s+/g, ' ').trim();
}

function isFeatureLine(text) {
    return text.length <= FEATURE_LINE_MAX_CHARS && !/[.!?:;]$/.test(text);
}

// The admin's description is one rich-text field: an intro paragraph, often followed by short
// lines that are really a feature list. Pulls those lines (and list items) out so they can be
// shown as a list, and drops the empty paragraphs and lists the editor leaves behind.
function splitDescription(html) {
    if (!html || typeof DOMParser === 'undefined') {
        return { html: html || '', points: [] };
    }

    const body = new DOMParser().parseFromString(html, 'text/html').body;
    const points = [];
    let hasProse = false;

    for (const node of [...body.children]) {
        const text = plainText(node);

        if (!text) {
            node.remove();
        } else if (node.matches('ul, ol')) {
            for (const item of [...node.children]) {
                const itemText = plainText(item);
                if (!itemText || isFeatureLine(itemText)) {
                    if (itemText) points.push(itemText);
                    item.remove();
                }
            }
            if (!node.children.length) node.remove();
        } else if (hasProse && node.matches('p') && isFeatureLine(text)) {
            points.push(text);
            node.remove();
        } else {
            hasProse = true;
        }
    }

    return { html: body.innerHTML, points };
}

function CallToAction({ to, className, children }) {
    const isInternal = to.startsWith('/') && !to.startsWith('//');

    return isInternal ? (
        <Link to={to} className={className}>
            {children}
        </Link>
    ) : (
        <a href={to} className={className}>
            {children}
        </a>
    );
}

// Hand-drawn style underline: two overlapping strokes read as one brush mark.
function BrushUnderline({ className, color = '#f5b52e' }) {
    return (
        <svg aria-hidden="true" viewBox="0 0 200 22" preserveAspectRatio="none" fill="none" className={className}>
            <path d="M3 14 C 48 7, 118 4, 197 8" stroke={color} strokeWidth="5" strokeLinecap="round" />
            <path d="M42 18 C 90 13, 140 12, 184 13" stroke={color} strokeWidth="3" strokeLinecap="round" opacity="0.8" />
        </svg>
    );
}

// The last word of the title is picked out in blue with the brush mark under it.
function SectionTitle({ title }) {
    const words = title.trim().split(/\s+/);
    const lead = words.length > 1 ? words.slice(0, -1).join(' ') : '';
    const last = words[words.length - 1];

    return (
        <h2 className="pb-[0.3em] text-[clamp(2rem,8.4cqi,3.4rem)] font-bold leading-[1.06] tracking-[-0.02em] text-[#122950] [overflow-wrap:break-word]">
            {lead ? `${lead} ` : null}
            <span className={`relative inline-block ${lead ? 'text-[#1d63e6]' : ''}`}>
                {last}
                <BrushUnderline className="absolute left-[12%] top-full mt-[0.08em] h-[0.3em] w-[92%]" />
            </span>
        </h2>
    );
}


export default function Customizer() {
    const [section, setSection] = useState({
        eyebrow: '',
        title: '',
        description: '',
        image: null,
        features: [],
        buttonText: '',
        buttonUrl: '',
    });

    useEffect(() => {
        let ignore = false;

        async function loadSection() {
            try {
                const response = await fetch('/api/public/customize-home-page', {
                    headers: { Accept: 'application/json' },
                });

                if (!response.ok) return;

                const payload = await response.json();
                if (!ignore && payload) {
                    setSection({
                        eyebrow: payload.eyebrow || payload.sub_title || '',
                        title: payload.title || '',
                        description: payload.description || '',
                        image: resolveImage(payload.image, payload.updated_at),
                        features: Array.isArray(payload.features) ? payload.features : [],
                        buttonText: payload.button_text || '',
                        buttonUrl: payload.button_url || '',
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

    const description = useMemo(() => splitDescription(section.description), [section.description]);

    if (!section.title && !section.description && !section.image) {
        return <section id="home-customize-section" className="py-1" />;
    }

    const features = section.features.length
        ? section.features
        : description.points.map((title) => ({ title }));

    return (
        <section
            id="home-customize-section"
            className={`${timelessFontClass} relative w-full overflow-hidden bg-gradient-to-t from-[#e1ebfd] via-[#edf3fe] to-[#f4f8ff] xl:bg-gradient-to-r`}
        >
            {/* Background shapes: a pale blob top right, a soft one bottom centre, the blue wave bottom right */}
            <div aria-hidden="true" className="pointer-events-none absolute inset-0">
                <div className="absolute -top-28 right-[6%] h-56 w-[26rem] rotate-[-8deg] rounded-[48%_52%_46%_54%] bg-[#dbe7fd]" />
                <div className="absolute -bottom-24 left-[44%] h-40 w-[28rem] rounded-[50%] bg-white/55" />
                <svg
                    viewBox="0 0 400 300"
                    preserveAspectRatio="none"
                    className="absolute bottom-0 right-0 h-[30%] w-[60%] md:h-[38%] md:w-[42%] xl:h-[42%] xl:w-[21%]"
                >
                    <defs>
                        <linearGradient id="customizer-wave" x1="0" y1="1" x2="1" y2="0">
                            <stop offset="0" stopColor="#1f63dc" />
                            <stop offset="1" stopColor="#1546b4" />
                        </linearGradient>
                    </defs>
                    <path d="M0 300 C 110 288, 180 190, 265 112 C 318 66, 362 50, 400 46 L400 300 Z" fill="url(#customizer-wave)" />
                </svg>
            </div>

            <div className="relative mx-auto w-full max-w-[1700px] px-6 py-12 sm:px-8 sm:py-14 lg:px-12 xl:py-16">
                <div
                    className={`grid grid-cols-1 items-center gap-10 xl:gap-14 ${
                        section.image ? 'xl:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]' : ''
                    }`}
                >
                    {/* Left: the personalizer screenshot, shown whole in a browser-window frame */}
                    {section.image ? (
                        <figure className="relative order-2 w-full overflow-hidden rounded-xl bg-white shadow-[0_34px_70px_-34px_rgba(22,62,150,0.45)] ring-1 ring-[#1d3f8a]/10 transition-transform duration-500 ease-out hover:-translate-y-1.5 xl:order-none">
                            <div className="flex items-center gap-2 border-b border-[#e6ecf6] bg-[#f8fafd] px-4 py-2.5">
                                <span className="size-2.5 rounded-full bg-[#ff5f57]" />
                                <span className="size-2.5 rounded-full bg-[#febc2e]" />
                                <span className="size-2.5 rounded-full bg-[#28c840]" />
                                <span className="ml-3 hidden h-6 w-full max-w-xs items-center rounded-full bg-white px-3 text-[0.7rem] text-zinc-400 ring-1 ring-[#e3e9f3] sm:flex">
                                    {section.eyebrow || DEFAULT_EYEBROW}
                                </span>
                            </div>
                            <img
                                src={section.image}
                                alt={section.title || 'Customizer preview'}
                                className="block h-auto w-full"
                            />
                        </figure>
                    ) : null}

                    {/* Right: text */}
                    <div className="@container relative">
                        <p className="mb-4 inline-flex items-center gap-3 text-[0.72rem] font-semibold uppercase tracking-[0.2em] text-[#122950]">
                            <span aria-hidden="true" className="h-0.5 w-8 rounded-full bg-[#1d63e6]" />
                            {section.eyebrow || DEFAULT_EYEBROW}
                        </p>

                        {/* Sized to the column's width so the longest word ("Personalization") always fits */}
                        {section.title ? <SectionTitle title={section.title} /> : null}

                        <div>
                            {description.html ? (
                                <div
                                    className="mt-5 max-w-[44ch] text-[0.95rem] leading-relaxed text-[#56627a] [&_a]:text-[#1d63e6] [&_a]:underline [&_p:last-child]:mb-0 [&_p]:mb-3 [&_strong]:text-[#122950]"
                                    dangerouslySetInnerHTML={{ __html: description.html }}
                                />
                            ) : null}

                            {features.length > 0 ? (
                                <ul className="mt-7 space-y-3.5">
                                    {features.map((feature, index) => {
                                        const Icon = FALLBACK_ICONS[index % FALLBACK_ICONS.length];

                                        return (
                                            <li key={feature.id || index} className="flex items-center gap-4">
                                                <span className="inline-flex size-10 shrink-0 items-center justify-center rounded-xl bg-[#d9e5fc] text-[#1d63e6]">
                                                    {feature.icon_url ? (
                                                        <img src={feature.icon_url} alt="" className="size-5 object-contain" />
                                                    ) : (
                                                        <Icon className="size-[1.15rem]" strokeWidth={2} aria-hidden="true" />
                                                    )}
                                                </span>
                                                <div>
                                                    <h3 className="text-[0.95rem] font-medium leading-tight text-[#1b2540]">
                                                        {feature.title}
                                                    </h3>
                                                    {feature.description ? (
                                                        <p className="mt-0.5 text-sm leading-snug text-[#56627a]">
                                                            {feature.description}
                                                        </p>
                                                    ) : null}
                                                </div>
                                            </li>
                                        );
                                    })}
                                </ul>
                            ) : null}
                        </div>
                    </div>
                </div>
            </div>

            {/* Tag line on the blue wave */}
            <p
                aria-hidden="true"
                className="pointer-events-none absolute bottom-[4%] right-[3%] z-10 hidden -rotate-[9deg] font-script text-[clamp(1.2rem,1.7vw,1.75rem)] leading-[1.05] text-white/90 xl:block"
            >
                {TAGLINE[0]}
                <br />
                <span className="pl-6">{TAGLINE[1]}</span>
            </p>
        </section>
    );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';

import useSiteSettings from '../hooks/useSiteSettings';
import { normalizeImagePath } from '../../utils/productDisplay';
import { HOW_WE_HELP_HASH } from '../../utils/sectionAnchors';
import { footerFontClass } from '../../utils/typography';

// `to: null` means the site has no page for it yet, so it's hidden; give it a path once one exists.
const quickLinks = [
    { label: 'Home', to: '/' },
    { label: 'Shop', to: '/shop' },
    { label: 'About', to: '/about' },
    // The home page's "How we help" section lists the services.
    { label: 'Services', to: { pathname: '/', hash: HOW_WE_HELP_HASH } },
    { label: 'Contact', to: '/contact' },
];

const helpLinks = [
    // Signed-out shoppers are sent to log in first, then back to their orders.
    { label: 'Track Your Order', to: '/account/orders' },
    { label: 'Returns + Exchanges', to: null },
    { label: 'Shipping + Delivery', to: null },
    { label: 'Contact Us', to: '/contact' },
    { label: 'FAQs', to: null },
];

// The footer's social icons (shown under the logo and again in the bottom bar). Each links to the
// profile saved under the same name in the admin Settings › Social media once one is added.
const footerSocials = [
    {
        key: 'facebook',
        label: 'Facebook',
        icon: (
            <path
                d="M14 22v-8.5h2.9l.45-3.4H14V8c0-1 .3-1.7 1.7-1.7h1.8V3.2c-.3 0-1.4-.15-2.6-.15-2.6 0-4.4 1.6-4.4 4.5v2.5H7.6v3.4h2.9V22H14Z"
                fill="currentColor"
            />
        ),
    },
    {
        key: 'instagram',
        label: 'Instagram',
        icon: (
            <>
                <rect x="4" y="4" width="16" height="16" rx="4.5" stroke="currentColor" strokeWidth="2.1" fill="none" />
                <circle cx="12" cy="12" r="3.7" stroke="currentColor" strokeWidth="2.1" fill="none" />
                <circle cx="16.6" cy="7.4" r="1.15" fill="currentColor" />
            </>
        ),
    },
    {
        key: 'tiktok',
        label: 'TikTok',
        // Simple Icons' TikTok mark (CC0), scaled to the size of the other marks.
        icon: (
            <path
                transform="translate(3.4 3.4) scale(0.72)"
                d="M12.525.02c1.31-.02 2.61-.01 3.91-.02.08 1.53.63 3.09 1.75 4.17 1.12 1.11 2.7 1.62 4.24 1.79v4.03c-1.44-.05-2.89-.35-4.2-.97-.57-.26-1.1-.59-1.62-.93-.01 2.92.01 5.84-.02 8.75-.08 1.4-.54 2.79-1.35 3.94-1.31 1.92-3.58 3.17-5.91 3.21-1.43.08-2.86-.31-4.08-1.03-2.02-1.19-3.44-3.37-3.65-5.71-.02-.5-.03-1-.01-1.49.18-1.9 1.12-3.72 2.58-4.96 1.66-1.44 3.98-2.13 6.15-1.72.02 1.48-.04 2.96-.04 4.44-.99-.32-2.15-.23-3.02.37-.63.41-1.11 1.04-1.36 1.75-.21.51-.15 1.07-.14 1.61.24 1.64 1.82 3.02 3.5 2.87 1.12-.01 2.19-.66 2.77-1.61.19-.33.4-.67.41-1.06.1-1.79.06-3.57.07-5.36.01-4.03-.01-8.05.02-12.07z"
                fill="currentColor"
            />
        ),
    },
    {
        key: 'youtube',
        label: 'YouTube',
        icon: (
            <path
                fillRule="evenodd"
                clipRule="evenodd"
                d="M21.6 7.2a2.5 2.5 0 0 0-1.8-1.8C18.2 5 12 5 12 5s-6.2 0-7.8.4A2.5 2.5 0 0 0 2.4 7.2C2 8.8 2 12 2 12s0 3.2.4 4.8a2.5 2.5 0 0 0 1.8 1.8C5.8 19 12 19 12 19s6.2 0 7.8-.4a2.5 2.5 0 0 0 1.8-1.8c.4-1.6.4-4.8.4-4.8s0-3.2-.4-4.8ZM10 15V9l5.2 3L10 15Z"
                fill="currentColor"
            />
        ),
    },
];

// Admin-entered links may leave off the scheme ("facebook.com/…"); those are treated as https.
function externalUrl(link) {
    const value = String(link || '').trim();
    if (!value) return '';
    return /^(https?:|mailto:|tel:)/i.test(value) ? value : `https://${value.replace(/^\/+/, '')}`;
}

// "Tik Tok", "tiktok" and "TikTok" all match.
const socialKey = (name) => String(name || '').toLowerCase().replace(/[^a-z]/g, '');

/** The footer's networks, each with its link from the admin Settings (empty until one is saved). */
function footerSocialsFrom(settings) {
    const saved = Array.isArray(settings.social_media) ? settings.social_media : [];
    return footerSocials.map((social) => ({
        ...social,
        href: externalUrl(saved.find((item) => socialKey(item?.name) === social.key)?.link),
    }));
}

/**
 * `variant="circle"` is the outlined round button under the logo; `variant="plain"` is the bare icon in the bottom bar.
 */
function SocialIcon({ label, href, icon, variant = 'plain' }) {
    const svg = (
        <svg viewBox="0 0 24 24" className="size-[26px]" aria-hidden="true">
            {icon}
        </svg>
    );
    const shape =
        variant === 'circle'
            ? 'size-10 rounded-full border border-zinc-300/90 bg-white/70 hover:border-zinc-400 hover:bg-white'
            : 'size-8 rounded-full hover:text-zinc-500';
    const className = `inline-flex items-center justify-center text-zinc-950 transition-colors ${shape}`;

    // No profile link saved yet: the icon shows, but isn't clickable.
    if (!href) {
        return (
            <span role="img" aria-label={label} className={className}>
                {svg}
            </span>
        );
    }

    return (
        <a
            href={href}
            target="_blank"
            rel="noopener noreferrer"
            aria-label={label}
            title={label}
            className={className}
        >
            {svg}
        </a>
    );
}

const footerHeadingClass = 'text-[1.4rem] font-semibold leading-[1.25] tracking-[-0.01em] text-zinc-950';

// The three columns after the brand are set off by thin vertical rules on wide screens.
const footerColumnClass = 'xl:border-l xl:border-zinc-200 xl:pl-16';

function Chevron() {
    return (
        <svg
            viewBox="0 0 24 24"
            className="size-5 shrink-0 text-zinc-700 transition-transform group-hover:translate-x-0.5"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.6"
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
        >
            <path d="m9.5 6 6 6-6 6" />
        </svg>
    );
}

function FooterLinkList({ links }) {
    // As wide as the longest link (at least 8.5rem), so the chevrons of one list line up.
    return (
        <ul className="mt-4 w-max min-w-[8.5rem]">
            {links
                .filter((item) => item.to)
                .map((item) => (
                    <li key={item.label}>
                        <Link
                            to={item.to}
                            className="group flex w-full items-center justify-between gap-5 rounded-lg py-1 pl-0.5 text-[1.125rem] leading-[25px] text-zinc-900 transition-colors hover:text-zinc-500"
                        >
                            <span className="whitespace-nowrap">{item.label}</span>
                            <Chevron />
                        </Link>
                    </li>
                ))}
        </ul>
    );
}

function EnvelopeIcon() {
    return (
        <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden="true">
            <rect x="2" y="4.7" width="20" height="14.6" rx="1.6" fill="currentColor" />
            <path
                d="m2.8 5.6 9.2 7.3 9.2-7.3M2.8 18.4l6.6-6.2m11.8 6.2-6.6-6.2"
                fill="none"
                stroke="#fff"
                strokeWidth="1.3"
                strokeLinejoin="round"
            />
        </svg>
    );
}

function PinIcon() {
    return (
        <svg viewBox="0 0 24 24" className="size-6 shrink-0" aria-hidden="true">
            <path
                fillRule="evenodd"
                fill="currentColor"
                d="M12 1.7c-4.03 0-7.3 3.2-7.3 7.15 0 5.36 7.3 13.45 7.3 13.45s7.3-8.09 7.3-13.45C19.3 4.9 16.03 1.7 12 1.7Zm0 9.85a2.7 2.7 0 1 0 0-5.4 2.7 2.7 0 0 0 0 5.4Z"
            />
        </svg>
    );
}

// Shipping carrier and payment marks for the bottom bar. Simplified drawings at a fixed size,
// so they stay crisp and line up on one baseline (text uses textLength so any fallback font fits).
function UpsMark() {
    return (
        <svg viewBox="0 0 24 28" className="h-8 w-auto" role="img" aria-label="UPS">
            <defs>
                <linearGradient id="footer-ups-shield" x1="0" y1="0" x2="0" y2="1">
                    <stop offset="0" stopColor="#5a3a22" />
                    <stop offset="1" stopColor="#3a2114" />
                </linearGradient>
            </defs>
            <path
                d="M12 1.2C7.4 1.2 3.9 2 1.4 3.2v12.4c0 5.3 4.1 8.8 10.6 11.6 6.5-2.8 10.6-6.3 10.6-11.6V3.2C20.1 2 16.6 1.2 12 1.2Z"
                fill="url(#footer-ups-shield)"
                stroke="#f2b33d"
                strokeWidth="1.2"
            />
            <path d="M2.2 7.6C7.4 4.6 14 3.6 21.8 4.4V3.7C19.4 2.6 16 2 12 2 7.6 2 4.4 2.8 2.2 3.8Z" fill="#f2b33d" />
            <text
                x="12"
                y="19.6"
                textAnchor="middle"
                textLength="16"
                lengthAdjust="spacingAndGlyphs"
                fontFamily="Arial, Helvetica, sans-serif"
                fontSize="11.5"
                fontWeight="700"
                fill="#f6b928"
            >
                ups
            </text>
        </svg>
    );
}

const paymentMarks = [
    {
        label: 'Visa',
        viewBox: '0 0 45 14.5',
        className: 'h-[14.5px]',
        art: (
            <text
                x="0.5"
                y="14"
                textLength="43.5"
                lengthAdjust="spacingAndGlyphs"
                fontFamily="Arial, Helvetica, sans-serif"
                fontSize="19.5"
                fontStyle="italic"
                fontWeight="900"
                fill="#1434cb"
            >
                VISA
            </text>
        ),
    },
    {
        label: 'Mastercard',
        viewBox: '0 0 26 16',
        className: 'h-[21px]',
        art: (
            <>
                <circle cx="8" cy="8" r="8" fill="#eb001b" />
                <circle cx="18" cy="8" r="8" fill="#f79e1b" />
                <path d="M13 1.76A8 8 0 0 1 13 14.24 8 8 0 0 1 13 1.76Z" fill="#ff5f00" />
            </>
        ),
    },
    {
        label: 'Apple Pay',
        viewBox: '0 0 42.5 17',
        className: 'h-[18.5px]',
        art: (
            <>
                <path
                    transform="scale(0.58)"
                    fill="#000"
                    d="M12.152 6.896c-.948 0-2.415-1.078-3.96-1.04-2.04.027-3.91 1.183-4.961 3.014-2.117 3.675-.546 9.103 1.519 12.09 1.013 1.454 2.208 3.09 3.792 3.039 1.52-.065 2.09-.987 3.935-.987 1.831 0 2.35.987 3.96.948 1.637-.026 2.676-1.48 3.676-2.948 1.156-1.688 1.636-3.325 1.662-3.415-.039-.013-3.182-1.221-3.22-4.857-.026-3.04 2.48-4.494 2.597-4.559-1.429-2.09-3.623-2.324-4.39-2.376-2-.156-3.675 1.09-4.61 1.09zM15.53 3.83c.843-1.012 1.4-2.427 1.245-3.83-1.207.052-2.662.805-3.532 1.818-.78.896-1.454 2.338-1.273 3.714 1.338.104 2.715-.688 3.559-1.701"
                />
                <text
                    x="14"
                    y="13"
                    textLength="28"
                    lengthAdjust="spacingAndGlyphs"
                    fontFamily="-apple-system, 'Segoe UI', Helvetica, Arial, sans-serif"
                    fontSize="16.5"
                    fontWeight="500"
                    fill="#000"
                >
                    Pay
                </text>
            </>
        ),
    },
    {
        label: 'Google Pay',
        viewBox: '0 0 46.5 17',
        className: 'h-[19px]',
        art: (
            <>
                <g transform="translate(0 1.4) scale(0.6)">
                    <path fill="#4285f4" d="M23.49 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.47c-.29 1.48-1.14 2.73-2.4 3.58v3h3.86c2.26-2.09 3.56-5.17 3.56-8.82z" />
                    <path fill="#34a853" d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.86-3c-1.08.72-2.45 1.16-4.07 1.16-3.13 0-5.78-2.11-6.73-4.96H1.29v3.09C3.26 21.3 7.31 24 12 24z" />
                    <path fill="#fbbc05" d="M5.27 14.29c-.25-.72-.38-1.49-.38-2.29s.14-1.57.38-2.29V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.98-3.09z" />
                    <path fill="#ea4335" d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.98 3.09c.95-2.85 3.6-4.96 6.73-4.96z" />
                </g>
                <text
                    x="20"
                    y="13.4"
                    textLength="25.5"
                    lengthAdjust="spacingAndGlyphs"
                    fontFamily="'Google Sans', Roboto, 'Segoe UI', Helvetica, Arial, sans-serif"
                    fontSize="16.5"
                    fontWeight="500"
                    fill="#5f6368"
                >
                    Pay
                </text>
            </>
        ),
    },
];

// Faint overlapping circles in the top-left and right-hand corners (wide screens only).
function FooterBackdrop() {
    return (
        <div aria-hidden="true" className="pointer-events-none absolute inset-0 hidden md:block">
            <span className="absolute -left-[223px] -top-[424px] size-[544px] rounded-full bg-zinc-900/[0.025]" />
            <span className="absolute -left-[207px] -top-[307px] size-[419px] rounded-full bg-zinc-900/[0.014]" />
            <span className="absolute -right-[1066px] -top-[226px] size-[1220px] rounded-full bg-zinc-900/[0.028]" />
            <span className="absolute -right-[784px] top-[120px] size-[1136px] rounded-full bg-zinc-900/[0.02]" />
        </div>
    );
}

export default function Footer() {
    // Contact details and social links come from the admin Settings; each shows only once it's set there.
    const { settings, isLoaded: areSettingsLoaded } = useSiteSettings();
    // The Settings footer logo, or the header logo until a footer one is uploaded; text if neither loads.
    const logo = normalizeImagePath(settings.footer_logo || settings.header_logo || null);
    const [failedLogo, setFailedLogo] = useState(null);
    const showLogoImage = Boolean(logo) && failedLogo !== logo;
    const email = String(settings.email || '').trim();
    const location = String(settings.location || '').trim();
    const socials = footerSocialsFrom(settings);

    return (
        <footer
            className={`${footerFontClass} relative overflow-hidden rounded-b-[2rem] bg-[#fbfbfb] text-zinc-900 shadow-[0_18px_40px_-24px_rgba(0,0,0,0.25)]`}
        >
            <FooterBackdrop />

            <div className="relative w-full px-6 pb-12 pt-14 sm:px-8 lg:px-12 lg:pt-16 xl:px-24 xl:pb-10 xl:pt-25">
                <div className="grid gap-12 sm:grid-cols-2 xl:grid-cols-[1.42fr_1fr_1.04fr_1.37fr] xl:gap-0">
                    {/* Brand */}
                    <section className="max-w-md xl:pr-6">
                        <Link
                            to="/"
                            aria-label="Timeless home"
                            className="inline-flex items-start text-black transition-opacity hover:opacity-80 xl:mt-4"
                        >
                            {showLogoImage ? (
                                <img
                                    src={logo}
                                    alt="Timeless"
                                    onError={() => setFailedLogo(logo)}
                                    className="h-14 w-auto max-w-[260px] object-contain"
                                />
                            ) : areSettingsLoaded ? (
                                <span className="font-sans text-[3rem] leading-none">
                                    <span className="font-black tracking-tight">TIME</span>
                                    <span className="font-light italic">less</span>
                                </span>
                            ) : (
                                // Hold the logo's space while settings load, so the text doesn't flash first.
                                <span className="block h-14 w-[180px]" aria-hidden="true" />
                            )}
                        </Link>

                        <p className="mt-2 text-[0.6875rem] uppercase leading-4 tracking-[0.3em] text-zinc-700">
                            Timeless fashion. Lasting impact.
                        </p>
                        <p className="mt-4.5 text-[1.0625rem] leading-[1.55rem] text-zinc-700">
                            Modern essentials for a better tomorrow.
                            <br />
                            Wear the change.
                        </p>

                        <div className="mt-5 flex items-center gap-3">
                            {socials.map((social) => (
                                <SocialIcon key={social.key} variant="circle" {...social} />
                            ))}
                        </div>
                    </section>

                    {/* Quick links */}
                    <nav aria-label="Quick links" className={footerColumnClass}>
                        <h2 className={footerHeadingClass}>Quick Links</h2>
                        <FooterLinkList links={quickLinks} />
                    </nav>

                    {/* Help */}
                    <nav aria-label="Help and info" className={footerColumnClass}>
                        <h2 className={footerHeadingClass}>Help &amp; Info</h2>
                        <FooterLinkList links={helpLinks} />
                    </nav>

                    {/* Contact details from the admin Settings; each row shows once its value is set. */}
                    <section aria-labelledby="footer-contact-heading" className={`min-w-0 ${footerColumnClass}`}>
                        <h2 id="footer-contact-heading" className={footerHeadingClass}>
                            Contact Us
                        </h2>
                        <ul className="mt-5 space-y-3 text-[1.125rem] leading-6 text-zinc-900">
                            {email ? (
                                <li>
                                    <a
                                        href={`mailto:${email}`}
                                        className="flex items-start gap-4 py-1 transition-colors hover:text-zinc-500"
                                    >
                                        <EnvelopeIcon />
                                        <span className="min-w-0 break-all">{email}</span>
                                    </a>
                                </li>
                            ) : null}
                            {location ? (
                                <li className="flex items-start gap-4 py-1">
                                    <PinIcon />
                                    <span className="sr-only">Address: </span>
                                    <span className="min-w-0 whitespace-pre-line">{location}</span>
                                </li>
                            ) : null}
                        </ul>
                    </section>
                </div>
            </div>

            {/* Bottom bar */}
            <div className="relative mx-6 border-t border-zinc-200 sm:mx-8 xl:mx-11">
                <div className="flex w-full flex-col gap-4 pb-6 pt-4 text-[0.92rem] text-zinc-800 xl:flex-row xl:items-center xl:justify-between xl:pb-5">
                    <div className="flex flex-wrap items-center gap-x-8.5 gap-y-4">
                        <div className="flex items-center gap-5.5">
                            <span>We ship with:</span>
                            <UpsMark />
                        </div>

                        <span className="hidden h-7 w-px bg-zinc-500/80 sm:block" aria-hidden="true" />

                        <div className="flex flex-wrap items-center gap-x-5 gap-y-3">
                            <span>Payment options:</span>
                            <ul aria-label="Payment options" className="flex flex-wrap items-center gap-6">
                                {paymentMarks.map((mark) => (
                                    <li key={mark.label} className="flex">
                                        <svg
                                            viewBox={mark.viewBox}
                                            className={`${mark.className} w-auto`}
                                            role="img"
                                            aria-label={mark.label}
                                        >
                                            {mark.art}
                                        </svg>
                                    </li>
                                ))}
                            </ul>
                        </div>
                    </div>

                    <div className="flex flex-wrap items-center gap-x-7 gap-y-4">
                        <span className="hidden h-7 w-px bg-zinc-500/80 xl:block" aria-hidden="true" />

                        <p>© {new Date().getFullYear()} Timeless Fashion. All rights reserved.</p>

                        <span className="hidden h-7 w-px bg-zinc-500/80 xl:block" aria-hidden="true" />

                        <div className="-ml-1.5 flex items-center gap-3 xl:-mr-1.5 xl:ml-0">
                            {socials.map((social) => (
                                <SocialIcon key={social.key} variant="plain" {...social} />
                            ))}
                        </div>
                    </div>
                </div>
            </div>
        </footer>
    );
}

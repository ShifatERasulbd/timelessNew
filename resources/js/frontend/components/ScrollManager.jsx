import { useEffect, useLayoutEffect, useRef } from 'react';
import { useLocation, useNavigationType } from 'react-router-dom';

// The storefront handles scrolling itself (below), so stop the browser putting a reloaded page back
// where it was. Set as the app loads, before the browser would restore the position.
if (typeof window !== 'undefined' && 'scrollRestoration' in window.history) {
    window.history.scrollRestoration = 'manual';
}

// Any of these means the shopper is scrolling, which stops a restore in progress.
const USER_SCROLL_EVENTS = ['wheel', 'touchstart', 'keydown', 'mousedown'];
// Pages load their content lazily, so a restore keeps retrying until the page is tall enough.
const RESTORE_TIMEOUT_MS = 2000;

/** Scrolls back to `top` once the page has grown tall enough; returns a function that stops it. */
function restoreScroll(top) {
    const deadline = performance.now() + RESTORE_TIMEOUT_MS;
    let frame = 0;

    const stop = () => {
        cancelAnimationFrame(frame);
        USER_SCROLL_EVENTS.forEach((type) => window.removeEventListener(type, stop));
    };
    const attempt = () => {
        window.scrollTo(0, top);
        if (Math.abs(window.scrollY - top) <= 1 || performance.now() > deadline) {
            stop();
            return;
        }
        frame = requestAnimationFrame(attempt);
    };

    USER_SCROLL_EVENTS.forEach((type) => window.addEventListener(type, stop, { passive: true }));
    attempt();
    return stop;
}

/**
 * Scroll behaviour for the storefront (BrowserRouter has none of its own):
 * - a reload, or opening another page, starts at the top;
 * - a link to the page you're already on (e.g. the logo on the home page) glides back to the top;
 * - Back/Forward return to where you were on that page;
 * - changes within a page (filters, tabs) and #section links keep the position.
 */
export default function ScrollManager() {
    const location = useLocation();
    const navigationType = useNavigationType();
    const positionsRef = useRef(new Map());
    const currentKeyRef = useRef(location.key);
    const previousRef = useRef(null);

    // Remember the position on each history entry, for Back/Forward.
    useEffect(() => {
        const key = location.key;
        let frame = 0;
        const save = () => {
            cancelAnimationFrame(frame);
            frame = requestAnimationFrame(() => {
                // Ignore scrolling after this entry was left (e.g. the page shrinking under the next one).
                if (currentKeyRef.current === key) positionsRef.current.set(key, window.scrollY);
            });
        };

        window.addEventListener('scroll', save, { passive: true });
        return () => {
            cancelAnimationFrame(frame);
            window.removeEventListener('scroll', save);
        };
    }, [location.key]);

    useLayoutEffect(() => {
        currentKeyRef.current = location.key;

        const fullPath = `${location.pathname}${location.search}${location.hash}`;
        const previous = previousRef.current;
        previousRef.current = { pathname: location.pathname, fullPath };

        if (navigationType === 'POP') {
            const saved = positionsRef.current.get(location.key);
            if (saved > 0) return restoreScroll(saved);
        } else if (previous?.fullPath === fullPath) {
            window.scrollTo({ top: 0, behavior: 'smooth' });
            return undefined;
        }

        // A #section link is scrolled to by its page.
        if (previous?.pathname !== location.pathname && !location.hash) {
            window.scrollTo(0, 0);
        }
        return undefined;
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [location.key]);

    return null;
}

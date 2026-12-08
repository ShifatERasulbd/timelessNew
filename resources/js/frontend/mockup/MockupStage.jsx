import { useRef, useState } from 'react';
import { ChevronLeft, ChevronRight, LoaderCircle, ZoomIn } from 'lucide-react';

import { cn } from '@/lib/utils';

// Horizontal pointer travel (px) that counts as a swipe rather than a click.
const SWIPE_DISTANCE = 40;
const ZOOM = 2.2;

/**
 * The large preview of the selected mockup: click to zoom (and move to look around), swipe or use
 * the arrows to switch.
 */
export default function MockupStage({ scenes, current, status, updating, onStep, fallbackUrl }) {
    const [zoom, setZoom] = useState(null); // { x, y } focus in % while zoomed in
    const pointerRef = useRef(null);
    const canStep = scenes.length > 1;

    const step = (offset) => {
        setZoom(null);
        onStep(offset);
    };

    const focusAt = (event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        return {
            x: Math.min(100, Math.max(0, ((event.clientX - rect.left) / rect.width) * 100)),
            y: Math.min(100, Math.max(0, ((event.clientY - rect.top) / rect.height) * 100)),
        };
    };

    const handlePointerDown = (event) => {
        if (event.button !== 0 || !current?.url) return;
        pointerRef.current = { x: event.clientX, y: event.clientY };
    };
    const handlePointerMove = (event) => {
        if (zoom) setZoom(focusAt(event));
    };
    const handlePointerUp = (event) => {
        const start = pointerRef.current;
        pointerRef.current = null;
        if (!start) return;
        const dx = event.clientX - start.x;
        if (!zoom && canStep && Math.abs(dx) >= SWIPE_DISTANCE && Math.abs(dx) > Math.abs(event.clientY - start.y)) {
            step(dx < 0 ? 1 : -1);
        } else if (Math.hypot(dx, event.clientY - start.y) < 8) {
            setZoom(zoom ? null : focusAt(event));
        }
    };

    const handleKeyDown = (event) => {
        const actions = {
            ArrowLeft: () => step(-1),
            ArrowRight: () => step(1),
            Escape: () => setZoom(null),
        };
        const action = actions[event.key];
        if (!action) return;
        event.preventDefault();
        action();
    };

    const arrowClass = 'absolute top-1/2 z-10 inline-flex size-10 -translate-y-1/2 items-center justify-center rounded-full border border-zinc-200 bg-white/95 text-zinc-700 shadow-sm transition hover:border-zinc-300 hover:text-zinc-950';

    return (
        <div
            tabIndex={0}
            aria-roledescription="carousel"
            aria-label={current
                ? `${current.label} mockup. Use the left and right arrow keys to switch, click to zoom.`
                : 'Mockup preview'}
            className={cn(
                'group/stage relative h-full min-h-[380px] w-full touch-pan-y select-none overflow-hidden bg-white outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-zinc-900',
                current?.url && (zoom ? 'cursor-zoom-out' : 'cursor-zoom-in'),
            )}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={() => { pointerRef.current = null; }}
            onPointerLeave={() => setZoom(null)}
            onKeyDown={handleKeyDown}
        >
            {current?.url || fallbackUrl ? (
                // The scene's own edge colours continue beside it, so the photo has no visible edge.
                <div
                    className="pointer-events-none absolute inset-0"
                    style={current?.backdrop ? { background: current.backdrop } : undefined}
                >
                    <img
                        key={current?.url || fallbackUrl}
                        src={current?.url || fallbackUrl}
                        alt={current ? `Your design, ${current.label.toLowerCase()} mockup` : 'Your saved design preview'}
                        draggable={false}
                        className={cn(
                            'h-full w-full object-contain transition-transform ease-out motion-reduce:transition-none',
                            zoom ? 'duration-200' : 'duration-500',
                        )}
                        style={zoom ? { transform: `scale(${ZOOM})`, transformOrigin: `${zoom.x}% ${zoom.y}%` } : undefined}
                    />
                </div>
            ) : null}

            {status === 'loading' || (current && !current.url) ? (
                <div className="absolute inset-0 flex flex-col items-center justify-center gap-3 text-sm text-zinc-500">
                    <LoaderCircle className="size-6 animate-spin" />
                    Preparing your mockups…
                </div>
            ) : null}
            {status === 'failed' ? (
                <div className="absolute inset-0 flex items-center justify-center p-6 text-center text-sm text-zinc-500">
                    We couldn&apos;t prepare a mockup for this design. Go back to the editor and save it again.
                </div>
            ) : null}

            {updating ? (
                <span className="pointer-events-none absolute left-4 top-4 z-10 inline-flex items-center gap-2 rounded-full bg-white/95 px-3 py-1.5 text-xs font-medium text-zinc-600 shadow-sm ring-1 ring-zinc-200">
                    <LoaderCircle className="size-3.5 animate-spin" />
                    Updating mockups…
                </span>
            ) : null}

            {canStep && !zoom ? (
                <>
                    <button
                        type="button"
                        aria-label="Previous mockup"
                        onPointerDown={(event) => event.stopPropagation()}
                        onPointerUp={(event) => event.stopPropagation()}
                        onClick={() => step(-1)}
                        className={cn(arrowClass, 'left-4')}
                    >
                        <ChevronLeft className="size-5" />
                    </button>
                    <button
                        type="button"
                        aria-label="Next mockup"
                        onPointerDown={(event) => event.stopPropagation()}
                        onPointerUp={(event) => event.stopPropagation()}
                        onClick={() => step(1)}
                        className={cn(arrowClass, 'right-4')}
                    >
                        <ChevronRight className="size-5" />
                    </button>
                </>
            ) : null}

            {current?.url ? (
                <span className="pointer-events-none absolute bottom-4 left-1/2 inline-flex -translate-x-1/2 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/90 px-3 py-1 text-xs font-medium text-zinc-600 ring-1 ring-zinc-200 backdrop-blur">
                    {zoom ? null : <ZoomIn className="size-3.5" />}
                    {current.label}
                    {zoom ? ' · click to zoom out' : ' · click to zoom'}
                </span>
            ) : null}
        </div>
    );
}

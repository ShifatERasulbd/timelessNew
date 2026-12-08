import { useEffect, useRef, useState } from 'react';

import { cn } from '@/lib/utils';

import {
    CANVAS_HEIGHT,
    CANVAS_WIDTH,
    getDesignGuideArea,
    splitDesignAreas,
} from '../config';

/**
 * Calculates absolute pixel dimensions for the design overlay based on canvas layout size.
 * Uses updated coordinate scales to position the print box accurately over the chest area.
 */
function getAbsoluteDesignArea(activeArea, canvasWidth, canvasHeight) {
    if (!activeArea) return null;
    
    return {
        left: activeArea.left * canvasWidth,
        top: activeArea.top * canvasHeight,
        width: activeArea.width * canvasWidth,
        height: activeArea.height * canvasHeight,
        angle: activeArea.angle || 0,
    };
}

/**
 * SVG path of a print area's outline with the no-print zones that overlap it cut out, so the line
 * runs around them (e.g. around a polo's button placket). The boxes split the area into a grid; the
 * outline is every grid edge between a printable and a cut-out (or outside) cell, joined into
 * straight runs. Boxes are in pixels; returns null when no zone overlaps the area.
 */
function getAreaOutlinePath(area, zones) {
    const right = area.left + area.width;
    const bottom = area.top + area.height;
    const cuts = zones
        .map((zone) => ({
            left: Math.max(zone.left, area.left),
            top: Math.max(zone.top, area.top),
            right: Math.min(zone.left + zone.width, right),
            bottom: Math.min(zone.top + zone.height, bottom),
        }))
        .filter((cut) => cut.right > cut.left && cut.bottom > cut.top);
    if (!cuts.length) return null;

    const gridLines = (values) => [...new Set(values)].sort((first, second) => first - second);
    const xs = gridLines([area.left, right, ...cuts.flatMap((cut) => [cut.left, cut.right])]);
    const ys = gridLines([area.top, bottom, ...cuts.flatMap((cut) => [cut.top, cut.bottom])]);

    const isPrintable = (column, row) => {
        if (column < 0 || row < 0 || column >= xs.length - 1 || row >= ys.length - 1) return false;
        const x = (xs[column] + xs[column + 1]) / 2;
        const y = (ys[row] + ys[row + 1]) / 2;
        return !cuts.some((cut) => x > cut.left && x < cut.right && y > cut.top && y < cut.bottom);
    };

    // Joins consecutive edge cells along one grid line into a single segment.
    const segments = [];
    const addRuns = (cellCount, isEdge, toSegment) => {
        let start = null;
        for (let cell = 0; cell <= cellCount; cell += 1) {
            const edge = cell < cellCount && isEdge(cell);
            if (edge && start === null) start = cell;
            if (!edge && start !== null) {
                segments.push(toSegment(start, cell));
                start = null;
            }
        }
    };
    xs.forEach((x, column) => addRuns(
        ys.length - 1,
        (row) => isPrintable(column - 1, row) !== isPrintable(column, row),
        (from, to) => `M${x} ${ys[from]}V${ys[to]}`,
    ));
    ys.forEach((y, row) => addRuns(
        xs.length - 1,
        (column) => isPrintable(column, row - 1) !== isPrintable(column, row),
        (from, to) => `M${xs[from]} ${y}H${xs[to]}`,
    ));

    return segments.join('');
}

function syncFabricCanvasContainer(canvasElement) {
    if (!canvasElement) return;

    const container = canvasElement.closest('.canvas-container');
    if (!container) return;

    container.style.width = '100%';
    container.style.maxWidth = '100%';
    container.style.height = 'auto';
    container.style.aspectRatio = `${CANVAS_WIDTH} / ${CANVAS_HEIGHT}`;

    const lowerCanvas = container.querySelector('canvas.lower-canvas') || canvasElement;
    const upperCanvas = container.querySelector('canvas.upper-canvas');

    [lowerCanvas, upperCanvas].forEach((canvasNode) => {
        if (!canvasNode) return;
        canvasNode.style.width = '100%';
        canvasNode.style.height = '100%';
        canvasNode.style.maxWidth = '100%';
        canvasNode.style.display = 'block';
    });
}

export default function CanvasStage({
    canvasRef,
    productViews,
    activeView,
    designAreas,
    onSwitchView,
    onDropDesign,
}) {
    const [isDragOver, setIsDragOver] = useState(false);

    const wrapperRef = useRef(null);
    const [canvasSize, setCanvasSize] = useState({
        width: CANVAS_WIDTH,
        height: CANVAS_HEIGHT,
    });

    // The product's own print areas (set in the admin; one or more per side) win over the default box.
    // Its no-print zones (e.g. a polo's button placket) are cut out of the outline.
    const { printable, excluded } = splitDesignAreas(designAreas?.[activeView]);
    const activeDesignAreas = printable.length ? printable : [getDesignGuideArea(activeView, canvasSize.width)];

    // Compute the absolute pixel bounds dynamically using the translation helper
    const toBounds = (areas) => areas
        .map((area) => getAbsoluteDesignArea(area, canvasSize.width, canvasSize.height))
        .filter(Boolean);
    const excludedBounds = toBounds(excluded);
    // An area a zone cuts into is drawn as an outline path; the others (and turned ones) as a plain
    // dashed box, turned with the area.
    const areaGuides = toBounds(activeDesignAreas).map((bounds) => ({
        bounds,
        outlinePath: bounds.angle ? null : getAreaOutlinePath(bounds, excludedBounds),
    }));

    // Track real rendered canvas size
    useEffect(() => {
        const updateCanvasSize = () => {
            if (!wrapperRef.current) return;

            syncFabricCanvasContainer(canvasRef.current);

            const rect = wrapperRef.current.getBoundingClientRect();

            setCanvasSize({
                width: rect.width,
                height: rect.width * (CANVAS_HEIGHT / CANVAS_WIDTH),
            });
        };

        updateCanvasSize();

        let resizeObserver;
        if (typeof ResizeObserver !== 'undefined' && wrapperRef.current) {
            resizeObserver = new ResizeObserver(updateCanvasSize);
            resizeObserver.observe(wrapperRef.current);
        }

        let mutationObserver;
        if (typeof MutationObserver !== 'undefined' && wrapperRef.current) {
            mutationObserver = new MutationObserver(updateCanvasSize);
            mutationObserver.observe(wrapperRef.current, {
                childList: true,
                subtree: true,
            });
        }

        window.addEventListener('resize', updateCanvasSize);

        return () => {
            window.removeEventListener('resize', updateCanvasSize);
            resizeObserver?.disconnect();
            mutationObserver?.disconnect();
        };
    }, [canvasRef]);

    const handleDragOver = (event) => {
        event.preventDefault();

        if (!event.dataTransfer?.types?.includes('application/x-personalizer-design')) {
            return;
        }

        event.dataTransfer.dropEffect = 'copy';

        if (!isDragOver) {
            setIsDragOver(true);
        }
    };

    const handleDragLeave = () => {
        if (isDragOver) {
            setIsDragOver(false);
        }
    };

    const handleDrop = (event) => {
        event.preventDefault();

        setIsDragOver(false);

        const payload = event.dataTransfer?.getData(
            'application/x-personalizer-design'
        );

        if (!payload || !onDropDesign) return;

        try {
            const parsed = JSON.parse(payload);

            onDropDesign(parsed, {
                clientX: event.clientX,
                clientY: event.clientY,
            });
        } catch {
            // Ignore malformed payload
        }
    };

    return (
        <section className="overflow-hidden rounded-[32px] border border-zinc-200 bg-white shadow-sm">
            <div className="bg-[radial-gradient(circle_at_top,#ffffff,transparent_45%),linear-gradient(180deg,#f7f6f2_0%,#f2f0ea_100%)] p-4 sm:p-6">
                <div className="mx-auto flex max-w-[960px] flex-col gap-4 lg:flex-row lg:items-start">
                    {/* VIEW SWITCHER: a column left of the canvas on desktop, a row under it on mobile. */}
                    <div className="order-last flex shrink-0 flex-wrap gap-3 lg:order-first lg:flex-col lg:flex-nowrap">
                        {productViews.map((view) => (
                            <button
                                key={view.id}
                                type="button"
                                onClick={() => onSwitchView(view)}
                                aria-label={`Show ${view.label} view`}
                                aria-pressed={activeView === view.id}
                                className={cn(
                                    'rounded-2xl border bg-white p-2 transition-colors',
                                    activeView === view.id
                                        ? 'border-zinc-950 shadow-sm'
                                        : 'border-zinc-200 hover:border-zinc-400'
                                )}
                            >
                                <img
                                    src={view.url}
                                    alt={view.label}
                                    className="h-20 w-16 rounded-xl object-cover"
                                />
                            </button>
                        ))}
                    </div>

                    <div
                        className={cn(
                            'flex min-w-0 max-w-[860px] flex-1 items-center justify-center rounded-[30px] border bg-white shadow-inner transition-colors',
                            isDragOver
                                ? 'border-zinc-950/70 ring-2 ring-zinc-950/20'
                                : 'border-zinc-200/60'
                        )}
                        onDragOver={handleDragOver}
                        onDragLeave={handleDragLeave}
                        onDrop={handleDrop}
                    >
                        {/* Parent wrapper clips content and matches canvas container scaling */}
                        <div
                            ref={wrapperRef}
                            className="relative w-full overflow-hidden rounded-[28px]"
                        >
                            {/* CANVAS */}
                            <canvas
                                ref={canvasRef}
                                className="block h-auto w-full max-w-full"
                                style={{
                                    aspectRatio: `${CANVAS_WIDTH} / ${CANVAS_HEIGHT}`,
                                }}
                            />

                            {/* DESIGN AREA BORDERS */}
                            {areaGuides.map(({ bounds, outlinePath }, index) => (outlinePath ? (
                                <svg
                                    key={index}
                                    className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
                                    aria-hidden="true"
                                >
                                    <path
                                        d={outlinePath}
                                        fill="none"
                                        stroke="#ef4444"
                                        strokeWidth="2"
                                        strokeDasharray="6 4"
                                    />
                                </svg>
                            ) : (
                                <div
                                    key={index}
                                    className="pointer-events-none absolute border-2 border-dashed border-red-500 rounded-md"
                                    style={{
                                        left: bounds.left,
                                        top: bounds.top,
                                        width: bounds.width,
                                        height: bounds.height,
                                        transform: bounds.angle ? `rotate(${bounds.angle}deg)` : undefined,
                                    }}
                                />
                            )))}
                        </div>
                    </div>
                </div>
            </div>
        </section>
    );
}
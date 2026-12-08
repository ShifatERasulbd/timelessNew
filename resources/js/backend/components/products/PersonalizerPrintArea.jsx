import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CANVAS_HEIGHT, CANVAS_WIDTH, DESIGN_AREAS, normalizeDesignAreas } from '../../../frontend/customizer/config';

const VIEWS = [
    { key: 'front', label: 'Front', fallbackImageIndex: 0 },
    { key: 'back', label: 'Back', fallbackImageIndex: 1 },
];
const FIELDS = ['left', 'top', 'width', 'height'];
// Smallest box the handles allow, as a fraction of the canvas.
const MIN_SIZE = 0.03;
// Matches the server-side limit per side.
const MAX_AREAS = 6;
const HANDLES = [
    { mode: 'nw', className: '-left-1.5 -top-1.5 cursor-nwse-resize' },
    { mode: 'n', className: 'left-1/2 -top-1.5 -translate-x-1/2 cursor-ns-resize' },
    { mode: 'ne', className: '-right-1.5 -top-1.5 cursor-nesw-resize' },
    { mode: 'e', className: '-right-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
    { mode: 'se', className: '-right-1.5 -bottom-1.5 cursor-nwse-resize' },
    { mode: 's', className: 'left-1/2 -bottom-1.5 -translate-x-1/2 cursor-ns-resize' },
    { mode: 'sw', className: '-left-1.5 -bottom-1.5 cursor-nesw-resize' },
    { mode: 'w', className: '-left-1.5 top-1/2 -translate-y-1/2 cursor-ew-resize' },
];

const clamp = (value, min, max) => Math.min(max, Math.max(min, value));
const round = (value) => Math.round(value * 10000) / 10000;
const toPercent = (value) => `${value * 100}%`;
const formatPercent = (value) => (value * 100).toFixed(1);

const defaultAreas = (view) => [{ ...(DESIGN_AREAS[view] || DESIGN_AREAS.front) }];
const isSameBox = (a, b) => FIELDS.every((field) => Math.abs((a?.[field] ?? NaN) - (b?.[field] ?? NaN)) < 0.0005)
    && Math.abs((a?.angle || 0) - (b?.angle || 0)) < 0.05;
const isDefault = (view, boxes) => boxes.length === 1 && !boxes[0].exclude && isSameBox(boxes[0], defaultAreas(view)[0]);
// The number shown on a print area (no-print zones aren't counted).
const areaNumber = (boxes, index) => boxes.slice(0, index + 1).filter((box) => !box.exclude).length;

// A new no-print zone: a narrow strip at the top centre of the box it's added to (e.g. a placket).
function newZone(from) {
    const width = Math.min(0.07, from.width);
    const height = Math.min(0.15, from.height);
    return {
        left: clamp(from.left + (from.width - width) / 2, 0, 1 - width),
        top: clamp(from.top, 0, 1 - height),
        width,
        height,
        exclude: true,
    };
}

/** The box after dragging it (`move`) or one of its edges/corners by dx/dy (fractions of the stage). */
function dragBox(start, mode, dx, dy) {
    if (mode === 'move') {
        return {
            ...start,
            left: clamp(start.left + dx, 0, 1 - start.width),
            top: clamp(start.top + dy, 0, 1 - start.height),
        };
    }

    let left = start.left;
    let top = start.top;
    let right = start.left + start.width;
    let bottom = start.top + start.height;
    if (mode.includes('w')) left = clamp(left + dx, 0, right - MIN_SIZE);
    if (mode.includes('e')) right = clamp(right + dx, left + MIN_SIZE, 1);
    if (mode.includes('n')) top = clamp(top + dy, 0, bottom - MIN_SIZE);
    if (mode.includes('s')) bottom = clamp(bottom + dy, top + MIN_SIZE, 1);

    return { ...start, left, top, width: right - left, height: bottom - top };
}

/** The box with one field typed in, kept inside the canvas. */
function setBoxField(box, field, value) {
    if (field === 'left') return { ...box, left: clamp(value, 0, 1 - box.width) };
    if (field === 'top') return { ...box, top: clamp(value, 0, 1 - box.height) };
    if (field === 'width') return { ...box, width: clamp(value, MIN_SIZE, 1 - box.left) };
    return { ...box, height: clamp(value, MIN_SIZE, 1 - box.top) };
}

/**
 * A new box beside the selected one (mirrored across the centre when there's room, its turn
 * mirrored too, e.g. the other shorts leg), kept inside.
 */
function nextBox(from) {
    const mirroredLeft = 1 - from.left - from.width;
    const mirrored = Math.abs(mirroredLeft - from.left) >= from.width;
    const left = mirrored ? mirroredLeft : clamp(from.left + 0.05, 0, 1 - from.width);
    const angle = from.angle ? (mirrored ? -from.angle : from.angle) : 0;
    return {
        left,
        top: clamp(from.top, 0, 1 - from.height),
        width: from.width,
        height: from.height,
        ...(angle ? { angle } : {}),
    };
}

/**
 * Product image framed exactly like the personalizer canvas (same aspect ratio, image contained and
 * centred), with the print areas as boxes: click one to select it, drag to move, handles to resize.
 */
function PrintAreaStage({ imageUrl, boxes, selectedIndex, onSelect, onChange }) {
    const stageRef = useRef(null);
    const printableCount = boxes.filter((box) => !box.exclude).length;
    const stopDragRef = useRef(null);

    useEffect(() => () => stopDragRef.current?.(), []);

    const startDrag = (event, index, mode) => {
        if (event.button !== 0) return;
        const rect = stageRef.current?.getBoundingClientRect();
        if (!rect?.width || !rect?.height) return;

        event.preventDefault();
        event.stopPropagation();
        stopDragRef.current?.();
        onSelect(index);

        const start = boxes[index];
        const handleMove = (moveEvent) => {
            onChange(index, dragBox(
                start,
                mode,
                (moveEvent.clientX - event.clientX) / rect.width,
                (moveEvent.clientY - event.clientY) / rect.height,
            ));
        };
        const stop = () => {
            window.removeEventListener('pointermove', handleMove);
            window.removeEventListener('pointerup', stop);
            window.removeEventListener('pointercancel', stop);
            stopDragRef.current = null;
        };

        window.addEventListener('pointermove', handleMove);
        window.addEventListener('pointerup', stop);
        window.addEventListener('pointercancel', stop);
        stopDragRef.current = stop;
    };

    return (
        <div
            ref={stageRef}
            className="relative w-full touch-none select-none overflow-hidden rounded-md border bg-muted/30"
            style={{ aspectRatio: `${CANVAS_WIDTH} / ${CANVAS_HEIGHT}` }}
        >
            {imageUrl ? (
                <img
                    src={imageUrl}
                    alt=""
                    draggable={false}
                    className="pointer-events-none absolute inset-0 h-full w-full object-contain"
                />
            ) : (
                <div className="absolute inset-0 flex items-center justify-center text-xs text-muted-foreground">
                    No image for this side yet
                </div>
            )}

            {boxes.map((box, index) => {
                const isSelected = index === selectedIndex;
                const label = box.exclude ? 'No print' : (printableCount > 1 ? String(areaNumber(boxes, index)) : '');
                const borderClass = box.exclude
                    ? `z-20 border-dashed ${isSelected ? 'border-zinc-900' : 'border-zinc-700/70'}`
                    : (isSelected ? 'z-10 border-red-500 bg-red-500/10' : 'border-red-500/60 bg-red-500/5');

                return (
                    <div
                        key={index}
                        className={`absolute cursor-move border-2 ${borderClass}`}
                        style={{
                            left: toPercent(box.left),
                            top: toPercent(box.top),
                            width: toPercent(box.width),
                            height: toPercent(box.height),
                            transform: box.angle ? `rotate(${box.angle}deg)` : undefined,
                            backgroundImage: box.exclude
                                ? 'repeating-linear-gradient(45deg, rgba(24, 24, 27, 0.35) 0 4px, rgba(255, 255, 255, 0.25) 4px 9px)'
                                : undefined,
                        }}
                        onPointerDown={(event) => startDrag(event, index, 'move')}
                    >
                        {label ? (
                            <span
                                className={`pointer-events-none absolute left-1 top-1 whitespace-nowrap rounded px-1 text-[10px] font-semibold leading-4 text-white ${
                                    box.exclude ? 'bg-zinc-900' : 'bg-red-500'
                                }`}
                            >
                                {label}
                            </span>
                        ) : null}
                        {isSelected
                            ? HANDLES.map((handle) => (
                                <span
                                    key={handle.mode}
                                    className={`absolute size-3 rounded-sm border-2 bg-white ${
                                        box.exclude ? 'border-zinc-900' : 'border-red-500'
                                    } ${handle.className}`}
                                    onPointerDown={(event) => startDrag(event, index, handle.mode)}
                                />
                            ))
                            : null}
                    </div>
                );
            })}
        </div>
    );
}

/** A percentage field that only re-formats once the admin leaves it, so typing isn't fought. */
function PercentInput({ label, value, onCommit }) {
    const [text, setText] = useState(() => formatPercent(value));
    const [isEditing, setIsEditing] = useState(false);

    useEffect(() => {
        if (!isEditing) setText(formatPercent(value));
    }, [value, isEditing]);

    return (
        <label className="space-y-1">
            <span className="text-xs capitalize text-muted-foreground">{label} (%)</span>
            <Input
                type="number"
                step="0.1"
                min="0"
                max="100"
                value={text}
                onFocus={() => setIsEditing(true)}
                onBlur={() => setIsEditing(false)}
                onChange={(event) => {
                    setText(event.target.value);
                    const number = Number(event.target.value);
                    if (event.target.value !== '' && Number.isFinite(number)) onCommit(number / 100);
                }}
            />
        </label>
    );
}

/** The box's turn in degrees (clockwise), committed as typed, between -90 and 90. */
function AngleInput({ value, onCommit }) {
    const [text, setText] = useState(() => String(value || 0));
    const [isEditing, setIsEditing] = useState(false);

    useEffect(() => {
        if (!isEditing) setText(String(Math.round((value || 0) * 10) / 10));
    }, [value, isEditing]);

    return (
        <label className="space-y-1">
            <span className="text-xs text-muted-foreground">Angle (°)</span>
            <Input
                type="number"
                step="0.5"
                min="-90"
                max="90"
                value={text}
                onFocus={() => setIsEditing(true)}
                onBlur={() => setIsEditing(false)}
                onChange={(event) => {
                    setText(event.target.value);
                    const number = Number(event.target.value);
                    if (event.target.value !== '' && Number.isFinite(number)) onCommit(clamp(number, -90, 90));
                }}
            />
        </label>
    );
}

function PrintAreaModal({ initialAreas, imageUrls, onSave, onClose }) {
    const [draft, setDraft] = useState(() => Object.fromEntries(VIEWS.map(({ key }) => {
        const boxes = (initialAreas[key] || []).map((box) => ({ ...box }));
        // A side with only no-print zones prints on the default box, so show that box too.
        return [key, boxes.some((box) => !box.exclude) ? boxes : [...defaultAreas(key), ...boxes]];
    })));
    const [selected, setSelected] = useState({ front: 0, back: 0 });
    const [activeView, setActiveView] = useState('front');

    const boxes = draft[activeView];
    const selectedIndex = Math.min(selected[activeView], boxes.length - 1);
    const box = boxes[selectedIndex];
    const printableCount = boxes.filter((item) => !item.exclude).length;
    // New areas and zones are placed relative to the selected print area (or the first one).
    const baseArea = box.exclude ? boxes.find((item) => !item.exclude) : box;
    const canRemove = box.exclude || printableCount > 1;
    const otherView = VIEWS.find((view) => view.key !== activeView);

    const select = (index) => setSelected((previous) => ({ ...previous, [activeView]: index }));
    const setBoxes = (next, nextSelected = selectedIndex) => {
        setDraft((previous) => ({ ...previous, [activeView]: next }));
        select(nextSelected);
    };
    const updateBox = (index, next) => setDraft((previous) => ({
        ...previous,
        [activeView]: previous[activeView].map((item, itemIndex) => (itemIndex === index ? next : item)),
    }));

    const save = () => {
        // A side left on the default box isn't stored, so it keeps following the default.
        const result = {};
        VIEWS.forEach(({ key }) => {
            if (!isDefault(key, draft[key])) {
                result[key] = draft[key].map((item) => ({
                    ...Object.fromEntries(FIELDS.map((field) => [field, round(item[field])])),
                    ...(Math.abs(item.angle || 0) >= 0.05 ? { angle: Math.round(item.angle * 100) / 100 } : {}),
                    ...(item.exclude ? { exclude: true } : {}),
                }));
            }
        });
        onSave(result);
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-3xl rounded-lg border bg-background shadow-lg">
                <div className="flex items-center justify-between border-b px-4 py-3">
                    <h3 className="text-base font-semibold">Personalizer Print Area</h3>
                    <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                        Close
                    </Button>
                </div>

                <div className="max-h-[75vh] space-y-4 overflow-y-auto p-4">
                    <p className="text-xs text-muted-foreground">
                        Red boxes are where customers can place designs. Click a box to select it, drag it to move it,
                        and drag its handles to resize it. Add a second area for separate panels, e.g. either side of a
                        zip, and a no-print zone for a part inside an area that can&apos;t be printed, e.g. a polo&apos;s
                        button placket. Give an area an angle to turn it, e.g. along a shorts leg (an area added
                        beside a turned one is turned the other way). The image is framed exactly as in the
                        personalizer. How big each design can be is set by the Personalizer Price list: its largest
                        Maximum Area.
                    </p>

                    <div className="flex flex-wrap items-center justify-between gap-2">
                        <div className="inline-flex rounded-md border p-0.5">
                            {VIEWS.map((view) => (
                                <button
                                    key={view.key}
                                    type="button"
                                    onClick={() => setActiveView(view.key)}
                                    className={`rounded px-3 py-1 text-sm transition ${
                                        activeView === view.key ? 'bg-primary text-primary-foreground' : 'hover:bg-muted'
                                    }`}
                                >
                                    {view.label}
                                    {isDefault(view.key, draft[view.key]) ? '' : ' · Custom'}
                                </button>
                            ))}
                        </div>
                        <div className="flex flex-wrap gap-2">
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={boxes.length >= MAX_AREAS}
                                onClick={() => setBoxes([...boxes, nextBox(baseArea)], boxes.length)}
                            >
                                Add area
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={boxes.length >= MAX_AREAS}
                                onClick={() => setBoxes([...boxes, newZone(baseArea)], boxes.length)}
                            >
                                Add no-print zone
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                disabled={!canRemove}
                                onClick={() => setBoxes(boxes.filter((_, index) => index !== selectedIndex), Math.max(0, selectedIndex - 1))}
                            >
                                {box.exclude
                                    ? 'Remove no-print zone'
                                    : `Remove area${printableCount > 1 ? ` ${areaNumber(boxes, selectedIndex)}` : ''}`}
                            </Button>
                            <Button
                                type="button"
                                variant="outline"
                                size="sm"
                                onClick={() => setDraft((previous) => ({
                                    ...previous,
                                    [otherView.key]: boxes.map((item) => ({ ...item })),
                                }))}
                            >
                                Copy to {otherView.label}
                            </Button>
                            <Button type="button" variant="outline" size="sm" onClick={() => setBoxes(defaultAreas(activeView), 0)}>
                                Reset to default
                            </Button>
                        </div>
                    </div>

                    <PrintAreaStage
                        imageUrl={imageUrls[activeView]}
                        boxes={boxes}
                        selectedIndex={selectedIndex}
                        onSelect={select}
                        onChange={updateBox}
                    />

                    <div className="space-y-2">
                        {boxes.length > 1 ? (
                            <p className="text-xs font-medium">
                                {box.exclude ? 'No-print zone' : `Area ${areaNumber(boxes, selectedIndex)}`}
                            </p>
                        ) : null}
                        <div className="grid grid-cols-2 gap-3 sm:grid-cols-5">
                            {FIELDS.map((field) => (
                                <PercentInput
                                    key={`${activeView}-${selectedIndex}-${field}`}
                                    label={field}
                                    value={box[field]}
                                    onCommit={(value) => updateBox(selectedIndex, setBoxField(box, field, value))}
                                />
                            ))}
                            {box.exclude ? null : (
                                <AngleInput
                                    key={`${activeView}-${selectedIndex}-angle`}
                                    value={box.angle || 0}
                                    onCommit={(value) => {
                                        const { angle, ...rest } = box;
                                        updateBox(selectedIndex, Math.abs(value) >= 0.05 ? { ...rest, angle: value } : rest);
                                    }}
                                />
                            )}
                        </div>
                    </div>
                </div>

                <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="button" onClick={save}>
                        Save
                    </Button>
                </div>
            </div>
        </div>
    );
}

/**
 * Per-product print areas for the personalizer (`personalizer_design_areas`): `{ front, back }`, each a
 * list of `{ left, top, width, height }` boxes as fractions of the personalizer canvas, optionally
 * turned by `angle` (degrees, clockwise) about their centre. A missing side uses the default box.
 * Previews use the first color's chosen personalizer images, else the gallery.
 */
export default function PersonalizerPrintArea({
    areas = {},
    onChange,
    images = [],
    personalizerImageMap = {},
    disabled = false,
}) {
    const [isOpen, setIsOpen] = useState(false);
    const normalizedAreas = normalizeDesignAreas(areas);

    const urlByValue = new Map(images.map((image) => [image.value, image.url]));
    const imageUrls = Object.fromEntries(VIEWS.map((view) => {
        const picked = Object.values(personalizerImageMap || {})
            .map((slots) => urlByValue.get(slots?.[view.key]))
            .find(Boolean);
        return [view.key, picked || images[view.fallbackImageIndex]?.url || images[0]?.url || ''];
    }));

    const describe = (view) => {
        const boxes = normalizedAreas[view] || [];
        if (!boxes.length) return 'Default';

        const zones = boxes.filter((box) => box.exclude).length;
        const areas = boxes.length - zones;
        const details = [
            areas > 1 ? `${areas} areas` : '',
            zones ? `${zones} no-print zone${zones === 1 ? '' : 's'}` : '',
        ].filter(Boolean);
        return details.length ? `Custom (${details.join(', ')})` : 'Custom';
    };

    return (
        <div className="space-y-2 rounded-md border bg-muted/20 p-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="space-y-0.5">
                    <p className="text-sm font-medium">Personalizer Print Area</p>
                    <p className="text-xs text-muted-foreground">
                        Where customers can design on this product. Front: {describe('front')} · Back: {describe('back')}
                    </p>
                </div>
                <Button type="button" variant="outline" size="sm" onClick={() => setIsOpen(true)} disabled={disabled}>
                    Edit Print Area
                </Button>
            </div>

            {isOpen && (
                <PrintAreaModal
                    initialAreas={normalizedAreas}
                    imageUrls={imageUrls}
                    onSave={(next) => {
                        onChange?.(next);
                        setIsOpen(false);
                    }}
                    onClose={() => setIsOpen(false)}
                />
            )}
        </div>
    );
}

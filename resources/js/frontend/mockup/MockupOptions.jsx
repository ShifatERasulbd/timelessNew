import { useId, useRef, useState } from 'react';
import { Check, ImageUp, Info, LoaderCircle, Minus, Plus, X } from 'lucide-react';

import { cn } from '@/lib/utils';

import { ACCENT } from './EditPreviewToggle';

// Uploaded backgrounds are only used in this browser; this keeps very large files from stalling it.
export const MAX_BACKGROUND_BYTES = 25 * 1024 * 1024;

export const BACKGROUND_PRESETS = [
    { key: 'white', label: 'White', value: '#ffffff' },
    { key: 'light-grey', label: 'Light grey', value: '#ececec' },
    { key: 'cream', label: 'Cream', value: '#f3ede2' },
    { key: 'sand', label: 'Sand', value: '#e2d3bd' },
    { key: 'sage', label: 'Sage', value: '#cdd7c5' },
    { key: 'sky', label: 'Sky', value: '#d3e0ec' },
    { key: 'blush', label: 'Blush', value: '#f0d8d4' },
    { key: 'charcoal', label: 'Charcoal', value: '#3a3a3c' },
];

function Section({ title, aside, children }) {
    return (
        <section className="border-t border-zinc-200 pt-5 first:border-t-0 first:pt-0">
            <div className="mb-3 flex items-baseline justify-between gap-3">
                <h2 className="text-base font-semibold text-zinc-950">{title}</h2>
                {aside}
            </div>
            {children}
        </section>
    );
}

function Thumbnail({ scene, selected, onSelect }) {
    return (
        <button
            type="button"
            onClick={() => onSelect(scene.id)}
            aria-pressed={selected}
            className="group flex min-w-0 flex-col gap-1.5 text-left"
        >
            <span
                className={cn(
                    'relative block aspect-square w-full overflow-hidden rounded-[5px] border bg-[#f4f2ee] transition-colors',
                    selected ? 'border-[#2b2a22] ring-1 ring-[#2b2a22]' : 'border-zinc-200 group-hover:border-zinc-400',
                )}
            >
                {scene.url ? (
                    <img
                        src={scene.url}
                        alt=""
                        draggable={false}
                        className="h-full w-full object-cover"
                    />
                ) : (
                    <span className="absolute inset-0 animate-pulse bg-zinc-100" />
                )}
                {scene.pending && scene.url ? (
                    <span className="absolute right-1 top-1 inline-flex rounded-full bg-white/90 p-0.5 text-zinc-500">
                        <LoaderCircle className="size-3 animate-spin" />
                    </span>
                ) : null}
            </span>
            <span className={cn('text-[13px] leading-snug', selected ? 'font-medium text-zinc-950' : 'text-zinc-700 group-hover:text-zinc-950')}>
                {scene.label}
            </span>
        </button>
    );
}

/**
 * A two-sided switch between the colour modes: Realistic (CMYK) on the left, Bright/colorful (RGB)
 * on the right. Neither side is "off", so the track keeps its colour and the active side's label is
 * the dark one. Clicking a label picks that side.
 */
function ModeSwitch({ mode, onChange, disabled }) {
    const isRgb = mode === 'rgb';
    const side = (value, children) => (
        <span
            aria-hidden="true"
            onClick={disabled ? undefined : () => onChange(value)}
            className={cn(
                // Too narrow for one line (phones): each label breaks after its name, hugging the switch.
                'min-w-0 select-none transition-colors max-[420px]:w-min',
                mode === value ? 'text-zinc-950' : 'text-zinc-400',
                disabled ? 'cursor-not-allowed' : cn('cursor-pointer', mode !== value && 'hover:text-zinc-700'),
            )}
        >
            {children}
        </span>
    );

    return (
        <div className={cn('flex items-center gap-3 text-[15px]', disabled && 'opacity-50')}>
            {side('cmyk', (
                <>
                    Realistic <span className="underline decoration-dotted underline-offset-4">(CMYK)</span>
                </>
            ))}
            <button
                type="button"
                role="switch"
                aria-checked={isRgb}
                aria-label="Bright/colorful (RGB) instead of Realistic (CMYK)"
                disabled={disabled}
                onClick={() => onChange(isRgb ? 'cmyk' : 'rgb')}
                className="relative inline-flex h-6 w-11 shrink-0 items-center rounded-full transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-zinc-900 focus-visible:ring-offset-2 disabled:cursor-not-allowed"
                style={{ backgroundColor: ACCENT }}
            >
                <span
                    className={cn(
                        'inline-block size-5 rounded-full bg-white shadow transition-transform',
                        isRgb ? 'translate-x-[22px]' : 'translate-x-0.5',
                    )}
                />
            </button>
            {side('rgb', (
                <>
                    Bright/colorful <span className="underline decoration-dotted underline-offset-4">(RGB)</span>
                </>
            ))}
        </div>
    );
}

/**
 * The preview page's options: which mockup to show, the colour mode, the garment colour and the
 * mockup background.
 */
export default function MockupOptions({
    scenes,
    selectedId,
    onSelect,
    showMore,
    onToggleMore,
    hasMore,
    dressing,
    mode,
    onModeChange,
    modeAvailable,
    colors,
    colorId,
    savedColorId,
    onColorChange,
    onEditInColor,
    background,
    onBackgroundChange,
    uploads,
    onUpload,
    onRemoveUpload,
}) {
    const [showModeHelp, setShowModeHelp] = useState(false);
    const fileInputRef = useRef(null);
    const helpId = useId();
    const visible = scenes.filter((scene) => showMore || !scene.more);
    const selectedColor = colors.find((color) => color.id === colorId);
    const savedColor = colors.find((color) => color.id === savedColorId);

    return (
        <div className="space-y-6">
            <Section title="Mockup view">
                <div role="group" aria-label="Mockup views" className="grid grid-cols-4 gap-x-3 gap-y-4">
                    {visible.map((scene) => (
                        <Thumbnail key={scene.id} scene={scene} selected={scene.id === selectedId} onSelect={onSelect} />
                    ))}
                    {showMore && dressing ? (
                        <span className="flex min-w-0 flex-col gap-1.5 text-[13px] leading-snug text-zinc-400">
                            <span className="flex aspect-square w-full items-center justify-center rounded-[5px] border border-dashed border-zinc-300">
                                <LoaderCircle className="size-4 animate-spin" />
                            </span>
                            On model…
                        </span>
                    ) : null}
                </div>
                {hasMore ? (
                    <button
                        type="button"
                        onClick={onToggleMore}
                        aria-expanded={showMore}
                        className="mt-4 inline-flex items-center gap-2 rounded px-1 text-[15px] font-semibold text-zinc-900 hover:text-zinc-600"
                    >
                        {showMore ? <Minus className="size-4" /> : <Plus className="size-4" />}
                        {showMore ? 'Show less' : 'Show more'}
                    </button>
                ) : null}
            </Section>

            <Section
                title="Mockup color mode"
                aside={(
                    <button
                        type="button"
                        onClick={() => setShowModeHelp((current) => !current)}
                        aria-expanded={showModeHelp}
                        aria-controls={helpId}
                        className="mr-auto ml-1 inline-flex items-center gap-1 text-sm font-semibold text-zinc-900 underline underline-offset-4 hover:text-zinc-600"
                    >
                        Learn more
                        <Info className="size-3.5" />
                    </button>
                )}
            >
                {showModeHelp ? (
                    <p id={helpId} className="mb-3 rounded-md bg-zinc-50 p-3 text-[13px] leading-relaxed text-zinc-600 ring-1 ring-zinc-200">
                        <strong className="font-semibold text-zinc-800">Realistic (CMYK)</strong> shows your colors as printing
                        inks reproduce them on fabric: very bright screen colors (neon greens, electric blues, hot pinks)
                        print a little softer. <strong className="font-semibold text-zinc-800">Bright/colorful (RGB)</strong> shows
                        them exactly as on your screen.
                    </p>
                ) : null}
                <ModeSwitch mode={mode} onChange={onModeChange} disabled={!modeAvailable} />
                {!modeAvailable ? (
                    <p className="mt-2 text-xs text-zinc-500">Save your design again in the editor to compare color modes.</p>
                ) : null}
            </Section>

            {colors.length ? (
                <Section
                    title="Colors"
                    aside={selectedColor ? <span className="text-sm text-zinc-500">{selectedColor.label}</span> : null}
                >
                    <div role="radiogroup" aria-label="Garment color" className="flex flex-wrap gap-2.5">
                        {colors.map((color) => {
                            const selected = color.id === colorId;
                            return (
                                <button
                                    key={color.id}
                                    type="button"
                                    role="radio"
                                    aria-checked={selected}
                                    aria-label={color.label}
                                    title={color.label}
                                    disabled={color.disabled}
                                    onClick={() => onColorChange(color.id)}
                                    className={cn(
                                        'relative size-9 rounded-full transition disabled:cursor-not-allowed disabled:opacity-40',
                                        selected ? 'ring-2 ring-[#5c5940] ring-offset-2' : 'hover:ring-2 hover:ring-zinc-300 hover:ring-offset-2',
                                    )}
                                >
                                    <span
                                        className="absolute inset-0 rounded-full border border-black/15 shadow-inner"
                                        style={{ backgroundColor: color.value }}
                                    />
                                </button>
                            );
                        })}
                    </div>
                    {savedColor && colorId !== savedColorId ? (
                        <div className="mt-3 rounded-md bg-amber-50 p-3 text-[13px] leading-relaxed text-amber-900 ring-1 ring-amber-200">
                            You&apos;re previewing <strong>{selectedColor?.label}</strong>. Your saved design is
                            {' '}<strong>{savedColor.label}</strong>.
                            {' '}
                            <button type="button" onClick={() => onEditInColor(colorId)} className="font-semibold underline underline-offset-2">
                                Edit in {selectedColor?.label}
                            </button>
                        </div>
                    ) : null}
                </Section>
            ) : null}

        </div>
    );
}

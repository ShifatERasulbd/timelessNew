import { useState } from 'react';
import { Button } from '@/components/ui/button';

const SLOTS = [
    { key: 'front', label: 'Front' },
    { key: 'back', label: 'Back' },
];

/**
 * Pick the personalizer's Front and Back base images for one color from the product gallery.
 * `images` items are `{ id, value, url, name }`; `initialSlots` / `onSave` use `{ front, back }` values.
 */
export default function PersonalizerImagesModal({ colorLabel = '', images = [], initialSlots = {}, onSave, onClose }) {
    const [slots, setSlots] = useState(() => {
        const available = new Set(images.map((image) => image.value));
        return {
            front: available.has(initialSlots?.front) ? initialSlots.front : '',
            back: available.has(initialSlots?.back) ? initialSlots.back : '',
        };
    });
    const [activeSlot, setActiveSlot] = useState(() => (slots.front && !slots.back ? 'back' : 'front'));

    const imageByValue = new Map(images.map((image) => [image.value, image]));

    const assignImage = (value) => {
        setSlots((previous) => ({
            ...previous,
            [activeSlot]: previous[activeSlot] === value ? '' : value,
        }));
        // After choosing the front, move straight on to the back.
        if (activeSlot === 'front' && slots.front !== value && !slots.back) {
            setActiveSlot('back');
        }
    };

    const clearSlot = (key) => {
        setSlots((previous) => ({ ...previous, [key]: '' }));
        setActiveSlot(key);
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-4xl rounded-lg border bg-background shadow-lg">
                <div className="flex items-center justify-between border-b px-4 py-3">
                    <h3 className="text-base font-semibold">Personalizer Images for {colorLabel}</h3>
                    <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                        Close
                    </Button>
                </div>

                <div className="max-h-[70vh] space-y-6 overflow-y-auto p-4">
                    {images.length > 0 ? (
                        <>
                            <div className="space-y-2">
                                <p className="text-xs text-muted-foreground">
                                    Choose which slot to fill, then click a gallery image below. These are the base images
                                    customers design on in the personalizer for this color.
                                </p>
                                <div className="grid grid-cols-2 gap-3">
                                    {SLOTS.map((slot) => {
                                        const image = imageByValue.get(slots[slot.key]);
                                        const isActive = activeSlot === slot.key;

                                        return (
                                            <div
                                                key={slot.key}
                                                role="button"
                                                tabIndex={0}
                                                onClick={() => setActiveSlot(slot.key)}
                                                onKeyDown={(event) => {
                                                    if (event.key === 'Enter' || event.key === ' ') {
                                                        event.preventDefault();
                                                        setActiveSlot(slot.key);
                                                    }
                                                }}
                                                className={`cursor-pointer overflow-hidden rounded-md border transition ${
                                                    isActive ? 'border-primary ring-2 ring-primary/30' : 'border-input hover:border-primary/60'
                                                }`}
                                            >
                                                <div className="flex items-center justify-between gap-2 border-b px-3 py-2">
                                                    <p className="text-sm font-medium">
                                                        {slot.label} Image
                                                        {isActive ? <span className="ml-2 text-[11px] font-normal text-primary">Selecting</span> : null}
                                                    </p>
                                                    {image ? (
                                                        <button
                                                            type="button"
                                                            onClick={(event) => {
                                                                event.stopPropagation();
                                                                clearSlot(slot.key);
                                                            }}
                                                            className="text-xs text-muted-foreground hover:text-destructive"
                                                        >
                                                            Clear
                                                        </button>
                                                    ) : null}
                                                </div>
                                                {image ? (
                                                    <img src={image.url} alt={image.name} className="h-40 w-full bg-muted/30 object-contain" />
                                                ) : (
                                                    <div className="flex h-40 items-center justify-center bg-muted/20 text-xs text-muted-foreground">
                                                        Not set
                                                    </div>
                                                )}
                                            </div>
                                        );
                                    })}
                                </div>
                            </div>

                            <div className="space-y-2">
                                <p className="text-sm font-medium">
                                    Gallery Images · click to set as {activeSlot === 'front' ? 'Front' : 'Back'}
                                </p>
                                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                                    {images.map((image) => {
                                        const usedAs = SLOTS.filter((slot) => slots[slot.key] === image.value).map((slot) => slot.label);
                                        const isActiveChoice = slots[activeSlot] === image.value;

                                        return (
                                            <button
                                                key={image.id}
                                                type="button"
                                                onClick={() => assignImage(image.value)}
                                                className={`relative overflow-hidden rounded-md border text-left transition ${
                                                    isActiveChoice
                                                        ? 'border-primary ring-2 ring-primary/30'
                                                        : usedAs.length
                                                            ? 'border-primary/50'
                                                            : 'border-input hover:border-primary/60'
                                                }`}
                                            >
                                                <img src={image.url} alt={image.name} className="h-32 w-full bg-muted/30 object-contain" />
                                                {usedAs.length ? (
                                                    <span className="absolute left-2 top-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                                                        {usedAs.join(' + ')}
                                                    </span>
                                                ) : null}
                                                <div className="space-y-1 p-2">
                                                    <p className="truncate text-xs font-medium" title={image.name}>
                                                        {image.name}
                                                    </p>
                                                    <p className="text-[11px] text-muted-foreground">
                                                        {isActiveChoice ? 'Click to unset' : `Click to set as ${activeSlot}`}
                                                    </p>
                                                </div>
                                            </button>
                                        );
                                    })}
                                </div>
                            </div>
                        </>
                    ) : (
                        <div className="rounded border border-dashed p-6 text-center text-sm text-muted-foreground">
                            Upload gallery images first to choose the personalizer images for this color.
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="button" onClick={() => onSave?.(slots)}>
                        Save
                    </Button>
                </div>
            </div>
        </div>
    );
}

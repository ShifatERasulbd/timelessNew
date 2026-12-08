import { useState } from 'react';
import { Button } from '@/components/ui/button';

// Order matters: the storefront gallery shows these in order, and when a color has no dedicated
// personalizer images the customizer falls back to the 1st image as front and the 2nd as back.

/**
 * Pick any number of gallery images for one color variant, in display order.
 * `images` items are `{ id, value, url, name }`; `initialValues` / `onSave` use their `value`s.
 */
export default function ColorImagesModal({ colorLabel = '', images = [], initialValues = [], onSave, onClose }) {
    const [draftValues, setDraftValues] = useState(() => {
        const available = new Set(images.map((image) => image.value));
        return (Array.isArray(initialValues) ? initialValues : []).filter(
            (value, index, all) => available.has(value) && all.indexOf(value) === index,
        );
    });
    const [draggingIndex, setDraggingIndex] = useState(-1);

    const imageByValue = new Map(images.map((image) => [image.value, image]));

    const toggleImage = (value) => {
        setDraftValues((previous) =>
            previous.includes(value) ? previous.filter((item) => item !== value) : [...previous, value],
        );
    };

    const removeImage = (value) => {
        setDraftValues((previous) => previous.filter((item) => item !== value));
    };

    const moveImage = (fromIndex, toIndex) => {
        setDraftValues((previous) => {
            if (fromIndex < 0 || toIndex < 0 || fromIndex === toIndex || fromIndex >= previous.length || toIndex >= previous.length) {
                return previous;
            }

            const next = [...previous];
            const [moved] = next.splice(fromIndex, 1);
            next.splice(toIndex, 0, moved);
            return next;
        });
    };

    const handleDrop = (event, toIndex) => {
        event.preventDefault();
        const raw = event.dataTransfer.getData('text/plain');
        const fromIndex = raw !== '' && Number.isInteger(Number(raw)) ? Number(raw) : draggingIndex;
        moveImage(fromIndex, toIndex);
        setDraggingIndex(-1);
    };

    return (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
            <div className="w-full max-w-4xl rounded-lg border bg-background shadow-lg">
                <div className="flex items-center justify-between border-b px-4 py-3">
                    <h3 className="text-base font-semibold">Attach Images to {colorLabel}</h3>
                    <Button type="button" variant="ghost" size="sm" onClick={onClose}>
                        Close
                    </Button>
                </div>

                <div className="max-h-[70vh] space-y-6 overflow-y-auto p-4">
                    {images.length > 0 ? (
                        <>
                            <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-medium">Selected ({draftValues.length})</p>
                                    {draftValues.length > 0 ? (
                                        <Button type="button" variant="ghost" size="sm" onClick={() => setDraftValues([])}>
                                            Clear
                                        </Button>
                                    ) : null}
                                </div>
                                <p className="text-xs text-muted-foreground">
                                    Drag to reorder. All selected images show in this color&apos;s product gallery. If no
                                    Personalizer Front/Back is set, the 1st and 2nd images are used in the personalizer.
                                </p>

                                {draftValues.length > 0 ? (
                                    <div className="grid grid-cols-3 gap-2 rounded-md border bg-muted/20 p-2 sm:grid-cols-4 lg:grid-cols-6">
                                        {draftValues.map((value, index) => {
                                            const image = imageByValue.get(value);

                                            return (
                                                <div
                                                    key={value}
                                                    draggable
                                                    onDragStart={(event) => {
                                                        event.dataTransfer.effectAllowed = 'move';
                                                        event.dataTransfer.setData('text/plain', String(index));
                                                        setDraggingIndex(index);
                                                    }}
                                                    onDragOver={(event) => {
                                                        event.preventDefault();
                                                        event.dataTransfer.dropEffect = 'move';
                                                    }}
                                                    onDrop={(event) => handleDrop(event, index)}
                                                    onDragEnd={() => setDraggingIndex(-1)}
                                                    className={`relative cursor-grab overflow-hidden rounded-md border bg-background active:cursor-grabbing ${
                                                        draggingIndex === index ? 'opacity-50' : ''
                                                    }`}
                                                    title="Drag to reorder"
                                                >
                                                    <img
                                                        src={image?.url}
                                                        alt={image?.name || ''}
                                                        className="h-20 w-full bg-muted/30 object-contain"
                                                        draggable={false}
                                                    />
                                                    <span className="absolute left-1 top-1 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                                                        {index + 1}
                                                    </span>
                                                    <button
                                                        type="button"
                                                        onClick={() => removeImage(value)}
                                                        className="absolute right-1 top-1 flex h-5 w-5 items-center justify-center rounded-full bg-background/90 text-xs leading-none shadow hover:bg-destructive hover:text-white"
                                                        aria-label={`Remove ${image?.name || 'image'}`}
                                                    >
                                                        ×
                                                    </button>
                                                </div>
                                            );
                                        })}
                                    </div>
                                ) : (
                                    <div className="flex h-20 items-center justify-center rounded-md border border-dashed text-xs text-muted-foreground">
                                        No images selected yet. Click images below to add them.
                                    </div>
                                )}
                            </div>

                            <div className="space-y-2">
                                <div className="flex items-center justify-between gap-2">
                                    <p className="text-sm font-medium">Gallery Images</p>
                                    {draftValues.length < images.length ? (
                                        <Button
                                            type="button"
                                            variant="ghost"
                                            size="sm"
                                            onClick={() =>
                                                setDraftValues((previous) => [
                                                    ...previous,
                                                    ...images.map((image) => image.value).filter((value) => !previous.includes(value)),
                                                ])
                                            }
                                        >
                                            Select All
                                        </Button>
                                    ) : null}
                                </div>
                                <div className="grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-4">
                                    {images.map((image) => {
                                        const order = draftValues.indexOf(image.value);
                                        const isSelected = order !== -1;

                                        return (
                                            <button
                                                key={image.id}
                                                type="button"
                                                onClick={() => toggleImage(image.value)}
                                                className={`relative overflow-hidden rounded-md border text-left transition ${
                                                    isSelected
                                                        ? 'border-primary ring-2 ring-primary/30'
                                                        : 'border-input hover:border-primary/60'
                                                }`}
                                            >
                                                <img
                                                    src={image.url}
                                                    alt={image.name}
                                                    className="h-32 w-full bg-muted/30 object-contain"
                                                />
                                                {isSelected ? (
                                                    <span className="absolute left-2 top-2 rounded bg-primary px-1.5 py-0.5 text-[10px] font-semibold text-primary-foreground">
                                                        {order + 1}
                                                    </span>
                                                ) : null}
                                                <div className="space-y-1 p-2">
                                                    <p className="truncate text-xs font-medium" title={image.name}>
                                                        {image.name}
                                                    </p>
                                                    <p className="text-[11px] text-muted-foreground">
                                                        {isSelected ? 'Selected · click to remove' : 'Click to select'}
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
                            Upload gallery images first to attach them to this color variant.
                        </div>
                    )}
                </div>

                <div className="flex items-center justify-end gap-2 border-t px-4 py-3">
                    <Button type="button" variant="outline" onClick={onClose}>
                        Cancel
                    </Button>
                    <Button type="button" onClick={() => onSave?.(draftValues)}>
                        Save Selection ({draftValues.length})
                    </Button>
                </div>
            </div>
        </div>
    );
}

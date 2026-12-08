import { cn } from '@/lib/utils';

// The active colour of the personalizer's Edit / Preview switch and the preview's selections.
export const ACCENT = '#5c5940';

/**
 * The Edit / Preview switch: in the editor's header (Edit active) and at the top of the mockup
 * preview's options (Preview active).
 *
 * @param {{active: 'edit'|'preview', onEdit?: () => void, onPreview?: () => void, busy?: boolean, className?: string}} props
 *     `busy` shows the preview being prepared (the design is saved first).
 */
export default function EditPreviewToggle({ active, onEdit, onPreview, busy = false, className }) {
    const buttonClass = (isActive) => cn(
        'h-10 flex-1 px-5 text-[15px] font-semibold transition-colors disabled:cursor-wait disabled:opacity-70',
        isActive ? 'text-white' : 'bg-white text-zinc-900 hover:bg-zinc-50',
    );

    return (
        <div
            role="group"
            aria-label="Editor mode"
            className={cn('inline-flex w-[268px] max-w-full overflow-hidden rounded-md border border-zinc-300 bg-white', className)}
        >
            <button
                type="button"
                aria-pressed={active === 'edit'}
                onClick={active === 'edit' ? undefined : onEdit}
                disabled={busy}
                className={buttonClass(active === 'edit')}
                style={active === 'edit' ? { backgroundColor: ACCENT } : undefined}
            >
                Edit
            </button>
            <button
                type="button"
                aria-pressed={active === 'preview'}
                onClick={active === 'preview' ? undefined : onPreview}
                disabled={busy}
                className={buttonClass(active === 'preview')}
                style={active === 'preview' ? { backgroundColor: ACCENT } : undefined}
            >
                {busy ? 'Preparing…' : 'Preview'}
            </button>
        </div>
    );
}

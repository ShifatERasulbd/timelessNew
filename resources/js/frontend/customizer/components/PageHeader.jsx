import { Share2 } from 'lucide-react';

import { Button } from '@/components/ui/button';

import EditPreviewToggle from '../../mockup/EditPreviewToggle';

export default function PageHeader({ isSaving, onSaveDesign, onShare, onPreview, productName }) {
    return (
        <header className="mb-4 flex flex-wrap items-center justify-between gap-3 rounded-3xl border border-zinc-200/80 bg-white/90 px-4 py-3 shadow-sm backdrop-blur">
            <p className="text-sm font-medium text-zinc-700">Design your {productName || 'product'}</p>

            {onPreview ? <EditPreviewToggle active="edit" onPreview={onPreview} busy={isSaving} /> : null}

            <div className="flex items-center gap-2">
                <Button type="button" variant="outline" onClick={onSaveDesign} disabled={isSaving}>
                    {isSaving ? 'Saving...' : 'Save design'}
                </Button>
                <Button type="button" variant="outline" onClick={onShare}>
                    <Share2 className="size-4" />
                    Share
                </Button>
            </div>
        </header>
    );
}

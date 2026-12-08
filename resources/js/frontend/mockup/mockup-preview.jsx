import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { Download, Images } from 'lucide-react';
import { toast } from 'sonner';

import { Button } from '@/components/ui/button';

import { startCheckoutNow } from '../../utils/cart';
import { readPendingOrder } from '../customizer/pendingOrder';
import { loadImage } from './mockupPrint';
import EditPreviewToggle from './EditPreviewToggle';
import MockupOptions, { MAX_BACKGROUND_BYTES } from './MockupOptions';
import MockupStage from './MockupStage';
import useMockupStudio from './useMockupStudio';

const MAX_UPLOADS = 4;

const titleCase = (value) => String(value || '').replace(/[-_]+/g, ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());

export default function MockupPreviewPage() {
    const navigate = useNavigate();
    const location = useLocation();
    const [orderDetails, setOrderDetails] = useState(() => location.state?.orderDetails || readPendingOrder());

    useEffect(() => {
        if (!orderDetails) setOrderDetails(readPendingOrder());
    }, [orderDetails]);

    // Garment colours that have their own photos (each mockup is printed onto them).
    const colors = useMemo(() => (Array.isArray(orderDetails?.colorOptions) ? orderDetails.colorOptions : [])
        .filter((color) => color?.id && color.views?.length)
        .map((color) => ({ ...color, label: color.label || titleCase(color.id), value: color.value || '#cccccc' })), [orderDetails]);
    const savedColorId = orderDetails?.productColor || '';

    const [colorId, setColorId] = useState(() => savedColorId);
    const [mode, setMode] = useState('cmyk');
    const [background, setBackground] = useState(null);
    const [uploads, setUploads] = useState([]);
    const [showMore, setShowMore] = useState(false);
    const [selectedId, setSelectedId] = useState('front');

    const color = colors.find((item) => item.id === colorId) || colors.find((item) => item.id === savedColorId) || colors[0] || null;
    const { status, scenes, layered, updating, dressing } = useMockupStudio({
        orderDetails,
        color,
        mode,
        background,
        selectedId,
    });

    // Uploaded backgrounds live only in this tab.
    const uploadsRef = useRef(uploads);
    uploadsRef.current = uploads;
    useEffect(() => () => uploadsRef.current.forEach((upload) => URL.revokeObjectURL(upload.url)), []);

    // On wide screens the preview fills the window below the store header, with the product bar
    // at the bottom (like an editor); on small screens it's a normal page.
    const shellRef = useRef(null);
    const [shellHeight, setShellHeight] = useState(null);
    useLayoutEffect(() => {
        const measure = () => {
            const shell = shellRef.current;
            if (!shell) return;
            const top = shell.getBoundingClientRect().top + window.scrollY;
            setShellHeight(Math.round(window.innerHeight - top));
        };
        measure();
        window.addEventListener('resize', measure);
        return () => window.removeEventListener('resize', measure);
    }, [Boolean(orderDetails)]); // eslint-disable-line react-hooks/exhaustive-deps

    const navigable = scenes.filter((scene) => showMore || !scene.more || scene.id === selectedId);
    const current = navigable.find((scene) => scene.id === selectedId) || navigable[0] || null;
    const hasMore = scenes.some((scene) => scene.more) || dressing;

    const step = (offset) => {
        if (navigable.length < 2) return;
        const index = Math.max(0, navigable.findIndex((scene) => scene.id === current?.id));
        setSelectedId(navigable[(index + offset + navigable.length) % navigable.length].id);
    };

    const handleUpload = (file) => {
        if (!/^image\/(jpeg|png|webp)$/.test(file.type)) {
            toast.error('Upload a JPG, PNG or WebP image.');
            return;
        }
        if (file.size > MAX_BACKGROUND_BYTES) {
            toast.error('That image is larger than 25 MB.');
            return;
        }
        const url = URL.createObjectURL(file);
        loadImage(url)
            .then((image) => {
                const upload = { key: `upload-${Date.now()}`, type: 'image', image, url, name: file.name };
                setUploads((list) => {
                    const next = [...list, upload];
                    while (next.length > MAX_UPLOADS) URL.revokeObjectURL(next.shift().url);
                    return next;
                });
                setBackground(upload);
            })
            .catch(() => {
                URL.revokeObjectURL(url);
                toast.error('That image couldn’t be opened.');
            });
    };

    const handleRemoveUpload = (key) => {
        const upload = uploads.find((item) => item.key === key);
        if (!upload) return;
        if (background?.key === key) setBackground(null);
        setUploads((list) => list.filter((item) => item.key !== key));
        URL.revokeObjectURL(upload.url);
    };

    // Back to where the design was made: the product page with its personalizer open (full page
    // load). With `colorOverride`, the personalizer opens the design in that garment colour.
    const editDesign = (colorOverride) => {
        const draftKey = orderDetails?.canvasDraftKey;
        if (colorOverride && draftKey) {
            try {
                const draft = JSON.parse(localStorage.getItem(draftKey) || 'null');
                if (draft) localStorage.setItem(draftKey, JSON.stringify({ ...draft, productColor: colorOverride }));
            } catch {
                // The editor then opens in the saved colour.
            }
        }
        const editUrl = orderDetails?.editUrl || '/shop';
        if (editUrl.startsWith('/personalizer/')) navigate(editUrl);
        else window.location.assign(editUrl);
    };

    // Personalized products are bought through the store checkout, with just this design.
    const continueToOrder = () => {
        if (!orderDetails?.cartItem) {
            toast.error('Add a design before ordering it.');
            return;
        }
        startCheckoutNow([orderDetails.cartItem]);
        navigate('/checkout');
    };

    if (!orderDetails) {
        return (
            <div className="mx-auto flex min-h-[70vh] max-w-3xl flex-col items-center justify-center gap-5 p-6 text-center">
                <Images className="size-10 text-zinc-500" />
                <h1 className="text-2xl font-semibold">No design found for preview</h1>
                <p className="text-sm text-zinc-500">Personalize a product and save your design first, then open the mockup preview.</p>
                <Button type="button" onClick={() => navigate('/shop')}>
                    Browse products
                </Button>
            </div>
        );
    }

    const productName = orderDetails.productName || 'Your design';
    const fallbackPreviewUrl = orderDetails.cachedFrontImageUrl || orderDetails.frontImageUrl
        || orderDetails.cachedImageUrl || orderDetails.imageUrl || '';
    const shownColor = colors.find((item) => item.id === color?.id);
    const details = [
        shownColor?.label || (savedColorId ? titleCase(savedColorId) : ''),
        orderDetails.quantity ? `Qty ${orderDetails.quantity}` : '',
        orderDetails.totalPrice || '',
    ].filter(Boolean).join(' · ');
    const downloadName = `${(orderDetails.productSlug || 'mockup').replace(/[^a-z0-9-]+/gi, '-')}-${current?.id || 'view'}.jpg`;

    return (
        <div
            ref={shellRef}
            className="flex flex-col bg-[#f5f4ef] text-zinc-950 lg:h-[var(--preview-height)] lg:min-h-[600px]"
            style={{ '--preview-height': shellHeight ? `${shellHeight}px` : '100dvh' }}
        >
            <h1 className="sr-only">Mockup preview of {productName}</h1>
            <div className="flex min-h-0 flex-1 flex-col gap-4 p-3 sm:p-4 lg:flex-row lg:gap-6 lg:p-5">
                <div className="flex justify-end lg:hidden">
                    <EditPreviewToggle active="preview" onEdit={() => editDesign()} />
                </div>

                <div className="aspect-square min-h-0 overflow-hidden rounded-md border border-zinc-200 bg-white sm:aspect-[4/3] lg:aspect-auto lg:flex-1">
                    <MockupStage
                        scenes={navigable}
                        current={current}
                        status={status}
                        updating={updating}
                        fallbackUrl={fallbackPreviewUrl}
                        onStep={step}
                    />
                </div>

                <aside className="flex w-full min-h-0 flex-col gap-4 lg:w-[400px] lg:shrink-0">
                    <div className="hidden justify-center lg:flex">
                        <EditPreviewToggle active="preview" onEdit={() => editDesign()} />
                    </div>
                    <div className="min-h-0 flex-1 overflow-y-auto rounded-md border border-zinc-200 bg-white p-5">
                        <MockupOptions
                            scenes={scenes}
                            selectedId={current?.id}
                            onSelect={setSelectedId}
                            showMore={showMore}
                            onToggleMore={() => setShowMore((value) => !value)}
                            hasMore={hasMore}
                            dressing={dressing}
                            mode={layered ? mode : 'rgb'}
                            onModeChange={setMode}
                            modeAvailable={layered || status === 'loading'}
                            colors={layered ? colors : []}
                            colorId={color?.id}
                            savedColorId={savedColorId}
                            onColorChange={setColorId}
                            onEditInColor={editDesign}
                            background={background}
                            onBackgroundChange={setBackground}
                            uploads={uploads}
                            onUpload={handleUpload}
                            onRemoveUpload={handleRemoveUpload}
                        />
                    </div>
                </aside>
            </div>

            <footer className="sticky bottom-0 z-20 flex flex-wrap items-center justify-between gap-3 border-t border-zinc-200 bg-white px-4 py-3 sm:px-5">
                <div className="min-w-0">
                    <p className="truncate text-base font-semibold">{productName}</p>
                    {details ? <p className="truncate text-[13px] text-zinc-500">{details}</p> : null}
                </div>
                <div className="flex w-full items-center gap-3 sm:w-auto">
                    {current?.url ? (
                        <a
                            href={current.url}
                            download={downloadName}
                            className="inline-flex h-11 items-center gap-2 rounded-md border border-zinc-300 px-4 text-sm font-semibold text-zinc-800 transition-colors hover:border-zinc-500 hover:text-zinc-950"
                        >
                            <Download className="size-4" />
                            <span className="hidden sm:inline">Download mockup</span>
                            <span className="sm:hidden">Download</span>
                        </a>
                    ) : null}
                    <button
                        type="button"
                        onClick={continueToOrder}
                        className="inline-flex h-11 flex-1 items-center justify-center rounded-md bg-[#b5ef72] px-6 text-[15px] font-semibold text-[#17240b] transition-colors hover:bg-[#a5e35f] sm:w-[340px] sm:flex-none"
                    >
                        Continue to order
                    </button>
                </div>
            </footer>
        </div>
    );
}

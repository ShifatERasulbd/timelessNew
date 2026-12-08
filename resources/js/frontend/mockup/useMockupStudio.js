import { useEffect, useReducer, useRef, useState } from 'react';

import { backdropFill } from './mockupPrint';
import { canRender, renderScene, SCENES, sceneToObjectUrl } from './mockupScenes';
import { buildKit, loadDesignSources, modelViewOf, yieldToBrowser } from './mockupStudio';

// Colour gallery photos tried for the on-model mockups (each takes about half a second).
const MAX_MODEL_PHOTOS = 4;
// Garment kits kept for switching back quickly (each holds several full-size canvases).
const KIT_CACHE_SIZE = 2;
// Colour bands sampled down each side of a mockup to continue it across the stage.
const BACKDROP_BANDS = 24;

/**
 * Waits until the page has painted what was just added (a finished mockup), so it shows before the
 * next heavy drawing step blocks the page: the next animation frame, then a task after it. A hidden
 * tab gets no frames, so a short timeout stands in and drawing carries on.
 */
const afterPaint = () => new Promise((resolve) => {
    let done = false;
    const go = () => {
        if (done) return;
        done = true;
        setTimeout(resolve, 0);
    };
    requestAnimationFrame(go);
    setTimeout(go, 50);
});

/**
 * Builds the preview page's mockups for the chosen garment colour, colour mode and background,
 * keeping what it made so switching back is instant.
 *
 * @param {object} options
 * @param {object} options.orderDetails  The saved design (see features.jsx handleSaveOrderDesign).
 * @param {{id: string, views?: object[], modelPhotos?: string[]}|null} options.color
 * @param {'cmyk'|'rgb'} options.mode
 * @param {{key: string}|null} options.background
 * @param {string} options.selectedId  Drawn first.
 */
export default function useMockupStudio({ orderDetails, color, mode, background, selectedId }) {
    const [sources, setSources] = useState(null); // null while loading | 'failed' | loadDesignSources()
    const [kitState, setKitState] = useState({ key: null, kit: null, failed: false });
    const [dressingKey, setDressingKey] = useState(null);
    const [, refresh] = useReducer((count) => count + 1, 0);

    const cacheRef = useRef(new Map()); // `${kitKey}|${bgKey}|${sceneId}` -> { url } | { failed }
    const urlsRef = useRef(new Set());
    const kitsRef = useRef(new Map()); // kitKey -> Promise<kit>
    const modelsRef = useRef(new Map()); // photo src -> Promise<model | null>
    const shownRef = useRef(null); // { kitKey, bgKey } of the last finished set, shown while updating
    const selectedRef = useRef(selectedId);
    useEffect(() => {
        selectedRef.current = selectedId;
    }, [selectedId]);

    const layered = sources && sources !== 'failed' ? sources.layered : false;
    // Colour mode and colour need the separate design layer; flat snapshots are shown as saved.
    const effectiveMode = layered ? mode : 'rgb';
    const kitKey = `${layered && color?.id ? color.id : 'saved'}|${effectiveMode}`;
    const bgKey = background?.key || 'original';

    const track = (url) => {
        urlsRef.current.add(url);
        return url;
    };

    useEffect(() => () => {
        urlsRef.current.forEach((url) => URL.revokeObjectURL(url));
        urlsRef.current.clear();
        cacheRef.current.clear();
    }, []);

    // What the order saved.
    useEffect(() => {
        let cancelled = false;
        let loaded = null;
        setSources(null);
        loadDesignSources({
            layersKey: orderDetails?.mockupLayersKey,
            // Prefer the in-browser (data URL) snapshots: their pixels can always be read.
            frontImageUrl: orderDetails?.cachedFrontImageUrl || orderDetails?.frontImageUrl
                || orderDetails?.cachedImageUrl || orderDetails?.imageUrl || '',
            backImageUrl: orderDetails?.cachedBackImageUrl || orderDetails?.backImageUrl || '',
        })
            .then((result) => {
                if (cancelled) {
                    result.release();
                    return;
                }
                loaded = result;
                setSources(Object.keys(result.sides).length ? result : 'failed');
            })
            .catch((error) => {
                console.warn('Unable to read the saved design:', error);
                if (!cancelled) setSources('failed');
            });
        return () => {
            cancelled = true;
            loaded?.release();
        };
    }, [orderDetails]);

    // The garment for this colour and colour mode.
    useEffect(() => {
        if (!sources || sources === 'failed') return undefined;
        let cancelled = false;

        let promise = kitsRef.current.get(kitKey);
        if (promise) {
            kitsRef.current.delete(kitKey); // re-inserted below as most recently used
        } else {
            setKitState((current) => ({ ...current, failed: false }));
            promise = (async () => {
                await yieldToBrowser();
                const selectedScene = SCENES.find((scene) => scene.id === selectedRef.current);
                const selectedSide = selectedScene?.side
                    || (selectedRef.current === 'model-back' ? 'back' : 'front');
                const publishSide = (side) => {
                    if (cancelled) return;
                    setKitState((current) => ({
                        key: kitKey,
                        kit: {
                            ...(current.key === kitKey ? current.kit : {}),
                            [side.side]: side,
                        },
                        failed: false,
                    }));
                };
                return buildKit({
                    sources,
                    color: layered ? color : null,
                    mode: effectiveMode,
                    selectedSide,
                    onPhoto: publishSide,
                    onSide: publishSide,
                });
            })();
        }
        kitsRef.current.set(kitKey, promise);
        while (kitsRef.current.size > KIT_CACHE_SIZE) {
            kitsRef.current.delete(kitsRef.current.keys().next().value);
        }

        promise
            .then((kit) => {
                if (cancelled) return;
                setKitState({ key: kitKey, kit, failed: !kit.front && !kit.back });
            })
            .catch((error) => {
                console.warn('Unable to prepare the mockups:', error);
                kitsRef.current.delete(kitKey);
                if (!cancelled) setKitState({ key: kitKey, kit: null, failed: true });
            });

        return () => {
            cancelled = true;
        };
    }, [sources, kitKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // The scenes and the on-model mockups for the current garment and background.
    useEffect(() => {
        const { kit, key } = kitState;
        if (!kit || key !== kitKey) return undefined;
        let cancelled = false;

        // On model: the design printed onto the colour's photos of a model wearing it (after the
        // scenes below).
        const modelsKey = `${kitKey}|models`;
        const photos = (color?.modelPhotos || orderDetails?.modelPhotos || []).slice(0, MAX_MODEL_PHOTOS);
        const printed = ['front', 'back'].filter((side) => kit[side]?.ink && modelViewOf(kit[side]));
        const wantsModels = photos.length > 0 && printed.length > 0 && !cacheRef.current.has(modelsKey);
        let modelsPrepared = false;
        // Their engine downloads and starts up while the scenes are drawn, once the first is shown.
        const prepareModels = () => {
            if (modelsPrepared || !wantsModels) return;
            modelsPrepared = true;
            import('./modelMockup')
                .then(({ prepareModelMockups }) => prepareModelMockups())
                .catch(() => {}); // reported when the photos are dressed below
        };

        (async () => {
            // The selected view first, then the quick ones in the order they're listed, then the
            // heavy ones: most views show up at once instead of waiting behind the slow ones.
            const rank = (scene) => (scene.id === selectedRef.current ? 0 : scene.heavy ? 2 : 1);
            const ordered = [...SCENES].sort((a, b) => rank(a) - rank(b));
            for (const scene of ordered) {
                if (scene.special || !canRender(scene, kit)) continue;
                const cacheKey = `${kitKey}|${bgKey}|${scene.id}`;
                if (cacheRef.current.has(cacheKey)) continue;

                // The view just drawn is shown before the next one starts.
                await afterPaint();
                if (cancelled) return;
                try {
                    const canvas = renderScene(scene.id, kit, background);
                    const url = track(await sceneToObjectUrl(canvas));
                    // The stage continues the scene's edges beside it, except where that would
                    // smear: a photo background, or a close-up cut through the garment.
                    const backdrop = background?.type === 'image' || scene.closeup
                        ? null
                        : backdropFill(canvas, BACKDROP_BANDS);
                    cacheRef.current.set(cacheKey, { url, backdrop });
                } catch (error) {
                    console.warn(`Unable to draw the ${scene.label} mockup:`, error);
                    cacheRef.current.set(cacheKey, { failed: true });
                }
                if (cancelled) return;
                refresh();
                prepareModels();
            }
            shownRef.current = { kitKey, bgKey };
            refresh();

            if (!wantsModels || cacheRef.current.has(modelsKey)) return;

            setDressingKey(kitKey);
            try {
                const { analyseModelPhoto, dressModel } = await import('./modelMockup');
                for (const src of photos) {
                    if (cancelled) return;
                    if (!modelsRef.current.has(src)) {
                        modelsRef.current.set(src, analyseModelPhoto(src).catch((error) => {
                            console.warn('Skipping model photo that could not be read:', src, error);
                            return null;
                        }));
                    }
                    const model = await modelsRef.current.get(src);
                    if (cancelled) return;
                    // One mockup per side: a front shot for the front design, a back shot for the back.
                    const side = model?.facing;
                    const sceneKey = `${kitKey}|model-${side}`;
                    if (!model?.isPerson || !printed.includes(side) || cacheRef.current.get(sceneKey)?.url) continue;

                    await yieldToBrowser();
                    const dressed = dressModel(model, modelViewOf(kit[side]));
                    if (!dressed || cancelled) continue;
                    cacheRef.current.set(sceneKey, {
                        url: track(await sceneToObjectUrl(dressed.canvas)),
                        backdrop: backdropFill(dressed.canvas, BACKDROP_BANDS),
                    });
                    refresh();
                }
                cacheRef.current.set(modelsKey, { done: true });
            } catch (error) {
                console.warn('On-model mockups unavailable:', error);
                cacheRef.current.set(modelsKey, { failed: true });
            } finally {
                if (!cancelled) setDressingKey(null);
            }
        })();

        return () => {
            cancelled = true;
        };
    }, [kitState, bgKey]); // eslint-disable-line react-hooks/exhaustive-deps

    // Which kit and background to show: the current ones, or the last finished set while they're
    // being prepared.
    const ready = kitState.kit && kitState.key === kitKey;
    const shown = ready ? { kitKey, bgKey } : shownRef.current;
    const kit = ready ? kitState.kit : null;

    // Read straight from the cache: `refresh` re-renders as entries arrive.
    const scenes = !shown ? [] : (() => {
        const lookup = (suffix) => cacheRef.current.get(`${shown.kitKey}|${suffix}`);
        const fallback = (suffix) => shownRef.current && cacheRef.current.get(`${shownRef.current.kitKey}|${suffix}`);

        return SCENES.map((scene) => {
            if (scene.special) {
                const entry = lookup(scene.id);
                return entry?.url ? { ...scene, url: entry.url, backdrop: entry.backdrop } : null;
            }
            if (kit && !canRender(scene, kit)) return null;

            const entry = lookup(`${shown.bgKey}|${scene.id}`);
            if (entry?.failed) return null;
            if (entry?.url) return { ...scene, url: entry.url, backdrop: entry.backdrop };
            // Not drawn yet for this background: the last finished one stands in.
            const previous = fallback(`${shownRef.current?.bgKey}|${scene.id}`);
            if (!kit && !previous?.url) return null;
            return { ...scene, url: previous?.url || null, backdrop: previous?.backdrop, pending: true };
        }).filter(Boolean);
    })();

    let status = 'ready';
    if (sources === 'failed' || (kitState.failed && kitState.key === kitKey)) status = 'failed';
    else if (!shown || !scenes.some((scene) => scene.url)) status = 'loading';

    return {
        status,
        scenes,
        layered,
        // Preparing a different colour or colour mode (the previous mockups are still shown).
        updating: status === 'ready' && (!ready || scenes.some((scene) => scene.pending)),
        dressing: dressingKey === kitKey,
    };
}

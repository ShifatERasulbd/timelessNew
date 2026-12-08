import { useState } from 'react';

/**
 * A product picture, or a plain grey box when there's none or it fails to load (the storefront
 * shows no stand-in photo). `className` sizes both, so the layout doesn't shift either way.
 */
export default function ProductImage({ src, alt = '', className = '', ...props }) {
    const [failedSrc, setFailedSrc] = useState(null);

    if (!src || failedSrc === src) {
        return alt ? (
            <div role="img" aria-label={alt} className={`${className} bg-zinc-100`} />
        ) : (
            <div aria-hidden="true" className={`${className} bg-zinc-100`} />
        );
    }

    return <img src={src} alt={alt} onError={() => setFailedSrc(src)} className={className} {...props} />;
}

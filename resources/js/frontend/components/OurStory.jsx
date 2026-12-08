import { useRef } from 'react';

import { useAboutPageSection } from '../hooks/useAboutPageSection.js';
import { useScrollRevealText } from '../hooks/useScrollRevealText.js';

export default function TimelessAboutSection() {
    const section = useAboutPageSection('story', {
        title: 'Our Story',
        description: '<p>Timeless Fashion was built with a vision to combine quality craftsmanship with modern personalization.</p>',
        // Only the image set in the About page admin; no stand-in photo while it loads.
        image_url: null,
    });
    const descriptionRef = useRef(null);

    // Darkens the story text character by character as it scrolls up the screen.
    useScrollRevealText(descriptionRef, section.description, { charClassName: 'story-reveal-char' });

    return (
        <section id="about-story-section" className="bg-white py-14 sm:py-16 lg:py-20">
            <style>{`
                #about-story-section .story-reveal-char {
                    color: #a1a1aa;
                    -webkit-text-stroke: 0.35px transparent;
                    transition: color 0.3s ease, -webkit-text-stroke-color 0.3s ease;
                }
                #about-story-section .story-reveal-char.is-revealed {
                    color: #18181b;
                    -webkit-text-stroke-color: #18181b;
                }
            `}</style>
            <div className="mx-auto w-full max-w-[1540px] px-5 sm:px-8 lg:px-12">
                {/* Changed inner marked container to a clear gray background */}
                <div className="bg-[#ececec] px-5 py-6 sm:px-10 sm:py-10 lg:px-14 lg:py-12">
                    <article className="grid items-center gap-8 lg:grid-cols-[1.02fr_1fr] lg:gap-14 xl:gap-20">
                        
                        <div className="px-1 sm:px-2 lg:px-0">
                           

                            <h2 className="mt-5 font-serif text-[clamp(2rem,3.8vw,3.4rem)] leading-[1.05] tracking-[0.01em] text-zinc-900">
                                {section.title}
                               
                            </h2>

                            <div
                                ref={descriptionRef}
                                className="mt-6 max-w-[42ch] space-y-4 text-[1rem] leading-8 text-slate-600 sm:text-[1.06rem]"
                                dangerouslySetInnerHTML={{ __html: section.description }}
                            />
                        </div>

                        {/* Kept image outer frame bright white/light gray to pop out from the container */}
                        {section.image_url ? (
                            <div className="bg-white p-3 sm:p-4 lg:p-5">
                                <img
                                    src={section.image_url}
                                    alt={section.title || 'Timeless apparel collection'}
                                    className="h-[270px] w-full object-cover object-center sm:h-[390px] lg:h-[520px]"
                                />
                            </div>
                        ) : null}
                    </article>
                </div>
            </div>
        </section>
    );
}
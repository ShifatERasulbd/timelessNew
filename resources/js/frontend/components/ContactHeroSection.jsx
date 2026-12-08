import { Link } from 'react-router-dom';

export default function ContactHeroSection() {
    return (
        <section className="bg-black text-white">
            <div className="mx-auto flex min-h-[320px] w-full max-w-[1920px] items-center justify-center px-6 py-14 sm:min-h-[420px] sm:px-8 lg:min-h-[540px] lg:px-12">
                <div className="text-center">
                    <p className="mb-6 text-[0.72rem] uppercase tracking-[0.24em] text-white/75 sm:text-[0.78rem]">
                        <Link to="/" className="transition-colors hover:text-white">
                            Home
                        </Link>{' '}
                        / Contact Us
                    </p>

                    <h1 className="font-serif text-[clamp(2.6rem,7.8vw,6.6rem)] uppercase leading-[0.9] tracking-[0.06em] text-white">
                        Contact Us
                    </h1>
                </div>
            </div>
        </section>
    );
}

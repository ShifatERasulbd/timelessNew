import { useState } from 'react';
import { CardCvcElement, CardExpiryElement, CardNumberElement } from '@stripe/react-stripe-js';
import { CircleHelp, Lock } from 'lucide-react';

// Stripe's card fields are iframes: styled to match the checkout's own inputs.
const CARD_STYLE = {
    base: {
        color: '#18181b',
        fontFamily: 'ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, "Helvetica Neue", Arial, sans-serif',
        fontSize: '15px',
        fontSmoothing: 'antialiased',
        '::placeholder': { color: '#71717a' },
    },
    invalid: { color: '#dc2626', iconColor: '#dc2626' },
};

const fieldClass = 'flex h-14 items-center rounded-xl border bg-white px-4 transition-colors';

function fieldBorder(state) {
    if (state.error) return 'border-red-500';
    return state.focused ? 'border-zinc-900' : 'border-zinc-200';
}

/** Accepted cards, as small badges beside the payment option. */
function CardBrands() {
    return (
        <span className="flex items-center gap-1.5" aria-label="Visa, Mastercard, American Express and more">
            <span aria-hidden="true" className="flex h-6 w-9 items-center justify-center rounded bg-[#1a1f71] text-[10px] font-extrabold italic tracking-tight text-white">
                VISA
            </span>
            <span aria-hidden="true" className="flex h-6 w-9 items-center justify-center rounded border border-zinc-200 bg-white">
                <span className="size-3.5 rounded-full bg-[#eb001b]" />
                <span className="-ml-1.5 size-3.5 rounded-full bg-[#f79e1b] mix-blend-multiply" />
            </span>
            <span aria-hidden="true" className="flex h-6 w-9 items-center justify-center rounded bg-[#2e77bc] text-[8px] font-extrabold tracking-tight text-white">
                AMEX
            </span>
            <span aria-hidden="true" className="flex h-6 w-6 items-center justify-center rounded border border-zinc-200 bg-white text-[9px] text-zinc-500">
                +5
            </span>
        </span>
    );
}

/**
 * One of Stripe's card fields, in the checkout's input style: reports whether it's complete and
 * any error Stripe found (e.g. an incomplete number).
 */
function StripeField({ Element, label, options, onStateChange, children }) {
    const [state, setState] = useState({ focused: false, error: null });

    return (
        <div>
            <div className={`${fieldClass} ${fieldBorder(state)}`}>
                <div className="min-w-0 flex-1">
                    <Element
                        options={{ style: CARD_STYLE, ...options }}
                        onFocus={() => setState((current) => ({ ...current, focused: true }))}
                        onBlur={() => setState((current) => ({ ...current, focused: false }))}
                        onChange={(event) => {
                            setState((current) => ({ ...current, error: event.error?.message || null }));
                            onStateChange({ complete: event.complete, error: event.error?.message || null });
                        }}
                    />
                </div>
                {children}
            </div>
            <span className="sr-only">{label}</span>
            {state.error ? <p className="mt-1 text-xs text-red-600">{state.error}</p> : null}
        </div>
    );
}

/**
 * The checkout's Payment section: a card, entered in Stripe's own fields (the card details go
 * straight to Stripe, never to this site's server), plus the name on the card.
 *
 * @param {{ available: boolean|null, nameOnCard: string, onNameChange: Function, nameError?: string,
 *   cardError?: string, onCardStateChange: Function }} props
 *   `available` is null while loading, false when card payments aren't set up.
 */
export default function CheckoutPayment({ available, nameOnCard, onNameChange, nameError, cardError, onCardStateChange }) {
    const [showCvcHelp, setShowCvcHelp] = useState(false);
    const report = (field) => (state) => onCardStateChange(field, state);

    return (
        <section aria-labelledby="checkout-payment-heading" className="space-y-3">
            <div>
                <h2 id="checkout-payment-heading" className="text-xl font-semibold text-zinc-900">Payment</h2>
                <p className="mt-1 text-sm text-zinc-500">All transactions are secure and encrypted.</p>
            </div>

            <div className="overflow-hidden rounded-xl border border-zinc-900">
                <div className="flex items-center justify-between gap-3 px-4 py-4">
                    <span className="flex items-center gap-3 text-[15px] text-zinc-900">
                        <span aria-hidden="true" className="flex size-5 items-center justify-center rounded-full border-2 border-zinc-900">
                            <span className="size-2.5 rounded-full bg-zinc-900" />
                        </span>
                        Credit / Debit Card
                    </span>
                    <CardBrands />
                </div>

                <div className="space-y-3 border-t border-zinc-200 bg-zinc-100 p-4">
                    {available === false ? (
                        <p className="rounded-xl border border-zinc-200 bg-white px-4 py-3 text-sm text-zinc-600">
                            Card payments aren&apos;t available right now, so orders can&apos;t be placed. Please try again later.
                        </p>
                    ) : (
                        <>
                            <StripeField
                                Element={CardNumberElement}
                                label="Card number"
                                options={{ placeholder: 'Card number', showIcon: false, disableLink: true }}
                                onStateChange={report('number')}
                            >
                                <Lock aria-hidden="true" className="ml-3 size-4 shrink-0 text-zinc-500" />
                            </StripeField>

                            <div className="grid grid-cols-2 gap-3">
                                <StripeField
                                    Element={CardExpiryElement}
                                    label="Expiry date"
                                    options={{ placeholder: 'MM / YY' }}
                                    onStateChange={report('expiry')}
                                />
                                <StripeField
                                    Element={CardCvcElement}
                                    label="Security code"
                                    options={{ placeholder: 'CVC' }}
                                    onStateChange={report('cvc')}
                                >
                                    <span className="relative ml-3 shrink-0">
                                        <button
                                            type="button"
                                            aria-label="What is the CVC?"
                                            aria-expanded={showCvcHelp}
                                            onClick={() => setShowCvcHelp((value) => !value)}
                                            onBlur={() => setShowCvcHelp(false)}
                                            className="flex text-zinc-500 hover:text-zinc-900"
                                        >
                                            <CircleHelp className="size-5" />
                                        </button>
                                        {showCvcHelp ? (
                                            <span role="tooltip" className="absolute bottom-full right-0 z-10 mb-2 w-56 rounded-md bg-zinc-900 px-3 py-2 text-xs leading-relaxed text-white shadow-lg">
                                                The 3-digit security code on the back of your card (4 digits on the front for American Express).
                                            </span>
                                        ) : null}
                                    </span>
                                </StripeField>
                            </div>

                            <div>
                                <input
                                    type="text"
                                    value={nameOnCard}
                                    onChange={(event) => onNameChange(event.target.value)}
                                    placeholder="Name on Card"
                                    aria-label="Name on card"
                                    aria-invalid={nameError ? 'true' : undefined}
                                    autoComplete="cc-name"
                                    className={`${fieldClass} w-full text-[15px] text-zinc-900 placeholder:text-zinc-500 focus:outline-none ${
                                        nameError ? 'border-red-500' : 'border-zinc-200 focus:border-zinc-900'
                                    }`}
                                />
                                {nameError ? <p className="mt-1 text-xs text-red-600">{nameError}</p> : null}
                            </div>

                            {cardError ? (
                                <p role="alert" className="text-sm font-medium text-red-600">{cardError}</p>
                            ) : null}
                        </>
                    )}
                </div>
            </div>
        </section>
    );
}

<?php

namespace App\Support;

use App\Models\Order;
use Stripe\Event;
use Stripe\StripeClient;
use Stripe\Webhook;

/**
 * Card payments through Stripe: a PaymentIntent per order for its total, confirmed in the
 * browser with Stripe.js (the card details never reach this server), then read back here to
 * check it went through. Keys come from config/services.php (STRIPE_* in .env).
 */
class StripePayments
{
    private ?StripeClient $client = null;

    /** Whether card payments can be taken: both API keys are set. */
    public function isConfigured(): bool
    {
        return filled(config('services.stripe.key')) && filled(config('services.stripe.secret'));
    }

    public function publishableKey(): ?string
    {
        return config('services.stripe.key') ?: null;
    }

    public function currency(): string
    {
        return strtolower((string) config('services.stripe.currency', 'usd')) ?: 'usd';
    }

    /** The order's total in the currency's smallest unit (cents), as Stripe charges it. */
    public function amountFor(Order $order): int
    {
        return (int) round((float) $order->total * 100);
    }

    /** Stripe's smallest charge in this currency's smallest unit. */
    public function minimumAmount(): int
    {
        return match ($this->currency()) {
            'usd', 'cad', 'aud', 'nzd' => 50,
            'eur', 'gbp' => 50,
            'jpy' => 50,
            default => 50,
        };
    }

    /**
     * Starts the card payment for an order: a PaymentIntent for its total, tagged with the order.
     *
     * @return array{id: string, client_secret: string}
     */
    public function createIntent(Order $order): array
    {
        $params = [
            'amount' => $this->amountFor($order),
            'currency' => $this->currency(),
            // Stripe manages enabled methods in the Dashboard; let card Elements attach a card.
            'automatic_payment_methods' => ['enabled' => true],
            'description' => 'Order ' . $order->order_number,
            'metadata' => [
                'order_id' => (string) $order->id,
                'order_number' => $order->order_number,
            ],
        ];
        if (filled($order->email)) {
            $params['receipt_email'] = $order->email;
        }

        $intent = $this->client()->paymentIntents->create($params, [
            // A retried request (e.g. a timeout) doesn't start a second payment for the order.
            'idempotency_key' => 'order-' . $order->id . '-payment',
        ]);

        return ['id' => $intent->id, 'client_secret' => $intent->client_secret];
    }

    /**
     * A PaymentIntent as Stripe has it now, with the card it was paid with (its payment method,
     * expanded in the same request).
     *
     * @return array{id: string, status: string, amount: int, currency: string, order_id: ?string, card_brand: ?string, card_last4: ?string}
     */
    public function retrieveIntent(string $id): array
    {
        $intent = $this->client()->paymentIntents->retrieve($id, ['expand' => ['payment_method']]);
        $card = is_object($intent->payment_method) ? ($intent->payment_method->card ?? null) : null;

        return [
            'id' => $intent->id,
            'status' => $intent->status,
            'amount' => (int) $intent->amount,
            'currency' => strtolower((string) $intent->currency),
            'order_id' => $intent->metadata['order_id'] ?? null,
            'card_brand' => $card->brand ?? null,
            'card_last4' => $card->last4 ?? null,
        ];
    }

    /** Stops an unpaid PaymentIntent (e.g. its order couldn't be kept), so it can't be charged. */
    public function cancelIntent(string $id): void
    {
        $this->client()->paymentIntents->cancel($id);
    }

    /**
     * A webhook event, after checking Stripe signed it with this endpoint's secret.
     *
     * @throws \UnexpectedValueException|\Stripe\Exception\SignatureVerificationException
     */
    public function webhookEvent(string $payload, ?string $signature): Event
    {
        $secret = config('services.stripe.webhook_secret');
        if (! filled($secret)) {
            throw new \UnexpectedValueException('The Stripe webhook secret is not set.');
        }

        return Webhook::constructEvent($payload, (string) $signature, $secret);
    }

    protected function client(): StripeClient
    {
        return $this->client ??= new StripeClient(['api_key' => config('services.stripe.secret')]);
    }
}

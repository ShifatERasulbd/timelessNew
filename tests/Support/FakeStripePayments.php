<?php

namespace Tests\Support;

use App\Models\Order;
use App\Support\StripePayments;

/**
 * Stripe stand-in for feature tests: PaymentIntents kept in memory, no network. Webhook
 * signatures are still checked for real (StripePayments::webhookEvent()).
 */
class FakeStripePayments extends StripePayments
{
    public bool $configured = true;

    public bool $failToCreate = false;

    /** @var array<string, array> PaymentIntents by id, in the shape retrieveIntent() returns. */
    public array $intents = [];

    public function isConfigured(): bool
    {
        return $this->configured;
    }

    public function publishableKey(): ?string
    {
        return 'pk_test_fake';
    }

    public function currency(): string
    {
        return 'usd';
    }

    public function createIntent(Order $order): array
    {
        if ($this->failToCreate) {
            throw new \RuntimeException('Stripe is unreachable.');
        }

        $id = 'pi_fake_' . $order->id;
        $this->intents[$id] = [
            'id' => $id,
            'status' => 'requires_payment_method',
            'amount' => $this->amountFor($order),
            'currency' => 'usd',
            'order_id' => (string) $order->id,
            'card_brand' => null,
            'card_last4' => null,
        ];

        return ['id' => $id, 'client_secret' => $id . '_secret_fake'];
    }

    public function retrieveIntent(string $id): array
    {
        return $this->intents[$id];
    }

    public function cancelIntent(string $id): void
    {
        $this->intents[$id]['status'] = 'canceled';
    }

    /** The card payment going through in the browser (overrides e.g. a different amount). */
    public function succeed(string $id, array $overrides = []): void
    {
        $this->intents[$id] = array_merge(
            $this->intents[$id],
            ['status' => 'succeeded', 'card_brand' => 'visa', 'card_last4' => '4242'],
            $overrides,
        );
    }
}

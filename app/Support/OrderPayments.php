<?php

namespace App\Support;

use App\Models\Order;
use App\Models\Personalization;
use Illuminate\Support\Facades\DB;

/**
 * An order's card payment, from start to paid: the PaymentIntent it's paid through, checking
 * with Stripe that it went through (from the checkout page, or Stripe's webhook if the customer
 * left first), and what follows once it's paid.
 */
class OrderPayments
{
    public function __construct(
        private StripePayments $stripe,
        private OrderPrintFiles $printFiles,
    ) {
    }

    /**
     * Starts the order's card payment.
     *
     * @return array{client_secret: string}
     */
    public function start(Order $order): array
    {
        $intent = $this->stripe->createIntent($order);
        $order->update(['payment_method' => 'card', 'stripe_payment_intent_id' => $intent['id']]);

        return ['client_secret' => $intent['client_secret']];
    }

    /** Asks Stripe whether the order's payment went through and records it if so. Returns whether it's paid. */
    public function settle(Order $order): bool
    {
        if ($order->isPaid()) {
            return true;
        }
        if (! $order->stripe_payment_intent_id) {
            return false;
        }

        return $this->record($order, $this->stripe->retrieveIntent($order->stripe_payment_intent_id));
    }

    /**
     * Records the payment when the PaymentIntent is the order's own, succeeded, and is for its
     * total in the shop's currency; then confirms the order's designs and makes its print files
     * (once, however many times this is called). Returns whether the order is paid.
     *
     * @param  array{id: string, status: string, amount: int, currency: string, order_id: ?string, card_brand: ?string, card_last4: ?string}  $intent
     */
    public function record(Order $order, array $intent): bool
    {
        $matches = $intent['id'] === $order->stripe_payment_intent_id
            && $intent['status'] === 'succeeded'
            && (string) $intent['order_id'] === (string) $order->id
            && $intent['amount'] === $this->stripe->amountFor($order)
            && $intent['currency'] === $this->stripe->currency();
        if (! $matches) {
            return $order->isPaid();
        }

        // The checkout page and the webhook can both report the payment at once: only one records it.
        $justPaid = DB::transaction(function () use ($order, $intent) {
            $locked = Order::query()->whereKey($order->id)->lockForUpdate()->first();
            if (! $locked || $locked->isPaid()) {
                return false;
            }

            $locked->update([
                'payment_status' => 'paid',
                'card_brand' => $intent['card_brand'],
                'card_last4' => $intent['card_last4'],
                'paid_at' => now(),
            ]);

            return true;
        });

        $order->refresh();
        if ($justPaid) {
            $this->fulfil($order);
        }

        return $order->isPaid();
    }

    /** A declined card attempt, noted for the shop (the customer can still pay with another card). */
    public function recordFailure(Order $order): void
    {
        Order::query()
            ->whereKey($order->id)
            ->where('payment_status', '!=', 'paid')
            ->update(['payment_status' => 'failed']);
    }

    /**
     * What a paid order sets off: its personalized designs are confirmed, as the personalizer's
     * own order step used to, and a folder of print files is made per personalized line.
     */
    private function fulfil(Order $order): void
    {
        $order->loadMissing('items');
        $personalizationIds = $order->items
            ->map(fn ($item) => $item->design['personalization_id'] ?? null)
            ->filter()
            ->unique()
            ->values();
        if ($personalizationIds->isNotEmpty()) {
            Personalization::query()->whereIn('id', $personalizationIds)->update(['order_status' => 'confirmed']);
        }

        $this->printFiles->create($order);
    }
}

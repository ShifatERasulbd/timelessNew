<?php

namespace App\Http\Controllers;

use App\Models\Order;
use App\Support\OrderPayments;
use App\Support\StripePayments;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/**
 * Stripe's webhook (endpoint /api/stripe/webhook, signed with STRIPE_WEBHOOK_SECRET): records a
 * payment even when the customer closed the checkout page before it reported back, and notes
 * declined attempts. Other events are acknowledged and ignored.
 */
class StripeWebhookController extends Controller
{
    public function handle(Request $request, StripePayments $stripe, OrderPayments $payments): JsonResponse
    {
        try {
            $event = $stripe->webhookEvent($request->getContent(), $request->header('Stripe-Signature'));
        } catch (\Throwable $exception) {
            return response()->json(['message' => 'Invalid webhook.'], 400);
        }

        if (! in_array($event->type, ['payment_intent.succeeded', 'payment_intent.payment_failed'], true)) {
            return response()->json(['received' => true]);
        }

        $intentId = $event->data->object->id ?? null;
        $order = $intentId ? Order::query()->where('stripe_payment_intent_id', $intentId)->first() : null;
        if (! $order) {
            return response()->json(['received' => true]);
        }

        if ($event->type === 'payment_intent.succeeded') {
            // Read back from Stripe (with the card used) rather than taken from the event.
            $payments->settle($order);
        } else {
            $payments->recordFailure($order);
        }

        return response()->json(['received' => true]);
    }
}

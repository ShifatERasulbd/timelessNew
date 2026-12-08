<?php

namespace App\Http\Controllers;

use App\Models\CustomerAddress;
use App\Models\Order;
use App\Models\OrderItem;
use App\Models\User;
use App\Support\OrderPayments;
use App\Support\StripePayments;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Str;
use Illuminate\Validation\Rule;

class OrderController extends Controller
{
    public function index(): JsonResponse
    {
        $orders = Order::query()
            ->with('items')
            ->latest()
            ->get()
            ->map(fn (Order $order) => $this->transformOrder($order));

        return response()->json($orders);
    }

    public function show(Order $order): JsonResponse
    {
        $order->load('items');

        return response()->json($this->transformOrder($order));
    }

    /** What the checkout page needs to take card payments (the publishable key is public). */
    public function paymentConfig(StripePayments $stripe): JsonResponse
    {
        return response()->json([
            'enabled' => $stripe->isConfigured(),
            'publishable_key' => $stripe->isConfigured() ? $stripe->publishableKey() : null,
            'currency' => $stripe->currency(),
        ]);
    }

    /**
     * Checkout: the order (pending, unpaid) and the start of its card payment. The browser then
     * confirms the payment with Stripe and reports back (confirmPayment()); an order is only
     * taken with a card payment.
     */
    public function store(Request $request, StripePayments $stripe, OrderPayments $payments): JsonResponse
    {
        if (! $stripe->isConfigured()) {
            return response()->json([
                'message' => 'Card payments are not available right now, so orders can\'t be placed. Please try again later.',
            ], 503);
        }

        $validated = $request->validate([
            ...$this->customerRules(),
            'notes' => ['nullable', 'string', 'max:2000'],
            'save_address' => ['sometimes', 'boolean'],
            'items' => ['required', 'array', 'min:1'],
            'items.*.product_id' => ['nullable', 'integer'],
            'items.*.name' => ['required', 'string', 'max:255'],
            'items.*.image' => ['nullable', 'string', 'max:2048'],
            'items.*.color' => ['nullable', 'string', 'max:100'],
            'items.*.size' => ['nullable', 'string', 'max:100'],
            'items.*.design' => ['nullable', 'array'],
            'items.*.design.title' => ['nullable', 'string', 'max:255'],
            'items.*.design.image' => ['nullable', 'string'],
            'items.*.design.unit_price' => ['nullable', 'numeric', 'min:0'],
            'items.*.design.back_image' => ['nullable', 'string'],
            // The personalizer's saved design (front/back print files and layer details).
            'items.*.design.personalization_id' => ['nullable', 'integer'],
            'items.*.price' => ['required', 'numeric', 'min:0'],
            'items.*.quantity' => ['required', 'integer', 'min:1', 'max:100000'],
        ]);

        // Totals are worked out here from the lines rather than trusted from the browser.
        $totals = Order::calculateTotals($validated['items'], Order::SHIPPING_FLAT_RATE);
        if ($totals['total'] <= 0 || $totals['total'] * 100 < $stripe->minimumAmount()) {
            return response()->json([
                'message' => 'The order total is below Stripe\'s minimum charge for ' . strtoupper($stripe->currency()) . '.',
            ], 422);
        }

        $order = DB::transaction(function () use ($request, $validated, $totals) {
            $order = Order::query()->create([
                ...collect($validated)->only(array_keys($this->customerRules()))->all(),
                'user_id' => $request->user()?->id,
                'order_number' => $this->generateOrderNumber(),
                'notes' => $validated['notes'] ?? null,
                ...$totals,
                'status' => 'pending',
                'payment_status' => 'unpaid',
            ]);

            foreach ($validated['items'] as $item) {
                $order->items()->create([
                    'product_id' => $item['product_id'] ?? null,
                    'name' => $item['name'],
                    'color' => $item['color'] ?? null,
                    'size' => $item['size'] ?? null,
                    'design' => $this->normalizeDesign($item['design'] ?? null),
                    'image' => $item['image'] ?? null,
                    'price' => round((float) $item['price'], 2),
                    'quantity' => (int) $item['quantity'],
                ]);
            }

            return $order;
        });

        // Its designs are confirmed and print files made once it's paid (OrderPayments).
        try {
            $payment = $payments->start($order);
        } catch (\Throwable $exception) {
            report($exception);
            $order->items()->delete();
            $order->delete();

            $stripeMessage = null;
            if ($exception instanceof \Stripe\Exception\ApiErrorException) {
                $stripeMessage = $exception->getError()?->message;
            }

            return response()->json([
                'message' => app()->environment('local') && filled($stripeMessage)
                    ? 'Stripe payment error: ' . $stripeMessage
                    : 'We couldn\'t start the card payment. Please try again.',
            ], 502);
        }

        $user = $request->user();
        if ($user && $request->boolean('save_address')) {
            $this->saveAddressToAccount($user, $validated);
        }

        $order->load('items');

        return response()->json([
            'message' => 'Order created. Complete the card payment to place it.',
            'data' => $order->toApiArray(),
            'payment' => $payment,
        ], 201);
    }

    /**
     * After the browser confirmed the card payment with Stripe: checks with Stripe that it went
     * through for this order and records it. The billing details sent with it replace the order's,
     * as the customer may have corrected them before retrying a declined card.
     */
    public function confirmPayment(Request $request, string $orderNumber, OrderPayments $payments): JsonResponse
    {
        $customerRules = collect($this->customerRules())
            ->map(fn (array $rules) => ['sometimes', ...$rules])
            ->all();
        $validated = $request->validate([
            'payment_intent_id' => ['required', 'string', 'max:255'],
            ...$customerRules,
        ]);

        $order = Order::query()->where('order_number', $orderNumber)->firstOrFail();
        if (! $order->stripe_payment_intent_id || ! hash_equals($order->stripe_payment_intent_id, $validated['payment_intent_id'])) {
            return response()->json(['message' => 'This payment is not for this order.'], 422);
        }

        try {
            $paid = $payments->settle($order);
        } catch (\Throwable $exception) {
            report($exception);

            return response()->json([
                'message' => 'We couldn\'t check your payment with the bank just now. Please don\'t pay again: your order '
                    . $order->order_number . ' will be updated as soon as it comes through.',
            ], 502);
        }

        if (! $paid) {
            return response()->json([
                'message' => 'Your payment hasn\'t gone through. Please check your card details and try again.',
            ], 402);
        }

        $billing = collect($validated)->only(array_keys($this->customerRules()))->all();
        if ($billing) {
            $order->update($billing);
        }

        $order->load('items');

        return response()->json([
            'message' => 'Payment received. Your order has been placed.',
            'data' => $order->toApiArray(),
        ]);
    }

    /**
     * Admin edit: status, customer/shipping details, notes, shipping charge and line items.
     * Every field is optional so the same endpoint serves a status-only change.
     */
    public function update(Request $request, Order $order): JsonResponse
    {
        $customerRules = collect($this->customerRules())
            ->map(fn (array $rules) => ['sometimes', ...$rules])
            ->all();
        // Orders placed before email was collected have none, so the admin may leave it blank.
        $customerRules['email'] = ['sometimes', 'nullable', 'email', 'max:255'];

        $validated = $request->validate([
            ...$customerRules,
            'status' => ['sometimes', 'required', Rule::in(Order::STATUSES)],
            'notes' => ['sometimes', 'nullable', 'string', 'max:2000'],
            'admin_notes' => ['sometimes', 'nullable', 'string', 'max:5000'],
            'shipping' => ['sometimes', 'required', 'numeric', 'min:0'],
            'items' => ['sometimes', 'required', 'array', 'min:1'],
            'items.*.id' => [
                'required',
                'integer',
                'distinct',
                Rule::exists('order_items', 'id')->where('order_id', $order->id),
            ],
            'items.*.color' => ['nullable', 'string', 'max:100'],
            'items.*.size' => ['nullable', 'string', 'max:100'],
            'items.*.price' => ['required', 'numeric', 'min:0'],
            'items.*.quantity' => ['required', 'integer', 'min:1', 'max:100000'],
        ]);

        DB::transaction(function () use ($order, $validated) {
            $order->fill(collect($validated)->except(['items', 'shipping'])->all());

            if (array_key_exists('items', $validated)) {
                $keepIds = collect($validated['items'])->pluck('id')->all();

                // Lines left out of the request were removed by the admin.
                $order->items()->whereNotIn('id', $keepIds)->delete();

                foreach ($validated['items'] as $line) {
                    OrderItem::query()
                        ->where('order_id', $order->id)
                        ->whereKey($line['id'])
                        ->update([
                            'color' => $line['color'] ?? null,
                            'size' => $line['size'] ?? null,
                            'price' => round((float) $line['price'], 2),
                            'quantity' => (int) $line['quantity'],
                        ]);
                }
            }

            $lines = $order->items()->get(['price', 'quantity'])->toArray();
            $shipping = (float) ($validated['shipping'] ?? $order->shipping);
            $order->fill(Order::calculateTotals($lines, $shipping));
            $order->save();
        });

        $order->load('items');

        return response()->json([
            'message' => 'Order updated successfully.',
            'data' => $this->transformOrder($order),
        ]);
    }

    /** Billing / shipping fields shared by checkout and the admin edit form. */
    private function customerRules(): array
    {
        return [
            'first_name' => ['required', 'string', 'max:255'],
            'last_name' => ['required', 'string', 'max:255'],
            'email' => ['required', 'email', 'max:255'],
            'company_name' => ['nullable', 'string', 'max:255'],
            'country' => ['required', 'string', 'max:255'],
            'street_address' => ['required', 'string', 'max:255'],
            'apartment' => ['nullable', 'string', 'max:255'],
            'state' => ['required', 'string', 'max:255'],
            'city' => ['required', 'string', 'max:255'],
            'zip' => ['required', 'string', 'max:50'],
            'phone' => ['required', 'string', 'max:50'],
        ];
    }

    /** Adds the checkout address to the customer's address book unless an identical one is already saved. */
    private function saveAddressToAccount(User $user, array $validated): void
    {
        $fields = collect($validated)->only([
            'first_name', 'last_name', 'company_name', 'phone', 'country',
            'street_address', 'apartment', 'state', 'city', 'zip',
        ])->all();

        $matchOn = collect($fields)->except(['company_name', 'apartment'])->all();

        if ($user->addresses()->where($matchOn)->exists()
            || $user->addresses()->count() >= CustomerAddress::MAX_PER_USER) {
            return;
        }

        $user->addresses()->create([
            ...$fields,
            'is_default' => ! $user->addresses()->where('is_default', true)->exists(),
        ]);
    }

    /** Keeps the design summary small: inline (data:) previews are not stored on the order. */
    private function normalizeDesign(?array $design): ?array
    {
        if (empty($design)) {
            return null;
        }

        $hosted = fn ($image) => is_string($image) && ! str_starts_with($image, 'data:') && strlen($image) <= 2048
            ? $image
            : null;

        return [
            'title' => $design['title'] ?? null,
            'image' => $hosted($design['image'] ?? null),
            'back_image' => $hosted($design['back_image'] ?? null),
            'unit_price' => isset($design['unit_price']) ? round((float) $design['unit_price'], 2) : null,
            'personalization_id' => isset($design['personalization_id']) ? (int) $design['personalization_id'] : null,
        ];
    }

    private function generateOrderNumber(): string
    {
        do {
            $orderNumber = 'TF-' . strtoupper(Str::random(10));
        } while (Order::query()->where('order_number', $orderNumber)->exists());

        return $orderNumber;
    }

    private function transformOrder(Order $order): array
    {
        return $order->toApiArray(forAdmin: true);
    }
}

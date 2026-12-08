<?php

namespace Tests\Feature;

use App\Models\Order;
use App\Models\User;
use App\Support\StripePayments;
use Illuminate\Foundation\Testing\RefreshDatabase;
use Stripe\ApiRequestor;
use Stripe\HttpClient\ClientInterface;
use Stripe\HttpClient\CurlClient;
use Tests\Support\FakeStripePayments;
use Tests\TestCase;

class StripeCheckoutTest extends TestCase
{
    use RefreshDatabase;

    private FakeStripePayments $stripe;

    protected function setUp(): void
    {
        parent::setUp();

        $this->stripe = new FakeStripePayments();
        $this->app->instance(StripePayments::class, $this->stripe);
    }

    private function checkoutPayload(array $overrides = []): array
    {
        return array_merge([
            'first_name' => 'Jamie',
            'last_name' => 'Doe',
            'email' => 'jamie@example.com',
            'country' => 'Canada',
            'street_address' => '1 King St',
            'state' => 'ON',
            'city' => 'Toronto',
            'zip' => 'M5H 1A1',
            'phone' => '555-0100',
            // 2 x 22.50 + 10 = 55.00, + 10 shipping + 5.50 tax = 70.50.
            'items' => [
                ['product_id' => 12, 'name' => 'Classic Polo', 'price' => 22.50, 'quantity' => 2],
                ['name' => 'Cap', 'price' => 10, 'quantity' => 1],
            ],
        ], $overrides);
    }

    /** Places an order; returns [order number, PaymentIntent id]. */
    private function placeOrder(array $overrides = []): array
    {
        $response = $this->postJson('/api/orders', $this->checkoutPayload($overrides))->assertCreated();

        return [$response->json('data.order_number'), 'pi_fake_' . $response->json('data.id')];
    }

    public function test_payment_config_gives_the_publishable_key_only_when_set_up(): void
    {
        $this->getJson('/api/payments/config')
            ->assertOk()
            ->assertJson(['enabled' => true, 'publishable_key' => 'pk_test_fake', 'currency' => 'usd']);

        $this->stripe->configured = false;
        $this->getJson('/api/payments/config')
            ->assertOk()
            ->assertJson(['enabled' => false, 'publishable_key' => null]);
    }

    public function test_checkout_creates_an_unpaid_order_and_starts_its_payment(): void
    {
        $response = $this->postJson('/api/orders', $this->checkoutPayload())
            ->assertCreated()
            ->assertJsonPath('data.status', 'pending')
            ->assertJsonPath('data.payment_status', 'unpaid')
            ->assertJsonPath('data.total', 70.5)
            ->assertJsonMissingPath('data.admin_notes');

        $intentId = 'pi_fake_' . $response->json('data.id');
        $response->assertJsonPath('payment.client_secret', $intentId . '_secret_fake');
        // Charged in cents, for the total worked out on the server.
        $this->assertSame(7050, $this->stripe->intents[$intentId]['amount']);

        $order = Order::query()->findOrFail($response->json('data.id'));
        $this->assertSame($intentId, $order->stripe_payment_intent_id);
        $this->assertSame('card', $order->payment_method);
        $this->assertFalse($order->isPaid());
    }

    public function test_no_order_is_taken_while_card_payments_are_not_set_up(): void
    {
        $this->stripe->configured = false;

        $this->postJson('/api/orders', $this->checkoutPayload())->assertStatus(503);
        $this->assertSame(0, Order::query()->count());
    }

    public function test_no_order_is_created_when_the_calculated_total_is_below_the_stripe_minimum(): void
    {
        $this->postJson('/api/orders', $this->checkoutPayload([
            'items' => [
                ['name' => 'Free sample', 'price' => 0, 'quantity' => 1],
            ],
        ]))->assertStatus(422);

        $this->assertSame(0, Order::query()->count());
    }

    public function test_the_order_is_dropped_when_its_payment_cannot_start(): void
    {
        $this->stripe->failToCreate = true;

        $this->postJson('/api/orders', $this->checkoutPayload())->assertStatus(502);
        $this->assertSame(0, Order::query()->count());
    }

    public function test_a_confirmed_payment_marks_the_order_paid_with_its_card(): void
    {
        [$orderNumber, $intentId] = $this->placeOrder();
        $this->stripe->succeed($intentId);

        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'paid')
            ->assertJsonPath('data.card_brand', 'visa')
            ->assertJsonPath('data.card_last4', '4242')
            ->assertJsonPath('data.can_cancel', false);

        $order = Order::query()->where('order_number', $orderNumber)->firstOrFail();
        $this->assertTrue($order->isPaid());
        $this->assertNotNull($order->paid_at);

        // Reporting it again changes nothing.
        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])
            ->assertOk()
            ->assertJsonPath('data.payment_status', 'paid');
    }

    public function test_a_payment_that_has_not_gone_through_is_not_recorded(): void
    {
        [$orderNumber, $intentId] = $this->placeOrder();

        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])
            ->assertStatus(402);

        $this->assertFalse(Order::query()->where('order_number', $orderNumber)->firstOrFail()->isPaid());
    }

    public function test_a_payment_for_another_amount_or_order_is_not_recorded(): void
    {
        [$orderNumber, $intentId] = $this->placeOrder();
        [$otherNumber, $otherIntentId] = $this->placeOrder();

        // Someone else's payment can't be reported for this order.
        $this->stripe->succeed($otherIntentId);
        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $otherIntentId])
            ->assertUnprocessable();

        // Nor a payment of the wrong amount.
        $this->stripe->succeed($intentId, ['amount' => 100]);
        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])
            ->assertStatus(402);

        $this->assertFalse(Order::query()->where('order_number', $orderNumber)->firstOrFail()->isPaid());
        $this->assertFalse(Order::query()->where('order_number', $otherNumber)->firstOrFail()->isPaid());
    }

    public function test_billing_details_corrected_before_paying_replace_the_orders(): void
    {
        [$orderNumber, $intentId] = $this->placeOrder();
        $this->stripe->succeed($intentId);

        $this->postJson("/api/orders/{$orderNumber}/payment", [
            'payment_intent_id' => $intentId,
            ...$this->checkoutPayload(['street_address' => '2 Queen St']),
        ])->assertOk()->assertJsonPath('data.street_address', '2 Queen St');
    }

    public function test_the_webhook_records_a_payment_the_checkout_page_did_not_report(): void
    {
        config(['services.stripe.webhook_secret' => 'whsec_test']);
        [$orderNumber, $intentId] = $this->placeOrder();
        $this->stripe->succeed($intentId);

        $this->stripeWebhook('payment_intent.succeeded', $intentId)->assertOk();

        $order = Order::query()->where('order_number', $orderNumber)->firstOrFail();
        $this->assertTrue($order->isPaid());
        $this->assertSame('4242', $order->card_last4);
    }

    public function test_the_webhook_notes_a_declined_card(): void
    {
        config(['services.stripe.webhook_secret' => 'whsec_test']);
        [$orderNumber, $intentId] = $this->placeOrder();

        $this->stripeWebhook('payment_intent.payment_failed', $intentId)->assertOk();

        $this->assertSame('failed', Order::query()->where('order_number', $orderNumber)->value('payment_status'));
    }

    public function test_the_webhook_rejects_unsigned_calls(): void
    {
        config(['services.stripe.webhook_secret' => 'whsec_test']);
        [$orderNumber, $intentId] = $this->placeOrder();
        $this->stripe->succeed($intentId);

        $this->call('POST', '/api/stripe/webhook', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_STRIPE_SIGNATURE' => 't=1,v1=forged',
        ], json_encode(['type' => 'payment_intent.succeeded', 'data' => ['object' => ['id' => $intentId]]]))
            ->assertStatus(400);

        $this->assertFalse(Order::query()->where('order_number', $orderNumber)->firstOrFail()->isPaid());
    }

    public function test_a_customer_cannot_cancel_a_paid_order(): void
    {
        $customer = User::factory()->create();
        $this->withHeaders(['Referer' => 'http://localhost', 'Origin' => 'http://localhost']);
        $this->actingAs($customer);

        [$orderNumber, $intentId] = $this->placeOrder();
        $this->stripe->succeed($intentId);
        $this->postJson("/api/orders/{$orderNumber}/payment", ['payment_intent_id' => $intentId])->assertOk();

        $this->postJson("/api/account/orders/{$orderNumber}/cancel")->assertUnprocessable();
        $this->assertSame('pending', Order::query()->where('order_number', $orderNumber)->value('status'));
    }

    public function test_stripe_is_asked_for_the_orders_total_and_the_card_is_read_back(): void
    {
        config(['services.stripe.key' => 'pk_test_x', 'services.stripe.secret' => 'sk_test_x', 'services.stripe.currency' => 'usd']);
        $order = Order::query()->create([
            'order_number' => 'TF-TEST', 'first_name' => 'Jamie', 'last_name' => 'Doe', 'email' => 'jamie@example.com',
            'country' => 'Canada', 'street_address' => '1 King St', 'state' => 'ON', 'city' => 'Toronto', 'zip' => 'M5H',
            'phone' => '555', 'subtotal' => 55, 'shipping' => 10, 'tax' => 5.5, 'total' => 70.5, 'status' => 'pending',
        ]);

        $http = new class implements ClientInterface {
            public array $requests = [];

            public function request($method, $absUrl, $headers, $params, $hasFile, $apiMode = 'v1', $maxNetworkRetries = null)
            {
                $this->requests[] = compact('method', 'absUrl', 'headers', 'params');
                $body = $method === 'post'
                    ? ['id' => 'pi_123', 'object' => 'payment_intent', 'client_secret' => 'pi_123_secret_x', 'status' => 'requires_payment_method']
                    : ['id' => 'pi_123', 'object' => 'payment_intent', 'status' => 'succeeded', 'amount' => 7050, 'currency' => 'usd',
                        'metadata' => ['order_id' => '7'],
                        'payment_method' => ['id' => 'pm_1', 'object' => 'payment_method', 'card' => ['brand' => 'visa', 'last4' => '4242']]];

                return [json_encode($body), 200, []];
            }
        };
        ApiRequestor::setHttpClient($http);

        try {
            $real = new StripePayments();
            $this->assertSame(['id' => 'pi_123', 'client_secret' => 'pi_123_secret_x'], $real->createIntent($order));
            $intent = $real->retrieveIntent('pi_123');
        } finally {
            ApiRequestor::setHttpClient(CurlClient::instance());
        }

        [$create, $retrieve] = $http->requests;
        $this->assertSame('post', $create['method']);
        $this->assertStringEndsWith('/v1/payment_intents', $create['absUrl']);
        $this->assertSame(7050, $create['params']['amount']);
        $this->assertSame('usd', $create['params']['currency']);
        $this->assertSame(['enabled' => true], $create['params']['automatic_payment_methods']);
        $this->assertSame((string) $order->id, $create['params']['metadata']['order_id']);
        $this->assertSame('jamie@example.com', $create['params']['receipt_email']);
        $this->assertContains('Idempotency-Key: order-' . $order->id . '-payment', $create['headers']);

        $this->assertSame('get', $retrieve['method']);
        $this->assertStringContainsString('/v1/payment_intents/pi_123', $retrieve['absUrl']);
        $this->assertSame(['payment_method'], $retrieve['params']['expand']);
        $this->assertSame([
            'id' => 'pi_123', 'status' => 'succeeded', 'amount' => 7050, 'currency' => 'usd',
            'order_id' => '7', 'card_brand' => 'visa', 'card_last4' => '4242',
        ], $intent);
    }

    /** A webhook call signed the way Stripe signs them, with the test secret. */
    private function stripeWebhook(string $type, string $intentId)
    {
        $payload = json_encode([
            'id' => 'evt_test',
            'object' => 'event',
            'type' => $type,
            'data' => ['object' => ['id' => $intentId, 'object' => 'payment_intent']],
        ]);
        $timestamp = time();
        $signature = hash_hmac('sha256', "{$timestamp}.{$payload}", 'whsec_test');

        return $this->call('POST', '/api/stripe/webhook', [], [], [], [
            'CONTENT_TYPE' => 'application/json',
            'HTTP_STRIPE_SIGNATURE' => "t={$timestamp},v1={$signature}",
        ], $payload);
    }
}

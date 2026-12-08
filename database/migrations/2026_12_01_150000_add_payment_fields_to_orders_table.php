<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            // unpaid | paid | failed (the last card attempt was declined).
            $table->string('payment_status', 20)->default('unpaid')->after('status');
            $table->string('payment_method', 30)->nullable()->after('payment_status');
            $table->string('stripe_payment_intent_id')->nullable()->after('payment_method')->index();
            $table->string('card_brand', 30)->nullable()->after('stripe_payment_intent_id');
            $table->string('card_last4', 4)->nullable()->after('card_brand');
            $table->timestamp('paid_at')->nullable()->after('card_last4');
        });
    }

    public function down(): void
    {
        Schema::table('orders', function (Blueprint $table) {
            $table->dropIndex(['stripe_payment_intent_id']);
            $table->dropColumn(['payment_status', 'payment_method', 'stripe_payment_intent_id', 'card_brand', 'card_last4', 'paid_at']);
        });
    }
};

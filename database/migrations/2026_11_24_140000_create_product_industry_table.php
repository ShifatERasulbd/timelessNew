<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasTable('product_industry')) {
            return;
        }

        // Which home-page "Shop by Industry" tiles a product is listed under (set in the product admin).
        Schema::create('product_industry', function (Blueprint $table): void {
            $table->foreignId('product_id')->constrained('products')->cascadeOnDelete();
            $table->foreignId('shop_by_industry_item_id')->constrained('shop_by_industry_items')->cascadeOnDelete();
            $table->primary(['product_id', 'shop_by_industry_item_id']);
        });
    }

    public function down(): void
    {
        Schema::dropIfExists('product_industry');
    }
};

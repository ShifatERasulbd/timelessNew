<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('products', 'brand')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            // One of ProductController::BRAND_OPTIONS, picked in the admin product form.
            $table->string('brand')->nullable()->after('sku');
        });
    }

    public function down(): void
    {
        if (! Schema::hasColumn('products', 'brand')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            $table->dropColumn('brand');
        });
    }
};

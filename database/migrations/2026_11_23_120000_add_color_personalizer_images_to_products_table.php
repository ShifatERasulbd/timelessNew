<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('products', 'color_personalizer_images')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            // { "<color id>": { "front": "<gallery path>", "back": "<gallery path>" } } used as the
            // personalizer's base images for each color.
            $table->json('color_personalizer_images')->nullable()->after('color_variant_size_charts');
        });
    }

    public function down(): void
    {
        if (! Schema::hasColumn('products', 'color_personalizer_images')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            $table->dropColumn('color_personalizer_images');
        });
    }
};

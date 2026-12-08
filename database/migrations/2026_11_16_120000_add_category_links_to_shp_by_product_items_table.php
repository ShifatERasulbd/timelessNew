<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        Schema::table('shp_by_product_items', function (Blueprint $table): void {
            $table->foreignId('category_id')
                ->nullable()
                ->after('shp_by_product_id')
                ->constrained('categories')
                ->nullOnDelete();
            $table->foreignId('sub_category_id')
                ->nullable()
                ->after('category_id')
                ->constrained('sub_categories')
                ->nullOnDelete();
            $table->foreignId('grand_child_id')
                ->nullable()
                ->after('sub_category_id')
                ->constrained('grand_childs')
                ->nullOnDelete();
        });
    }

    public function down(): void
    {
        Schema::table('shp_by_product_items', function (Blueprint $table): void {
            $table->dropConstrainedForeignId('grand_child_id');
            $table->dropConstrainedForeignId('sub_category_id');
            $table->dropConstrainedForeignId('category_id');
        });
    }
};

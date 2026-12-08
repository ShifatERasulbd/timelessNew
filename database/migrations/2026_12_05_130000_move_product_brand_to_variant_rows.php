<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

/**
 * Brand is chosen per colour, so it lives on each variant row (variant_rows[*].brand) instead of
 * a products column. A brand already saved on a product is copied to all of its colours first.
 */
return new class extends Migration
{
    public function up(): void
    {
        if (! Schema::hasColumn('products', 'brand')) {
            return;
        }

        DB::table('products')
            ->whereNotNull('brand')
            ->where('brand', '<>', '')
            ->get(['id', 'brand', 'variant_rows'])
            ->each(function ($product): void {
                $rows = json_decode((string) $product->variant_rows, true);
                if (! is_array($rows) || $rows === []) {
                    return;
                }

                foreach ($rows as &$row) {
                    if (is_array($row) && trim((string) ($row['brand'] ?? '')) === '') {
                        $row['brand'] = $product->brand;
                    }
                }
                unset($row);

                DB::table('products')->where('id', $product->id)->update([
                    'variant_rows' => json_encode($rows),
                ]);
            });

        Schema::table('products', function (Blueprint $table): void {
            $table->dropColumn('brand');
        });
    }

    public function down(): void
    {
        if (Schema::hasColumn('products', 'brand')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            $table->string('brand')->nullable()->after('sku');
        });

        // Best effort: a product gets the brand of its first colour that has one.
        DB::table('products')
            ->whereNotNull('variant_rows')
            ->get(['id', 'variant_rows'])
            ->each(function ($product): void {
                $rows = json_decode((string) $product->variant_rows, true);
                foreach (is_array($rows) ? $rows : [] as $row) {
                    $brand = is_array($row) ? trim((string) ($row['brand'] ?? '')) : '';
                    if ($brand !== '') {
                        DB::table('products')->where('id', $product->id)->update(['brand' => $brand]);

                        return;
                    }
                }
            });
    }
};

<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('products', 'has_personalizer')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            // Set in the admin: whether the product page offers "Start Personalizing".
            $table->boolean('has_personalizer')->default(false)->after('personalizer_design_areas');
        });

        // Products already set up with personalizer images keep their button.
        $configuredIds = DB::table('products')
            ->whereNotNull('color_personalizer_images')
            ->get(['id', 'color_personalizer_images'])
            ->filter(fn ($row): bool => ! empty(json_decode((string) $row->color_personalizer_images, true)))
            ->pluck('id');

        if ($configuredIds->isNotEmpty()) {
            DB::table('products')->whereIn('id', $configuredIds)->update(['has_personalizer' => true]);
        }
    }

    public function down(): void
    {
        if (! Schema::hasColumn('products', 'has_personalizer')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            $table->dropColumn('has_personalizer');
        });
    }
};

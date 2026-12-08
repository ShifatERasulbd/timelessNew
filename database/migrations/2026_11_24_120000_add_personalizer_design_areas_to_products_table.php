<?php

use Illuminate\Database\Migrations\Migration;
use Illuminate\Database\Schema\Blueprint;
use Illuminate\Support\Facades\Schema;

return new class extends Migration
{
    public function up(): void
    {
        if (Schema::hasColumn('products', 'personalizer_design_areas')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            // { "front": { "left", "top", "width", "height" }, "back": { ... } } as fractions (0-1) of
            // the personalizer canvas: the box customers can design in. A missing view uses the
            // default box from the customizer config.
            $table->json('personalizer_design_areas')->nullable()->after('color_personalizer_images');
        });
    }

    public function down(): void
    {
        if (! Schema::hasColumn('products', 'personalizer_design_areas')) {
            return;
        }

        Schema::table('products', function (Blueprint $table): void {
            $table->dropColumn('personalizer_design_areas');
        });
    }
};

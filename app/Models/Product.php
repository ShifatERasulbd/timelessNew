<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Factories\HasFactory;
use Illuminate\Database\Eloquent\Model;

class Product extends Model
{
    use HasFactory;

    protected $fillable = [
        'name',
        'slug',
        'sku',
        'available_products',
        'barcode',
        'color',
        'size',
        'description',
        'fit',
        'fabric_and_care',
        'product_features',
        'product_composition',
        'long_description',
        'additional_information',
       
        'stage_prices',
        'length',
        'width',
        'height',
        'cover_image',
        'size_chart_image',
        'size_chart_images',
        'image_gallery',
        'product_videos',
        'variant_rows',
        'color_variant_images',
        'color_variant_videos',
        'color_variant_size_charts',
        'color_personalizer_images',
        'personalizer_design_areas',
        'has_personalizer',
        'is_active',
        'category_id',
        'subcategory_id',
        'grand_child_id',
        'stock',
        'position',
        'show_on_best_sellers',
    ];

    protected function casts(): array
    {
        return [
            'available_products' => 'array',
            'color' => 'array',
            'product_features' => 'array',
            'stage_prices' => 'array',
            'image_gallery' => 'array',
            'size_chart_images' => 'array',
            'product_videos' => 'array',
            'variant_rows' => 'array',
            'color_variant_images' => 'array',
            'color_variant_videos' => 'array',
            'color_variant_size_charts' => 'array',
            'color_personalizer_images' => 'array',
            'personalizer_design_areas' => 'array',
            'has_personalizer' => 'boolean',
            'is_active' => 'boolean',

            'stock' => 'integer',
            'position' => 'integer',
            'show_on_best_sellers' => 'boolean',
        ];
    }

    /** Products shown on the storefront (the admin can disable a product to hide it). */
    public function scopeActive($query)
    {
        return $query->where('is_active', true);
    }

    public function category()
    {
        return $this->belongsTo(Category::class);
    }

    public function subCategory()
    {
        return $this->belongsTo(SubCategory::class, 'subcategory_id');
    }

    public function grandChild()
    {
        return $this->belongsTo(GrandChilds::class, 'grand_child_id');
    }

    /** The home-page "Shop by Industry" tiles this product is listed under. */
    public function industries()
    {
        return $this->belongsToMany(ShopByIndustryItem::class, 'product_industry', 'product_id', 'shop_by_industry_item_id');
    }
}

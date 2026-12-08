<?php

namespace App\Models;

use Illuminate\Database\Eloquent\Model;

class Personalization extends Model
{
    /**
     * Where the customer's original uploaded images are kept (one random folder per design,
     * recorded in meta.artwork_dir; each file in meta.artwork).
     */
    public const ARTWORK_DIRECTORY = 'uploads/personalizer/artwork';

    /** Most original images kept per design. */
    public const MAX_ARTWORK_FILES = 12;

    protected $fillable = [
        'user_id',
        'title',
        'image_path',
        'front_image_path',
        'back_image_path',
        'quantity',
        'unit_price',
        'total_price',
        'order_status',
        'meta',
    ];

    protected $casts = [
        'quantity' => 'integer',
        'unit_price' => 'decimal:2',
        'total_price' => 'decimal:2',
        'meta' => 'array',
    ];
}

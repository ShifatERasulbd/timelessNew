<?php

return [

    /*
    |--------------------------------------------------------------------------
    | Third Party Services
    |--------------------------------------------------------------------------
    |
    | This file is for storing the credentials for third party services such
    | as Mailgun, Postmark, AWS and more. This file provides the de facto
    | location for this type of information, allowing packages to have
    | a conventional file to locate the various service credentials.
    |
    */

    'postmark' => [
        'key' => env('POSTMARK_API_KEY'),
    ],

    'resend' => [
        'key' => env('RESEND_API_KEY'),
    ],

    'ses' => [
        'key' => env('AWS_ACCESS_KEY_ID'),
        'secret' => env('AWS_SECRET_ACCESS_KEY'),
        'region' => env('AWS_DEFAULT_REGION', 'us-east-1'),
    ],

    'slack' => [
        'notifications' => [
            'bot_user_oauth_token' => env('SLACK_BOT_USER_OAUTH_TOKEN'),
            'channel' => env('SLACK_BOT_USER_DEFAULT_CHANNEL'),
        ],
    ],

    // Card payments at checkout. The publishable key is sent to the browser (Stripe.js); the
    // secret key and the webhook's signing secret stay on the server.
    'stripe' => [
        'key' => env('STRIPE_KEY'),
        'secret' => env('STRIPE_SECRET'),
        'webhook_secret' => env('STRIPE_WEBHOOK_SECRET'),
        'currency' => strtolower(env('STRIPE_CURRENCY', 'usd')),
    ],

    'inventory' => [
        'base_url' => env('INVENTORY_API_BASE_URL'),
        'canada_api_key' => env('INVENTORY_CANADA_API_KEY'),
        'canada_warehouse_id' => env('INVENTORY_CANADA_WAREHOUSE_ID'),
        'verify_ssl' => env('INVENTORY_API_VERIFY_SSL'),
        'ca_bundle_path' => env('INVENTORY_API_CA_BUNDLE_PATH'),
    ],

];

<?php

namespace App\Support;

use App\Models\Order;
use App\Models\OrderItem;
use App\Models\Personalization;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;
use Throwable;

/**
 * The print files of an order's personalized products, in one folder per order:
 *
 *   public/uploads/orders/<order number>/<line>-<product>/
 *       original-01-<name>.png   the customer's uploaded images, exactly as uploaded (full resolution)
 *       preview-front.png        the design on the product, showing where everything goes
 *       preview-back.png
 *       details.txt              product, colour, size, quantity and each image's print size
 *
 * Each personalized line's `design` records its folder and files, so the admin can open them.
 */
class OrderPrintFiles
{
    public const DIRECTORY = 'uploads/orders';

    public function create(Order $order): void
    {
        $order->loadMissing('items');

        foreach ($order->items->values() as $index => $item) {
            $personalizationId = $item->design['personalization_id'] ?? null;
            if (! $personalizationId) {
                continue;
            }

            $personalization = Personalization::query()->find($personalizationId);
            if (! $personalization) {
                continue;
            }

            try {
                $this->createLineFolder($order, $item, $index + 1, $personalization);
            } catch (Throwable $exception) {
                // The order stands either way; the design's files are still on the personalization.
                report($exception);
            }
        }
    }

    private function createLineFolder(Order $order, OrderItem $item, int $line, Personalization $personalization): void
    {
        $folder = sprintf(
            '%s/%s/%d-%s',
            self::DIRECTORY,
            preg_replace('/[^A-Za-z0-9-]/', '', (string) $order->order_number) ?: 'order-' . $order->id,
            $line,
            Str::limit(Str::slug($item->name), 60, '') ?: 'product',
        );
        File::ensureDirectoryExists(public_path($folder), 0755);

        $files = [];
        $meta = $personalization->meta ?? [];

        foreach (array_values($meta['artwork'] ?? []) as $number => $artwork) {
            $source = $this->artworkFile($artwork['path'] ?? null);
            if (! $source) {
                continue;
            }

            $name = sprintf('original-%02d-%s', $number + 1, preg_replace('/^\d+-/', '', basename($source)));
            File::copy($source, public_path("$folder/$name"));
            $files[] = [
                'kind' => 'original',
                'name' => $name,
                'label' => $artwork['name'] ?? $name,
                'url' => "/$folder/$name",
                'width' => $artwork['width'] ?? null,
                'height' => $artwork['height'] ?? null,
            ];
        }

        $previews = [
            'front' => $personalization->front_image_path ?: ($meta['front_image_path'] ?? $personalization->image_path),
            'back' => $personalization->back_image_path ?: ($meta['back_image_path'] ?? null),
        ];
        foreach ($previews as $side => $path) {
            $source = is_string($path) && str_starts_with($path, 'uploads/personalizer/') ? public_path($path) : null;
            if (! $source || ! is_file($source)) {
                continue;
            }

            $name = "preview-$side.png";
            File::copy($source, public_path("$folder/$name"));
            $files[] = ['kind' => 'preview', 'name' => $name, 'label' => ucfirst($side) . ' preview', 'url' => "/$folder/$name"];
        }

        File::put(public_path("$folder/details.txt"), $this->details($order, $item, $line, $meta, $files));
        $files[] = ['kind' => 'details', 'name' => 'details.txt', 'label' => 'Order details', 'url' => "/$folder/details.txt"];

        $item->update(['design' => [...($item->design ?? []), 'folder' => $folder, 'files' => $files]]);
    }

    /** An original image's absolute path, only from the personalizer's own artwork folders. */
    private function artworkFile(?string $path): ?string
    {
        if (! is_string($path)
            || ! preg_match('#^' . preg_quote(Personalization::ARTWORK_DIRECTORY, '#') . '/[a-z0-9]{32}/[A-Za-z0-9._-]+$#', $path)) {
            return null;
        }

        $absolute = public_path($path);

        return is_file($absolute) ? $absolute : null;
    }

    private function details(Order $order, OrderItem $item, int $line, array $meta, array $files): string
    {
        $text = [
            "Order {$order->order_number}, line {$line}",
            'Placed: ' . optional($order->created_at)->toDateTimeString(),
            '',
            "Product:  {$item->name}",
            'Color:    ' . ($item->color ?: '-'),
            'Size:     ' . ($item->size ?: '-'),
            "Quantity: {$item->quantity}",
            '',
            'Original images (as uploaded by the customer, full resolution):',
        ];

        $originals = array_values(array_filter($files, fn (array $file) => $file['kind'] === 'original'));
        foreach ($originals as $file) {
            $pixels = $file['width'] && $file['height'] ? " - {$file['width']} x {$file['height']} px" : '';
            $text[] = "  {$file['name']}  ({$file['label']}){$pixels}";
        }
        if (! $originals) {
            $text[] = '  (none: the design has only text or shapes, or the images were not uploaded)';
        }

        $layers = $meta['image_layers'] ?? [];
        if ($layers) {
            $text[] = '';
            $text[] = 'Image placement (see the previews):';
            foreach ($layers as $layer) {
                $text[] = '  ' . $this->placement($layer, $originals);
            }
        }

        $components = $meta['component_prices'] ?? [];
        if ($components) {
            $text[] = '';
            $text[] = 'Design elements:';
            foreach ($components as $component) {
                $text[] = sprintf(
                    '  %s - %s: %s (%s sq in)',
                    ucfirst((string) ($component['view'] ?? '')),
                    $component['type'] ?? 'element',
                    $component['label'] ?? '',
                    $component['area_sq_in'] ?? '?',
                );
            }
        }

        return implode(PHP_EOL, $text) . PHP_EOL;
    }

    /** One image's side, print size, effective resolution, rotation and centre. */
    private function placement(array $layer, array $originals): string
    {
        $parts = [ucfirst((string) ($layer['view'] ?? '')) . ': ' . ($layer['name'] ?? 'Uploaded image')];

        $widthIn = (float) ($layer['width_in'] ?? 0);
        $heightIn = (float) ($layer['height_in'] ?? 0);
        if ($widthIn > 0 && $heightIn > 0) {
            $parts[] = sprintf('prints %.2f x %.2f in', $widthIn, $heightIn);

            // Same image name: its pixels over the printed width.
            $original = collect($originals)->firstWhere('label', $layer['name'] ?? null);
            if ($original && $original['width']) {
                $parts[] = sprintf('about %d DPI', round($original['width'] / $widthIn));
            }
        }

        if (! empty($layer['rotate_deg'])) {
            $parts[] = sprintf('rotated %s deg', $layer['rotate_deg']);
        }
        // Images are placed by their centre in the personalizer.
        if (isset($layer['position_left_percent'], $layer['position_top_percent'])) {
            $parts[] = sprintf(
                'centred %s%% across and %s%% down the print area',
                $layer['position_left_percent'],
                $layer['position_top_percent'],
            );
        }

        return implode(', ', $parts);
    }
}

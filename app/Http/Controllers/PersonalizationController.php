<?php

namespace App\Http\Controllers;

use App\Models\Personalization;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Support\Facades\File;
use Illuminate\Support\Str;

class PersonalizationController extends Controller
{
    public function index(): JsonResponse
    {
        $items = Personalization::query()
            ->latest()
            ->get()
            ->map(fn (Personalization $record) => $this->transformRecord($record));

        return response()->json($items);
    }

    public function show(Personalization $personalization): JsonResponse
    {
        return response()->json($this->transformRecord($personalization));
    }

    public function store(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'title' => ['nullable', 'string', 'max:255'],
            'image' => ['required', 'string'],
            'front_image' => ['nullable', 'string'],
            'back_image' => ['nullable', 'string'],
            'meta' => ['nullable', 'array'],
            'quantity' => ['nullable', 'integer', 'min:1', 'max:99'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'total_price' => ['nullable', 'numeric', 'min:0'],
            'order_status' => ['nullable', 'string', 'max:50'],
        ]);

        $path = $this->decodeAndStoreImage($validated['image']);
        if (!$path) {
            return response()->json(['message' => 'Invalid image data.'], 422);
        }

        $meta = $validated['meta'] ?? [];

        $frontImageData = $validated['front_image'] ?? null;
        $backImageData = $validated['back_image'] ?? null;

        if (!$frontImageData && !empty($validated['meta']['front_image'])) {
            $frontImageData = $validated['meta']['front_image'];
        }

        if (!$backImageData && !empty($validated['meta']['back_image'])) {
            $backImageData = $validated['meta']['back_image'];
        }

        $frontPath = null;
        $backPath = null;

        if (!empty($frontImageData)) {
            $frontPath = $this->decodeAndStoreImage($frontImageData);
            if (!$frontPath) {
                return response()->json(['message' => 'Invalid front image data.'], 422);
            }
        }

        if (!empty($backImageData)) {
            $backPath = $this->decodeAndStoreImage($backImageData);
            if (!$backPath) {
                return response()->json(['message' => 'Invalid back image data.'], 422);
            }
        }

        unset($meta['front_image'], $meta['back_image'], $meta['front_image_path'], $meta['back_image_path']);

        $quantity = max(1, (int) ($validated['quantity'] ?? 1));
        $unitPrice = (float) ($validated['unit_price'] ?? 0);
        $totalPrice = array_key_exists('total_price', $validated)
            ? (float) $validated['total_price']
            : $unitPrice * $quantity;
        $orderStatus = trim((string) ($validated['order_status'] ?? 'pending'));
        if ($orderStatus === '') {
            $orderStatus = 'pending';
        }

        $record = Personalization::query()->create([
            'user_id' => $request->user()?->id,
            'title' => $validated['title'] ?? 'Customized Product Design',
            'image_path' => $path,
            'front_image_path' => $frontPath,
            'back_image_path' => $backPath,
            'quantity' => $quantity,
            'unit_price' => $unitPrice,
            'total_price' => $totalPrice,
            'order_status' => strtolower($orderStatus),
            'meta' => $meta,
        ]);

        return response()->json([
            'message' => 'Design saved successfully.',
            'data' => $this->transformRecord($record),
        ], 201);
    }

    /**
     * Keeps one of the customer's original uploaded images with the saved design, exactly as
     * uploaded (full resolution), for printing. Only while the design hasn't been ordered.
     */
    public function storeArtwork(Request $request, Personalization $personalization): JsonResponse
    {
        $validated = $request->validate([
            // Raster images only: an SVG served from this site could carry script.
            'file' => ['required', 'file', 'mimes:jpg,jpeg,png,webp,gif', 'max:51200'],
            'name' => ['nullable', 'string', 'max:255'],
        ]);

        if (strtolower((string) $personalization->order_status) !== 'pending') {
            return response()->json(['message' => 'This design has already been ordered.'], 409);
        }

        $saved = DB::transaction(function () use ($validated, $personalization) {
            $record = Personalization::query()->lockForUpdate()->findOrFail($personalization->id);
            $meta = $record->meta ?? [];
            $artwork = $meta['artwork'] ?? [];
            if (count($artwork) >= Personalization::MAX_ARTWORK_FILES) {
                return null;
            }

            $directory = $meta['artwork_dir'] ?? Personalization::ARTWORK_DIRECTORY . '/' . Str::lower(Str::random(32));
            $file = $validated['file'];
            $originalName = trim($validated['name'] ?? '') ?: $file->getClientOriginalName();
            $baseName = Str::limit(Str::slug(pathinfo($originalName, PATHINFO_FILENAME)), 60, '') ?: 'image';
            // The extension follows the file's content, not the name it was uploaded with.
            $fileName = sprintf('%02d-%s.%s', count($artwork) + 1, $baseName, $file->guessExtension() ?: 'png');
            $file->move(public_path($directory), $fileName);

            $path = $directory . '/' . $fileName;
            $size = @getimagesize(public_path($path)) ?: [null, null];
            $entry = [
                'name' => Str::limit($originalName, 255, ''),
                'path' => $path,
                'width' => $size[0],
                'height' => $size[1],
                'bytes' => filesize(public_path($path)) ?: null,
            ];

            $record->update(['meta' => [...$meta, 'artwork_dir' => $directory, 'artwork' => [...$artwork, $entry]]]);

            return $entry;
        });

        if (! $saved) {
            return response()->json(['message' => 'This design already keeps the most original images it can.'], 422);
        }

        return response()->json([
            'message' => 'Original image saved.',
            'data' => [...$saved, 'url' => '/' . $saved['path']],
        ], 201);
    }

    public function update(Request $request, Personalization $personalization): JsonResponse
    {
        $validated = $request->validate([
            'title' => ['nullable', 'string', 'max:255'],
            'meta' => ['nullable', 'array'],
            'quantity' => ['nullable', 'integer', 'min:1', 'max:99'],
            'unit_price' => ['nullable', 'numeric', 'min:0'],
            'total_price' => ['nullable', 'numeric', 'min:0'],
            'order_status' => ['nullable', 'string', 'max:50'],
        ]);

        $meta = $personalization->meta ?? [];
        if (array_key_exists('meta', $validated) && is_array($validated['meta'])) {
            $meta = array_merge($meta, $validated['meta']);
        }

        $quantity = array_key_exists('quantity', $validated)
            ? max(1, (int) $validated['quantity'])
            : ($personalization->quantity ?? 1);

        $unitPrice = array_key_exists('unit_price', $validated)
            ? (float) $validated['unit_price']
            : (float) ($personalization->unit_price ?? 0);

        $totalPrice = array_key_exists('total_price', $validated)
            ? (float) $validated['total_price']
            : $unitPrice * $quantity;

        $orderStatus = array_key_exists('order_status', $validated)
            ? strtolower(trim((string) $validated['order_status']))
            : (string) ($personalization->order_status ?? 'pending');
        if ($orderStatus === '') {
            $orderStatus = 'pending';
        }

        unset($meta['quantity']);

        $personalization->update([
            'title' => $validated['title'] ?? $personalization->title,
            'quantity' => $quantity,
            'unit_price' => $unitPrice,
            'total_price' => $totalPrice,
            'order_status' => $orderStatus,
            'meta' => $meta,
        ]);

        return response()->json([
            'message' => 'Personalization order updated successfully.',
            'data' => $this->transformRecord($personalization->fresh()),
        ]);
    }

    public function confirm(Personalization $personalization): JsonResponse
    {
        $personalization->update(['order_status' => 'confirmed']);

        return response()->json([
            'message' => 'Order placed successfully.',
            'data' => $this->transformRecord($personalization->fresh()),
        ]);
    }

    public function destroy(Personalization $personalization): JsonResponse
    {
        if ($personalization->image_path) {
            $abs = public_path($personalization->image_path);
            if (file_exists($abs)) @unlink($abs);
        }

        $frontPath = $personalization->front_image_path ?: ($personalization->meta['front_image_path'] ?? null);
        if ($frontPath) {
            $abs = public_path($frontPath);
            if (file_exists($abs)) @unlink($abs);
        }

        $backPath = $personalization->back_image_path ?: ($personalization->meta['back_image_path'] ?? null);
        if ($backPath) {
            $abs = public_path($backPath);
            if (file_exists($abs)) @unlink($abs);
        }

        // The original images (orders keep their own copies in their print-file folders).
        $artworkDir = $personalization->meta['artwork_dir'] ?? null;
        if (is_string($artworkDir) && preg_match('#^' . preg_quote(Personalization::ARTWORK_DIRECTORY, '#') . '/[a-z0-9]{32}$#', $artworkDir)) {
            File::deleteDirectory(public_path($artworkDir));
        }

        $personalization->delete();

        return response()->json([
            'message' => 'Personalization order deleted successfully.',
        ]);
    }

    private function transformRecord(Personalization $record): array
    {
        $meta = $record->meta ?? [];
        $frontImagePath = $record->front_image_path ?: ($meta['front_image_path'] ?? null);
        $backImagePath = $record->back_image_path ?: ($meta['back_image_path'] ?? null);
        $quantity = $record->quantity ?? ($meta['quantity'] ?? 1);
        $unitPrice = (float) ($record->unit_price ?? ($meta['unit_price'] ?? 0));
        $totalPrice = (float) ($record->total_price ?? ($unitPrice * max(1, (int) $quantity)));
        $orderStatus = $record->order_status ?? ($meta['order_status'] ?? 'pending');

        return [
            'id' => $record->id,
            'user_id' => $record->user_id,
            'title' => $record->title,
            'image_path' => $record->image_path,
            'image_url' => '/' . $record->image_path,
            'front_image_url' => $frontImagePath ? '/' . $frontImagePath : '/' . $record->image_path,
            'back_image_url' => $backImagePath ? '/' . $backImagePath : null,
            'quantity' => (int) $quantity,
            'unit_price' => round($unitPrice, 2),
            'total_price' => round($totalPrice, 2),
            'order_status' => strtolower((string) $orderStatus),
            'meta' => $meta,
            'created_at' => optional($record->created_at)?->toISOString(),
            'updated_at' => optional($record->updated_at)?->toISOString(),
        ];
    }

    private function decodeAndStoreImage(string $image): ?string
    {
        if (!preg_match('/^data:image\/(png|jpeg|jpg);base64,/', $image)) {
            return null;
        }

        $base64 = preg_replace('/^data:image\/(png|jpeg|jpg);base64,/', '', $image);
        $binary = base64_decode(str_replace(' ', '+', $base64), true);

        if ($binary === false) {
            return null;
        }

        $fileName = 'order-design-' . Str::uuid() . '.png';
        $relativePath = 'uploads/personalizer/order/' . $fileName;
        $absolutePath = public_path($relativePath);

        if (!is_dir(dirname($absolutePath))) {
            mkdir(dirname($absolutePath), 0755, true);
        }

        file_put_contents($absolutePath, $binary);

        return $relativePath;
    }
}

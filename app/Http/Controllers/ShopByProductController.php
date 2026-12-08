<?php

namespace App\Http\Controllers;


use App\Models\GrandChilds;
use App\Models\ShpByProduct;
use App\Models\ShpByProductItem;
use App\Models\SubCategory;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\File;

class ShopByProductController extends Controller
{
    private const ITEM_RELATIONS = [
        'category:id,name,slug',
        'subCategory:id,name,slug,category_id',
        'grandChild:id,name,slug,sub_category_id',
    ];

    private const LINK_FIELDS = ['category_id', 'sub_category_id', 'grand_child_id'];

    public function publicShow(): JsonResponse
    {
        return $this->sectionResponse();
    }

    public function show(): JsonResponse
    {
        return $this->sectionResponse();
    }

    public function updateSection(Request $request): JsonResponse
    {
        $validated = $request->validate([
            'title' => ['nullable', 'string', 'max:255'],
            'subtitle' => ['nullable', 'string'],
        ]);

        $section = $this->resolveSection();
        $section->update([
            'title' => $validated['title'] ?? '',
            'subtitle' => $validated['subtitle'] ?? '',
        ]);

        return response()->json($section->fresh());
    }

    public function storeItem(Request $request): JsonResponse
    {
        $validated = $request->validate($this->itemRules());

        if ($request->hasFile('image')) {
            $validated['image'] = $this->storeImage($request->file('image'));
        }

        $section = $this->resolveSection();
        $item = $section->items()->create([
            'title' => $validated['title'] ?? '',
            'image' => $validated['image'] ?? null,
            'sort_order' => (int) ($validated['sort_order'] ?? ($section->items()->max('sort_order') + 1)),
            ...$this->resolveLinks($validated),
        ]);

        return response()->json($item->fresh(self::ITEM_RELATIONS), 201);
    }

    public function updateItem(Request $request, ShpByProductItem $item): JsonResponse
    {
        $validated = $request->validate($this->itemRules());

        if ($request->hasFile('image')) {
            if ($item->image) {
               $this->deleteImageIfExists($item->image);
            }

            $validated['image'] = $this->storeImage($request->file('image'));
        }

        // Only touch the shop link when the client sent it, so partial updates keep the existing one.
        if ($request->hasAny(self::LINK_FIELDS)) {
            $validated = [...$validated, ...$this->resolveLinks($validated)];
        }

        $item->update($validated);

        return response()->json($item->fresh(self::ITEM_RELATIONS));
    }

    public function destroyItem(ShpByProductItem $item): JsonResponse
    {
        if ($item->image) {
            $this->deleteImageIfExists($item->image);
        }
        $item->delete();

        return response()->json($item);
    }

    private function sectionResponse(): JsonResponse
    {
        $section = $this->resolveSection()->load(
            array_map(fn (string $relation) => 'items.' . $relation, self::ITEM_RELATIONS)
        );

        return response()->json([
            'id' => $section->id,
            'title' => $section->title,
            'subtitle' => $section->subtitle,
            'items' => $section->items,
        ]);
    }

    private function itemRules(): array
    {
        return [
            'title' => ['nullable', 'string', 'max:255'],
            'image' => ['nullable', 'image', 'mimes:jpeg,png,jpg,gif,webp', 'max:4096'],
            'sort_order' => ['nullable', 'integer', 'min:0'],
            'category_id' => ['nullable', 'integer', 'exists:categories,id'],
            'sub_category_id' => ['nullable', 'integer', 'exists:sub_categories,id'],
            'grand_child_id' => ['nullable', 'integer', 'exists:grand_childs,id'],
        ];
    }

    /**
     * The card links to /{category}/{sub-category}/{grand-child}. Parents are derived from
     * the deepest level chosen, so the three slugs always form a valid path.
     */
    private function resolveLinks(array $validated): array
    {
        $categoryId = $validated['category_id'] ?? null;
        $subCategoryId = $validated['sub_category_id'] ?? null;
        $grandChildId = $validated['grand_child_id'] ?? null;

        if ($grandChildId) {
            $subCategoryId = GrandChilds::query()->whereKey($grandChildId)->value('sub_category_id');
        }

        if ($subCategoryId) {
            $categoryId = SubCategory::query()->whereKey($subCategoryId)->value('category_id');
        }

        return [
            'category_id' => $categoryId,
            'sub_category_id' => $subCategoryId,
            'grand_child_id' => $grandChildId,
        ];
    }

    private function resolveSection(): ShpByProduct
    {
        return ShpByProduct::query()->firstOrCreate([], [
            'title' => '',
            'subtitle' => '',
        ]);
    }

    private function storeImage($image): string
    {
        $directory = public_path('uploads/shop-by-product/');
        File::ensureDirectoryExists($directory);

        $name = time() . '_' . uniqid('shop_by_product_', true) . '.' . $image->getClientOriginalExtension();
        $image->move($directory, $name);

        return 'uploads/shop-by-product/' . $name;
    }

    private function deleteImageIfExists($imagePath): void
    {
        $fullPath = public_path($imagePath);
        if (File::exists($fullPath)) {
            File::delete($fullPath);
        }
    }
}

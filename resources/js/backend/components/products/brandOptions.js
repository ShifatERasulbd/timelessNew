// Brands a colour of a product can belong to. Keep in step with ProductController::BRAND_OPTIONS,
// which rejects any other value.
export const BRAND_OPTIONS = ['1971co', 'Timeless', 'Chef Works'];

// Brand is chosen per colour and stored on each variant row: { [colorId]: brand } from the rows.
export function getBrandByColor(rows = []) {
    const map = {};

    rows.forEach((row) => {
        const color = String(row?.color ?? '').trim();
        const brand = String(row?.brand ?? '').trim();

        if (color && brand && !map[color]) {
            map[color] = brand;
        }
    });

    return map;
}

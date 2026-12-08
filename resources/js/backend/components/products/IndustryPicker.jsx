import { Label } from '@/components/ui/label';

/**
 * Tick the home page's "Shop by Industry" tiles a product belongs to. Clicking a tile on the
 * storefront opens the shop showing only the products ticked for it. A product can be in several.
 */
export default function IndustryPicker({
    industryOptions = [],
    selectedIds = [],
    onToggle,
    isLoading = false,
    disabled = false,
    error = '',
}) {
    const selected = Array.isArray(selectedIds) ? selectedIds : [];

    return (
        <div className="space-y-2">
            <div>
                <Label>Industries</Label>
                <p className="mt-1 text-xs text-muted-foreground">
                    Lists this product under the ticked tiles in the home page&apos;s Shop by Industry section.
                </p>
            </div>

            {industryOptions.length ? (
                <div className="flex flex-wrap gap-2">
                    {industryOptions.map((industry) => {
                        const isChecked = selected.includes(industry.id);
                        const inputId = `product-industry-${industry.id}`;

                        return (
                            <label
                                key={industry.id}
                                htmlFor={inputId}
                                className={`flex cursor-pointer items-center gap-2 rounded-md border px-3 py-2 text-sm transition-colors ${
                                    isChecked ? 'border-primary bg-primary/5' : 'bg-muted/10 hover:bg-muted/30'
                                }`}
                            >
                                <input
                                    id={inputId}
                                    type="checkbox"
                                    checked={isChecked}
                                    onChange={() => onToggle?.(industry.id)}
                                    disabled={disabled}
                                    className="h-4 w-4"
                                />
                                {industry.title || `Industry #${industry.id}`}
                            </label>
                        );
                    })}
                </div>
            ) : (
                <p className="text-xs text-muted-foreground">
                    {isLoading
                        ? 'Loading industries...'
                        : 'No industries yet. Add them in the Shop by Industry section of the home page builder.'}
                </p>
            )}

            {error ? <p className="text-xs text-destructive">{error}</p> : null}
        </div>
    );
}

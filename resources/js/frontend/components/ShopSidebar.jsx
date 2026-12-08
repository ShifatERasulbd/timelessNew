import { Check, ChevronDown } from 'lucide-react';
import { useState } from 'react';
import { Link } from 'react-router-dom';

import { categoryShopPath } from '../../utils/shopPaths';

const rowClass = 'flex w-full items-center gap-2 text-left text-[0.88rem] leading-5 text-zinc-950 transition-opacity hover:opacity-70';

function FilterSection({ title, defaultOpen = true, children }) {
    const [open, setOpen] = useState(defaultOpen);

    return (
        <div className="border-t border-zinc-950">
            <button
                type="button"
                onClick={() => setOpen((previous) => !previous)}
                aria-expanded={open}
                className="flex w-full items-center justify-between gap-3 py-5 text-left"
            >
                <span className="text-[0.95rem] font-semibold text-zinc-950">{title}</span>
                <ChevronDown
                    className={`size-[18px] shrink-0 text-zinc-950 transition-transform ${open ? 'rotate-180' : ''}`}
                    strokeWidth={2.25}
                />
            </button>

            {open ? <div className="pb-7">{children}</div> : null}
        </div>
    );
}

function EmptyOption({ children }) {
    return <p className="text-[0.85rem] text-zinc-400">{children}</p>;
}

function CheckboxMark({ checked }) {
    return (
        <span
            className={`flex size-[14px] shrink-0 items-center justify-center rounded-[2px] border ${
                checked ? 'border-zinc-950 bg-zinc-950' : 'border-zinc-500 bg-white'
            }`}
            aria-hidden="true"
        >
            {checked ? <Check className="size-[11px] text-white" strokeWidth={3.5} /> : null}
        </span>
    );
}

function OptionLabel({ label, count }) {
    return (
        <span className="min-w-0">
            {label}
            {count !== undefined ? <span className="ml-1 text-zinc-500">({count})</span> : null}
        </span>
    );
}

function BrandFilter({ options, selected, onToggle }) {
    return (
        <ul className="space-y-2.5">
            {options.map((option) => {
                const isSelected = selected.includes(option.key);

                return (
                    <li key={option.key}>
                        <button
                            type="button"
                            role="checkbox"
                            aria-checked={isSelected}
                            onClick={() => onToggle(option.key)}
                            className={rowClass}
                        >
                            <CheckboxMark checked={isSelected} />
                            <OptionLabel label={option.label} count={option.count} />
                        </button>
                    </li>
                );
            })}
        </ul>
    );
}

function SizeFilter({ options, selected, onToggle }) {
    return (
        <div className="grid grid-cols-3 gap-2">
            {options.map((option) => {
                const isSelected = selected.includes(option.key);

                return (
                    <button
                        key={option.key}
                        type="button"
                        onClick={() => onToggle(option.key)}
                        aria-pressed={isSelected}
                        className={`flex h-11 items-center justify-center rounded-[2px] border px-1 text-[0.85rem] transition-colors ${
                            isSelected
                                ? 'border-zinc-950 bg-zinc-950 text-white'
                                : 'border-[#dbd9d9] bg-white text-zinc-950 hover:border-zinc-950'
                        }`}
                    >
                        {option.label}
                    </button>
                );
            })}
        </div>
    );
}

function ColourFilter({ options, selected, onToggle }) {
    return (
        <div className="flex flex-wrap gap-1.5">
            {options.map((option) => {
                const isSelected = selected.includes(option.key);
                const name = `${option.label} (${option.count})`;

                return (
                    <button
                        key={option.key}
                        type="button"
                        onClick={() => onToggle(option.key)}
                        aria-pressed={isSelected}
                        aria-label={name}
                        title={name}
                        className={`size-[34px] shrink-0 rounded-full border border-[#dbd9d9] transition-transform hover:scale-105 ${
                            isSelected ? 'ring-2 ring-zinc-950 ring-offset-2' : ''
                        }`}
                        style={{ backgroundColor: option.value }}
                    />
                );
            })}
        </div>
    );
}

// Category levels as checkboxes: the current level is ticked, and unticking it goes up one level.
function ProductTypeFilter({ categories, categorySlug, subCategorySlug, grandChildSlug, counts }) {
    // Until the products load there are no counts: list every level without them.
    const countOf = (key) => (counts ? counts.get(key) ?? 0 : undefined);
    // Levels with no products are left out, unless it's the one being viewed.
    const isListed = (key, isCurrent) => !counts || isCurrent || countOf(key) > 0;

    const rows = [];
    categories.forEach((category) => {
        const inCategory = category.slug === categorySlug;
        const categoryCurrent = inCategory && !subCategorySlug;
        const categoryKey = category.slug;

        if (isListed(categoryKey, inCategory)) {
            rows.push({
                key: `c-${category.id}`,
                depth: 0,
                label: category.name,
                count: countOf(categoryKey),
                checked: categoryCurrent,
                to: categoryCurrent ? '/shop' : categoryShopPath(category),
            });
        }

        (Array.isArray(category.sub_categories) ? category.sub_categories : []).forEach((subCategory) => {
            const inSubCategory = inCategory && subCategory.slug === subCategorySlug;
            const subCategoryCurrent = inSubCategory && !grandChildSlug;
            const subCategoryKey = `${categoryKey}/${subCategory.slug}`;

            if (isListed(subCategoryKey, inSubCategory)) {
                rows.push({
                    key: `s-${subCategory.id}`,
                    depth: 1,
                    label: subCategory.name,
                    count: countOf(subCategoryKey),
                    checked: subCategoryCurrent,
                    to: subCategoryCurrent ? categoryShopPath(category) : categoryShopPath(category, subCategory),
                });
            }

            (Array.isArray(subCategory.grand_childs) ? subCategory.grand_childs : []).forEach((grandChild) => {
                const grandChildCurrent = inSubCategory && grandChild.slug === grandChildSlug;
                const grandChildKey = `${subCategoryKey}/${grandChild.slug}`;

                if (isListed(grandChildKey, grandChildCurrent)) {
                    rows.push({
                        key: `g-${grandChild.id}`,
                        depth: 2,
                        label: grandChild.name,
                        count: countOf(grandChildKey),
                        checked: grandChildCurrent,
                        to: grandChildCurrent
                            ? categoryShopPath(category, subCategory)
                            : categoryShopPath(category, subCategory, grandChild),
                    });
                }
            });
        });
    });

    if (!rows.length) return <EmptyOption>No product types available.</EmptyOption>;

    return (
        <ul className="space-y-2.5">
            {rows.map((row) => (
                // Nested levels line up under their parent's label.
                <li key={row.key} style={{ paddingLeft: `${row.depth * 22}px` }}>
                    <Link
                        to={row.to}
                        role="checkbox"
                        aria-checked={row.checked}
                        className={rowClass}
                    >
                        <CheckboxMark checked={row.checked} />
                        <OptionLabel label={row.label} count={row.count} />
                    </Link>
                </li>
            ))}
        </ul>
    );
}

export default function ShopSidebar({
    categories = [],
    categorySlug = '',
    subCategorySlug = '',
    grandChildSlug = '',
    productTypeCounts = null,
    brandOptions = [],
    selectedBrands = [],
    onToggleBrand,
    colourOptions = [],
    selectedColours = [],
    onToggleColour,
    sizeOptions = [],
    selectedSizes = [],
    onToggleSize,
    hasActiveFilters = false,
    onClearAll,
}) {
    return (
        <aside className="lg:pl-11">
            <div className="flex items-baseline justify-between gap-3 pb-6">
                <h2 className="text-[1.05rem] font-semibold uppercase text-zinc-950">Filters</h2>
                {hasActiveFilters ? (
                    <button
                        type="button"
                        onClick={onClearAll}
                        className="text-[0.8rem] text-zinc-500 underline underline-offset-4 transition-colors hover:text-zinc-950"
                    >
                        Clear all
                    </button>
                ) : null}
            </div>

            {/* A filter with nothing to pick from (e.g. no product has a brand yet) is left out. */}
            <div className="border-b border-zinc-950">
                {brandOptions.length ? (
                    <FilterSection title="Brand">
                        <BrandFilter options={brandOptions} selected={selectedBrands} onToggle={onToggleBrand} />
                    </FilterSection>
                ) : null}

                {sizeOptions.length ? (
                    <FilterSection title="Size">
                        <SizeFilter options={sizeOptions} selected={selectedSizes} onToggle={onToggleSize} />
                    </FilterSection>
                ) : null}

                {colourOptions.length ? (
                    <FilterSection title="Colour Family">
                        <ColourFilter options={colourOptions} selected={selectedColours} onToggle={onToggleColour} />
                    </FilterSection>
                ) : null}

                <FilterSection title="Product Type">
                    <ProductTypeFilter
                        categories={categories}
                        categorySlug={categorySlug}
                        subCategorySlug={subCategorySlug}
                        grandChildSlug={grandChildSlug}
                        counts={productTypeCounts}
                    />
                </FilterSection>
            </div>
        </aside>
    );
}

"use client";

import { useState } from "react";
import type { CategoryId, Product } from "@/lib/products";

type CatalogProps = {
  categories: { id: CategoryId; name: string }[];
  products: Product[];
  enquiryUrl?: string;
};

const specificationLabels: Record<CategoryId, string[]> = {
  laptops: ["Processor", "RAM", "SSD", "Screen size", "Touch / non touch", "RAM upgrade option"],
  desktops: ["Processor", "RAM", "SSD", "Wi-Fi"],
  monitors: ["Resolution", "Ports", "Refresh rate", "Stand type"],
  accessories: ["Category", "Series"],
};

const displayLabels: Record<string, string> = {
  "Touch / non touch": "Touchscreen",
  "RAM upgrade option": "Upgradeable RAM",
  "RAM upgrade": "Upgradeable RAM",
  "Qty": "Listed quantity",
  "Category": "Product type",
  "Stand type": "Stand",
};

function displayValue(value: string) {
  if (value.toLowerCase() === "yes") return "Yes";
  if (value.toLowerCase() === "no") return "No";
  if (value === "NO Stand") return "Stand not included";
  if (value === "NOrmal Stand") return "Standard stand";
  if (value === "360 Touch") return "360° touchscreen";
  return value.replace(/(\d)(GB|Hz|W)\b/g, "$1 $2");
}

function specification(product: Product, label: string) {
  return product.details.find((detail) => detail.label === label)?.value;
}

function capacityInGB(value?: string) {
  const match = value?.match(/(\d+(?:\.\d+)?)\s*(GB|TB)\b/i);
  if (match) return Number(match[1]) * (match[2].toUpperCase() === "TB" ? 1000 : 1);
}

function yesOrNo(value?: string) {
  const normalized = value?.trim().toLowerCase();
  if (normalized === "yes" || normalized === "360 touch") return 1;
  if (normalized === "no") return 0;
}

type SortValue = number | string | undefined;

const sortFields = {
  brand: { label: "Brand", value: (product) => product.brand },
  model: { label: "Model", value: (product) => specification(product, "Model") ?? product.model },
  series: { label: "Series", value: (product) => specification(product, "Series") },
  ram: { label: "RAM", value: (product) => capacityInGB(specification(product, "RAM")) },
  ssd: { label: "SSD", value: (product) => capacityInGB(specification(product, "SSD")) },
  screen: { label: "Screen size", value: (product) => Number(specification(product, "Screen size")?.match(/^\d+(?:\.\d+)?/)?.[0]) || undefined },
  touch: { label: "Touchscreen", value: (product) => yesOrNo(specification(product, "Touch / non touch")) },
  backlight: { label: "Keyboard backlight", value: (product) => yesOrNo(specification(product, "Keyboard backlight")) },
  generation: { label: "Processor generation", value: (product) => Number(specification(product, "Processor")?.match(/\b(\d+)(?:st|nd|rd|th)\b/i)?.[1]) || undefined },
  price: { label: "Price", value: (product) => Number(product.price.replace(/[^0-9]/g, "")) },
  quantity: { label: "Stock quantity", value: (product) => product.qty },
} satisfies Record<string, { label: string; value: (product: Product) => SortValue }>;

type SortField = keyof typeof sortFields;
const sortKeys = Object.keys(sortFields) as SortField[];
const names = new Intl.Collator("en-IN", { numeric: true, sensitivity: "base" });

function compareValues(left: SortValue, right: SortValue, descending: boolean) {
  if (left === undefined) return right === undefined ? 0 : 1;
  if (right === undefined) return -1;
  const comparison = typeof left === "number" && typeof right === "number"
    ? left - right
    : names.compare(String(left), String(right));
  return descending ? -comparison : comparison;
}

export function Catalog({ categories, products, enquiryUrl }: CatalogProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState<SortField | "listed">("listed");
  const [direction, setDirection] = useState("ascending");
  const terms = query.trim().toLowerCase().split(/\s+/);
  const matches = products.filter((product) => {
    const categoryName = categories.find(({ id }) => id === product.category)?.name;
    const searchable = [
      categoryName, product.brand, product.model, product.condition,
      ...product.details.flatMap(({ label, value }) => [`${label} ${value}`, `${label} ${displayValue(value)}`]),
    ].join(" ").toLowerCase();

    return terms.every((term) => searchable.includes(term));
  });

  if (sort !== "listed") {
    const getValue = sortFields[sort].value;
    matches.sort((a, b) => compareValues(getValue(a), getValue(b), direction === "descending"));
  }

  return (
    <>
      <div className="catalogue-tools" role="search" aria-label="Product catalogue">
        <label className="search-field">
          Search products
          <input type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder="Try ThinkPad, 16 GB or HDMI" />
        </label>
        <label>
          Sort within each category
          <select value={sort} onChange={(event) => setSort(event.target.value as SortField | "listed")}>
            <option value="listed">Catalogue order</option>
            {sortKeys.map((key) => {
              const field = sortFields[key];
              const hasValues = products.some((product) => field.value(product) !== undefined);
              return (
                <option key={key} value={key} disabled={!hasValues}>
                  {field.label}{hasValues ? "" : " (data unavailable)"}
                </option>
              );
            })}
          </select>
        </label>
        <label>
          Sort direction
          <select value={direction} disabled={sort === "listed"} onChange={(event) => setDirection(event.target.value)}>
            <option value="ascending">Ascending</option>
            <option value="descending">Descending</option>
          </select>
        </label>
      </div>
      <div className="results-bar">
        <p role="status">{matches.length} {matches.length === 1 ? "listing" : "listings"}{query.trim() ? " match your search" : " in the catalogue"}</p>
        {query && <button type="button" className="text-button" onClick={() => setQuery("")}>Clear search</button>}
      </div>
      <nav className="catalogue-nav" aria-label="Jump to product category">
        {categories.map(({ id, name }) => <a href={`#${id}`} key={id}>{name}</a>)}
      </nav>

      {matches.length === 0 && <p className="empty-results">Try a brand, model name or a shorter search.</p>}

      {categories.map(({ id, name }) => {
        const items = matches.filter((product) => product.category === id);

        return (
          <section className="product-group" key={id} id={id} aria-labelledby={`${id}-title`}>
            <div className="group-heading">
              <h3 id={`${id}-title`}>{name}</h3>
              <span>{items.length} {items.length === 1 ? "listing" : "listings"}</span>
            </div>
            {items.length > 0 ? (
              <div className="product-grid">
                {items.map((product) => <ProductCard key={product.id} product={product} enquiryUrl={enquiryUrl} />)}
              </div>
            ) : <p className="muted">No matching {name.toLowerCase()}.</p>}
          </section>
        );
      })}
    </>
  );
}

function ProductCard({ product, enquiryUrl }: { product: Product; enquiryUrl?: string }) {
  const name = `${product.brand} ${product.model}`;
  const highlights = specificationLabels[product.category].flatMap((label) => {
    const detail = product.details.find((entry) => entry.label === label);
    return detail ? [detail] : [];
  });
  const message = `Hello iPro Technologies, is the ${name} listing (${product.summary}, ${product.specs[0]}, ${product.price}; reference ${product.id}) available?`;

  return (
    <article className="product-card" id={product.id}>
      <div className="product-top">
        <p className="product-brand">{product.brand}</p>
        {product.condition && <span className={`condition condition-${product.condition.toLowerCase()}`}>{product.condition} condition</span>}
      </div>
      <h4>{product.model}</h4>
      <dl className="specs">
        {highlights.map(({ label, value }) => (
          <div key={label}>
            <dt>{displayLabels[label] ?? label}</dt>
            <dd>{displayValue(value)}</dd>
          </div>
        ))}
      </dl>
      <div className="product-price">
        <strong>{product.price}</strong>
        <span>{product.qty} listed in stock</span>
      </div>
      <details className="product-details" id={`details-${product.id}`}>
        <summary>Full specifications<span className="sr-only"> for {name}</span></summary>
        <dl className="specs">
          {product.details.map(({ label, value }) => (
            <div key={label}>
              <dt>{displayLabels[label] ?? label}</dt>
              <dd>{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      </details>
      {enquiryUrl && (
        <a className="button button-outline product-enquiry" href={`${enquiryUrl}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
          Ask on WhatsApp <span aria-hidden="true">↗</span>
        </a>
      )}
    </article>
  );
}

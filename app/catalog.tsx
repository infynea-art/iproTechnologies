"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { flushSync } from "react-dom";
import { ProductCover, ProductDetails } from "./product-details";
import type { CategoryId, Product } from "@/lib/products";

type CatalogProps = {
  categories: { id: CategoryId; name: string }[];
  products: Product[];
  enquiryUrl?: string;
  callUrl?: string;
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

const preferenceFields = ["brand", "model", "series", "ram", "ssd", "screen", "touch", "backlight", "generation"] as const;
type PreferenceField = (typeof preferenceFields)[number];

function preferenceLabel(field: PreferenceField, value: string) {
  if (field === "ram" || field === "ssd") return `${value} GB`;
  if (field === "screen") return `${value} in`;
  if (field === "touch" || field === "backlight") return value === "1" ? "Yes" : "No";
  return value;
}

type Criterion = {
  label: string;
  weight: number;
  test: (product: Product) => boolean;
};

function searchCriteria(data: FormData, categories: CatalogProps["categories"]) {
  const criteria: Criterion[] = [];
  const query = String(data.get("query") ?? "").trim().toLowerCase();
  const terms = [...new Set(query.split(/\s+/).filter(Boolean))];
  const searchable = (product: Product) => [
    categories.find(({ id }) => id === product.category)?.name,
    product.brand, product.model, product.condition,
    ...product.details.flatMap(({ label, value }) => [`${label} ${value}`, displayValue(value)]),
  ].join(" ").toLowerCase();

  if (terms.length) {
    criteria.push({ label: "search keywords", weight: terms.length * 3, test: (product) => terms.every((term) => searchable(product).includes(term)) });
  }

  for (const field of preferenceFields) {
    const value = data.get(field);
    if (!value) continue;
    criteria.push({
      label: `${sortFields[field].label} · ${preferenceLabel(field, String(value))}`,
      weight: field === "model" ? 5 : field === "brand" || field === "series" ? 3 : 2,
      test: (product) => String(sortFields[field].value(product)) === value,
    });
  }

  const budget = Number(data.get("budget"));
  const quantity = Number(data.get("minimum-stock"));
  if (budget > 0) {
    criteria.push({ label: `budget up to ₹${budget.toLocaleString("en-IN")}`, weight: 3, test: (product) => sortFields.price.value(product) <= budget });
  }
  if (quantity > 0) {
    criteria.push({ label: `at least ${quantity} in stock`, weight: 2, test: (product) => product.qty >= quantity });
  }

  return { criteria, terms, searchable, budget };
}

export function Catalog({ categories, products, enquiryUrl, callUrl }: CatalogProps) {
  const searchForm = useRef<HTMLFormElement>(null);

  useEffect(() => {
    function resetOnNavigation(event: MouseEvent) {
      if (event.defaultPrevented || event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return;
      if (!(event.target instanceof Element) || !event.target.closest("a[data-reset-search]")) return;

      // Restore the full catalogue before the browser scrolls to the anchor.
      flushSync(() => searchForm.current?.reset());
    }

    document.addEventListener("click", resetOnNavigation);
    return () => document.removeEventListener("click", resetOnNavigation);
  }, []);

  const [category, setCategory] = useState("");
  const [brand, setBrand] = useState("");
  const [submitted, setSubmitted] = useState<FormData>();
  const [sort, setSort] = useState<SortField | "listed">("listed");
  const [direction, setDirection] = useState("ascending");
  const categoryProducts = products.filter((product) => !category || product.category === category);
  const searchedCategory = submitted?.get("category");
  const pool = products.filter((product) => !searchedCategory || product.category === searchedCategory);
  const { criteria, terms, searchable, budget } = searchCriteria(submitted ?? new FormData(), categories);
  const matches = pool.filter((product) => criteria.every((criterion) => criterion.test(product)));

  const suggestion = matches.length === 0
    ? pool
        .filter((product) => product.qty > 0)
        .map((product) => {
          const met = criteria.filter((criterion) => criterion.test(product));
          const missed = criteria.filter((criterion) => !met.includes(criterion));
          const partialKeywords = missed.some(({ label }) => label === "search keywords")
            ? terms.filter((term) => searchable(product).includes(term))
            : [];
          const score = met.reduce((total, criterion) => total + criterion.weight, 0) + partialKeywords.length * 3;
          return { product, met, missed, partialKeywords, score };
        })
        .filter(({ score }) => score > 0 || searchedCategory || (budget > 0 && criteria.length === 1))
        .sort((a, b) => b.score - a.score || sortFields.price.value(a.product) - sortFields.price.value(b.product))[0]
    : undefined;

  function submitSearch(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setSubmitted(new FormData(event.currentTarget));
  }

  if (sort !== "listed") {
    const getValue = sortFields[sort].value;
    matches.sort((a, b) => compareValues(getValue(a), getValue(b), direction === "descending"));
  }

  return (
    <>
      <form
        ref={searchForm}
        className="catalogue-tools catalogue-search"
        role="search"
        aria-label="Product catalogue"
        onSubmit={submitSearch}
        onReset={() => {
          setCategory("");
          setBrand("");
          setSubmitted(undefined);
        }}
      >
        <label className="search-field">
          Keywords
          <input name="query" type="search" placeholder="Try ThinkPad, 16 GB or HDMI" />
        </label>
        <label>
          Category
          <select name="category" value={category} onChange={(event) => {
            setCategory(event.target.value);
            setBrand("");
          }}>
            <option value="">All categories</option>
            {categories.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
          </select>
        </label>
        {preferenceFields.map((field) => {
          const choices = field === "model" && brand
            ? categoryProducts.filter((product) => product.brand === brand)
            : categoryProducts;
          const values = [...new Set(choices.map((product) => sortFields[field].value(product)).filter((value) => value !== undefined))]
            .sort((a, b) => compareValues(a, b, false));
          const options = (
            <>
              <option value="">{values.length ? "Any" : "Data unavailable"}</option>
              {values.map((value) => (
                <option key={value} value={value}>{preferenceLabel(field, String(value))}</option>
              ))}
            </>
          );

          return (
            <label key={field}>
              {sortFields[field].label}
              {field === "brand" ? (
                <select name={field} value={brand} onChange={(event) => setBrand(event.target.value)}>
                  {options}
                </select>
              ) : (
                <select key={field === "model" ? `${category}:${brand}` : category} name={field} disabled={!values.length}>
                  {options}
                </select>
              )}
            </label>
          );
        })}
        <label>
          Maximum price (₹)
          <input name="budget" type="number" min="1" placeholder="e.g. 35000" />
        </label>
        <label>
          Minimum stock
          <input name="minimum-stock" type="number" min="1" placeholder="e.g. 2" />
        </label>
        <div className="search-actions">
          <button type="submit" className="button button-primary">Search products</button>
          <button type="reset" className="button button-outline">Reset search</button>
        </div>
      </form>

      <div className="catalogue-tools catalogue-sort">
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
        <p role="status">{matches.length} {matches.length === 1 ? "listing" : "listings"}{submitted ? " match your search" : " in the catalogue"}</p>
      </div>
      <nav className="catalogue-nav" aria-label="Jump to product category">
        {categories.map(({ id, name }) => <a href={`#${id}`} key={id} data-reset-search>{name}</a>)}
      </nav>

      {suggestion ? (
        <aside className="search-suggestion" aria-labelledby="suggestion-title">
          <h3 id="suggestion-title">Closest available match</h3>
          <p>Consider the <strong>{suggestion.product.brand} {suggestion.product.model}</strong> at {suggestion.product.price}.</p>
          {suggestion.met.length > 0 && <p>Matches {suggestion.met.map(({ label }) => label).join(", ")}.</p>}
          {suggestion.partialKeywords.length > 0 && <p>Matches some keywords ({suggestion.partialKeywords.join(", ")}).</p>}
          {suggestion.missed.length > 0 && <p>Differs on {suggestion.missed.map(({ label }) => label).join(", ")}.</p>}
          <a className="button button-primary" href={`#${suggestion.product.id}`}>View this model</a>
        </aside>
      ) : matches.length === 0 && (
        <p className="empty-results">No similar listing found. Try fewer preferences or reset your search.</p>
      )}

      {categories.map(({ id, name }) => {
        const items = matches.filter((product) => product.category === id);
        const suggestedProduct = suggestion?.product.category === id ? suggestion.product : undefined;
        const visibleItems = suggestedProduct ? [suggestedProduct] : items;

        return (
          <section className="product-group" key={id} id={id} aria-labelledby={`${id}-title`}>
            <div className="group-heading">
              <h3 id={`${id}-title`}>{name}</h3>
              <span>{suggestedProduct ? "Suggested listing" : `${items.length} ${items.length === 1 ? "listing" : "listings"}`}</span>
            </div>
            {visibleItems.length > 0 ? (
              <div className="product-grid">
                {visibleItems.map((product) => <ProductCard key={product.id} product={product} enquiryUrl={enquiryUrl} callUrl={callUrl} />)}
              </div>
            ) : <p className="muted">No matching {name.toLowerCase()}.</p>}
          </section>
        );
      })}
    </>
  );
}

function ProductCard({ product, enquiryUrl, callUrl }: { product: Product; enquiryUrl?: string; callUrl?: string }) {
  const message = `Hello iPro Technologies, is the ${product.brand} ${product.model} listing (reference ${product.id}) available?`;
  const highlights = specificationLabels[product.category].flatMap((label) => {
    const detail = product.details.find((entry) => entry.label === label);
    return detail ? [detail] : [];
  });

  return (
    <article className="product-card" id={product.id}>
      <ProductCover product={product} />
      <div className="product-top">
        <p className="product-brand">{product.brand}</p>
        {product.condition && <span className={`condition condition-${product.condition.toLowerCase().replaceAll(" ", "-")}`}>{product.condition} condition</span>}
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
      <ProductDetails product={product} enquiryUrl={enquiryUrl} callUrl={callUrl}>
        <dl className="specs full-specs">
          {product.details.map(({ label, value }) => (
            <div key={label}>
              <dt>{displayLabels[label] ?? label}</dt>
              <dd>{displayValue(value)}</dd>
            </div>
          ))}
        </dl>
      </ProductDetails>
      {enquiryUrl && (
        <a className="button button-outline product-enquiry" href={`${enquiryUrl}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
          Ask on WhatsApp <span aria-hidden="true">↗</span>
        </a>
      )}
    </article>
  );
}

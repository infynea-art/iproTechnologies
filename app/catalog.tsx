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

function priceAmount(price: string) {
  return Number(price.replace(/[^0-9]/g, ""));
}

export function Catalog({ categories, products, enquiryUrl }: CatalogProps) {
  const [query, setQuery] = useState("");
  const [sort, setSort] = useState("listed");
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
    matches.sort((a, b) => {
      const difference = priceAmount(a.price) - priceAmount(b.price);
      return sort === "price-asc" ? difference : -difference;
    });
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
          <select value={sort} onChange={(event) => setSort(event.target.value)}>
            <option value="listed">Catalogue order</option>
            <option value="price-asc">Price, low to high</option>
            <option value="price-desc">Price, high to low</option>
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

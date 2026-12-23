import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { topSellingListing } from "@/lib/inventory";
import { storefrontCatalogue,storefrontCity } from "@/lib/storefront-catalogue";
import { storeContact, stores } from "@/lib/store-contact";
import { storefrontProduct, storefrontPromotion } from "@/lib/storefront-specs";
import { LaptopScene } from "./laptop-showcase";
import { StoreFooter, StoreHeader } from "./store-shell";
import { ShowroomMotion } from "./showroom-motion";
import { Catalog } from "./catalog";
import type { CategoryId } from "@/lib/products";

const categories: { id: CategoryId; name: string }[] = [
  { id: "laptops", name: "Laptops" },
  { id: "desktops", name: "Desktops" },
  { id: "monitors", name: "Monitors" },
  { id: "accessories", name: "Accessories" },
];

function StoreDirections() {
  return (
    <section className="hero-stores" aria-labelledby="hero-stores-title">
      <div className="hero-stores-heading">
        <h2 id="hero-stores-title">Visit Our Stores</h2>
        <Link href="/buying-guide">Buying Guide</Link>
      </div>
      <div className="hero-store-links">
        {stores.map(({ city, area, directions }) => (
          <a className="hero-store-link showroom-button showroom-button-glass" href={directions} key={city}>
            <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M19 10c0 5-7 10-7 10S5 15 5 10a7 7 0 1 1 14 0Z" />
              <circle cx="12" cy="10" r="2.25" />
            </svg>
            <span className="hero-store-name"><strong>{city}</strong><span>{area}</span></span>
            <svg className="hero-store-arrow" aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round">
              <path d="M6 18 18 6M8 6h10v10" />
            </svg>
          </a>
        ))}
      </div>
    </section>
  );
}

function ShopCategories({ placement }: { placement: "home" | "catalogue" }) {
  return (
    <nav className={`shop-categories shop-categories-${placement}`} aria-label="Shop by category">
      {categories.map(({ id, name }) => (
        <a className="shop-category" href={`#${id}`} data-reset-search key={id}>
          <span className="shop-category-photo">
            <Image src={`/products/${id}.webp`} alt="" fill sizes="(max-width: 44rem) 46vw, 24vw" />
          </span>
          <span className="shop-category-name">{name}</span>
        </a>
      ))}
    </nav>
  );
}

async function LiveCatalogue({ enquiryUrl, callUrl,searchParams }: { enquiryUrl?: string; callUrl?: string;searchParams:PageProps<"/">["searchParams"] }) {
  await connection();
  const city=storefrontCity((await searchParams).store)??"Bangalore";
  const listings=storefrontCatalogue(city);
  const products=listings.map(({product})=>storefrontProduct(product));
  const laptops = products.filter(({ category, qty }) => category === "laptops" && qty > 0);
  const topSeller = topSellingListing(listings.flatMap(({product,existingId})=>product.category==="laptops"&&existingId?[existingId]:[]));
  const price = (value: string) => Number(value.split("/")[0].replace(/[^0-9.]/g, ""))||Infinity;
  const lowestPrice = laptops.reduce<(typeof laptops)[number] | undefined>((best, item) => {
    return !best || price(item.price) < price(best.price) ? item : best;
  }, undefined);

  const bestSeller = topSeller?laptops.find(({id})=>listings.some(row=>row.existingId===topSeller&&row.product.id===id)):undefined;
  const selected = new Map<string, (typeof laptops)[number]>();
  const brands = new Set<string>();
  const pinned = laptops.filter((product) => product.options?.website?.featured).sort((a, b) => (a.options?.website?.priority ?? 999) - (b.options?.website?.priority ?? 999));
  for (const product of pinned.slice(0, 4)) {
    selected.set(product.id, product);
    brands.add(product.brand);
  }
  for (const product of [lowestPrice, bestSeller, ...laptops]) {
    if (selected.size === 4) break;
    if (!product || (product !== bestSeller && brands.has(product.brand))) continue;
    selected.set(product.id, product);
    brands.add(product.brand);
    if (selected.size === 4) break;
  }
  for (const product of laptops) {
    if (selected.size === 4) break;
    selected.set(product.id, product);
  }
  const showcase = [...selected.values()].map((product, index) => ({
    product,
    badge: storefrontPromotion(product, lowestPrice ? price(lowestPrice.price) : Infinity) ?? (product === lowestPrice ? "Lowest Price" : product === bestSeller ? "Top Selling" : index % 2 ? "Offer" : "Hand Picked For You"),
  }));

  return (
    <>
      <ShowroomMotion />
      <div id="featured" className="featured-laptops">
        {showcase.length > 0 && <LaptopScene models={showcase} enquiryUrl={enquiryUrl} callUrl={callUrl} />}
      </div>
      <section className="catalogue section" id="catalogue" aria-labelledby="catalogue-title">
        <div className="content-width">
          <h2 id="catalogue-title">Find your next laptop.</h2>
          <nav className="actions" aria-label="Store catalogue">
            {stores.map(({city:name})=><Link key={name} className={`showroom-button showroom-button-${city===name?"light":"glass"}`}
              aria-current={city===name?"page":undefined} href={`/?store=${name.toLowerCase()}#catalogue`}>{name}</Link>)}
          </nav>
          <ShopCategories placement="catalogue" />
          <Catalog categories={categories} products={products} enquiryUrl={enquiryUrl} callUrl={callUrl} />
        </div>
      </section>
    </>
  );
}

export default function HomePage({searchParams}:PageProps<"/">) {
  const { callUrl, enquiryUrl } = storeContact();

  return (
    <>
      <StoreHeader page="home" />

      <main id="main" className="storefront showroom">
        <section id="home" className="hero" data-scroll-scene aria-labelledby="hero-title">
          <div className="content-width hero-inner">
            <div className="hero-intro">
              <div className="hero-art" aria-hidden="true">
                <Image src="/ipro-laptop-hero.webp" alt="" fill preload sizes="100vw" />
              </div>
              <div className="showroom-hero-copy">
                <div className="hero-message">
                  <p className="showroom-kicker">iPro Technologies · Bangalore &amp; Chennai</p>
                  <h1 id="hero-title"><span>Premium Laptops.</span><span>Smarter Prices.</span></h1>
                  <p className="showroom-subtitle">Shop premium used laptops from Dell, HP, Lenovo &amp; Apple, plus monitors and accessories, at great prices.</p>
                </div>
                <div className="hero-controls">
                  <div className="actions">
                    <a className="showroom-button showroom-button-light" href="#laptops" data-reset-search>Explore Laptops</a>
                    <Link className="showroom-button showroom-button-glass" href="/contact">Contact Us</Link>
                  </div>
                  <StoreDirections />
                </div>
              </div>
            </div>
            <ShopCategories placement="home" />
          </div>
        </section>

        <Suspense fallback={<div className="showroom-loading" role="status"><span className="sr-only">Loading the catalogue</span></div>}>
          <LiveCatalogue searchParams={searchParams} enquiryUrl={enquiryUrl} callUrl={callUrl} />
        </Suspense>
      </main>
      <StoreFooter home />
    </>
  );
}

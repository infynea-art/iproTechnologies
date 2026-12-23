import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { topSellingListing, type Listing } from "@/lib/inventory";
import { laptopPurchase } from "@/lib/laptop-purchase";
import { storeContact } from "@/lib/store-contact";
import { storefrontCatalogue } from "@/lib/storefront-catalogue";
import { storefrontPromotion } from "@/lib/storefront-specs";
import type { Product } from "@/lib/products";
import { StoreFooter } from "../../store-shell";
import { StoreIcon } from "../../store-icon";
import { ModelGallery } from "./gallery";
import { ModelHeader, publishedLaptop } from "./model";
import { LaptopConfigurator } from "./purchase";

const specGroups = [
  { title: "Model & condition", icon: "laptop", expanded: true, matches: /^(brand|series|model|condition|physical condition|colour)$/i },
  { title: "Processor, memory & storage", icon: "specs", expanded: true, matches: /processor|generation|\bram\b|memory|\bssd\b|storage|graphics|\bgpu\b/i },
  { title: "Display, keyboard & connectivity", icon: "monitor", expanded: true, matches: /screen|display|resolution|touch|keyboard|connect|ports?|wi-?fi|bluetooth|usb|hdmi|type.c|refresh/i },
  { title: "Battery, accessories & coverage", icon: "warranty", matches: /battery|warranty|service|charg|accessor|included|quality/i },
  { title: "Additional specifications", icon: "condition", matches: /.*/ },
] as const;

function detail(product: Product, label: string) {
  return product.details.find((item) => item.label.trim().toLowerCase() === label)?.value.trim();
}

function SpecificationRows({ rows,product }: { rows: [string, string][];product:Product }) {
  return <dl className="specs full-specs">{rows.map(([label, value]) => <div key={label}><dt>{product.details.find((detail)=>detail.label===label)?.displayLabel ?? (label === "Touch / non touch" ? "Touchscreen" : label)}</dt><dd>{value}</dd></div>)}</dl>;
}

const keySpecs = /^(brand|model|condition|physical condition|processor|ram|ssd|screen size|resolution|touchscreen|touch \/ non touch|keyboard backlight|ports)$/i;

function Specifications({ product, compact }: { product: Product; compact: boolean }) {
  const details = new Map([
    ["Brand", product.brand], ["Model", product.model],
    ...product.details.filter(({ label, value }) => value.trim() && !/^(brand|model|category|qty|quantity|stock quantity|listed quantity|offer price|promotion)$/i.test(label.trim())).map(({ label, value }) => [label, value] as const),
  ]);
  if (product.condition) details.set("Condition", product.condition);
  const panels = specGroups.map((group, index) => ({
    ...group, rows: [...details].filter(([label]) => specGroups.findIndex(({ matches }) => matches.test(label)) === index),
  })).filter(({ rows }) => rows.length);

  return (
    <section id="laptop-specs" className="laptop-spec-section">
      {!compact && <p className="showroom-kicker">Technical details</p>}
      <h2>Specifications</h2>
      {panels.map((panel) => {
        const expanded = "expanded" in panel && panel.expanded;
        const concise = compact && expanded ? panel.rows.filter(([label]) => keySpecs.test(label.trim())) : [];
        const remaining = concise.length ? panel.rows.filter(([label]) => !keySpecs.test(label.trim())) : [];
        return (
          <details className="laptop-panel laptop-disclosure" key={panel.title} open={expanded}>
            <summary><StoreIcon name={panel.icon} />{panel.title}</summary>
            <SpecificationRows product={product} rows={concise.length ? concise : panel.rows} />
            {remaining.length > 0 && <details className="laptop-disclosure laptop-more-specs"><summary>More in this category</summary><SpecificationRows product={product} rows={remaining} /></details>}
          </details>
        );
      })}
    </section>
  );
}

function Recommendations({ listings }: { listings: Listing[] }) {
  if (!listings.length) return null;
  return (
    <section className="laptop-recommendations" aria-labelledby="laptop-recommendations-heading">
      <p className="showroom-kicker">Available alternatives</p>
      <h2 id="laptop-recommendations-heading">Similar Models</h2>
      <div className="laptop-recommendations-track" role="region" aria-labelledby="laptop-recommendations-heading" tabIndex={0}>
        {listings.map(({ product }) => {
          const photo = product.options?.photos?.[0];
          return (
            <Link className="laptop-panel laptop-recommendation" href={`/laptops/${encodeURIComponent(product.id)}`} key={product.id}>
              <span className="laptop-recommendation-photo"><Image src={photo?.src ?? "/products/laptops.webp"} alt={photo?.alt ?? ""} fill unoptimized={Boolean(photo)} sizes="(max-width: 44rem) 65vw, 280px" /></span>
              <span className="showroom-kicker">{product.brand}</span>
              <strong>{product.model}</strong>
              <span>{product.price}</span>
            </Link>
          );
        })}
      </div>
    </section>
  );
}

export async function LaptopExperience({ params, page }: { params: PageProps<"/laptops/[id]">["params"]; page: "photos" | "details" }) {
  const { id } = await params;
  await connection();
  const listing = publishedLaptop(id);
  const { product } = listing;
  const compact = page === "details";
  const purchase = laptopPurchase(listing);
  const { callUrl, enquiryUrl } = storeContact();
  const url = `/laptops/${encodeURIComponent(product.id)}`;
  const { photos = [], video, bookingPolicy } = product.options ?? {};
  const condition = product.condition ?? detail(product, "condition");
  const series = detail(product, "series");
  const candidates = storefrontCatalogue(listing.city).filter(({product})=>product.category==="laptops");
  const price = (item: Product) => Number(item.price.split("/")[0].replace(/[^0-9.]/g, ""))||Infinity;
  const lowest = candidates.reduce((minimum, { product: candidate }) => Math.min(minimum, price(candidate)), Infinity);
  const topSeller = topSellingListing(candidates.flatMap(({existingId})=>existingId?[existingId]:[]));
  const promotion = storefrontPromotion(product, lowest) ?? (product.qty > 0 && purchase.basePrice === lowest ? "Lowest Price" : topSeller && listing.existingId === topSeller ? "Top Selling" : undefined);
  const recommendations = candidates.filter(({ product: other }) => other.id !== product.id)
    .sort((a, b) => Number(b.product.brand === product.brand) - Number(a.product.brand === product.brand) ||
      Math.abs(price(a.product) - purchase.basePrice) - Math.abs(price(b.product) - purchase.basePrice)).slice(0, compact ? 3 : 5);
  const assurances = product.details.filter(({ label, value }) => /^(warranty(?: terms)?|service (coverage|terms|support)|quality testing)$/i.test(label.trim()) && value.trim());

  return (
    <>
      <ModelHeader product={product} page={page} />
      <main id="main" className={`showroom laptop-experience${compact ? " laptop-experience-compact" : ""}`}>
        <section className="laptop-hero" aria-labelledby="model-name">
          <div className="laptop-overview">
            <p className="showroom-kicker">{[product.brand, series].filter(Boolean).join(" · ")}</p>
            {promotion && <p className="featured-badge">{promotion}</p>}
            <h1 id="model-name">{product.model}</h1>
            {!compact && product.summary && <p className="laptop-note">{product.summary}</p>}
            <dl className="laptop-overview-facts">
              <div><dt>Current price</dt><dd>{product.price}</dd></div>
              {condition && <div><dt>Condition</dt><dd>{condition}</dd></div>}
              <div><dt>Inventory</dt><dd>{product.qty ? `${product.qty} in stock` : "Out of stock"}</dd></div>
            </dl>
            {!compact && <ul className="laptop-overview-stores">{purchase.stores.map(({ city, area, quantity, directions }) => (
              <li key={city}><a href={directions}><StoreIcon name="pin" /><span><strong>{city} · {area}</strong><small>{quantity ? `${quantity} in stock` : "Ask about availability"}</small></span></a></li>
            ))}</ul>}
            <div className="actions">
              {page === "photos" ? <Link href={`${url}/details`} className="showroom-button showroom-button-light">Details &amp; pricing</Link>
                : <a href="#customize" className="showroom-button showroom-button-light">Customize Laptop</a>}
              <a href="#laptop-enquiry" className="showroom-button showroom-button-glass">Enquire Now</a>
            </div>
          </div>
          <ModelGallery name={purchase.name} photos={photos} />
        </section>
        {video && (
          <section className="laptop-panel laptop-detail-video">
            <h2>Product video</h2>
            <video className="laptop-video" controls playsInline preload="none" src={video.src} poster={photos[0]?.src} aria-label={`${purchase.name} video`}>
              {video.captions && <track kind="captions" src={video.captions} srcLang="en" label="English" />}
            </video>
          </section>
        )}
        <Specifications product={product} compact={compact} />
        <LaptopConfigurator purchase={purchase} callUrl={callUrl} enquiryUrl={enquiryUrl} compact={compact} />
        {!compact && <section className="laptop-panel laptop-assurance">
          <h2>Warranty &amp; service</h2>
          {assurances.length ? <dl className="specs">{assurances.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
            : <p className="laptop-note">Ask the store for the warranty and service terms that apply to this unit.</p>}
          {bookingPolicy?.terms && <details className="laptop-disclosure"><summary>Booking, cancellation and refund terms</summary><p>{bookingPolicy.terms}</p></details>}
          <Link href="/buying-guide" className="showroom-button showroom-button-glass">Read the Buying Guide</Link>
        </section>}
        <Recommendations listings={recommendations} />
      </main>
      <StoreFooter />
    </>
  );
}

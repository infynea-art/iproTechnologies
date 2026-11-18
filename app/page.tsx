import Image from "next/image";
import Link from "next/link";
import { connection } from "next/server";
import { Suspense } from "react";
import { listInventory } from "@/lib/inventory";
import { Catalog } from "./catalog";
import type { CategoryId } from "@/lib/products";

const categories: { id: CategoryId; name: string; description: string }[] = [
  { id: "laptops", name: "Laptops", description: "ThinkPad, Latitude, EliteBook and MacBook" },
  { id: "desktops", name: "Desktops", description: "Compact PCs for a fixed workspace" },
  { id: "monitors", name: "Monitors", description: "Compare screen size, ports and stands" },
  { id: "accessories", name: "Accessories", description: "Logitech keyboards and mice" },
];

const questions = [
  {
    question: "Which laptop specs should I compare?",
    answer: "Start with the processor, memory (RAM) and SSD storage. If you regularly keep many apps open, compare the 16 GB options. Check the screen size and touchscreen support, and look under Full specifications to see whether the memory can be upgraded.",
  },
  {
    question: "What should I check before choosing a monitor?",
    answer: "Match the monitor’s inputs to your computer’s outputs, such as HDMI, DisplayPort or VGA. Check whether a stand is included and whether you need an adapter. Some listings show USB-C power delivery if you want to charge a compatible laptop from the display.",
  },
  {
    question: "What should I ask about a used laptop?",
    answer: "Ask for photos of the specific unit, what’s included, and which warranty or return terms apply. For a laptop, ask about battery health and whether the charger is included. Quote the model and configuration so the store can identify the right listing.",
  },
  {
    question: "Can I book online or visit the store?",
    answer: "Open the product’s full specifications to check if advance booking is available. Confirm the price, stock, showroom address and opening hours with the store before travelling or making a payment.",
  },
];

function BrandLink() {
  return (
    <a className="brand" href="#home" data-reset-search>
      <Image src="/ipro-technologies-logo.webp" alt="iPro Technologies" width={600} height={249} loading="eager" unoptimized />
    </a>
  );
}

function StoreLink({ className }: { className: string }) {
  return (
    <a className={className} href="#contact" data-reset-search>
      Contact the store <span aria-hidden="true">↗</span>
    </a>
  );
}

async function LiveCatalogue({ enquiryUrl, callUrl }: { enquiryUrl?: string; callUrl?: string }) {
  await connection();
  const products = listInventory(true).map(({ product }) => product);
  return <Catalog categories={categories} products={products} enquiryUrl={enquiryUrl} callUrl={callUrl} />;
}

export default function HomePage() {
  const phoneNumber = process.env.STORE_PHONE_NUMBER?.trim();
  const callUrl = phoneNumber && /^\+[1-9]\d{7,14}$/.test(phoneNumber) ? `tel:${phoneNumber}` : undefined;
  const whatsappNumber = process.env.STORE_WHATSAPP_NUMBER?.trim();
  const enquiryUrl = whatsappNumber && /^[1-9]\d{7,14}$/.test(whatsappNumber)
    ? `https://wa.me/${whatsappNumber}`
    : undefined;

  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header">
        <div className="content-width header-inner">
          <BrandLink />
          <nav className="primary-nav" aria-label="Main navigation">
            <a href="#categories" data-reset-search>Categories</a>
            <a href="#catalogue" data-reset-search>Catalogue</a>
            <a href="#buying-guide" data-reset-search>Buying guide</a>
            <a href="#contact" data-reset-search>Contact</a>
          </nav>
          <StoreLink className="button button-outline header-contact" />
        </div>
      </header>

      <main id="main">
        <section id="home" className="hero" aria-labelledby="hero-title">
          <div className="content-width hero-inner">
            <div>
              <p className="eyebrow"><span aria-hidden="true" /> Bangalore, Karnataka</p>
              <h1 id="hero-title">Used laptops &amp; more</h1>
              <p className="hero-copy">Compare prices, condition and specs for quality-tested used laptops, desktops, monitors and accessories before you enquire.</p>
              <div className="actions">
                <a className="button button-primary" href="#catalogue" data-reset-search>Browse catalogue <span aria-hidden="true">↓</span></a>
                <a className="button button-outline" href="#buying-guide" data-reset-search>Read the buying guide</a>
              </div>
            </div>
            <div className="hero-art" aria-hidden="true">
              <div className="device">
                <div className="device-screen"><span /></div>
                <div className="device-base"><span /></div>
              </div>
            </div>
          </div>
        </section>

        <section className="content-width section categories" id="categories" aria-labelledby="categories-title">
          <h2 id="categories-title">Browse by category</h2>
          <div className="category-grid">
            {categories.map((category) => (
              <a className="category-card" key={category.id} href={`#${category.id}`} data-reset-search>
                <span className="category-icon"><CategoryIcon category={category.id} /></span>
                <span className="category-name">{category.name}<span aria-hidden="true">↗</span></span>
                <span className="muted">{category.description}</span>
              </a>
            ))}
          </div>
        </section>

        <section className="catalogue section" id="catalogue" aria-labelledby="catalogue-title">
          <div className="content-width">
            <h2 id="catalogue-title">Product catalogue</h2>
            <p className="section-copy">Compare configurations and listed prices. Check availability with the store before you visit.</p>
            <Suspense fallback={<p className="section-copy">Loading the catalogue…</p>}>
              <LiveCatalogue enquiryUrl={enquiryUrl} callUrl={callUrl} />
            </Suspense>
          </div>
        </section>

        <section className="content-width section guide" id="buying-guide" aria-labelledby="guide-title">
          <div>
            <h2 id="guide-title">Buying guide</h2>
            <p className="section-copy">What to compare and what to ask before you buy a used laptop or other equipment.</p>
          </div>
          <div className="questions">
            {questions.map(({ question, answer }) => (
              <details key={question}>
                <summary>{question}</summary>
                <p>{answer}</p>
              </details>
            ))}
          </div>
        </section>
      </main>

      <footer className="footer" id="contact">
        <div className="content-width footer-inner">
          <div>
            <BrandLink />
            <p className="section-copy">Used laptops and business equipment in Bangalore, Karnataka.</p>
          </div>
          <div>
            <h2>Store enquiries</h2>
            {enquiryUrl || callUrl ? (
              <>
                <p className="section-copy">Ask about a product, confirm stock, or check the showroom address and opening hours.</p>
                <div className="actions">
                  {callUrl && <a className="button button-outline" href={callUrl}>Call the store</a>}
                  {enquiryUrl && <a className="button button-primary" href={enquiryUrl} target="_blank" rel="noopener noreferrer">Chat on WhatsApp ↗</a>}
                </div>
              </>
            ) : (
              <p className="section-copy">Online enquiries are currently unavailable. The store’s phone number, showroom address and opening hours are pending confirmation.</p>
            )}
          </div>
        </div>
        <nav className="content-width footer-staff" aria-label="Staff access">
          <Link href="/admin">Admin login</Link>
          <Link href="/developer">Developer login</Link>
        </nav>
      </footer>
    </>
  );
}

function CategoryIcon({ category }: { category: CategoryId }) {
  const paths: Record<CategoryId, string> = {
    laptops: "M5 16V5h14v11M3 16h18l-1 3H4z",
    desktops: "M3 5h12v10H3zM6 19h6m-3-4v4m9-14h3v14h-3z",
    monitors: "M3 4h18v12H3zM8 20h8m-4-4v4",
    accessories: "M3 7h18v10H3zM6 10h1m3 0h1m3 0h1m3 0h1m-12 4h10",
  };

  return (
    <svg viewBox="0 0 24 24" width="23" height="23" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d={paths[category]} />
    </svg>
  );
}

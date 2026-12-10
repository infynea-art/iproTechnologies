import type { Metadata } from "next";
import Link from "next/link";
import { storeContact, stores } from "@/lib/store-contact";
import { StoreIcon } from "../store-icon";
import { StoreFooter, StoreHeader } from "../store-shell";

export const metadata: Metadata = { title: "Contact Us | iPro Technologies" };

export default function ContactPage() {
  const { callUrl, enquiryUrl } = storeContact();
  return (
    <>
      <StoreHeader page="contact" />
      <main id="main" className="store-page">
        <div className="store-page-content">
          <header className="store-page-intro">
            <p className="showroom-kicker">Contact iPro Technologies</p>
            <h1>Let&apos;s Find Your Next Laptop.</h1>
            <p>Visit our stores, connect with our team or get expert assistance.</p>
          </header>
          <div className="store-contact-options" aria-label="Contact options">
            {callUrl ? <a className="store-page-card" href={callUrl}><StoreIcon name="phone" /><strong>Call Us</strong><span>{callUrl.slice(4)}</span></a>
              : <div className="store-page-card"><StoreIcon name="phone" /><strong>Call Us</strong><span>Phone number unavailable</span></div>}
            {enquiryUrl ? <a className="store-page-card" href={enquiryUrl} target="_blank" rel="noopener noreferrer"><StoreIcon name="chat" /><strong>WhatsApp Us</strong><span>Chat with our team</span></a>
              : <div className="store-page-card"><StoreIcon name="chat" /><strong>WhatsApp Us</strong><span>WhatsApp currently unavailable</span></div>}
            <a className="store-page-card" href="#stores"><StoreIcon name="pin" /><strong>Visit Our Stores</strong><span>Bangalore and Chennai</span></a>
            <a className="store-page-card" href="#product-enquiries"><StoreIcon name="laptop" /><strong>Product Enquiries</strong><span>Check stock and configurations</span></a>
          </div>
          <section id="stores" className="store-page-section" aria-labelledby="stores-heading">
            <h2 id="stores-heading">Visit Our Stores</h2>
            <div className="store-location-grid">
              {stores.map(({ city, area, address, directions }) => (
                <article className="store-page-card store-location" key={city}>
                  <StoreIcon name="pin" />
                  <h3>{city} Store — {area}</h3>
                  <address>{address}</address>
                  <div className="store-location-actions">
                    <a className="showroom-button showroom-button-glass" href={directions}>Get Directions</a>
                    {callUrl && <a className="showroom-button showroom-button-glass" href={callUrl}>Call iPro</a>}
                    {!callUrl && enquiryUrl && <a className="showroom-button showroom-button-glass" href={enquiryUrl} target="_blank" rel="noopener noreferrer">Message iPro</a>}
                  </div>
                </article>
              ))}
            </div>
            {callUrl ? <p className="store-section-note">For opening hours or store enquiries, <a href={callUrl}>call our team</a>.</p>
              : enquiryUrl ? <p className="store-section-note">For opening hours or store enquiries, <a href={enquiryUrl} target="_blank" rel="noopener noreferrer">message our team</a>.</p>
                : <p className="store-section-note">Store-specific phone numbers and opening hours are currently unavailable.</p>}
          </section>
          <section id="product-enquiries" className="store-page-card buying-cta">
            <h2>Product Enquiries</h2>
            <p>Have a laptop in mind? Include the model and configuration when asking about price or availability.</p>
            <div className="actions">
              {enquiryUrl && <a className="showroom-button showroom-button-light" href={enquiryUrl} target="_blank" rel="noopener noreferrer">WhatsApp Us</a>}
              {callUrl && <a className="showroom-button showroom-button-glass" href={callUrl}>Call Us</a>}
              <Link className={`showroom-button ${enquiryUrl || callUrl ? "showroom-button-glass" : "showroom-button-light"}`} href="/#catalogue">Browse Products</Link>
            </div>
          </section>
        </div>
      </main>
      <StoreFooter />
    </>
  );
}

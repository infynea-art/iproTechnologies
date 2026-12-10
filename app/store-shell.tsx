import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";
import { storeContact } from "@/lib/store-contact";
import { StoreNavigation } from "./store-navigation";

function StoreLogo({ home }: { home?: boolean }) {
  return (
    <Link className="brand" href={home ? "#home" : "/"} data-reset-search>
      <Image src="/ipro-technologies-3d-logo.webp" alt="iPro Technologies" width={600} height={249} loading="eager" unoptimized />
    </Link>
  );
}

export function StoreHeader({ page, children }: { page?: "home" | "contact" | "guide"; children?: ReactNode }) {
  const home = page === "home";
  return (
    <>
      <a className="skip-link" href="#main">Skip to content</a>
      <header className="site-header showroom-header">
        <div className="content-width header-inner">
          <StoreLogo home={home} />
          <StoreNavigation>
            <nav className="primary-nav" aria-label="Main navigation">
              <Link href={home ? "#home" : "/"} aria-current={home ? "location" : undefined}>Home</Link>
              <Link href={home ? "#featured" : "/#featured"}>Featured</Link>
              <Link href={home ? "#catalogue" : "/#catalogue"} data-reset-search>Shop</Link>
              <Link href="/contact" aria-current={page === "contact" ? "page" : undefined}>Contact Us</Link>
              <Link href="/buying-guide" aria-current={page === "guide" ? "page" : undefined}>Buying Guide</Link>
            </nav>
            {children}
          </StoreNavigation>
        </div>
      </header>
    </>
  );
}

export function StoreFooter({ home }: { home?: boolean }) {
  const { callUrl, enquiryUrl } = storeContact();
  return (
    <footer className="footer showroom-footer" id={home ? "contact" : undefined}>
      <div className="content-width footer-inner">
        <div>
          <StoreLogo home={home} />
          <p className="section-copy">Used laptops and business equipment in Bangalore and Chennai.</p>
        </div>
        <div>
          <h2>Store enquiries</h2>
          <div className="actions">
            <Link className="showroom-button showroom-button-glass" href="/contact">Contact Us</Link>
            <Link className="showroom-button showroom-button-glass" href="/buying-guide" id={home ? "buying-guide" : undefined}>Buying Guide</Link>
            {callUrl && <a className="showroom-button showroom-button-glass" href={callUrl}>Call Us</a>}
            {enquiryUrl && <a className="showroom-button showroom-button-light" href={enquiryUrl} target="_blank" rel="noopener noreferrer">WhatsApp Us</a>}
          </div>
        </div>
      </div>
      <div className="content-width footer-utilities">
        <Link href="/admin/login" prefetch={false}>Admin login</Link>
      </div>
    </footer>
  );
}

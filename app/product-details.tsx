"use client";

import Image from "next/image";
import { useState, type ReactNode, type RefObject } from "react";
import type { Product } from "@/lib/products";

const rupees = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });
const offer = (amount: number) => rupees.format(amount);

type DetailsProps = {
  product: Product;
  enquiryUrl?: string;
  callUrl?: string;
  children: ReactNode;
};

function coverImage(product: Product) {
  return product.options?.photos?.[0] ?? { src: `/products/${product.category}.webp`, alt: "" };
}

export function ProductCover({ product }: { product: Product }) {
  return (
    <span className="product-cover" data-product-photo={product.options?.photos?.length ? "" : undefined}>
      <ProductImage photo={{ ...coverImage(product), alt: "" }} sizes="(max-width: 63rem) 46vw, (max-width: 96rem) 30vw, 460px" />
      {product.options?.photos?.[1] && (
        <span className="product-cover-alternate" aria-hidden="true">
          <ProductImage photo={{ ...product.options.photos[1], alt: "" }} sizes="(max-width: 63rem) 46vw, (max-width: 96rem) 30vw, 460px" />
        </span>
      )}
      {!product.options?.photos?.length && <span className="product-cover-caption">Representative image</span>}
    </span>
  );
}

function ProductImage({ photo, sizes = "(max-width: 700px) 90vw, 430px" }: {
  photo: { src: string; alt: string };
  sizes?: string;
}) {
  return <Image src={photo.src} alt={photo.alt} fill unoptimized={!photo.src.startsWith("/products/")} sizes={sizes} />;
}

export function ProductDetails({
  product, enquiryUrl, callUrl, children, dialog, open, onClose,
}: DetailsProps & { dialog: RefObject<HTMLDialogElement | null>; open: boolean; onClose: () => void }) {
  return (
    <dialog ref={dialog} className="product-dialog" aria-labelledby={`title-${product.id}`} id={`details-${product.id}`} onClose={onClose}>
      <header className="product-dialog-header">
        <div>
          <p className="product-brand">{product.brand}</p>
          <h2 id={`title-${product.id}`}>{product.model}</h2>
        </div>
        <form method="dialog"><button className="button button-outline" type="submit" autoFocus>Close</button></form>
      </header>
      {open && <ProductDetailsBody product={product} enquiryUrl={enquiryUrl} callUrl={callUrl}>{children}</ProductDetailsBody>}
    </dialog>
  );
}

const includedConfiguration = { ram: "", ssd: "" };

function ProductDetailsBody({ product, enquiryUrl, callUrl, children }: DetailsProps) {
  const [photoIndex, setPhotoIndex] = useState(0);
  const { photos, video } = product.options ?? {};

  return (
    <div className="product-dialog-body">
      <div className="product-dialog-grid">
        <section aria-label="Product media">
          <figure className="product-gallery-image" data-product-photo={photos?.length ? "" : undefined}>
            <ProductImage key={photoIndex} photo={photos?.[photoIndex] ?? coverImage(product)} />
            {!photos?.length && <figcaption>Representative image. Photos of this unit are currently unavailable.</figcaption>}
          </figure>
          {!!photos && photos.length > 1 && (
            <div className="product-thumbnails" aria-label="Product photos">
              {photos.map((photo, index) => (
                <button key={photo.src} type="button" aria-label={`Show photo ${index + 1}: ${photo.alt}`} aria-pressed={index === photoIndex} onClick={() => setPhotoIndex(index)}>
                  <ProductImage photo={{ ...photo, alt: "" }} />
                </button>
              ))}
            </div>
          )}
          <h3>Product video</h3>
          {video ? (
            <video controls playsInline preload="metadata" src={video.src} poster={photos?.[0]?.src} aria-label="Product video">
              {video.captions && <track kind="captions" src={video.captions} srcLang="en" label="English" />}
            </video>
          ) : <p className="muted">Video currently unavailable.</p>}
        </section>

        <ProductPricing product={product} enquiryUrl={enquiryUrl} callUrl={callUrl}>{children}</ProductPricing>
      </div>
    </div>
  );
}

export function ProductPricing({ product, enquiryUrl, callUrl, children }: DetailsProps) {
  const [selection, setSelection] = useState(includedConfiguration);
  const [calculated, setCalculated] = useState(includedConfiguration);
  const { ram, ssd } = calculated;
  const needsCalculation = selection.ram !== ram || selection.ssd !== ssd;
  const { upgrades: configuredUpgrades, advanceCheckouts } = product.options ?? {};
  const upgrades = { ram: configuredUpgrades?.ram?.filter((option) => !option.disabled), ssd: configuredUpgrades?.ssd?.filter((option) => !option.disabled) };
  const installedRam = product.details.find(({ label }) => label === "RAM")?.value;
  const installedSsd = product.details.find(({ label }) => label === "SSD")?.value;
  const hasConfiguration = Boolean(installedRam || installedSsd || upgrades?.ram?.length || upgrades?.ssd?.length);
  const canUpgradeRam = product.details.some(({ label, value }) => (label === "RAM upgrade option" || label === "RAM upgrade") && value.toLowerCase() === "yes");
  const ramOption = upgrades?.ram?.find(({ capacity }) => capacity === ram);
  const ssdOption = upgrades?.ssd?.find(({ capacity }) => capacity === ssd);
  const total = Number(product.price.replace(/[^0-9]/g, "")) + (ramOption?.extraPrice ?? 0) + (ssdOption?.extraPrice ?? 0);
  const checkout = !needsCalculation && product.qty > 0 && product.options?.bookingPolicy?.enabled !== false ? advanceCheckouts?.find((entry) =>
    (entry.ram ?? "") === ram && (entry.ssd ?? "") === ssd &&
    entry.amount > 0 && entry.amount <= total && /^https:\/\/[^\s]+$/i.test(entry.url)
  ) : undefined;
  const selectedRam = ramOption?.capacity ?? installedRam;
  const selectedSsd = ssdOption?.capacity ?? installedSsd;
  const configuration = [selectedRam && `${selectedRam} RAM`, selectedSsd && `${selectedSsd} SSD`].filter(Boolean).join(", ");
  const message = `Hello iPro Technologies, I’d like to enquire about the ${product.brand} ${product.model} (listing ${product.id})${configuration ? ` with ${configuration}` : ""}, listed at ${offer(total)}. Is it available to book?`;

  function resetConfiguration() {
    setSelection(includedConfiguration);
    setCalculated(includedConfiguration);
  }

  return (
    <div className="product-pricing">
      <section aria-label="Specifications and options">
        <h3>Specifications</h3>
        {product.summary && <p className="product-summary muted">{product.summary}</p>}
        {children}
        {hasConfiguration && (
          <section className="product-configuration" aria-labelledby={`configuration-${product.id}`}>
            <h3 id={`configuration-${product.id}`}>RAM and SSD options</h3>
            {(installedRam || !!upgrades?.ram?.length) && (
              <label>RAM
                <select value={selection.ram} onChange={(event) => setSelection({ ...selection, ram: event.target.value })}>
                  <option value="">{installedRam ? `${installedRam} (included)` : "Included configuration"}</option>
                  {upgrades?.ram?.map((option) => <option key={option.capacity} value={option.capacity}>{option.capacity} (+{offer(option.extraPrice)})</option>)}
                </select>
              </label>
            )}
            {(installedSsd || !!upgrades?.ssd?.length) && (
              <label>SSD
                <select value={selection.ssd} onChange={(event) => setSelection({ ...selection, ssd: event.target.value })}>
                  <option value="">{installedSsd ? `${installedSsd} (included)` : "Included configuration"}</option>
                  {upgrades?.ssd?.map((option) => <option key={option.capacity} value={option.capacity}>{option.capacity} (+{offer(option.extraPrice)})</option>)}
                </select>
              </label>
            )}
            {canUpgradeRam && !upgrades?.ram?.length && <p className="muted">RAM is upgradeable. Upgrade prices are pending confirmation.</p>}
            {installedSsd && !upgrades?.ssd?.length && <p className="muted">SSD upgrade availability and pricing are pending confirmation.</p>}
            <div className="actions">
              <button className="button button-primary" type="button" onClick={() => setCalculated(selection)}>Calculate total</button>
              <button className="button button-outline" type="button" onClick={resetConfiguration}>Reset</button>
            </div>
            <p role="status">
              {needsCalculation
                ? "Select Calculate total to price your choices."
                : <>Configuration total <strong>{offer(total)}</strong></>}
            </p>
          </section>
        )}
      </section>
      <section className="product-booking" aria-labelledby={`booking-${product.id}`}>
        <h3 id={`booking-${product.id}`}>Book or enquire</h3>
        {!hasConfiguration && <p>Configuration total <strong>{offer(total)}</strong></p>}
        {needsCalculation ? (
          <p className="muted">Calculate the total to check booking and send your chosen configuration on WhatsApp.</p>
        ) : checkout ? (
          <p className="muted">{offer(checkout.amount)} advance · {offer(total - checkout.amount)} remaining. Review the booking terms at checkout.</p>
        ) : <p className="muted">Online advance booking is currently unavailable for this configuration.</p>}
        <div className="actions">
          {checkout && <a className="button button-primary" href={checkout.url}>Book with {offer(checkout.amount)} advance</a>}
          {callUrl && <a className="button button-outline" href={callUrl}>Call the store</a>}
          {enquiryUrl && !needsCalculation && <a className="button button-outline" href={`${enquiryUrl}?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">Message on WhatsApp ↗</a>}
        </div>
        {!callUrl && !enquiryUrl && <p className="muted">Store phone and WhatsApp details are pending confirmation.</p>}
      </section>
    </div>
  );
}

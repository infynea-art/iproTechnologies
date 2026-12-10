import Image from "next/image";
import Link from "next/link";
import { productOptions } from "@/lib/product-options";
import type { Product } from "@/lib/products";
import { FeaturedCarousel, FeaturedPhotos } from "./featured-carousel";

const showcaseSpecs = [
  { source: "Processor", label: "Processor" },
  { source: "RAM", label: "RAM" },
  { source: "SSD", label: "Storage" },
  { source: "Screen size", label: "Display" },
];

type FeaturedModel = { product: Product; badge: string };
type EnquiryMethods = { enquiryUrl?: string; callUrl?: string };

export function LaptopScene({ models, enquiryUrl, callUrl }: { models: FeaturedModel[] } & EnquiryMethods) {
  return (
    <section className="laptop-scene featured-scene" data-scroll-scene aria-labelledby="featured-title">
      <div className="scene-stage">
        <div className="scene-light" aria-hidden="true" />
        <FeaturedCarousel offers={models.map(({ product, badge }) => ({
          title: badge === "Offer" ? "Featured Offer." : `${badge}.`,
          summary: `${product.brand} ${product.model} · ${product.price}`,
        }))}>
          {models.map(({ product, badge }) => <FeaturedLaptop key={product.id} product={product} badge={badge} enquiryUrl={enquiryUrl} callUrl={callUrl} />)}
        </FeaturedCarousel>
      </div>
    </section>
  );
}

function FeaturedLaptop({ product, badge, enquiryUrl, callUrl }: FeaturedModel & EnquiryMethods) {
  const photos = product.options?.photos ?? productOptions[product.id]?.photos ?? [];
  const sequence = product.options?.showcaseSequence ?? productOptions[product.id]?.showcaseSequence;
  const frames = sequence?.frames.filter((source) => source.startsWith("/") && !source.startsWith("//")) ?? [];
  const firstFrame = frames[0];
  const gallery = [
    ...(firstFrame ? [{ src: firstFrame, alt: sequence?.alt || product.model }] : []),
    ...photos.filter(({ src }) => src !== firstFrame),
  ];
  const images = gallery.length ? gallery : [{ src: "/products/laptops.webp", alt: "Representative laptop" }];
  const imageSizes = "(max-width: 44rem) calc(100vw - 40px), 48vw";
  const specs = showcaseSpecs.flatMap(({ source, label }) => {
    const value = product.details.find((detail) => detail.label.trim().toLowerCase() === source.toLowerCase())?.value.trim();
    return value ? [{ label, value }] : [];
  });
  const modelUrl = `/laptops/${encodeURIComponent(product.id)}`;
  const message = `Hi, is the ${product.brand} ${product.model} (${product.price}) available?`;
  const contact = enquiryUrl ? `${enquiryUrl}?text=${encodeURIComponent(message)}` : callUrl;

  return (
    <article className="featured-model">
      <figure className="scene-product">
        <FeaturedPhotos count={images.length} label={`${product.model} photos`}>
          {images.map(({ src, alt }, index) => (
            <div className="featured-photo" key={src}>
              <Image className="featured-image-fill" src={src} alt="" aria-hidden="true" fill unoptimized={gallery.length > 0} sizes={imageSizes} />
              <Image className="featured-image" src={src} alt={alt || product.model} fill unoptimized={gallery.length > 0} sizes={imageSizes} data-sequence={index === 0 && frames.length > 1 ? JSON.stringify(frames) : undefined} />
            </div>
          ))}
        </FeaturedPhotos>
        {!gallery.length && <figcaption>Representative image</figcaption>}
      </figure>
      <div className="scene-copy">
        <p className="featured-badge">{badge}</p>
        <p className="showroom-kicker">{product.brand}</p>
        <h3>{product.model}</h3>
        <p className="featured-supporting">Premium Business Laptop</p>
        <dl className="scene-specs">
          {specs.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
        <div className="scene-action">
          <div className="featured-price"><span>Offer Price</span><strong>{product.price}</strong></div>
          <div className="scene-links">
            <Link className="showroom-button showroom-button-light" href={modelUrl} aria-label={`View model: ${product.model}`}>View Model</Link>
            {contact ? (
              <a className="showroom-button showroom-button-glass" href={contact} aria-label={`Enquire about ${product.model}`} {...(enquiryUrl ? { target: "_blank", rel: "noopener noreferrer" } : {})}>Enquire Now</a>
            ) : <Link className="showroom-button showroom-button-glass" href="/contact#product-enquiries">Enquire Now</Link>}
          </div>
        </div>
        <ul className="featured-assurances"><li>3 Months Replacement Warranty</li><li>1 Year Service Support</li></ul>
      </div>
    </article>
  );
}

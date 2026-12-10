"use client";

import Image from "next/image";
import { useId, useRef, useState } from "react";

type Photo = { src: string; alt: string };

export function ModelGallery({ photos, name }: { photos: Photo[]; name: string }) {
  const headingId = useId();
  const track = useRef<HTMLDivElement>(null);
  const viewer = useRef<HTMLDialogElement>(null);
  const touches = useRef(new Map<number, { x: number; y: number }>());
  const pinch = useRef<{ distance: number; zoom: number } | null>(null);
  const [index, setIndex] = useState(0);
  const [zoom, setZoom] = useState(1);
  const images = photos.length ? photos : [{ src: "/products/laptops.webp", alt: "Representative laptop image" }];
  const image = images[index] ?? images[0];
  const sizes = "(max-width: 60rem) 94vw, 60vw";

  function select(position: number) {
    if (position < 0 || position >= images.length) return;
    setIndex(position);
    setZoom(1);
    const element = track.current;
    const slide = element?.children[position] as HTMLElement | undefined;
    if (!element || !slide) return;
    element.scrollTo({ left: slide.offsetLeft, behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "instant" : "smooth" });
  }

  function pinchDistance() {
    const [first, second] = touches.current.values();
    return first && second ? Math.hypot(first.x - second.x, first.y - second.y) : 0;
  }

  function releasePointer(id: number) {
    touches.current.delete(id);
    pinch.current = null;
  }

  return (
    <section className="laptop-inspection" aria-labelledby={headingId}>
      <div className="laptop-inspection-heading">
        <h2 id={headingId}>{photos.length ? "Product photos" : "Model preview"}</h2>
        <span aria-live="polite">{index + 1} / {images.length}</span>
      </div>
      <div className="laptop-gallery-track" ref={track} role="region" aria-label={`${name} photo gallery`} tabIndex={images.length > 1 ? 0 : undefined} onScroll={(event) => {
        const element = event.currentTarget;
        if (element.clientWidth) setIndex(Math.max(0, Math.min(images.length - 1, Math.round(element.scrollLeft / element.clientWidth))));
      }}>
        {images.map((photo, position) => (
          <button className="laptop-gallery-slide" key={photo.src} type="button" aria-label={`Open photo ${position + 1} full screen: ${photo.alt || name}`} onClick={() => {
            setIndex(position);
            setZoom(1);
            viewer.current?.showModal();
          }}>
            <Image className="laptop-image-fill" src={photo.src} alt="" aria-hidden="true" fill sizes={sizes} unoptimized={photos.length > 0} />
            <Image className="laptop-image-main" src={photo.src} alt={photo.alt || name} fill sizes={sizes} loading={position === 0 ? "eager" : "lazy"} unoptimized={photos.length > 0} />
          </button>
        ))}
      </div>
      <div className="laptop-gallery-tools">
        <span>{photos.length ? image.alt || "Product photograph" : "Representative image · ask for photos of the unit"}</span>
        {images.length > 1 && <div className="laptop-gallery-arrows">
          <button type="button" className="showroom-button showroom-button-glass" disabled={!index} aria-label="Previous photo" onClick={() => select(index - 1)}>‹</button>
          <button type="button" className="showroom-button showroom-button-glass" disabled={index >= images.length - 1} aria-label="Next photo" onClick={() => select(index + 1)}>›</button>
        </div>}
      </div>
      {photos.length > 1 && (
        <div className="product-thumbnails laptop-thumbnails" aria-label="Choose a photo">
          {photos.map((photo, position) => (
            <button key={photo.src} type="button" aria-label={`Show photo ${position + 1}: ${photo.alt || name}`} aria-pressed={index === position} onClick={() => select(position)}>
              <Image src={photo.src} alt="" fill unoptimized sizes="72px" />
            </button>
          ))}
        </div>
      )}
      <dialog className="laptop-photo-viewer" ref={viewer} aria-label={`Full-screen photos of ${name}`} onClose={() => {
        setZoom(1);
        touches.current.clear();
        pinch.current = null;
      }}>
        <div className="laptop-viewer-controls">
          <form method="dialog"><button className="showroom-button showroom-button-glass" type="submit">Close</button></form>
          <span aria-live="polite">{index + 1} / {images.length}</span>
          <button className="showroom-button showroom-button-glass" type="button" onClick={() => setZoom(zoom > 1 ? 1 : 1.8)}>{zoom > 1 ? "Reset zoom" : "Zoom in"}</button>
        </div>
        <div className="laptop-viewer-image"
          onPointerDown={(event) => {
            if (event.pointerType !== "touch") return;
            event.currentTarget.setPointerCapture(event.pointerId);
            touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            const distance = pinchDistance();
            if (distance > 0) pinch.current = { distance, zoom };
          }}
          onPointerMove={(event) => {
            if (!touches.current.has(event.pointerId)) return;
            touches.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
            if (pinch.current) setZoom(Math.min(3, Math.max(1, pinch.current.zoom * pinchDistance() / pinch.current.distance)));
          }}
          onLostPointerCapture={(event) => releasePointer(event.pointerId)}
        >
          <Image key={image.src} src={image.src} alt={image.alt || name} fill sizes="100vw" unoptimized={photos.length > 0} style={{ transform: `scale(${zoom})` }} />
        </div>
        {images.length > 1 && <div className="laptop-gallery-arrows laptop-viewer-arrows">
          <button type="button" className="showroom-button showroom-button-glass" disabled={!index} onClick={() => select(index - 1)}>Previous photo</button>
          <button type="button" className="showroom-button showroom-button-glass" disabled={index >= images.length - 1} onClick={() => select(index + 1)}>Next photo</button>
        </div>}
      </dialog>
    </section>
  );
}

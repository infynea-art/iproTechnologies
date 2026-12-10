"use client";

import { Children, useId, useRef, useState, type ReactNode } from "react";

export function FeaturedCarousel({ offers, children }: { offers: { title: string; summary: string }[]; children: ReactNode }) {
  const id = useId();
  const track = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const count = offers.length;
  const offer = offers[active] ?? offers[0];

  function goTo(index: number) {
    const element = track.current;
    const slide = element?.children[index] as HTMLElement | undefined;
    if (!element || !slide) return;

    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({ left: slide.offsetLeft, behavior: reduceMotion ? "instant" : "smooth" });
  }

  return (
    <div className="featured-carousel">
      <header className="featured-intro">
        <p className="showroom-kicker">Featured Collection</p>
        <div key={active} className="featured-offer-heading">
          <h2 id="featured-title">{offer.title}</h2>
          <p>{offer.summary}</p>
        </div>
      </header>
      <div
        id={id}
        ref={track}
        className="featured-track"
        role="region"
        aria-label="Featured laptop carousel"
        tabIndex={0}
        onScroll={(event) => {
          const element = event.currentTarget;
          const nextSlide = element.children[1] as HTMLElement | undefined;
          if (nextSlide?.offsetLeft) setActive(Math.min(count - 1, Math.max(0, Math.round(element.scrollLeft / nextSlide.offsetLeft))));
        }}
      >
        {Children.map(children, (child, index) => (
          <div className="featured-slide" data-current={index === active ? "" : undefined}>{child}</div>
        ))}
      </div>
      {count > 1 && (
        <div className="featured-pagination">
          <button type="button" aria-label="Previous laptop" aria-controls={id} disabled={active === 0} onClick={() => goTo(active - 1)}><span aria-hidden="true">‹</span></button>
          <span className="featured-count" role="status" aria-label={`Laptop ${active + 1} of ${count}`}>
            <strong>{active + 1}</strong><span aria-hidden="true"> / {count}</span>
          </span>
          <button type="button" aria-label="Next laptop" aria-controls={id} disabled={active === count - 1} onClick={() => goTo(active + 1)}><span aria-hidden="true">›</span></button>
        </div>
      )}
      {count > 1 && <p className="featured-swipe-hint">Swipe the card to browse laptops</p>}
    </div>
  );
}

export function FeaturedPhotos({ label, count, children }: { label: string; count: number; children: ReactNode }) {
  const id = useId();
  const track = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; left: number } | null>(null);
  const [active, setActive] = useState(0);

  function goTo(index: number) {
    const element = track.current;
    if (!element) return;
    const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    element.scrollTo({ left: index * element.clientWidth, behavior: reduceMotion ? "instant" : "smooth" });
  }

  if (count < 2) return <div className="featured-photos">{children}</div>;

  return (
    <>
      <div
        id={id}
        ref={track}
        className="featured-photos featured-photos-scroll"
        role="region"
        aria-label={label}
        tabIndex={0}
        onDragStart={(event) => event.preventDefault()}
        onPointerDown={(event) => {
          if (event.pointerType !== "mouse" || event.button !== 0) return;
          const element = event.currentTarget;
          drag.current = { x: event.clientX, left: element.scrollLeft };
          element.setPointerCapture(event.pointerId);
          element.dataset.dragging = "";
        }}
        onPointerMove={(event) => {
          if (drag.current) event.currentTarget.scrollLeft = drag.current.left + drag.current.x - event.clientX;
        }}
        onLostPointerCapture={(event) => {
          if (!drag.current) return;
          const element = event.currentTarget;
          const index = Math.round(element.scrollLeft / element.clientWidth);
          drag.current = null;
          delete element.dataset.dragging;
          goTo(index);
        }}
        onScroll={(event) => {
          const element = event.currentTarget;
          if (element.clientWidth) setActive(Math.min(count - 1, Math.max(0, Math.round(element.scrollLeft / element.clientWidth))));
        }}
      >
        {children}
      </div>
      <div className="featured-photo-controls">
        <button type="button" aria-label="Previous photo" aria-controls={id} disabled={active === 0} onClick={() => goTo(active - 1)}>‹</button>
        <span aria-live="polite">{active + 1} / {count}</span>
        <button type="button" aria-label="Next photo" aria-controls={id} disabled={active === count - 1} onClick={() => goTo(active + 1)}>›</button>
      </div>
    </>
  );
}

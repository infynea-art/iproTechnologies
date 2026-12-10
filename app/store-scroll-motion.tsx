"use client";

import { useEffect } from "react";
import { usePathname } from "next/navigation";

const verticalTargets = [
  ".hero-message > *", ".hero-message h1 > span", ".hero-controls", ".shop-category",
  ".featured-intro", ".catalogue > .content-width > h2", ".catalogue-tools", ".catalogue p[role=status]",
  ".group-heading", ".product-card", ".product-dialog[open] .product-gallery-image",
  ".model-gallery-title", ".model-gallery figure", ".model-video > h2", ".model-video > video",
  ".model-details > header", ".model-details .product-pricing", ".model-details .full-specs",
  ".store-page-intro > *", ".store-contact-options > *", ".store-page-section > h2",
  ".store-location", ".store-section-note", ".buying-topic", ".buying-cta", ".showroom-footer .footer-inner > *",
  ".laptop-overview > h1", ".laptop-overview > p", ".laptop-inspection", ".laptop-spec-section > h2", ".laptop-panel h2", ".laptop-disclosure", ".laptop-recommendations > h2",
].join(",");
const horizontalTargets = ".featured-slide, .featured-photos-scroll > .featured-photo, .laptop-gallery-slide, .laptop-recommendation";
const targetSelector = `${verticalTargets},${horizontalTargets}`;
const textTargets = "p, h2, .hero-message h1 span, .featured-intro, .group-heading, .model-gallery-title, .model-details > header, .store-page-intro h1, .buying-topic, .buying-cta, .store-location, .laptop-overview h1, .laptop-disclosure";

type MotionValues = { reveal: number; offset: number; entry: number };

type MotionTarget = {
  track: HTMLElement | null;
  entryDelay?: number;
  entrance?: { start: number; direction: number };
  values?: MotionValues;
  animation?: Animation;
};

const clamp = (value: number, minimum = 0, maximum = 1) => Math.min(maximum, Math.max(minimum, value));

function mountScrollMotion() {
  const targets = new Map<HTMLElement, MotionTarget>();
  const visible = new Set<HTMLElement>();
  let frame = 0;
  let lastFrame = 0;
  let needsScan = true;
  let needsMeasure = true;

  function schedule() {
    needsMeasure = true;
    if (!frame) {
      lastFrame = 0;
      frame = requestAnimationFrame(update);
    }
  }

  const intersection = new IntersectionObserver((entries) => {
    for (const { target, isIntersecting, boundingClientRect, rootBounds, time } of entries) {
      const element = target as HTMLElement;
      const motion = targets.get(element);
      if (!motion) continue;
      if (isIntersecting && !visible.has(element)) {
        visible.add(element);
        if (motion.entryDelay !== undefined) {
          const enteringFromAbove = rootBounds && boundingClientRect.top < rootBounds.top;
          motion.entrance = { start: time + motion.entryDelay, direction: enteringFromAbove ? -1 : 1 };
        }
      } else if (!isIntersecting && visible.delete(element)) {
        clearMotion(motion);
      }
    }
    schedule();
  }, { rootMargin: "2% 0px" });

  function clearMotion(motion: MotionTarget) {
    motion.animation?.cancel();
    motion.animation = undefined;
    motion.values = undefined;
    motion.entrance = undefined;
  }

  function scan() {
    const elements = new Set(document.querySelectorAll<HTMLElement>(targetSelector));
    for (const [element, motion] of targets) {
      if (elements.has(element)) continue;
      intersection.unobserve(element);
      visible.delete(element);
      targets.delete(element);
      clearMotion(motion);
    }
    for (const element of elements) {
      if (targets.has(element)) continue;
      const track = element.matches(horizontalTargets) ? element.parentElement : null;
      const entryDelay = element.matches(textTargets)
        ? element.matches(".hero-message .showroom-subtitle, .store-page-intro > p:last-child") ? 65
          : element.matches(".hero-message h1 span:last-child, .store-page-intro h1") ? 35 : 0
        : undefined;
      targets.set(element, { track, entryDelay });
      intersection.observe(element);
    }
  }

  function update(now: number) {
    frame = 0;
    if (needsScan) {
      needsScan = false;
      scan();
    }
    if (!needsMeasure) return;

    const elapsed = lastFrame ? now - lastFrame : 16;
    lastFrame = now;
    const blend = 1 - Math.exp(-elapsed / 70);
    const viewport = window.visualViewport;
    const top = viewport?.offsetTop ?? 0;
    const height = viewport?.height || window.innerHeight;
    const trackBounds = new Map<HTMLElement, DOMRect>();
    const updates: ({ element: HTMLElement; motion: MotionTarget } & MotionValues)[] = [];
    let unsettled = false;

    for (const element of visible) {
      const motion = targets.get(element);
      if (!motion) continue;
      const rect = element.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;

      const phase = (top + height - (rect.top + Math.min(rect.height, height) / 2)) / height;
      let reveal = clamp(Math.min(phase, 1 - phase) / .29);
      reveal = reveal * reveal * (3 - 2 * reveal);
      let offset = clamp(1 - phase * 2, -1, 1);
      if (motion.track) {
        const bounds = trackBounds.get(motion.track) ?? motion.track.getBoundingClientRect();
        trackBounds.set(motion.track, bounds);
        const distance = clamp(Math.abs(rect.left + rect.width / 2 - bounds.left - bounds.width / 2) / (bounds.width || 1));
        reveal *= 1 - distance * .85;
        offset = offset * .45 + distance * .55;
      }

      const entrance = motion.entrance;
      const progress = entrance ? clamp((now - entrance.start) / 300) : 1;
      const entry = entrance && progress < 1 ? entrance.direction * (1 - progress) ** 3 : 0;
      if (progress === 1) motion.entrance = undefined;
      const previous = motion.values ?? { reveal, offset, entry };
      const moving = Math.abs(reveal - previous.reveal) > .003 || Math.abs(offset - previous.offset) > .003;
      const next = moving ? {
        reveal: previous.reveal + (reveal - previous.reveal) * blend,
        offset: previous.offset + (offset - previous.offset) * blend,
        entry,
      } : { reveal, offset, entry };
      unsettled ||= moving || progress < 1;
      if (!motion.values || Math.abs(next.reveal - previous.reveal) > .0005 || Math.abs(next.offset - previous.offset) > .0005 || next.entry !== previous.entry) {
        motion.values = next;
        updates.push({ element, motion, ...next });
      }
    }

    for (const { element, motion, reveal, offset, entry } of updates) {
      // Keep client motion values in the animation layer, outside React's HTML attributes.
      const keyframe = { "--store-reveal": reveal.toFixed(3), "--store-offset": offset.toFixed(3), "--store-entry": entry.toFixed(3) };
      if (motion.animation) {
        (motion.animation.effect as KeyframeEffect).setKeyframes([keyframe, keyframe]);
      } else {
        motion.animation = element.animate([keyframe, keyframe], { duration: 1, fill: "both" });
        motion.animation.pause();
        motion.animation.currentTime = 0;
      }
    }

    needsMeasure = unsettled;
    if (unsettled) frame = requestAnimationFrame(update);
  }

  const mutations = new MutationObserver((records) => {
    if (!records.some(({ addedNodes, removedNodes }) => [...addedNodes, ...removedNodes].some((node) => node.nodeType === Node.ELEMENT_NODE))) return;
    needsScan = true;
    schedule();
  });
  const resize = new ResizeObserver(schedule);
  mutations.observe(document.body, { childList: true, subtree: true });
  resize.observe(document.body);
  window.addEventListener("scroll", schedule, { capture: true, passive: true });
  window.addEventListener("resize", schedule, { passive: true });
  window.addEventListener("orientationchange", schedule);
  window.addEventListener("pageshow", schedule);
  window.visualViewport?.addEventListener("resize", schedule);
  document.addEventListener("load", schedule, true);
  schedule();

  return () => {
    cancelAnimationFrame(frame);
    intersection.disconnect();
    mutations.disconnect();
    resize.disconnect();
    window.removeEventListener("scroll", schedule, true);
    window.removeEventListener("resize", schedule);
    window.removeEventListener("orientationchange", schedule);
    window.removeEventListener("pageshow", schedule);
    window.visualViewport?.removeEventListener("resize", schedule);
    document.removeEventListener("load", schedule, true);
    targets.forEach(clearMotion);
  };
}

export function StoreScrollMotion() {
  const pathname = usePathname();
  useEffect(() => {
    const motionPreference = window.matchMedia("(prefers-reduced-motion: reduce)");
    let cleanup: (() => void) | undefined;

    function refresh() {
      cleanup?.();
      cleanup = motionPreference.matches ? undefined : mountScrollMotion();
    }

    refresh();
    motionPreference.addEventListener("change", refresh);
    return () => {
      motionPreference.removeEventListener("change", refresh);
      cleanup?.();
    };
  }, [pathname]);

  return null;
}

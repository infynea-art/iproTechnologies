"use client";

import { useEffect } from "react";

export function ShowroomMotion() {
  useEffect(() => {
    const mobile = window.matchMedia("(max-width: 44rem)");
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const scenes = Array.from(document.querySelectorAll<HTMLElement>("[data-scroll-scene]"));
    const header = document.querySelector<HTMLElement>(".showroom-header");
    const links = Array.from(header?.querySelectorAll<HTMLAnchorElement>('nav a[href^="#"]') ?? []);
    const sections = links.map((link) => document.getElementById(link.hash.slice(1)));
    const stages = new Map(scenes.map((scene) => [
      scene, scene.hasAttribute("data-pinned") ? scene.firstElementChild : null,
    ]));
    const active = new Set<HTMLElement>();
    const sequences = new Map(scenes.map((scene) => [
      scene,
      Array.from(scene.querySelectorAll<HTMLImageElement>("img[data-sequence]"), (image) => ({
        image, frames: JSON.parse(image.dataset.sequence ?? "[]") as string[],
      })),
    ]));
    const geometry = new Map<HTMLElement, { start: number; travel: number; progress?: number }>();
    let sectionStarts: number[] = [];
    let headerHeight = 0;
    let geometryDirty = true;
    let selectedIndex: number | undefined;
    let frame = 0;

    function measureMobile(scroll: number) {
      headerHeight = header?.offsetHeight ?? 0;
      const offset = `${headerHeight}px`;
      for (const [scene, stage] of stages) {
        if (stage && scene.style.getPropertyValue("--scene-top") !== offset) scene.style.setProperty("--scene-top", offset);
      }

      sectionStarts = sections.map((section) => section?.getClientRects().length ? section.getBoundingClientRect().top + scroll : Infinity);
      for (const [scene, stage] of stages) {
        const { top, height } = scene.getBoundingClientRect();
        geometry.set(scene, {
          start: top + scroll - headerHeight,
          travel: Math.max(height - (stage?.getBoundingClientRect().height ?? 0), 1),
        });
      }
      geometryDirty = false;
    }

    function paintScene(scene: HTMLElement, progress: number) {
      scene.style.setProperty("--scene-progress", progress.toFixed(4));
      for (const { image, frames } of sequences.get(scene) ?? []) {
        const source = frames[Math.round(progress * (frames.length - 1))];
        if (image.getAttribute("src") !== source) image.src = source;
      }
    }

    function updateNavigation(selected: number) {
      if (selectedIndex === selected) return;
      selectedIndex = selected;
      links.forEach((link, index) => {
        if (index === selected) link.setAttribute("aria-current", "location");
        else link.removeAttribute("aria-current");
      });
    }

    function update() {
      frame = 0;
      const scroll = window.scrollY;
      const height = window.innerHeight;
      if (mobile.matches) {
        if (geometryDirty) measureMobile(scroll);
        header?.toggleAttribute("data-scrolled", scroll > 12);
        const threshold = scroll + headerHeight + height * .22;
        updateNavigation(sectionStarts.findLastIndex((top) => top <= threshold));
        if (preference.matches) return;
        for (const scene of active) {
          const bounds = geometry.get(scene);
          if (!bounds) continue;
          const progress = Math.max(0, Math.min(1, (scroll - bounds.start) / bounds.travel));
          if (bounds.progress === progress) continue;
          bounds.progress = progress;
          paintScene(scene, progress);
        }
        return;
      }

      header?.toggleAttribute("data-scrolled", scroll > 12);
      const offsetHeight = header?.offsetHeight ?? 0;
      updateNavigation(sections.findLastIndex((section, index) =>
        Boolean(links[index].getClientRects().length && section && section.getBoundingClientRect().top <= offsetHeight + height * .22),
      ));

      if (preference.matches) return;
      for (const scene of active) {
        const { top, height: sceneHeight } = scene.getBoundingClientRect();
        const stage = stages.get(scene);
        const offset = `${offsetHeight}px`;
        if (stage && scene.style.getPropertyValue("--scene-top") !== offset) scene.style.setProperty("--scene-top", offset);
        const travel = stage ? sceneHeight - stage.getBoundingClientRect().height : sceneHeight;
        const progress = Math.max(0, Math.min(1, (offsetHeight - top) / Math.max(travel, 1)));
        paintScene(scene, progress);
      }
    }

    function schedule() {
      if (!frame) frame = requestAnimationFrame(update);
    }

    function invalidateGeometry() {
      geometryDirty = true;
      schedule();
    }

    const sizes = new ResizeObserver(() => {
      if (mobile.matches) invalidateGeometry();
    });
    sizes.observe(document.body);
    if (header) sizes.observe(header);
    for (const [scene, stage] of stages) {
      sizes.observe(scene);
      if (stage) sizes.observe(stage);
    }

    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        const scene = entry.target as HTMLElement;
        if (entry.isIntersecting) active.add(scene);
        else active.delete(scene);
      }
      schedule();
    }, { rootMargin: "15% 0px" });
    scenes.forEach((scene) => observer.observe(scene));
    window.addEventListener("scroll", schedule, { passive: true });
    window.addEventListener("resize", invalidateGeometry);
    window.addEventListener("hashchange", invalidateGeometry);
    preference.addEventListener("change", invalidateGeometry);
    schedule();

    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      window.removeEventListener("scroll", schedule);
      sizes.disconnect();
      window.removeEventListener("resize", invalidateGeometry);
      window.removeEventListener("hashchange", invalidateGeometry);
      preference.removeEventListener("change", invalidateGeometry);
    };
  }, []);

  return null;
}

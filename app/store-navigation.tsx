"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { StoreIcon } from "./store-icon";

const themeStorageKey = "storefront-theme";

function StoreThemeToggle() {
  useEffect(() => {
    try {
      const theme = localStorage.getItem(themeStorageKey);
      if (theme === "light" || theme === "dark") document.documentElement.dataset.theme = theme;
    } catch {
      // The theme remains switchable when storage is unavailable.
    }
  }, []);

  function toggleTheme() {
    const root = document.documentElement;
    const theme = root.dataset.theme === "light" ? "dark" : "light";
    root.dataset.theme = theme;

    try {
      localStorage.setItem(themeStorageKey, theme);
    } catch {
      // The current page still uses the selected theme.
    }
  }

  return (
    <button type="button" className="store-theme-toggle" onClick={toggleTheme}>
      <span data-theme-option="light">
        <StoreIcon name="bulb" />
        <span className="sr-only">Switch to light mode</span>
      </span>
      <span data-theme-option="dark">
        <StoreIcon name="bulbLit" />
        <span className="sr-only">Switch to dark mode</span>
      </span>
    </button>
  );
}

export function StoreNavigation({ children }: { children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const navigation = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;

    const menu = navigation.current;
    (menu?.querySelector<HTMLElement>("nav a[aria-current]") ?? menu?.querySelector<HTMLElement>("nav a"))?.focus({ preventScroll: true });

    function handleMenuKeys(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setOpen(false);
        trigger.current?.focus({ preventScroll: true });
      }
      if (event.key !== "Tab") return;

      const controls = [...(navigation.current?.querySelectorAll<HTMLElement>("a[href], button:not([disabled])") ?? [])].filter((control) => control.getClientRects().length);
      const first = controls[0];
      const last = controls.at(-1);
      const focused = document.activeElement;
      if (event.shiftKey ? focused === first : focused === last) {
        event.preventDefault();
        (event.shiftKey ? last : first)?.focus();
      }
    }

    const mobile = window.matchMedia("(max-width: 44rem)");
    const close = () => setOpen(false);
    document.addEventListener("keydown", handleMenuKeys);
    mobile.addEventListener("change", close);

    return () => {
      document.removeEventListener("keydown", handleMenuKeys);
      mobile.removeEventListener("change", close);
    };
  }, [open]);

  return (
    <div ref={navigation} className="store-navigation">
      <button
        ref={trigger}
        type="button"
        className="store-menu-toggle"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
      >
        <span className="store-menu-icon" aria-hidden="true" />
        {open ? "Close" : "Menu"}
      </button>
      <div
        id={id}
        className="store-menu-panel"
        data-open={open ? "" : undefined}
        onClick={(event) => {
          if (!event.metaKey && !event.ctrlKey && !event.shiftKey && !event.altKey && event.target instanceof Element && event.target.closest("a")) setOpen(false);
        }}
      >
        {children}
      </div>
      <StoreThemeToggle />
    </div>
  );
}

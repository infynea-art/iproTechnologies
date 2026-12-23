import "server-only";

import { availableBalances, getListing, type Listing } from "./inventory";
import { componentType } from "./stock-family";
import { stores } from "./store-contact";

export function laptopPurchase(listing: Listing) {
  const { product } = listing;
  const balances = availableBalances(listing);
  const { upgrades, advanceCheckouts, bookingPolicy } = product.options ?? {};
  function detail(...labels: string[]) {
    return product.details.find(({ label, value }) => value.trim() && labels.includes(label.trim().toLowerCase()))?.value.trim();
  }

  const installedRam = detail("ram");
  const installedSsd = detail("ssd");
  const ramAvailability = detail("ram upgrade option", "ram upgrade", "ram upgrade availability");
  const ramLocked = /\b(no|onboard|on-board|soldered|not upgradable|not upgradeable)\b/i.test(ramAvailability ?? "");
  const storageLocked = /^(no|not upgradable|not upgradeable)$/i.test(detail("ssd upgrade availability", "ssd upgrade") ?? "");

  function availableUpgrades(part: "ram" | "ssd") {
    if (part === "ram" ? ramLocked : storageLocked) return [];
    return (upgrades?.[part] ?? []).flatMap(({ capacity, extraPrice, componentId, disabled }) => {
      if (!componentId || disabled || !Number.isFinite(extraPrice) || extraPrice < 0) return [];
      const component = getListing(componentId);
      if (!component || componentType(component.product)?.toLowerCase() !== part) return [];
      const supplies=availableBalances(component);
      const locations = stores.filter(({ stockLocation }) => supplies[stockLocation] > 0).map(({ stockLocation }) => stockLocation);
      return locations.length ? [{ capacity, extraPrice, locations }] : [];
    });
  }

  return {
    id: product.id, name: `${product.brand} ${product.model}`, basePrice: Number(product.price.split("/")[0].replace(/[^0-9.]/g, "")),
    installedRam, installedSsd, ramLocked,
    ramOnboard: /onboard|on-board|soldered/i.test(`${installedRam ?? ""} ${ramAvailability ?? ""}`),
    ramOptions: availableUpgrades("ram"), ssdOptions: availableUpgrades("ssd"),
    stores: stores.map((store) => ({ ...store, quantity: balances[store.stockLocation] ?? 0 })),
    advances: (advanceCheckouts ?? []).map(({ ram, ssd, amount }) => ({ ram: ram ?? "", ssd: ssd ?? "", amount })),
    bookingPolicy,
  };
}

export type LaptopPurchase = ReturnType<typeof laptopPurchase>;

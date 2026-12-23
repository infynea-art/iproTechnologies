"use client";

import { DateInput } from "@/app/components/date-input";
import { useActionState, useState } from "react";
import type { LaptopPurchase } from "@/lib/laptop-purchase";
import { StoreIcon } from "../../store-icon";
import { requestLaptop } from "./purchase-actions";

const currency = new Intl.NumberFormat("en-IN", { style: "currency", currency: "INR", maximumFractionDigits: 2, minimumFractionDigits: 0 });

const enquiryTopics = [
  ["Availability", "Could you confirm product availability?"],
  ["RAM or SSD upgrades", "Could you advise on available RAM and SSD upgrades?"],
  ["Bulk purchase", "Could you share options for a bulk purchase?"],
] as const;

function UpgradeChoices({ label, included, options, value, onChange }: {
  label: string;
  included?: string;
  options: { capacity: string; extraPrice: number }[];
  value: string;
  onChange: (capacity: string) => void;
}) {
  return (
    <fieldset className="laptop-upgrade-group">
      <legend>{label}</legend>
      <div className="laptop-upgrade-options">
        {[{ capacity: "", extraPrice: 0 }, ...options].map(({ capacity, extraPrice }) => (
          <label key={capacity}>
            <input type="radio" name={`select-${label}`} value={capacity} checked={capacity === value} onChange={() => onChange(capacity)} />
            <span className="laptop-upgrade-card">
              <strong>{capacity || included || "As listed"}</strong>
              <span>{capacity ? `Compatible · In stock · +${currency.format(extraPrice)}` : "Included"}</span>
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function LaptopConfigurator({ purchase, enquiryUrl, callUrl, compact }: { purchase: LaptopPurchase; enquiryUrl: string; callUrl: string; compact: boolean }) {
  const [storeId, setStoreId] = useState((purchase.stores.find(({ quantity }) => quantity > 0) ?? purchase.stores[0]).stockLocation);
  const [ram, setRam] = useState("");
  const [ssd, setSsd] = useState("");
  const [state, action, pending] = useActionState(requestLaptop.bind(null, purchase.id), { message: "" });
  const store = purchase.stores.find(({ stockLocation }) => stockLocation === storeId) ?? purchase.stores[0];
  const optionsAtStore = (options: LaptopPurchase["ramOptions"]) => options.filter(({ locations }) => store.quantity > 0 && locations.includes(store.stockLocation));
  const ramOptions = optionsAtStore(purchase.ramOptions);
  const ssdOptions = optionsAtStore(purchase.ssdOptions);
  const ramPrice = ramOptions.find(({ capacity }) => capacity === ram)?.extraPrice ?? 0;
  const ssdPrice = ssdOptions.find(({ capacity }) => capacity === ssd)?.extraPrice ?? 0;
  const total = purchase.basePrice + ramPrice + ssdPrice;
  const hasPrice=purchase.basePrice>0;
  const displayTotal=hasPrice?currency.format(total):"Ask for price";
  const canReserve = hasPrice && store.quantity > 0 && purchase.bookingPolicy?.enabled !== false;
  const advanceAmount = purchase.advances.find((option) => option.ram === ram && option.ssd === ssd)?.amount ?? purchase.bookingPolicy?.amount;
  const advance = canReserve && advanceAmount !== undefined && advanceAmount > 0 && advanceAmount < total ? advanceAmount : undefined;
  const configuration = [ram || purchase.installedRam, ssd || purchase.installedSsd].filter(Boolean).join(" · ");
  const bookingCopy = canReserve ? "Request Reservation" : "Request a Callback";
  const message = `Hi iPro Technologies. I'm interested in ${purchase.name} (reference ${purchase.id})${configuration ? ` with ${configuration}` : ""}${hasPrice?` at ${displayTotal}`:""}. My preferred store is ${store.city} — ${store.area}.`;
  const whatsapp = (topic: string) => `${enquiryUrl}?text=${encodeURIComponent(`${message} ${topic}`)}`;
  const optionalFields = <>
    <label>Email (optional)<input name="email" type="email" autoComplete="email" maxLength={254} /></label>
    <DateInput label="Preferred collection date (optional)" name="collection" />
  </>;
  const topicLinks = enquiryTopics.map(([topic, prompt]) => <a className="showroom-button showroom-button-glass" href={whatsapp(prompt)} key={topic} target="_blank" rel="noopener noreferrer">{topic}</a>);

  return (
    <div id="customize" className="laptop-purchase">
      <div className="laptop-purchase-content">
        <section className="laptop-panel" aria-labelledby="laptop-customize-heading">
          {!compact && <p className="showroom-kicker">Configure your laptop</p>}
          <h2 id="laptop-customize-heading">Make It Yours.</h2>
          <fieldset className="laptop-upgrade-group">
            <legend>Preferred store</legend>
            <div className="laptop-store-choices">
              {purchase.stores.map((location) => (
                <div className="laptop-store-choice" key={location.stockLocation}>
                  <label>
                    <input type="radio" name="preferred-store" checked={storeId === location.stockLocation} onChange={() => {
                      setStoreId(location.stockLocation);
                      if (!location.quantity || !purchase.ramOptions.some(({ capacity, locations }) => capacity === ram && locations.includes(location.stockLocation))) setRam("");
                      if (!location.quantity || !purchase.ssdOptions.some(({ capacity, locations }) => capacity === ssd && locations.includes(location.stockLocation))) setSsd("");
                    }} />
                    <span className="laptop-upgrade-card"><StoreIcon name="pin" /><strong>{location.city} — {location.area}</strong><span>{location.quantity ? `${location.quantity} in stock` : "Ask about availability"}</span></span>
                  </label>
                  <a href={location.directions}>Get Directions</a>
                </div>
              ))}
            </div>
          </fieldset>
          <div className="laptop-config-parts">
            <div>
              <UpgradeChoices label="RAM" included={purchase.installedRam} options={ramOptions} value={ram} onChange={setRam} />
              {purchase.ramLocked ? <p className="laptop-note">{purchase.ramOnboard ? "Onboard RAM — Not Upgradable" : "RAM upgrades unavailable."}</p>
                : !compact && !ramOptions.length && <p className="laptop-note">Ask the store about compatible RAM upgrades.</p>}
            </div>
            <div>
              <UpgradeChoices label="SSD" included={purchase.installedSsd} options={ssdOptions} value={ssd} onChange={setSsd} />
              {!compact && !ssdOptions.length && <p className="laptop-note">Ask the store about compatible SSD upgrades.</p>}
            </div>
          </div>
        </section>
        <section className="laptop-panel" id="reserve-laptop" aria-labelledby="laptop-reserve-heading">
          <h2 id="laptop-reserve-heading">{compact ? bookingCopy : "Your Next Laptop. Reserved."}</h2>
          {!compact && <p className="laptop-note">{purchase.name}{configuration && ` · ${configuration}`} · {store.city} — {store.area}</p>}
          {advance !== undefined && <dl className="laptop-price-lines"><div><dt>Booking amount</dt><dd>{currency.format(advance)}</dd></div><div><dt>Remaining balance</dt><dd>{currency.format(total - advance)}</dd></div></dl>}
          {purchase.bookingPolicy?.validity && <p>Booking validity · {purchase.bookingPolicy.validity}</p>}
          {purchase.bookingPolicy?.terms && <details className="laptop-disclosure"><summary>Booking and cancellation terms</summary><p>{purchase.bookingPolicy.terms}</p></details>}
          <p className="laptop-note">{canReserve ? "Our team will confirm availability and payment options." : "Ask our team to confirm stock and booking options."}</p>
          <form action={action} className="laptop-request-form">
            <input type="hidden" name="store" value={storeId} /><input type="hidden" name="ram" value={ram} /><input type="hidden" name="ssd" value={ssd} />
            <label>Full name<input name="name" autoComplete="name" maxLength={100} required /></label>
            <label>Mobile number<input name="phone" type="tel" autoComplete="tel" maxLength={25} required /></label>
            {compact ? <details className="laptop-disclosure laptop-request-optional"><summary>Add email or collection date</summary><div>{optionalFields}</div></details> : optionalFields}
            <div className="actions">
              {canReserve && <button className="showroom-button showroom-button-light" type="submit" name="intent" value="reservation" disabled={pending}>Request Reservation</button>}
              <button className="showroom-button showroom-button-glass" type="submit" name="intent" value="callback" disabled={pending}>Request a Callback</button>
            </div>
            {(state.reference || state.message) && <p role="status">{state.message}{state.reference && <> Reference <strong>{state.reference}</strong>.</>}</p>}
          </form>
        </section>
        <section className="laptop-panel" id="laptop-enquiry" aria-labelledby="laptop-enquiry-heading">
          <h2 id="laptop-enquiry-heading">Enquire Now</h2>
          {!compact && <p className="laptop-note">Your WhatsApp message includes the model, selected configuration, price and preferred store.</p>}
          <div className="actions">
            <a className="showroom-button showroom-button-light" href={whatsapp("Could you tell me more about this laptop?")} target="_blank" rel="noopener noreferrer">WhatsApp Enquiry</a>
            {!compact && topicLinks}
            {!compact && <a className="showroom-button showroom-button-glass" href="#reserve-laptop">Request a Callback</a>}
            <a className="showroom-button showroom-button-glass" href={callUrl}>Call Us</a>
          </div>
          {compact && <details className="laptop-disclosure laptop-more-specs"><summary>More enquiry options</summary><div className="actions">{topicLinks}<a className="showroom-button showroom-button-glass" href="#reserve-laptop">Request a Callback</a></div></details>}
        </section>
      </div>
      <aside className="laptop-panel laptop-purchase-summary" aria-label="Configuration summary">
        <h2>Your configuration</h2>
        <p className="laptop-note">{configuration || purchase.name}</p>
        {(!compact || ram || ssd) && <dl className="laptop-price-lines">
          <div><dt>Base offer price</dt><dd>{hasPrice?currency.format(purchase.basePrice):"Ask for price"}</dd></div>
          {(!compact || ram) && <div><dt>RAM upgrade</dt><dd>{currency.format(ramPrice)}</dd></div>}
          {(!compact || ssd) && <div><dt>SSD upgrade</dt><dd>{currency.format(ssdPrice)}</dd></div>}
        </dl>}
        <p className="laptop-total" aria-live="polite"><span>Configured price</span><strong key={total}>{displayTotal}</strong></p>
        <div className="actions">
          <a className="showroom-button showroom-button-glass" href="#laptop-enquiry">Enquire Now</a>
          <a className="showroom-button showroom-button-light" href="#reserve-laptop">{bookingCopy}</a>
        </div>
      </aside>
      <div className="laptop-purchase-bar" aria-label="Laptop actions">
        <strong aria-live="polite">{displayTotal}</strong>
        <a className="showroom-button showroom-button-glass" href="#laptop-enquiry">Enquire Now</a>
        <a className="showroom-button showroom-button-light" href="#reserve-laptop">{canReserve ? "Reserve" : "Callback"}</a>
      </div>
    </div>
  );
}

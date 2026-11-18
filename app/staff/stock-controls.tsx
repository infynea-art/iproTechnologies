"use client";

import { useRouter } from "next/navigation";
import { useState } from "react";
import { useFormStatus } from "react-dom";

export function StockFilters({ brands, brand, model, href }: {
  brands: { name: string; models: string[] }[];
  brand: string;
  model: string;
  href: string;
}) {
  const router = useRouter();
  const models = brands.find(({ name }) => name === brand)?.models ?? [];

  function changeSelection(nextBrand: string, nextModel?: string) {
    const query = new URLSearchParams(href.split("?")[1]);
    if (nextBrand) query.set("brand", nextBrand);
    if (nextModel) query.set("model", nextModel);
    router.push(`/admin?${query}`, { scroll: false });
  }

  return (
    <div className="staff-fields staff-stock-filters">
      <label>Brand
        <select value={brand} onChange={(event) => changeSelection(event.target.value)}>
          <option value="">Choose a brand</option>
          {brands.map(({ name }) => <option key={name}>{name}</option>)}
        </select>
      </label>
      <label>Model
        <select value={model} disabled={!models.length} onChange={(event) => changeSelection(brand, event.target.value)}>
          <option value="">Choose a model</option>
          {models.map((name) => <option key={name}>{name}</option>)}
        </select>
      </label>
    </div>
  );
}

export function TransactionFields({ locations, components = false }: { locations: readonly string[]; components?: boolean }) {
  const [type, setType] = useState(components ? "receive" : "sale");
  const isSale = type === "sale";
  const stockOut = isSale || type === "dispatch";
  const { pending } = useFormStatus();

  return (
    <fieldset className="staff-transaction-fields" disabled={pending}>
      <div className="staff-fields">
        <label>Transaction type<select name="movement" value={type} onChange={(event) => setType(event.target.value)}>
          <option value="sale">Sale (stock out)</option>
          <option value="receive">{components ? "Receive or remove part (stock in)" : "Receive stock"}</option>
          <option value="dispatch">{components ? "Install or issue part (stock out)" : "Other stock out"}</option>
          <option value="transfer">Transfer stock</option>
        </select></label>
        {type !== "receive" && <LocationField name="source" label="From location" locations={locations} />}
        {!stockOut && <LocationField name="destination" label="To location" locations={locations} />}
        <label>Quantity<input name="quantity" type="number" min="1" max="100000" required /></label>
        <label>Transaction date<input name="movement date" type="date" /></label>
      </div>
      {stockOut && (
        <div className="staff-fields">
          <label>Customer name<input name="customer" maxLength={180} required={isSale} /></label>
          <label>Customer phone<input name="customer phone" type="tel" maxLength={35} /></label>
          <label>Final price per unit (₹)<input name="final price" type="number" min="0" max="10000000" /></label>
          <label>Total sold amount (₹)<input name="sale amount" type="number" min="0" max="10000000" required={isSale} /></label>
          <label>Payment method or details<input name="payment details" maxLength={500} /></label>
          <label>Payment reference<input name="payment reference" maxLength={180} /></label>
        </div>
      )}
      {components && (
        <div className="staff-fields">
          <label>Related laptop token<input name="laptop token" maxLength={180} /></label>
          <label>Current or previous component<input name="previous component" maxLength={500} /></label>
          <label>Replacement, source or destination<input name="component context" maxLength={500} /></label>
        </div>
      )}
      <div className="staff-fields">
        <label>Token numbers<input name="token" maxLength={500} placeholder="Separate multiple tokens with commas" /></label>
        <label>Serial numbers<input name="serial numbers" maxLength={1000} /></label>
        <label>Reference<input name="reference" maxLength={500} /></label>
        <label>Remarks<input name="remarks" maxLength={500} /></label>
      </div>
      <label>Additional notes<textarea name="notes" rows={2} maxLength={2000} /></label>
    </fieldset>
  );
}

function LocationField({ label, name, locations }: { label: string; name: string; locations: readonly string[] }) {
  return <label>{label}<select name={name} required>
    <option value="">Select a location</option>
    {locations.map((location) => <option key={location}>{location}</option>)}
  </select></label>;
}

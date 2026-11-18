"use client";

import { useState } from "react";

export function MasterFilter({ name, label, values, selected }: {
  name: string;
  label: string;
  values: string[];
  selected: string[];
}) {
  const [choices, setChoices] = useState(() => new Set(selected));

  return (
    <details className="master-filter">
      <summary><span>{label}</span><span className="master-filter-count">{choices.size ? `${choices.size} selected` : "Any"}</span></summary>
      <div className="master-filter-options" role="group" aria-label={label}>
        {values.map((value) => (
          <label key={value}>
            <input type="checkbox" name={name} value={`v:${value}`} checked={choices.has(value)} onChange={(event) => {
              const checked = event.target.checked;
              setChoices((current) => {
                const next = new Set(current);
                if (checked) next.add(value);
                else next.delete(value);
                return next;
              });
            }} />
            <span>{value.trim() || "Blank"}</span>
          </label>
        ))}
      </div>
    </details>
  );
}

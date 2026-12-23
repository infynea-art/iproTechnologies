const workspaceDay = new Intl.DateTimeFormat("en-GB", {
  day:"2-digit", month:"2-digit", year:"numeric", timeZone:"Asia/Kolkata",
});
const workspaceTime = new Intl.DateTimeFormat("en-IN", {
  hour:"numeric", minute:"2-digit", hour12:true, timeZone:"Asia/Kolkata",
});

export function displayDate(value: string | null | undefined): string {
  if (!value) return "";
  const iso = /^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(value);
  if (iso) return `${iso[3]}-${iso[2]}-${iso[1]}`;
  const dayFirst = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(value);
  if (dayFirst) return `${dayFirst[1].padStart(2,"0")}-${dayFirst[2].padStart(2,"0")}-${dayFirst[3]}`;
  return value;
}

export function displayTimestamp(value: Date | number): string {
  return `${workspaceDay.format(value).replaceAll("/","-")} · ${workspaceTime.format(value)}`;
}

export function displayWorkspaceTime(value: Date | number): string {
  return workspaceTime.format(value).toUpperCase();
}

export function displayWorkspaceDay(value: Date | number): string {
  return workspaceDay.format(value).replaceAll("/","-");
}

export function parseDisplayDate(value: string): string {
  const parts = /^(\d{2})-(\d{2})-(\d{4})$/.exec(value.trim());
  if (!parts) return "";
  const date = `${parts[3]}-${parts[2]}-${parts[1]}`;
  const parsed = new Date(`${date}T00:00:00Z`);
  return !Number.isNaN(parsed.getTime()) && !date.startsWith("0000-") && parsed.toISOString().slice(0,10) === date ? date : "";
}

export function displayDatesInText(value: string | undefined): string {
  return value?.replace(/\b\d{4}-\d{2}-\d{2}\b/g,displayDate) ?? "";
}


export const defaultOperationDate = "2026-10-01";

export function operationDate(value: string | null | undefined): string {
  const date = value?.trim() ?? "";
  if (!date || /^(?:-|—|n\/a|unknown|not recorded)$/i.test(date)) return defaultOperationDate;
  return parseDisplayDate(displayDate(date)) || date;
}

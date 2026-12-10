const units = ["Zero", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen", "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"];
const tens = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"];
const scales = [
  [10_000_000_000_000, "Neel"], [100_000_000_000, "Kharab"], [1_000_000_000, "Arab"],
  [10_000_000, "Crore"], [100_000, "Lakh"], [1_000, "Thousand"], [100, "Hundred"],
] as const;

function numberInWords(value: number): string {
  if (value < 20) return units[value];
  if (value < 100) return tens[Math.floor(value / 10)] + (value % 10 ? `-${units[value % 10]}` : "");
  const [divisor, scale] = scales.find(([divisor]) => divisor <= value)!;
  const remainder = value % divisor;
  return `${numberInWords(Math.floor(value / divisor))} ${scale}${remainder ? ` ${numberInWords(remainder)}` : ""}`;
}

export function amountInWords(value: number) {
  const rupees = Math.floor(value / 100);
  const paise = value % 100;
  return `Indian ${rupees === 1 ? "Rupee" : "Rupees"} ${numberInWords(rupees)}${paise ? ` and ${numberInWords(paise)} Paise` : ""} Only`;
}

import { displayDate, operationDate } from "@/lib/date-format";

type ShareField = readonly [label:string,value:string|number|null|undefined];

export function operationMessage(title:string,date:string|undefined,fields:ShareField[]) {
  const lines = fields.flatMap(([label,value]) => {
    const text = String(value ?? "").trim();
    return text ? [`${label}: ${text}`] : [];
  });
  return [title,`Date: ${displayDate(operationDate(date))}`,...lines].filter(Boolean).join("\n");
}

export function WhatsAppShare({message}:{message:string}) {
  return <a href={`https://wa.me/?text=${encodeURIComponent(message)}`} target="_blank" rel="noopener noreferrer">
    Share to WhatsApp
  </a>;
}

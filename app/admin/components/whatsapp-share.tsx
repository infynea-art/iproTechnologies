import { displayDate } from "@/lib/date-format";
import { locationLabel } from "@/lib/service-workflow";
import { formatSharedAmounts } from "@/lib/amount-format";

export function WhatsAppShare({message,label="Share to WhatsApp"}:{message:string;label?:string}) {
  return <a href={`https://wa.me/?text=${encodeURIComponent(formatSharedAmounts(message))}`} target="_blank" rel="noopener noreferrer">
    {label}
  </a>;
}

export function CustomerReturnShare({token,date,model,location,condition,reason,customer,phone,saleDate,originalToken}:{
  token:string;date:string;model?:string;location:string;condition:string;reason:string;
  customer?:string;phone?:string;saleDate?:string;originalToken?:string;
}) {
  const message=[
    "Customer Return",customer&&`Customer name: ${customer}`,phone&&`Contact number: ${phone}`,
    saleDate&&`Original sale date: ${displayDate(saleDate)}`,originalToken&&`Original sale token: ${originalToken}`,
    model&&`Model: ${model}`,date&&`Return received: ${displayDate(date)}`,
    `Returned token: ${token}`,location&&`Location: ${locationLabel(location)}`,condition&&`Condition: ${condition}`,reason,
  ].filter(Boolean).join("\n");
  return <WhatsAppShare message={message} label="Share return to WhatsApp"/>;
}

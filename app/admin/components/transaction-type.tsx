import Link from "next/link";
import { activityTitle,transactionTone } from "@/lib/record-display";
import "./transaction-type.css";

export function TransactionType({type,href,label}:{type:string;href?:string;label?:string}) {
  const tone = transactionTone(type);
  const text = label ?? activityTitle(type);
  return href
    ? <Link href={href} className="transaction-type" data-transaction-tone={tone}>{text}</Link>
    : <span className="transaction-type" data-transaction-tone={tone}>{text}</span>;
}

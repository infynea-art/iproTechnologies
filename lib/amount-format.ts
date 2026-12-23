export function groupRupees(value:string) {
  const match=/^(-?)(\d+)(\.\d*)?$/.exec(value);
  if(!match)return value;
  const [,sign,digits,decimal=""]=match;
  if(digits.length<=3)return value;
  const leading=digits.slice(0,-3).replace(/\B(?=(?:\d{2})+(?!\d))/g,",");
  return sign+leading+","+digits.slice(-3)+decimal;
}

export function formatSharedAmounts(message:string) {
  return message.replace(/(₹\s*|\b(?:INR|Rs\.?)\s+)(-?\d(?:[\d,]*\d)?(?:\.\d+)?)/gi,
    (_,prefix:string,amount:string)=>prefix+groupRupees(amount.replaceAll(",","")));
}

export function isRupeeField(label:string) {
  return /\b(?:price|amount|cost|charges?|threshold|discount|refund)\b/i.test(label) &&
    !/\b(?:reason|remarks?|reference|date|method|status|percent(?:age)?|upgrade option)\b/i.test(label);
}

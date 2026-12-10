export type HistoryItem = {
  reference:string;
  name:string;
  quantity?:number|null;
  kind:string;
  faulty?:boolean;
  range?:[number,number];
  identifiers?:string[];
};

export function HistoryItems({items,rangeAfter=3}:{items:HistoryItem[];rangeAfter?:number}) {
  const tokenItems = items.filter(item=>item.kind==="laptop");
  const otherItems = items.filter(item=>item.kind!=="laptop");
  const numeric = (id:string) => /^(?:0|[1-9]\d*)$/.test(id) && Number.isSafeInteger(Number(id));
  const ranges = tokenItems.flatMap(item=>item.range ? [item.range] :
    (item.identifiers ?? [item.reference]).filter(numeric)
      .map((id):[number,number]=>[Number(id),Number(id)]));
  const otherTokens = tokenItems.flatMap(item=>(item.identifiers ?? (item.range ? [] : [item.reference]))
    .filter(id=>id && !numeric(id)));
  const merged:[number,number][] = [];
  for (const [start,end] of ranges.sort((a,b)=>a[0]-b[0])) {
    const last=merged.at(-1);
    if (last && start<=last[1]+1) last[1]=Math.max(last[1],end);
    else merged.push([start,end]);
  }
  const count=merged.reduce((sum,[start,end])=>sum+end-start+1,0)+new Set(otherTokens).size;
  const summarized=count>rangeAfter;
  const labels=[...merged.map(([start,end])=>start===end ? String(start) : `${start} To ${end}`),...new Set(otherTokens)];
  const visible = summarized ? otherItems : items;
  if (!items.length) return null;
  return <ul className="stock-history-items">
    {summarized && <li title={labels.join(", ")}><strong>{labels.slice(0,3).join(", ")}</strong>
      {labels.length>3 && <span> · {count} tokens</span>}
    </li>}
    {visible.map((item,index)=>{
      const [start,end] = item.range ?? [];
      const identifiers=start!==undefined && end!==undefined
        ? Array.from({length:end-start+1},(_,offset)=>start+offset).join(", ")
        : item.reference;
      const singleToken = count===1 && item.kind==="laptop" && Boolean(identifiers);
      return <li key={index} title={[identifiers,item.name,item.faulty?"Faulty":""].filter(Boolean).join(" · ")}>
        {identifiers && <strong>{item.kind==="laptop" && (identifiers.includes(",")?"Tokens ":"Token ")}{identifiers}</strong>}
        {singleToken ? (item.name || item.faulty) && <small className="stock-history-model">
          {[item.name,item.faulty?"Faulty":""].filter(Boolean).join(" · ")}
        </small> : <>
          {item.name && <>{identifiers && " · "}{item.name}</>}
          {item.faulty && " · Faulty"}
        </>}
        {item.kind!=="laptop" && (item.quantity??0)>1 && ` × ${item.quantity}`}
      </li>;
    })}
  </ul>;
}

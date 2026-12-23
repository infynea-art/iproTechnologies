type AccountOption = {id:number;name:string;method:string;requiresRemarks?:boolean};

export function ReceivingAccountOptions({accounts,recent,showMethod=false}:{
  accounts:AccountOption[];recent:readonly number[];showMethod?:boolean;
}) {
  const byId=new Map(accounts.map(account=>[account.id,account]));
  const recentAccounts=[...new Set(recent)].flatMap(id=>{
    const account=byId.get(id);
    return account?[account]:[];
  }).slice(0,5);
  const recentIds=new Set(recentAccounts.map(account=>account.id));
  const option=(account:AccountOption)=><option key={account.id} value={account.id}>
    {account.name}{showMethod&&!account.requiresRemarks?` · ${account.method}`:""}
  </option>;
  const otherAccounts=accounts.filter(account=>!recentIds.has(account.id));
  if(!recentAccounts.length)return <>{accounts.map(option)}</>;
  return <>
    <optgroup label="Recently used">{recentAccounts.map(option)}</optgroup>
    {otherAccounts.length>0&&<optgroup label="Other accounts">{otherAccounts.map(option)}</optgroup>}
  </>;
}

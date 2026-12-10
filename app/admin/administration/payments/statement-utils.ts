export const accountsPath="/admin/administration/payments";
const formatter=new Intl.NumberFormat("en-IN",{style:"currency",currency:"INR"});
export const accountMoney=(paise:number)=>formatter.format(paise/100);
export const accountLabel=(account:{name:string;method:string;location:string})=>
  account.method==="Cash"?`Cash · ${({Warehouse:"Warehouse","Bangalore store":"BLR Store","Chennai store":"Chennai Store"} as Record<string,string>)[account.location]||account.location}`:account.name;

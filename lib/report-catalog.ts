type ReportItem = readonly [id:string,label:string,source:string,filter?:string,group?:string];
type ReportCategory={id:string;label:string;description:string;icon:string;items:readonly ReportItem[]};

export const reportCategories=[
  {id:"inventory",label:"Inventory Reports",description:"Stock, models, conditions and locations",icon:"box",items:[
    ["current","Current Stock Summary","stock","physical","status"],["brand","Brand-Wise Inventory","stock","physical","brand"],
    ["models","Model-Wise Inventory","stockFlow"],["config","Configuration-Wise Inventory","stock","physical","configuration"],
    ["location","Location-Wise Inventory","stock","physical","location"],["condition","Condition-Wise Inventory","stock","physical","condition"],
    ["available","Available for Sale","stock","available"],["service","Service Stock","stock","service"],["qc","QC Pending","stock","Pending QC"],
    ["reserved","Reserved Stock","stock","Reserved"],["transit","In Transit Stock","stock","In Transit"],
    ["opening","Opening & Closing Stock","stockFlow"],["aging","Stock Aging","planning","aging"],["tokens","Individual Token Report","stock"],
  ]},
  {id:"sales",label:"Sales Reports",description:"Sales, customers and payments",icon:"cart",items:[
    ["daily","Daily Sales","sales","","date"],["weekly","Weekly Sales","sales","","week"],["monthly","Monthly Sales","sales","","month"],
    ["brand","Brand-Wise Sales","sales","","brand"],["model","Model-Wise Sales","sales","","model"],
    ["config","Configuration-Wise Sales","sales","","configuration"],["location","Location-Wise Sales","sales","","location"],
    ["employee","Employee-Wise Sales","sales","","employee"],["account","Payment Account-Wise Sales","salePayments"],
    ["reference","Customer Reference Analysis","sales","","customerReference"],["upgrades","RAM & SSD Upgrade Sales","sales","upgrades"],
  ]},
  {id:"transfers",label:"Transfer Reports",description:"Stock movements between locations",icon:"transfer",items:[
    ["all","All Stock Transfers","transfers"],["warehouse","Warehouse to Store Transfers","transfers","warehouse"],
    ["stores","Store to Store Transfers","transfers","stores"],["service","Service Transfers","transfers","service"],
    ["outside","Outside Service Transfers","outside"],["in-transit","In Transit","transfers","In Transit"],
    ["receiving","Pending Receiving","transfers","pending"],["completed","Completed Transfers","transfers","Received"],
  ]},
  {id:"service",label:"Service Reports",description:"Internal and customer service",icon:"tools",items:[
    ["internal","Internal Inventory Service","service","Internal Service"],["existing","Existing Customer Service","service","Existing Customer Service"],
    ["external","External Customer Service","service","External Customer Service"],["inspection","Inspection Pending","service","Inspection Pending"],
    ["approval","Awaiting Customer Approval","service","Awaiting Customer Approval"],["under-service","Under Service","service","Under Service"],
    ["outside","Outside Service","outside"],["qc","QC Pending","service","qc"],["done","Service Done","service","Service Done"],
    ["collection","Ready for Collection","service","Ready for Collection"],["delivered","Delivered Laptops","service","Delivered"],
    ["expenses","Service Expenses","service","expense"],["payments","Service Payments","finance","service"],
  ]},
  {id:"components",label:"Component Reports",description:"RAM, SSD and faulty stock",icon:"memory",items:[
    ["ram","RAM Stock","componentStock","RAM"],["ssd","SSD Stock","componentStock","SSD"],["spares","Spare Parts Stock","componentStock","spare"],
    ["usable","Usable Components","componentStock","usable"],["faulty","Faulty Components","componentStock","faulty"],
    ["location","Location-Wise Component Stock","componentStock","","location"],
    ["added","Components Added","componentMoves","add"],["removed","Components Removed","componentMoves","remove"],
    ["replaced","Component Replacements","componentMoves","replace"],["swapped","Component Swapping","componentMoves","swap"],
    ["sales","Components Used in Sales","sales","upgrades"],["service","Components Used in Service","serviceParts"],
  ]},
  {id:"finance",label:"Finance Reports",description:"Account statements and expenses",icon:"wallet",items:[
    ["statements","All Account Statements","statement"],["account","Individual Account Statements","statement","individual"],
    ["monthly","Monthly Account Summary","monthly"],["in","Amount IN Report","finance","in"],["out","Amount OUT Report","finance","out"],
    ["expenses","Expense Report","finance","expense"],["outstanding","Customer Outstanding","outstanding"],
    ["suppliers","Supplier Payments","finance","supplier"],["transfers","Account Transfers","finance","transfer"],
    ["closing","Daily Cash Closing","finance","closing"],["refunds","Completed Refund Transactions","finance","refund"],
  ]},
  {id:"returns",label:"Returns & Replacements",description:"Returned products and refunds",icon:"history",items:[
    ["returns","Customer Returns","returns","return"],["replacements","Replacements","returns","replacement"],
    ["refunds","Refund Transactions","returns","refund"],["models","Model-Wise Returns","returns","","model"],
    ["reasons","Return Reason Analysis","returns","","reason"],
  ]},
  {id:"purchases",label:"Purchase Planning",description:"Stock requirements and sales demand",icon:"condition",items:[
    ["history","Purchase History","purchases"],["suppliers","Supplier-Wise Purchases","purchases","","supplier"],
    ["incoming","Incoming Stock","transfers","pending"],["low","Low Stock","planning","low"],["out","Out of Stock","planning","out"],
    ["fast","Fast-Moving Models","planning","fast"],["slow","Slow-Moving Models","planning","slow"],
    ["aging","Aging Inventory","planning","aging"],["requirements","Purchase Requirements","planning"],
  ]},
  {id:"customers",label:"Customer Reports",description:"Purchases and customer references",icon:"users",items:[
    ["directory","Customer Directory","customers"],["purchases","Customer Purchase History","customerSales"],
    ["repeat","Repeat Customers","customers","repeat"],["reference","Customer Reference Analysis","customerSales","","customerReference"],
    ["bargaining","Bargaining Category Analysis","customers","","bargaining"],["outstanding","Customer Outstanding","outstanding"],
    ["service","Customer Service History","service","customer"],["returns","Customer Returns & Replacements","returns"],
  ]},
  {id:"transactions",label:"Transaction Reports",description:"Complete business transaction history",icon:"history",items:[
    ["all","All Transaction Reports","transactions"],["stock","Inventory Transactions","stockEvents"],["finance","Financial Transactions","finance"],
  ]},
] as const satisfies readonly ReportCategory[];

export function reportSelection(category:string, report:string) {
  const section:ReportCategory|undefined=reportCategories.find(({id})=>id===category);
  return {section,item:section?.items.find(([id])=>id===report)};
}

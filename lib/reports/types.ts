export type ReportValue=string|number|null|undefined;
export type ReportRow={key:string;href?:string;links?:Record<string,string|undefined>} & Record<string,ReportValue|Record<string,string|undefined>>;
export type ReportQuery=Record<string,string>;
export type ReportColumn={key:string;label:string;money?:boolean;total?:boolean};

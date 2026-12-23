import {zip} from "../inventory-spreadsheet";
import {gridHeadings} from "./options";
import type {GridDistrict} from "./grid";

type Cell=string|number;
type SheetRow={cells:Cell[];style?:number;link?:string;merge?:boolean};
type Sheet={name:string;widths:number[];rows:SheetRow[]};
const xml=(value:string)=>value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"")
  .replace(/[&<>"']/g,s=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;","'":"&apos;"})[s]!);
const main="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
const pkg="http://schemas.openxmlformats.org/package/2006/relationships";
const styles=`<styleSheet xmlns="${main}">
 <fonts count="3"><font><sz val="11"/><name val="Calibri"/></font><font><b/><color rgb="FFFFFFFF"/><sz val="11"/><name val="Calibri"/></font><font><u/><color rgb="FF285BA6"/><sz val="11"/><name val="Calibri"/></font></fonts>
 <fills count="4"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill><fill><patternFill patternType="solid"><fgColor rgb="FF172F50"/><bgColor indexed="64"/></patternFill></fill><fill><patternFill patternType="solid"><fgColor rgb="FF285BA6"/><bgColor indexed="64"/></patternFill></fill></fills>
 <borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders><cellStyleXfs count="1"><xf/></cellStyleXfs>
 <cellXfs count="4"><xf fontId="0" fillId="0" borderId="0" xfId="0"/><xf fontId="1" fillId="2" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf fontId="1" fillId="3" borderId="0" xfId="0" applyFont="1" applyFill="1"/><xf fontId="2" fillId="0" borderId="0" xfId="0" applyFont="1"/></cellXfs>
 <cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles></styleSheet>`;

const reference=(column:number,row:number)=>String.fromCharCode(65+column)+row;
const date=(value:string)=>value?value.split("-").reverse().join("/"):"";
function districtSheet(district:GridDistrict,name:string):Sheet{
  return {name,widths:[14,24,24,20,36,22,17],rows:[
    {cells:[district.name],style:1,merge:true},
    ...district.areas.flatMap(area=>[
      {cells:[]},{cells:[area.name],style:1,merge:true},{cells:gridHeadings,style:2},
      ...area.rows.map(row=>({cells:[date(row.date),row.category,row.person,row.number,row.business,row.status,date(row.due)]})),
    ]),
  ]};
}
function sheetXml(sheet:Sheet){
  const links:string[]=[],merges:string[]=[];
  const data=sheet.rows.map((row,index)=>{
    const number=index+1;
    if(row.link)links.push(`<hyperlink ref="A${number}" location="${xml("'"+row.link.replaceAll("'","''")+"'!A1")}"/>`);
    if(row.merge)merges.push(`<mergeCell ref="A${number}:${reference(sheet.widths.length-1,number)}"/>`);
    const cells=row.cells.map((value,column)=>{
      const style=row.link&&column===0?3:row.style;
      const attr=`r="${reference(column,number)}"${style?` s="${style}"`:""}`;
      return typeof value==="number"?`<c ${attr}><v>${value}</v></c>`:`<c ${attr} t="inlineStr"><is><t xml:space="preserve">${xml(value)}</t></is></c>`;
    }).join("");
    return `<row r="${number}">${cells}</row>`;
  }).join("");
  return `<worksheet xmlns="${main}"><cols>${sheet.widths.map((width,index)=>`<col min="${index+1}" max="${index+1}" width="${width}" customWidth="1"/>`).join("")}</cols><sheetData>${data}</sheetData>${merges.length?`<mergeCells count="${merges.length}">${merges.join("")}</mergeCells>`:""}${links.length?`<hyperlinks>${links.join("")}</hyperlinks>`:""}</worksheet>`;
}

export function b2bWorkbook(label:string,districts:GridDistrict[],single=false){
  const reserved=new Set(["dashboard"]);
  const districtSheets=districts.map(district=>{
    const base=district.name.replace(/[\\/:?*\[\]]/g," ").replace(/^'+|'+$/g,"").trim()||"District";
    let name=base.slice(0,31);
    for(let count=2;reserved.has(name.toLowerCase());count++){
      const suffix=" "+count;
      name=base.slice(0,31-suffix.length)+suffix;
    }
    reserved.add(name.toLowerCase());
    return districtSheet(district,name);
  });
  const dashboard:Sheet={name:"Dashboard",widths:[28,12,12,14,14,24],rows:[
    {cells:[label+" — B2B"],style:1,merge:true},
    {cells:["District","Areas","Dealers","Companies","Interested","Coverage"],style:2},
    ...districts.map((district,index)=>({link:districtSheets[index].name,cells:[
      district.name,district.areas.length,district.rows.filter(row=>row.category==="B2B Dealer").length,
      district.rows.filter(row=>row.category==="B2B Company").length,district.rows.filter(row=>row.status==="Interested").length,
      district.covered?"Covered":district.rows.length?"Contacts Collected":"Not Covered",
    ]})),
    {style:2,cells:["Grand Total",...([1,2,3,4] as const).map(column=>districts.reduce((sum,district)=>sum+
      (column===1?district.areas.length:district.rows.filter(row=>column===2?row.category==="B2B Dealer":column===3?row.category==="B2B Company":row.status==="Interested").length),0)),
      districts.filter(district=>district.covered).length+" covered"]},
  ]};
  const sheets=single?districtSheets:[dashboard,...districtSheets];
  const parts:Record<string,string>={
    "[Content_Types].xml":`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>${sheets.map((_,i)=>`<Override PartName="/xl/worksheets/sheet${i+1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join("")}</Types>`,
    "_rels/.rels":`<Relationships xmlns="${pkg}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml":`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets>${sheets.map((sheet,i)=>`<sheet name="${xml(sheet.name)}" sheetId="${i+1}" r:id="rId${i+1}"/>`).join("")}</sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":`<Relationships xmlns="${pkg}">${sheets.map((_,i)=>`<Relationship Id="rId${i+1}" Type="${rel}/worksheet" Target="worksheets/sheet${i+1}.xml"/>`).join("")}<Relationship Id="rId${sheets.length+1}" Type="${rel}/styles" Target="styles.xml"/></Relationships>`,
    "xl/styles.xml":styles,
  };
  sheets.forEach((sheet,index)=>{parts["xl/worksheets/sheet"+(index+1)+".xml"]=sheetXml(sheet);});
  return zip(parts);
}

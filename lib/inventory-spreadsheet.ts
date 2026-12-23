import { deflateRawSync } from "node:zlib";

type Cell = string | number | null;
const escapeXml = (value:string) => value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f]/g,"").replace(/[&<>"]/g,(c)=>({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"})[c]!);
const crcTable=Uint32Array.from({length:256},(_,index)=>{
  let value=index;
  for(let bit=0;bit<8;bit++)value=value&1?0xedb88320^(value>>>1):value>>>1;
  return value;
});

export function zip(files:Record<string,string|Uint8Array>) {
  const local:Buffer[]=[],center:Buffer[]=[];
  let offset=0,centerSize=0;
  for(const [name,value] of Object.entries(files)) {
    const filename=Buffer.from(name), input=typeof value==="string"?Buffer.from(value):value, compressed=deflateRawSync(input);
    let crc=0xffffffff;
    for(const byte of input)crc=crcTable[(crc^byte)&255]^(crc>>>8);
    crc=(crc^0xffffffff)>>>0;
    const header=Buffer.alloc(30),index=Buffer.alloc(46);
    header.writeUInt32LE(0x04034b50,0);
    header.writeUInt16LE(20,4);
    header.writeUInt16LE(8,8);
    header.writeUInt32LE(crc,14);
    header.writeUInt32LE(compressed.length,18);
    header.writeUInt32LE(input.length,22);
    header.writeUInt16LE(filename.length,26);
    index.writeUInt32LE(0x02014b50,0);
    index.writeUInt16LE(20,4);
    header.copy(index,6,4,30);
    index.writeUInt32LE(offset,42);
    local.push(header,filename,compressed);
    center.push(index,filename);
    offset+=header.length+filename.length+compressed.length;
    centerSize+=index.length+filename.length;
  }
  const end=Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50,0);
  end.writeUInt16LE(center.length/2,8);
  end.writeUInt16LE(center.length/2,10);
  end.writeUInt32LE(centerSize,12);
  end.writeUInt32LE(offset,16);
  return Buffer.concat([...local,...center,end]);
}

type SheetOptions={name:string;header:number;lastDataRow:number;widths:number[];wrapColumns?:number[]};

export function inventorySpreadsheet(rows:Cell[][],options?:SheetOptions) {
  const main="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const rel="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const packageRel="http://schemas.openxmlformats.org/package/2006/relationships";
  const wrapColumns=new Set(options?.wrapColumns);
  const data=rows.map((row,rowIndex)=>`<row>${row.map((value,columnIndex)=>{
    const style=options&&rowIndex>=options.header&&rowIndex<options.lastDataRow&&wrapColumns.has(columnIndex)?' s="1"':"";
    return typeof value==="number"&&Number.isFinite(value)?`<c${style}><v>${value}</v></c>`:
      `<c${style} t="inlineStr"><is><t xml:space="preserve">${escapeXml(String(value??""))}</t></is></c>`;
  }).join("")}</row>`).join("");
  let layout="",filter="";
  if(options) {
    const {header,lastDataRow,widths}=options;
    const letters=(count:number):string=>count<=26?String.fromCharCode(count+64):letters(Math.floor((count-1)/26))+letters((count-1)%26+1);
    layout=`<sheetViews><sheetView workbookViewId="0"><pane ySplit="${header}" topLeftCell="A${header+1}" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>
      <cols>${widths.map((width,i)=>`<col min="${i+1}" max="${i+1}" width="${width}" customWidth="1"/>`).join("")}</cols>`;
    filter=`<autoFilter ref="A${header}:${letters(widths.length)}${lastDataRow}"/>`;
  }
  const styles:Record<string,string>=wrapColumns.size?{
    "xl/styles.xml":`<styleSheet xmlns="${main}"><fonts count="1"><font><sz val="11"/><name val="Calibri"/></font></fonts><fills count="2"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill></fills><borders count="1"><border/></borders><cellStyleXfs count="1"><xf/></cellStyleXfs><cellXfs count="2"><xf xfId="0"/><xf xfId="0" applyAlignment="1"><alignment vertical="top" wrapText="1"/></xf></cellXfs></styleSheet>`,
  }:{};
  return zip({
    ...styles,
    "[Content_Types].xml":`<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/><Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/><Override PartName="/xl/worksheets/sheet1.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>${wrapColumns.size?'<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>':""}</Types>`,
    "_rels/.rels":`<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/officeDocument" Target="xl/workbook.xml"/></Relationships>`,
    "xl/workbook.xml":`<workbook xmlns="${main}" xmlns:r="${rel}"><sheets><sheet name="${escapeXml(options?.name??"Inventory")}" sheetId="1" r:id="rId1"/></sheets></workbook>`,
    "xl/_rels/workbook.xml.rels":`<Relationships xmlns="${packageRel}"><Relationship Id="rId1" Type="${rel}/worksheet" Target="worksheets/sheet1.xml"/>${wrapColumns.size?`<Relationship Id="rId2" Type="${rel}/styles" Target="styles.xml"/>`:""}</Relationships>`,
    "xl/worksheets/sheet1.xml":`<worksheet xmlns="${main}">${layout}<sheetData>${data}</sheetData>${filter}</worksheet>`,
  });
}

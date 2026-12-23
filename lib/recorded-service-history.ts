import { recordedMoves } from "./recorded-moves";
import { stockOperationReferences } from "./operation-references";
import type { Job } from "./service-workflow";
import { transferLocation } from "./stock-transfers.mjs";

export function recordedServiceHistory() {
  const moves = recordedMoves().filter(move =>
    /^(Service Stock Move|Service Move)$/i.test(move.purpose) &&
    /\b(?:service done|qc done|qc completed)\b/i.test(move.notes));
  if (!moves.length) return [];
  const references = stockOperationReferences();
  return moves.flatMap(move => {
    const moveHref = `/admin/transfers/${move.key}`;
    const notes = move.notes.split(" | ").map(note=>note.trim());
    const qc = notes.some(note=>/\bqc (?:done|completed)\b/i.test(note));
    const performedBy = notes.find(note=>/^by\s+\S/i.test(note))?.replace(/^by\s+/i,"") ||
      notes.find(note=>/^service done by\s+\S/i.test(note))?.replace(/^service done by\s+/i,"") || "";
    const work = [...new Set(notes
      .filter(note=>note && !/^(?:move|service done|qc done|qc completed)$/i.test(note) && !/^(?:service done )?by\s/i.test(note))
      .map(note=>note.replace(/^service done\s*[-–—:]\s*/i,"")))];
    const location = transferLocation(move.destination) || transferLocation(move.source);
    return move.items.filter(item=>item.kind==="laptop" && item.reference).map((item,index) => {
      const job:Job = {
        id:`service-${move.key}-${index+1}`,kind:"Internal Service",status:"Service Done",
        deviceId:`token:${item.reference}`,device:{key:item.reference,token:item.reference,model:item.name,serial:"",specifications:""},
        intake:{date:move.date,location,problem:move.issues},version:0,creator:0,
        latestService:{date:move.date,completedBy:performedBy},workDone:work,
      };
      return {job,fields:item.fields,moveHref,reference:references.get(moveHref) ?? move.reference,qc,notes:move.notes,source:move.source,destination:move.destination,
        editHref:move.edit};
    });
  });
}

export type RecordedService = ReturnType<typeof recordedServiceHistory>[number];

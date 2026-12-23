import { staffDb,transact } from "../staff-db.mjs";
import { administrativeAudit,hasWorkspacePermission,policyTable } from "../workspace-policy.mjs";
import { bangaloreCoverage,bangaloreRuralCoverage } from "./bangalore-coverage";
import seed from "./geography.json";
import { categories,type Territory } from "./options";

export type B2BActor = {id:number;name:string;role:string;roleId?:string};
export type ContactFields = {name:string;person:string;mobile:string;whatsapp:string;alternate:string;email:string;address:string;maps:string;website:string;gst:string;source:string;remarks:string;businessType:string;consent:boolean};
export type Contact = ContactFields & {id:number;category:typeof categories[number];city:string;area:string|null;district:string;state:string;assigned:number|null;contactStatus:string;interest:string;businessStatus:string;created:string;creator:number;followUp:string|null;nameOfEmployee:string|null};
type ContactRow = Omit<Contact,keyof ContactFields> & {data:string};
type FollowUp = {id:number;contact:number;actor:number;created:string;due:string;purpose:string;interval:number;done:string|null};
export type Assignment = {territory:string;employee:number;primary:number;employeeName:string};
export type Pricing = {id:number;category:string;product:string;quantity:number;price:number};
const states = seed.districts as Record<string,Record<string,string[]>>;
const aliases = seed.aliases as Record<string,string>;
export const text = (form:FormData,name:string,max=160) => String(form.get(name) ?? "").trim().slice(0,max);
export const fold = (value:string) => value.toLowerCase().normalize("NFKD").replace(/[^a-z0-9]+/g,"");
const slug = (name:string) => name.toLowerCase().replace(/[^a-z0-9]+/g,"-").replace(/^-|-$/g,"");
export const phone = (s:string) => s.replace(/[\s()+-]/g,"").replace(/^(?:91|0)(?=[6-9]\d{9}$)/,"");
export const mobile = (value:string) => /^[6-9]\d{9}$/.test(value);
export const ownsB2B = (actor:B2BActor) => actor.role==="Owner / Super Admin" || hasWorkspacePermission(actor,"Administration","View");
function requireOwner(actor:B2BActor) { if(!ownsB2B(actor)) throw new Error("B2B administration access is required."); }

export function initializeB2B() {
  const db=staffDb();
  if (policyTable("workspace_b2b_schema") && db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version=8").get()) return db;
  transact(()=>{
    if(policyTable("workspace_b2b_schema")&&db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version=8").get())return;
    db.exec(`
      CREATE TABLE IF NOT EXISTS workspace_b2b_schema(version INTEGER PRIMARY KEY);
      CREATE TABLE IF NOT EXISTS workspace_b2b_geo(id TEXT PRIMARY KEY,parent TEXT REFERENCES workspace_b2b_geo(id),level INTEGER NOT NULL,name TEXT NOT NULL,aliases TEXT NOT NULL DEFAULT '',active INTEGER NOT NULL DEFAULT 1);
      CREATE INDEX IF NOT EXISTS workspace_b2b_geo_parent ON workspace_b2b_geo(parent);
      CREATE TABLE IF NOT EXISTS workspace_b2b_assignments(territory TEXT NOT NULL REFERENCES workspace_b2b_geo(id),employee INTEGER NOT NULL REFERENCES workspace_users(id),is_primary INTEGER NOT NULL DEFAULT 0,PRIMARY KEY(territory,employee));
      CREATE UNIQUE INDEX IF NOT EXISTS workspace_b2b_primary_assignment ON workspace_b2b_assignments(territory) WHERE is_primary=1;
      CREATE TABLE IF NOT EXISTS workspace_b2b_contacts(
        id INTEGER PRIMARY KEY AUTOINCREMENT, category TEXT NOT NULL, city TEXT NOT NULL REFERENCES workspace_b2b_geo(id),
        area TEXT REFERENCES workspace_b2b_geo(id), assigned INTEGER REFERENCES workspace_users(id), mobile TEXT NOT NULL,
        identity TEXT NOT NULL UNIQUE, data TEXT NOT NULL CHECK(json_valid(data)), contactStatus TEXT NOT NULL,
        interest TEXT NOT NULL, businessStatus TEXT NOT NULL, created TEXT NOT NULL, creator INTEGER NOT NULL REFERENCES workspace_users(id)
      );
      CREATE INDEX IF NOT EXISTS workspace_b2b_mobile ON workspace_b2b_contacts(mobile);
      CREATE INDEX IF NOT EXISTS workspace_b2b_city ON workspace_b2b_contacts(city);
      CREATE TABLE IF NOT EXISTS workspace_b2b_followups(
        id INTEGER PRIMARY KEY AUTOINCREMENT,contact INTEGER NOT NULL REFERENCES workspace_b2b_contacts(id),
        actor INTEGER NOT NULL REFERENCES workspace_users(id),created TEXT NOT NULL,due TEXT NOT NULL,purpose TEXT NOT NULL,
        interval INTEGER NOT NULL DEFAULT 0,done TEXT
      );
      CREATE INDEX IF NOT EXISTS workspace_b2b_followup_due ON workspace_b2b_followups(contact,done,due);
      CREATE TABLE IF NOT EXISTS workspace_b2b_pricing(id INTEGER PRIMARY KEY AUTOINCREMENT,category TEXT NOT NULL,product TEXT NOT NULL,quantity INTEGER NOT NULL,price INTEGER NOT NULL,UNIQUE(category,product,quantity));
      CREATE TABLE IF NOT EXISTS workspace_b2b_sales(sale INTEGER PRIMARY KEY,contact INTEGER NOT NULL REFERENCES workspace_b2b_contacts(id));
      CREATE TABLE IF NOT EXISTS workspace_b2b_coverage(
        territory TEXT PRIMARY KEY REFERENCES workspace_b2b_geo(id), creator INTEGER REFERENCES workspace_users(id), created TEXT NOT NULL,
        status TEXT NOT NULL DEFAULT 'Not Started', coveredBy INTEGER REFERENCES workspace_users(id), coveredAt TEXT
      );
      CREATE TABLE IF NOT EXISTS workspace_b2b_archived(contact INTEGER PRIMARY KEY REFERENCES workspace_b2b_contacts(id),actor INTEGER NOT NULL,at TEXT NOT NULL);
    `);
    if (db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version=8").get()) return;
    const insert=db.prepare("INSERT OR IGNORE INTO workspace_b2b_geo(id,parent,level,name,aliases) VALUES(?,?,?,?,?)");
    const activateDistrict=db.prepare("INSERT OR IGNORE INTO workspace_b2b_coverage(territory,created) VALUES(?,'')");
    const districtRows=db.prepare("SELECT id,name FROM workspace_b2b_geo WHERE parent=?");
    if(!db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version=6").get()){
      for(const state of Object.keys(states)){
        insert.run(slug(state),null,0,state,aliases[state]??"");
        db.prepare("UPDATE workspace_b2b_geo SET active=1 WHERE id=?").run(slug(state));
      }
      db.exec(`INSERT OR IGNORE INTO workspace_b2b_coverage(territory,created)
        SELECT g.id,'' FROM workspace_b2b_geo g WHERE g.level>0 AND (
          EXISTS(SELECT 1 FROM workspace_b2b_contacts c WHERE c.city=g.id OR c.area=g.id OR instr(c.city,g.id||'/')=1)
          OR EXISTS(SELECT 1 FROM workspace_b2b_assignments a WHERE a.territory=g.id OR instr(a.territory,g.id||'/')=1)
        )`);
      if(db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version IN (1,2)").get()){
        const priorSeed=new Set<string>();
        const localities=seed.localities as Record<string,Record<string,Record<string,string[]>>>;
        for(const [state,districts] of Object.entries(states))for(const [district,cities] of Object.entries(districts)){
          const districtId=slug(state)+"/"+slug(district);
          priorSeed.add(districtId);
          for(const city of cities){
            const cityId=districtId+"/"+slug(city);
            priorSeed.add(cityId);
            for(const area of localities[state]?.[district]?.[city]??[])priorSeed.add(cityId+"/"+slug(area));
          }
        }
        const retain=db.prepare("INSERT OR IGNORE INTO workspace_b2b_coverage(territory,created) SELECT id,'' FROM workspace_b2b_geo WHERE id=? AND level>0");
        for(const row of db.prepare("SELECT id FROM workspace_b2b_geo WHERE level>0").all()){
          const id=String(row.id);
          if(priorSeed.has(id))continue;
          let path=id;
          while(path.includes("/")){
            retain.run(path);
            path=path.slice(0,path.lastIndexOf("/"));
          }
        }
      }
      for(const [state,districts] of Object.entries(states)){
        const parent=slug(state);
        const existing=districtRows.all(parent) as {id:string;name:string}[];
        for(const name of Object.keys(districts)){
          const existingDistrict=existing.find(row=>fold(row.name)===fold(name));
          const id=existingDistrict?.id??parent+"/"+slug(name);
          insert.run(id,parent,1,name,aliases[name]??"");
          activateDistrict.run(id);
        }
      }
      db.exec(`CREATE TABLE IF NOT EXISTS workspace_b2b_grid(contact INTEGER PRIMARY KEY REFERENCES workspace_b2b_contacts(id),
        entryDate TEXT NOT NULL,status TEXT NOT NULL,updatedAt TEXT NOT NULL,updatedBy INTEGER NOT NULL REFERENCES workspace_users(id))`);
      db.prepare("INSERT INTO workspace_b2b_schema VALUES(6)").run();
    }
    db.exec(`CREATE TABLE IF NOT EXISTS workspace_b2b_area_plan(
      territory TEXT PRIMARY KEY REFERENCES workspace_b2b_geo(id), position INTEGER NOT NULL, neighbours TEXT NOT NULL
    )`);
    const hasUrbanPlan=Boolean(db.prepare("SELECT 1 FROM workspace_b2b_schema WHERE version=7").get());
    const plan=db.prepare("INSERT INTO workspace_b2b_area_plan VALUES(?,?,?) ON CONFLICT(territory) DO UPDATE SET position=excluded.position,neighbours=excluded.neighbours");
    const rename=db.prepare("UPDATE workspace_b2b_geo SET name=?,aliases=CASE WHEN aliases='' THEN ? ELSE aliases||'|'||? END WHERE id=? AND name<>?");
    for(const [district,rows] of [["urban",bangaloreCoverage],["rural",bangaloreRuralCoverage]] as const){
      if(district==="urban"&&hasUrbanPlan)continue;
      const districtId=[`karnataka/bangalore-${district}`,`karnataka/bengaluru-${district}`]
        .find(id=>db.prepare("SELECT 1 FROM workspace_b2b_geo WHERE id=?").get(id));
      if(!districtId)continue;
      const places=districtRows.all(districtId) as {id:string;name:string}[];
      for(const [index,[name,neighbours,previous]] of rows.entries()){
        const existing=places.find(place=>fold(place.name)===fold(name))??
          (previous?places.find(place=>fold(place.name)===fold(previous)):undefined);
        const id=existing?.id??districtId+"/"+slug(name);
        insert.run(id,districtId,2,name,"");
        if(existing)rename.run(name,existing.name,existing.name,id,name);
        activateDistrict.run(id);
        plan.run(id,index+1,neighbours);
      }
    }
    db.prepare("INSERT OR IGNORE INTO workspace_b2b_schema VALUES(7),(8)").run();
  });
  return db;
}
export function b2bAccess(actor:B2BActor) {
  return ownsB2B(actor) || (policyTable("workspace_b2b_assignments") && Boolean(staffDb().prepare("SELECT 1 FROM workspace_b2b_assignments WHERE employee=?").get(actor.id)));
}
export function geography() {
  const rows=initializeB2B().prepare("SELECT * FROM workspace_b2b_geo g WHERE g.level=0 OR EXISTS (SELECT 1 FROM workspace_b2b_coverage c WHERE c.territory=g.id) ORDER BY name COLLATE NOCASE").all() as Territory[];
  return rows.map(row=>({...row}));
}
export function assignments() {
  return initializeB2B().prepare(`SELECT a.territory,a.employee,a.is_primary AS "primary",u.name AS employeeName FROM workspace_b2b_assignments a
    JOIN workspace_users u ON u.id=a.employee AND u.enabled=1 ORDER BY a.is_primary DESC,u.name`).all() as Assignment[];
}
const inTerritory = (city:string,territory:string) => city===territory || city.startsWith(territory+"/");
export function scopeFor(actor:B2BActor,assigned=assignments()) {
  return ownsB2B(actor) ? null : assigned.filter(row=>row.employee===actor.id).map(row=>row.territory);
}
const allowed = (scope:string[]|null,city:string) => scope===null || scope.some(territory=>inTerritory(city,territory));
export function scopedGeography(actor:B2BActor,all=geography()) {
  const scope=scopeFor(actor);
  const enabled=new Set(all.filter(row=>row.level===0&&row.active).map(row=>row.id));
  return all.filter(row=>enabled.has(row.id.split("/")[0]) && (allowed(scope,row.id)||scope?.some(id=>inTerritory(id,row.id))));
}
export function resolvePlace(rows:Territory[],parent:string|null,value:string) {
  const key=fold(value);
  if(!key)return undefined;
  return rows.find(row=>row.parent===parent && (row.id===value || [row.name,...row.aliases.split("|")].some(alias=>fold(alias)===key)));
}
function assignTo(city:string,rows:Assignment[]) {
  return rows.filter(row=>row.primary&&inTerritory(city,row.territory)).sort((a,b)=>b.territory.length-a.territory.length)[0]?.employee ?? null;
}
export function contacts(actor:B2BActor,includeArchived=false) {
  const db=initializeB2B();
  const scope=scopeFor(actor);
  const rows = db.prepare(`
    SELECT c.id,c.category,c.city,c.area,c.assigned,c.contactStatus,c.interest,c.businessStatus,c.created,c.creator,c.data,
      d.id AS district,st.id AS state, u.name AS nameOfEmployee,
      (SELECT min(due) FROM workspace_b2b_followups f WHERE f.contact=c.id AND f.done IS NULL) AS followUp
    FROM workspace_b2b_contacts c JOIN workspace_b2b_geo ci ON ci.id=c.city JOIN workspace_b2b_geo d ON d.id=ci.parent
    JOIN workspace_b2b_geo st ON st.id=d.parent AND st.active=1 LEFT JOIN workspace_users u ON u.id=c.assigned
    WHERE (? OR NOT EXISTS(SELECT 1 FROM workspace_b2b_archived a WHERE a.contact=c.id))
    ORDER BY json_extract(c.data,'$.name') COLLATE NOCASE,c.id
  `).all(Number(includeArchived)) as ContactRow[];
  return rows.filter(row=>allowed(scope,row.city)).map(({data,...row})=>({...row,...JSON.parse(data) as ContactFields}));
}

const cityState=(city:string)=>city.split("/")[0];
export const coverageStatuses=["Not Started","In Progress","Covered","Needs Revisit"];
export type Coverage = {territory:string;creator:number|null;created:string;status:string;coveredBy:number|null;coveredAt:string|null;employee:string|null};
export function territoryCoverage(actor:B2BActor,state:string) {
  const allowed=new Set(scopedGeography(actor).filter(row=>row.id.startsWith(state+"/")).map(row=>row.id));
  return (staffDb().prepare(`SELECT c.*,u.name AS employee FROM workspace_b2b_coverage c LEFT JOIN workspace_users u ON u.id=c.creator`).all() as Coverage[])
    .filter(row=>allowed.has(row.territory));
}
export function addTerritory(actor:B2BActor,parent:string,name:string,alternate="",withinTransaction=false) {
  const db=withinTransaction?staffDb():initializeB2B();
  const write=()=>{
    const row=scopedGeography(actor).find(row=>row.id===parent);
    if(!row||!allowed(scopeFor(actor),parent)||row.level>=2&&!ownsB2B(actor)||row.level>=3||!fold(name))throw new Error("Choose a valid territory and enter a name.");
    if(resolvePlace(geography(),parent,name))throw new Error("This name already exists under the selected territory.");
    const base=parent+"/"+slug(name);
    let id=base;
    const occupied=db.prepare("SELECT 1 FROM workspace_b2b_geo WHERE id=?");
    for(let suffix=2;occupied.get(id);suffix++)id=base+"-"+suffix;
    db.prepare("INSERT INTO workspace_b2b_geo VALUES(?,?,?,?,?,1)").run(id,parent,row.level+1,name,alternate);
    db.prepare("INSERT INTO workspace_b2b_coverage(territory,creator,created) VALUES(?,?,?)").run(id,actor.id,new Date().toISOString());
    return id;
  };
  return withinTransaction?write():transact(write);
}
export function updateTerritory(actor:B2BActor,id:string,operation:string,value:string) {
  const db=initializeB2B();
  transact(()=>{
    const place=scopedGeography(actor).find(row=>row.id===id&&row.level>0);
    if(!place||!allowed(scopeFor(actor),id))throw new Error("Territory unavailable.");
    if(operation==="rename"){
      if(!fold(value)||geography().some(row=>row.id!==id&&row.parent===place.parent&&fold(row.name)===fold(value)))throw new Error("Enter a unique territory name.");
      db.prepare("UPDATE workspace_b2b_geo SET name=? WHERE id=?").run(value,id);
      administrativeAudit(actor.id,"B2B Management","Correct territory name",id,place.name,value);
    }else if(operation==="coverage"&&place.level>=2&&coverageStatuses.includes(value)){
      const previous=db.prepare("SELECT status FROM workspace_b2b_coverage WHERE territory=?").get(id)?.status;
      if(previous===value)return;
      if(value==="Covered")db.prepare("UPDATE workspace_b2b_coverage SET status=?,coveredBy=?,coveredAt=? WHERE territory=?").run(value,actor.id,new Date().toISOString(),id);
      else db.prepare("UPDATE workspace_b2b_coverage SET status=? WHERE territory=?").run(value,id);
      administrativeAudit(actor.id,"B2B Management","Update area coverage",id,previous,value);
    }else throw new Error("Choose a valid coverage status.");
  });
}

export function saveAssignment(actor:B2BActor,territory:string,employee:number,mode:string) {
  requireOwner(actor);
  const db=initializeB2B();
  transact(()=>{
    const before=assignments();
    if(!db.prepare("SELECT 1 FROM workspace_b2b_geo WHERE id=? AND level<3").get(territory) ||
      !db.prepare("SELECT 1 FROM workspace_users WHERE id=? AND enabled=1").get(employee) ||
      !["primary","access","remove"].includes(mode))throw new Error("Choose a territory, active employee and assignment type.");
    if(mode==="remove")db.prepare("DELETE FROM workspace_b2b_assignments WHERE territory=? AND employee=?").run(territory,employee);
    else {
      if(mode==="primary")db.prepare("DELETE FROM workspace_b2b_assignments WHERE territory=? AND is_primary=1 AND employee<>?").run(territory,employee);
      db.prepare(`INSERT INTO workspace_b2b_assignments VALUES(?,?,?) ON CONFLICT(territory,employee) DO UPDATE SET is_primary=max(is_primary,excluded.is_primary)`)
        .run(territory,employee,mode==="primary"?1:0);
    }
    const next=assignments();
    for(const contact of contacts(actor,true).filter(row=>inTerritory(row.city,territory))){
      const oldPrimary=assignTo(cityState(contact.city),before);
      const newPrimary=assignTo(cityState(contact.city),next);
      if(territory.includes("/")&&(oldPrimary===newPrimary || contact.assigned!==oldPrimary && next.some(row=>row.employee===contact.assigned&&inTerritory(contact.city,row.territory))))continue;
      db.prepare("UPDATE workspace_b2b_contacts SET assigned=? WHERE id=?").run(newPrimary,contact.id);
    }
    administrativeAudit(actor.id,"B2B Management","Territory reassignment",territory,before.filter(row=>row.territory===territory),next.filter(row=>row.territory===territory));
  });
}

export function relatedData(visible:Contact[]) {
  const db=initializeB2B();
  const ids=JSON.stringify(visible.map(contact=>contact.id));
  const followUps=db.prepare("SELECT * FROM workspace_b2b_followups WHERE contact IN (SELECT value FROM json_each(?)) ORDER BY due,id").all(ids) as FollowUp[];
  return {followUps};
}

export function pricingRules() {
  return initializeB2B().prepare("SELECT * FROM workspace_b2b_pricing ORDER BY product,category,quantity DESC").all() as Pricing[];
}

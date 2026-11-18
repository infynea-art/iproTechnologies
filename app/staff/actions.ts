"use server";

import { randomUUID } from "node:crypto";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import sharp from "sharp";
import { authenticate, canManageAdmins, currentStaff, endSession, hasPermission, permissions, type Permission } from "@/lib/staff-access";
import { emptyBalances, getListing, inventoryCategories, inventoryDb, isComponent, locations, productSnapshot, type InventoryUnit, type Location } from "@/lib/inventory";
import { hashPassword, staffDb, transact } from "@/lib/staff-db.mjs";
import type { Product } from "@/lib/products";
import type { ProductOptions } from "@/lib/product-options";

export type ActionState = { message: string; success?: boolean };

class FormError extends Error {}

function text(data: FormData, key: string, cap = 180) {
  const value = data.get(key);
  if (typeof value !== "string") return "";
  if (value.trim().length > cap) throw new FormError(`Keep ${key} within ${cap} characters.`);
  return value.trim();
}

function integer(value: string, min: number, max = 10000000) {
  const parsed = Number(value);
  if (!/^\d+$/.test(value) || !Number.isSafeInteger(parsed) || parsed < min || parsed > max) {
    throw new FormError(`Enter a whole number between ${min} and ${max.toLocaleString("en-IN")}.`);
  }
  return parsed;
}

function emailAddress(data: FormData) {
  const email = text(data, "email", 254).toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new FormError("Enter a valid email address.");
  return email;
}

function location(data: FormData, key: string) {
  const value = text(data, key);
  if (!locations.includes(value as Location)) throw new FormError("Choose a stock location.");
  return value as Location;
}

function failure(error: unknown): ActionState {
  if (error instanceof FormError) return { message: error.message };
  throw error;
}

async function requirePermission(permission: Permission) {
  const staff = await currentStaff();
  if (!staff || !hasPermission(staff, permission)) throw new FormError("You do not have permission for this change.");
  return staff;
}

function revalidateInventory() {
  revalidatePath("/");
  revalidatePath("/admin");
}

export async function signIn(_state: ActionState, data: FormData): Promise<ActionState> {
  let success = false;
  try {
    const email = emailAddress(data);
    const password = data.get("password");
    if (typeof password === "string" && password.length >= 12 && password.length <= 128) {
      success = await authenticate(email, password);
    }
  } catch (error) {
    if (!(error instanceof FormError)) throw error;
  }
  if (!success) return { message: "Sign-in failed. Check your email and password, or try again later." };
  redirect("/admin");
}

export async function signOut() {
  await endSession();
  redirect("/");
}

function listingDetails(data: FormData) {
  const stockCategory = text(data, "category");
  const component = stockCategory === "ram" || stockCategory === "ssd" ? stockCategory.toUpperCase() : null;
  const category = (component ? "accessories" : stockCategory) as Product["category"];
  const brand = text(data, "brand");
  const model = text(data, "model");
  const summary = text(data, "summary", 500);
  const condition = text(data, "condition");
  if (!Object.hasOwn(inventoryCategories, category) || !brand || !model) throw new FormError("Choose a category and enter the brand and model.");
  if (condition && !["Excellent", "Good", "Fair", "Service", "Faulty", "For Circle"].includes(condition)) throw new FormError("Choose a listed condition.");
  const parsed = text(data, "specifications", 10000).split("\n").map((line) => line.trim()).filter(Boolean);
  const details = new Map<string, string>();
  for (const [key] of data) {
    if (!key.startsWith("spec:")) continue;
    const label = key.slice(5);
    const value = text(data, key, 500);
    if (label.length <= 100 && value && !["Brand", "Condition", "Qty", "Offer price"].includes(label)) details.set(label, value);
  }
  for (const line of parsed) {
    const separator = line.indexOf("=");
    const label = line.slice(0, separator).trim();
    const value = line.slice(separator + 1).trim();
    if (separator < 1 || label.length > 100 || !value || value.length > 500) throw new FormError("Enter each specification as Label = Value.");
    if (!["Brand", "Condition", "Qty", "Offer price"].includes(label)) details.set(label, value);
  }
  if (component) details.set("Category", component);
  details.set("Brand", brand);
  if (condition) details.set("Condition", condition);
  const specs = [...details.entries()].filter(([label]) => ["Processor", "RAM", "SSD", "Graphics"].includes(label)).map(([, value]) => value);
  return { category, brand, model, summary, condition: (condition || undefined) as Product["condition"], specs, details: [...details].map(([label, value]) => ({ label, value })) };
}

export async function createListing(_state: ActionState, data: FormData): Promise<ActionState> {
  let id: string;
  try {
    await requirePermission("create");
    id = randomUUID();
    const details = listingDetails(data);
    const product: Product = { id, ...details, price: "₹0", qty: 0 };
    inventoryDb().prepare("INSERT INTO inventory (id, product, balances) VALUES (?, ?, ?)").run(id, JSON.stringify(product), JSON.stringify(emptyBalances));
    revalidateInventory();
  } catch (error) {
    return failure(error);
  }
  redirect(`/admin?listing=${id}`);
}

function readOptions<T>(data: FormData, key: string, parse: (cells: string[]) => T): T[] {
  const value = text(data, key, 6000);
  return value ? value.split("\n").filter((line) => line.trim()).map((line) => parse(line.split("|").map((cell) => cell.trim()))) : [];
}

function checkouts(data: FormData, upgrades: NonNullable<ProductOptions["upgrades"]>, price: number) {
  const seen = new Set<string>();
  return readOptions(data, "checkout links", ([ram = "", ssd = "", amountText = "", url = "", ...extra]) => {
    const advance = integer(amountText, 1);
    const ramOption = upgrades.ram?.find((option) => option.capacity === ram);
    const ssdOption = upgrades.ssd?.find((option) => option.capacity === ssd);
    const key = JSON.stringify([ram, ssd]);
    let destination: URL;
    try { destination = new URL(url); } catch { throw new FormError("Enter a valid HTTPS checkout link."); }
    if (extra.length || destination.protocol !== "https:" || destination.username || destination.password || (ram && !ramOption) || (ssd && !ssdOption) || seen.has(key)) {
      throw new FormError("Enter one HTTPS checkout link per listed configuration. Leave an upgrade blank to use the included part.");
    }
    if (advance >= price + (ramOption?.extraPrice ?? 0) + (ssdOption?.extraPrice ?? 0)) throw new FormError("The advance must be smaller than the configuration total.");
    seen.add(key);
    return { ram, ssd, amount: advance, url: destination.href };
  });
}

function priceOptions(data: FormData, options: ProductOptions | undefined) {
  const price = integer(text(data, "offer price"), 1);
  const upgrades = Object.fromEntries((["RAM", "SSD"] as const).map((part) => {
    const seen = new Set<string>();
    return [part.toLowerCase(), readOptions(data, `${part} upgrades`, ([capacity = "", extra = "", ...remainder]) => {
      if (!capacity || capacity.length > 60 || remainder.length || seen.has(capacity)) throw new FormError(`Use one unique capacity and price per line for ${part}.`);
      seen.add(capacity);
      return { capacity, extraPrice: integer(extra, 0) };
    })];
  })) as NonNullable<ProductOptions["upgrades"]>;
  return { price: `₹${price.toLocaleString("en-IN")}`, options: { ...options, upgrades, advanceCheckouts: checkouts(data, upgrades, price) } };
}

export async function saveListing(id: string, section: "details" | "prices" | "publish", _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    if (section !== "details" && section !== "prices" && section !== "publish") throw new FormError("Invalid listing section.");
    await requirePermission(section);
    const db = inventoryDb();
    transact(() => {
      const listing = getListing(id);
      if (!listing) throw new FormError("Listing not found.");
      if (listing.version !== Number(data.get("version"))) throw new FormError("This listing changed. Reload it before saving.");
      let { product, published } = listing;
      if (section === "details") product = { ...product, ...listingDetails(data) };
      if (section === "prices") product = { ...product, ...priceOptions(data, product.options) };
      if (section === "publish") {
        published = data.get("published") === "yes";
        if (published && product.price === "₹0") throw new FormError("Set an offer price before publishing.");
      }
      db.prepare("UPDATE inventory SET product = ?, published = ?, version = version + 1 WHERE id = ?").run(JSON.stringify(product), Number(published), id);
    });
    revalidateInventory();
    return { success: true, message: "Listing saved." };
  } catch (error) {
    return failure(error);
  }
}

function trackedAt(id: string, location: Location) {
  return Number(inventoryDb().prepare("SELECT count(*) AS total FROM inventory_units WHERE product_id = ? AND location = ?").get(id, location)?.total ?? 0);
}

function unitByToken(token: string) {
  return inventoryDb().prepare("SELECT * FROM inventory_units WHERE token = ?").get(token) as InventoryUnit | undefined;
}

function applyTrackedMovement(id: string, source: Location | null, destination: Location | null, sourceBalance: number, quantity: number, action: string, tokenText: string, serialText: string) {
  const tokens = tokenText.split(",").map((value) => value.trim()).filter(Boolean);
  const serials = serialText.split(",").map((value) => value.trim());
  if (tokens.some((token) => token.length > 100) || tokens.length > quantity || new Set(tokens.map((token) => token.toLowerCase())).size !== tokens.length) {
    throw new FormError("Use a unique token for each tracked unit. The token count cannot exceed the transaction quantity.");
  }
  if (tokens.length && serialText && serials.length !== tokens.length) throw new FormError("Enter one serial number per token, in the same order.");
  const units = tokens.map(unitByToken);
  for (const unit of units) {
    if (unit && (unit.product_id !== id || unit.location !== source)) {
      throw new FormError(`Token ${unit.token} does not belong to this listing and source location.`);
    }
  }
  if (source && quantity - units.filter(Boolean).length > sourceBalance - trackedAt(id, source)) {
    throw new FormError("Enter the token numbers of the tracked units included in this transaction.");
  }
  const status = destination ? "On hand" : action === "sale" ? "Sold" : "Dispatched";
  const save = inventoryDb().prepare(`
    INSERT INTO inventory_units (token, product_id, serial, location, status, updated_at) VALUES (?, ?, ?, ?, ?, ?)
    ON CONFLICT(token) DO UPDATE SET serial = excluded.serial, location = excluded.location,
      status = excluded.status, updated_at = excluded.updated_at
  `);
  tokens.forEach((token, index) => save.run(token, id, serials[index] || units[index]?.serial || "", destination, status, Date.now()));
  const recordedSerials = tokens.map((_, index) => serials[index] || units[index]?.serial || "");
  return { tokens: tokens.join(", "), serials: recordedSerials.some(Boolean) ? recordedSerials.join(", ") : tokens.length ? "" : serialText };
}

export async function saveUnit(ids: string[], existingToken: string | null, _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    await requirePermission("stock");
    const token = existingToken ?? text(data, "unit token", 100);
    if (!token || token.includes(",")) throw new FormError("Enter one token number without commas.");
    const serial = text(data, "unit serial", 180);
    const remarks = text(data, "unit remarks", 1000);
    const saleBetween = text(data, "sale between");
    const price = (key: string) => {
      const raw = text(data, key);
      return raw ? integer(raw, 0) : null;
    };
    const prices = [price("unit final price"), price("circle price"), price("circle final price")] as const;
    const db = inventoryDb();
    transact(() => {
      const current = unitByToken(token);
      const selectedId = ids.length === 1 ? ids[0] : text(data, "unit listing");
      if (existingToken) {
        if (!current || !ids.includes(current.product_id)) throw new FormError("Token not found in this selection.");
        db.prepare(`UPDATE inventory_units SET serial = ?, remarks = ?, final_price = ?, circle_price = ?,
          circle_final_price = ?, sale_between = ?, updated_at = ? WHERE token = ?`).run(serial, remarks, ...prices, saleBetween, Date.now(), token);
        return;
      }
      if (current) throw new FormError("That token number is already assigned.");
      if (!ids.includes(selectedId)) throw new FormError("Choose a listing variant.");
      const listing = getListing(selectedId);
      if (!listing) throw new FormError("Listing not found.");
      const at = location(data, "unit location");
      if (trackedAt(selectedId, at) >= listing.balances[at]) throw new FormError("There are no unassigned units at this location for that variant.");
      db.prepare(`INSERT INTO inventory_units (token, product_id, serial, location, status, remarks, final_price,
        circle_price, circle_final_price, sale_between, updated_at) VALUES (?, ?, ?, ?, 'On hand', ?, ?, ?, ?, ?, ?)`
      ).run(token, selectedId, serial, at, remarks, ...prices, saleBetween, Date.now());
    });
    revalidatePath("/admin");
    return { success: true, message: existingToken ? "Token details saved." : "Token assigned to an existing unit." };
  } catch (error) {
    return failure(error);
  }
}

export async function moveStock(listingIds: string[], _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    const staff = await requirePermission("stock");
    const id = listingIds.length === 1 ? listingIds[0] : text(data, "listing");
    if (!listingIds.includes(id)) throw new FormError("Choose a variant for this model.");
    const action = text(data, "movement");
    if (!["receive", "sale", "dispatch", "transfer"].includes(action)) throw new FormError("Choose a transaction type.");
    const stockOut = action === "sale" || action === "dispatch";
    const source = action === "receive" ? null : location(data, "source");
    const destination = stockOut ? null : location(data, "destination");
    if (source === destination) throw new FormError("Choose different locations for a transfer.");
    const quantity = integer(text(data, "quantity"), 1, 100000);
    const reference = text(data, "reference", 500);
    const notes = text(data, "notes", 2000);
    const occurredOn = text(data, "movement date");
    if (occurredOn) {
      const date = new Date(occurredOn);
      if (!/^\d{4}-\d{2}-\d{2}$/.test(occurredOn) || !Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== occurredOn) {
        throw new FormError("Enter a valid movement date.");
      }
    }
    const customer = stockOut ? text(data, "customer") : "";
    const phone = stockOut ? text(data, "customer phone", 35) : "";
    const amount = stockOut ? text(data, "sale amount") : "";
    const saleAmount = amount ? integer(amount, 0) : null;
    const paymentReference = stockOut ? text(data, "payment reference") : "";
    if (action === "sale" && (!customer || saleAmount === null)) throw new FormError("Enter the customer name and total sold amount for a sale.");
    const token = text(data, "token", 500);
    const serialNumbers = text(data, "serial numbers", 1000);
    const remarks = text(data, "remarks", 500);
    const finalPriceText = stockOut ? text(data, "final price") : "";
    const finalPrice = finalPriceText ? integer(finalPriceText, 0) : null;
    const paymentDetails = stockOut ? text(data, "payment details", 500) : "";
    const laptopToken = text(data, "laptop token");
    const previousComponent = text(data, "previous component", 500);
    const componentContext = text(data, "component context", 500);
    const requestId = text(data, "request");
    if (!/^[a-f0-9-]{36}$/.test(requestId)) throw new FormError("Reload the stock form and try again.");
    const db = inventoryDb();
    transact(() => {
      const listing = getListing(id);
      if (!listing) throw new FormError("Listing not found.");
      if (db.prepare("SELECT 1 FROM movements WHERE request_id = ?").get(requestId)) return;
      const balances = listing.balances;
      if (source && balances[source] < quantity) throw new FormError("The source location has insufficient stock.");
      const tracked = applyTrackedMovement(id, source, destination, source ? balances[source] : 0, quantity, action, token, serialNumbers);
      if (source) balances[source] -= quantity;
      if (destination) balances[destination] += quantity;
      db.prepare("UPDATE inventory SET balances = ? WHERE id = ?").run(JSON.stringify(balances), id);
      const movement = db.prepare(`INSERT INTO movements (request_id, product_id, staff_id, recorded_at, quantity, source, destination, reference, notes)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`).run(requestId, id, staff.id, Date.now(), quantity, source, destination, reference, notes);
      const snapshot = productSnapshot(listing.product);
      db.prepare(`INSERT INTO movement_records (movement_id, movement_type, product_snapshot, token, serial_numbers, remarks, final_price, payment_details)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)`).run(movement.lastInsertRowid, action, JSON.stringify(snapshot), tracked.tokens, tracked.serials, remarks, finalPrice, paymentDetails);
      if (isComponent(listing.product) && (laptopToken || previousComponent || componentContext)) {
        db.prepare(`INSERT INTO movement_components (movement_id, laptop_token, previous_component, component_context)
          VALUES (?, ?, ?, ?)`).run(movement.lastInsertRowid, laptopToken, previousComponent, componentContext);
      }
      if (occurredOn || customer || phone || saleAmount !== null || paymentReference) {
        db.prepare(`INSERT INTO movement_details (movement_id, occurred_on, customer, phone, sale_amount, payment_reference)
          VALUES (?, ?, ?, ?, ?, ?)`).run(movement.lastInsertRowid, occurredOn, customer, phone, saleAmount, paymentReference);
      }
    });
    revalidateInventory();
    return { success: true, message: "Stock transaction recorded." };
  } catch (error) {
    return failure(error);
  }
}

export async function updateMedia(id: string, _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    await requirePermission("media");
    const mediaType = text(data, "media");
    const file = data.get("file");
    const alt = text(data, "photo description");
    if (mediaType !== "photo" && mediaType !== "video") throw new FormError("Choose photo or video.");
    if (!(file instanceof File) || !file.size) throw new FormError("Choose a file to upload.");
    if (file.size > (mediaType === "photo" ? 8 : 20) * 1024 ** 2) throw new FormError("Photos can be up to 8 MB and videos up to 20 MB.");
    let bytes: Buffer = Buffer.from(await file.arrayBuffer());
    let contentType = "video/mp4";
    if (mediaType === "photo") {
      if (!alt) throw new FormError("Describe the photo for shoppers using screen readers.");
      try {
        const image = sharp(bytes, { limitInputPixels: 40000000 });
        const metadata = await image.metadata();
        if (!["jpeg", "png", "webp"].includes(metadata.format ?? "")) throw new Error("Unsupported image");
        bytes = await image.rotate().resize({ width: 1600, withoutEnlargement: true }).webp({ quality: 86 }).toBuffer();
      } catch {
        throw new FormError("Upload a valid JPG, PNG or WebP image.");
      }
      contentType = "image/webp";
    } else if (bytes.length < 16 || bytes.toString("ascii", 4, 8) !== "ftyp" || bytes.toString("ascii", 8, 12) === "qt  ") {
      throw new FormError("Upload an MP4 video.");
    }
    await requirePermission("media");
    const db = inventoryDb();
    transact(() => {
      const listing = getListing(id);
      if (!listing) throw new FormError("Listing not found.");
      const { product } = listing;
      const options = product.options ?? {};
      const previousVideo = options.video?.src;
      const fileId = randomUUID();
      const src = `/product-media/${fileId}`;
      if (mediaType === "photo") {
        if ((options.photos?.length ?? 0) >= 12) throw new FormError("A listing can have up to 12 photos.");
        options.photos = [...(options.photos ?? []), { src, alt }];
      } else {
        options.video = { src };
      }
      db.prepare("INSERT INTO media (id, product_id, content_type, data) VALUES (?, ?, ?, ?)").run(fileId, id, contentType, bytes);
      db.prepare("UPDATE inventory SET product = ?, version = version + 1 WHERE id = ?").run(JSON.stringify({ ...product, options }), id);
      if (mediaType === "video" && previousVideo?.startsWith("/product-media/")) db.prepare("DELETE FROM media WHERE id = ? AND product_id = ?").run(previousVideo.split("/").at(-1)!, id);
    });
    revalidateInventory();
    return { success: true, message: "Media uploaded." };
  } catch (error) {
    return failure(error);
  }
}

export async function editMedia(id: string, _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    await requirePermission("media");
    const src = text(data, "media source", 1500);
    const action = text(data, "media action");
    if (action !== "cover" && action !== "remove") throw new FormError("Choose a media action.");
    const db = inventoryDb();
    transact(() => {
      const listing = getListing(id);
      if (!listing) throw new FormError("Listing not found.");
      const options = listing.product.options ?? {};
      const photos = options.photos ?? [];
      const photo = photos.find((item) => item.src === src);
      if (action === "cover") {
        if (!photo) throw new FormError("Photo not found.");
        options.photos = [photo, ...photos.filter((item) => item.src !== src)];
      } else {
        if (!photo && options.video?.src !== src) throw new FormError("Media not found.");
        options.photos = photos.filter((item) => item.src !== src);
        if (options.video?.src === src) delete options.video;
        if (src.startsWith("/product-media/")) db.prepare("DELETE FROM media WHERE id = ? AND product_id = ?").run(src.split("/").at(-1)!, id);
      }
      db.prepare("UPDATE inventory SET product = ?, version = version + 1 WHERE id = ?").run(JSON.stringify({ ...listing.product, options }), id);
    });
    revalidateInventory();
    return { success: true, message: action === "cover" ? "Main photo updated." : "Media removed." };
  } catch (error) {
    return failure(error);
  }
}

export async function saveAdmin(id: number | null, _state: ActionState, data: FormData): Promise<ActionState> {
  try {
    if (!canManageAdmins(await currentStaff())) throw new FormError("Account owner access is required.");
    const password = data.get("password");
    if ((id === null || password) && (typeof password !== "string" || password.length < 12 || password.length > 128)) {
      throw new FormError("Set a password between 12 and 128 characters.");
    }
    const email = emailAddress(data);
    const newHash = typeof password === "string" && password ? await hashPassword(password) : undefined;
    if (!canManageAdmins(await currentStaff())) throw new FormError("Account owner access is required.");
    const enabled = data.get("enabled") === "yes";
    const access = JSON.stringify(data.getAll("permissions").filter((key) => typeof key === "string" && Object.hasOwn(permissions, key)));
    const db = staffDb();
    transact(() => {
      const duplicate = db.prepare("SELECT id FROM staff WHERE email = ?").get(email);
      if (duplicate && duplicate.id !== id) throw new FormError("An account already uses that email.");
      if (id === null) {
        db.prepare("INSERT INTO staff (email, password, role, permissions, enabled) VALUES (?, ?, 'admin', ?, ?)").run(email, newHash!, access, Number(enabled));
        return;
      }
      const currentEmail = db.prepare("SELECT email FROM staff WHERE id = ? AND role = 'admin'").get(id)?.email;
      const update = db.prepare("UPDATE staff SET email = ?, password = COALESCE(?, password), permissions = ?, enabled = ? WHERE id = ? AND role = 'admin'").run(email, newHash ?? null, access, Number(enabled), id);
      if (!update.changes) throw new FormError("Admin account not found.");
      if (newHash || !enabled || currentEmail !== email) db.prepare("DELETE FROM sessions WHERE staff_id = ?").run(id);
    });
    revalidatePath("/admin");
    return { success: true, message: id === null ? "Admin account created." : "Admin access updated." };
  } catch (error) {
    return failure(error);
  }
}

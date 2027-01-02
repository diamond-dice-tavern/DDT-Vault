/**
 * Advanced > Toolkit > Item tables: build a table of items (a shop list or loot table) from the SRD item packs and, when ticked, from the
 * GM's own Item compendiums; two lists side by side (items to pick from, and this table), sorted by value, type or name; save the result
 * as a Foundry RollTable, a shop journal page players can read, or both.
 *
 * Nothing is bundled but names: the starter tables name free SRD items and a rough price, and point at the items in the dnd5e packs
 * that are already installed (no item data is copied, nothing comes from D&D Beyond or a book). Compendiums are only read, by their
 * indexes; the only writes are the RollTable and Journal the GM asks for, and only a GM can make them.
 * Everything above the "Foundry side" line is pure.
 */
import { ID, L, esc, fold } from "./catalog.mjs";
import { searchBoxHtml } from "./search-box.mjs";
import { SRD_ITEM_PACKS, FIELDS, priceGp, weightOf, compIndex, syncBarHtml, infoButtonHtml, includeMineHtml } from "./compendium-index.mjs";

export { priceGp };
export const SRD_PACKS = SRD_ITEM_PACKS;
export const INDEX_FIELDS = FIELDS;
export const SORTS = ["name", "type", "value"];
export const KINDS = ["roll", "shop", "both"];
export const FOLDER = "Vault Item Tables";
export const MAX_ROWS = 200, MAX_SHOWN = 80;
const num = (v, lo, hi, dflt) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : dflt; };

/* ---------------------------------------------------------------- reading the packs */


/** One list row from a pack index entry. src: "srd" or "mine"; label: the pack's name, shown beside it. */
export function indexRow(entry, pack, src, label) {
  const uuid = entry.uuid ?? `Compendium.${pack}.Item.${entry._id}`;
  return { uuid, name: String(entry.name ?? ""), type: String(entry.type ?? "loot"), price: priceGp(entry.system), weight: weightOf(entry.system), rarity: entry.system?.rarity || "", img: entry.img || "icons/svg/item-bag.svg", src, pack: label ?? pack };
}

/** Is this pack one of the built-in SRD packs? */
export const isSrdPack = (id) => SRD_PACKS.includes(id);

/** The Item compendiums to read: the SRD packs always, every other one only when mine is true. packs: game.packs. */
export function itemPacks(packs, mine) {
  return [...packs].filter((p) => p.documentName === "Item" && (mine || isSrdPack(p.collection)));
}

/* ---------------------------------------------------------------- the left list */

const TYPE_ORDER = ["weapon", "equipment", "consumable", "tool", "container", "loot"];
const byName = (a, b) => a.name.localeCompare(b.name);
/** Sorted copy: name; type (known types first, then name); value (dearest first, then name). */
export function sortItems(list, by = "name") {
  const rank = (t) => { const i = TYPE_ORDER.indexOf(t); return i < 0 ? 99 : i; };
  const cmp = { name: byName, type: (a, b) => rank(a.type) - rank(b.type) || a.type.localeCompare(b.type) || byName(a, b), value: (a, b) => b.price - a.price || byName(a, b) }[by] ?? byName;
  return [...list].sort(cmp);
}
/** Every word typed must be in the name or the type; type "" is any. The same name from two packs is listed once, the SRD one first. */
export function filterItems(list, { text = "", type = "" } = {}) {
  const words = fold(text).split(/\s+/).filter(Boolean), seen = new Set();
  return list.filter((i) => (!type || i.type === type) && words.every((w) => fold(`${i.name} ${i.type}`).includes(w)))
    .sort((a, b) => (b.src === "srd") - (a.src === "srd")).filter((i) => { const k = `${fold(i.name)}|${i.type}`; if (seen.has(k)) return false; seen.add(k); return true; });
}
export const typesOf = (list) => [...new Set(list.map((i) => i.type))].sort();
/** Autocomplete groups for the typed text: names starting with it first. [{ kind: "Items", items: [{ kind: "item", label, uuid, hint }] }] */
export function suggestItems(list, text, max = 8) {
  const q = fold(text);
  if (!q) return [];
  const hit = filterItems(list, { text }).sort((a, b) => (fold(b.name).startsWith(q) - fold(a.name).startsWith(q)) || byName(a, b)).slice(0, max);
  return hit.length ? [{ kind: "Items", items: hit.map((i) => ({ kind: "item", label: i.name, uuid: i.uuid, hint: i.price ? `${i.price} gp` : "" })) }] : [];
}

/* ---------------------------------------------------------------- the draft (the right list) */

export const newDraft = () => ({ id: null, name: L("Items.NewName"), kind: "roll", rows: [], starter: null, readonly: false });
/** A ready-made table is read only: rolling it and reading it are fine, changing it is not until it is duplicated. */
export const isReadonly = (draft) => draft?.readonly === true;
/** An editable copy of a draft (a ready-made table or a saved one): its own name, no saved id, nothing linking it to the original. */
export function duplicateDraft(draft) {
  return { id: null, name: cleanName(L("Dup.CopyName", { name: draft.name })), kind: cleanKind(draft.kind), starter: null, readonly: false, rows: draft.rows.map((r) => ({ ...r })) };
}
/** A table row from a list item (a text-only row when there is no uuid). weight: chance weight; qty: stock, null for unlimited. */
export const rowOf = (item) => ({ uuid: item.uuid ?? null, name: String(item.name), img: item.img ?? "", type: item.type ?? "loot", price: Math.max(0, Number(item.price) || 0), weight: Math.max(1, Math.round(Number(item.weight) || 1)), qty: item.qty ?? null });
/** Add an item. False when it is already there or the table is full. */
export function addRow(draft, item) {
  if (isReadonly(draft) || draft.rows.length >= MAX_ROWS) return false;
  if (item.uuid && draft.rows.some((r) => r.uuid === item.uuid)) return false;
  draft.rows.push(rowOf({ ...item, weight: 1 }));
  return true;
}
export const removeRow = (draft, i) => { if (!isReadonly(draft) && i >= 0 && i < draft.rows.length) draft.rows.splice(i, 1); };
/** Edit a field of a row, cleaned: weight a whole number 1 to 999; qty a whole number 0 to 999 or empty for unlimited; price 0 or more (gold). */
export function setField(draft, i, field, value) {
  const r = draft.rows[i];
  if (!r || isReadonly(draft)) return false;
  if (field === "weight") r.weight = Math.round(num(value, 1, 999, r.weight));
  else if (field === "qty") r.qty = String(value).trim() === "" ? null : Math.round(num(value, 0, 999, r.qty ?? 0));
  else if (field === "price") r.price = Math.round(num(value, 0, 1e7, r.price) * 100) / 100;
  else return false;
  return true;
}
export const cleanKind = (k) => (KINDS.includes(k) ? k : "roll");
export const cleanName = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 80);

/** Each row's span on the die: [{ row, lo, hi }]. The die is 1d<total weight>. */
export function ranges(rows) {
  let at = 0;
  return rows.map((row) => { const lo = at + 1; at += row.weight; return { row, lo, hi: at }; });
}
export const totalWeight = (rows) => rows.reduce((n, r) => n + r.weight, 0);
export const formulaOf = (rows) => `1d${Math.max(1, totalWeight(rows))}`;
/** A roll: r gives 0 up to (not including) 1. Null for an empty table. */
export function drawRow(rows, r = Math.random) {
  const t = totalWeight(rows);
  if (!t) return null;
  const roll = Math.floor(r() * t) + 1;
  return { roll, row: ranges(rows).find((x) => roll >= x.lo && roll <= x.hi).row };
}

/* ---------------------------------------------------------------- what is saved */

/** The data of the RollTable: one document result per row that has an item, a text result for the rest. */
export function rollTableData(draft) {
  const rows = draft.rows;
  return {
    name: cleanName(draft.name) || L("Items.NewName"),
    formula: formulaOf(rows),
    description: `<p>${esc(L("Items.TableNote"))}</p>`,
    replacement: true,
    displayRoll: true,
    results: ranges(rows).map(({ row, lo, hi }) => ({
      type: row.uuid ? "document" : "text", name: row.name, img: row.img || null, weight: row.weight, range: [lo, hi],
      ...(row.uuid ? { documentUuid: row.uuid } : { description: row.name }),
    })),
    flags: { [ID]: { itemTable: true, kind: cleanKind(draft.kind), rows: rows.map((r) => ({ ...r })) } },
  };
}
const fmtPrice = (p) => (p ? `${p} gp` : "-");
/** The shop page (HTML text page): name, price and stock, each item a link. Escaped. */
export function shopHtml(draft) {
  const head = ["Item", "Price", "Stock"].map((k) => `<th>${esc(L(`Items.Col.${k}`))}</th>`).join("");
  const rows = draft.rows.map((r) => `<tr><td>${r.uuid ? `@UUID[${r.uuid}]{${String(r.name).replace(/[{}[\]<>&]/g, "")}}` : esc(r.name)}</td><td>${esc(fmtPrice(r.price))}</td><td>${r.qty == null ? esc(L("Items.Unlimited")) : r.qty}</td></tr>`).join("");
  return `<h2>${esc(cleanName(draft.name))}</h2><table><thead><tr>${head}</tr></thead><tbody>${rows}</tbody></table>`;
}
/** A draft read back from a saved RollTable's flag, or null when it is not one of ours. */
export function draftFromTable(t) {
  const f = t?.flags?.[ID];
  if (!f?.itemTable) return null;
  return { id: t.id ?? null, name: t.name, kind: cleanKind(f.kind), starter: null, readonly: false, rows: (Array.isArray(f.rows) ? f.rows : []).slice(0, MAX_ROWS).map((r) => rowOf(r)) };
}

/* ---------------------------------------------------------------- the starter tables (names only; SRD items) */

const I = (name, price, weight = 1, qty = null, alt = []) => ({ name, price, weight, qty, alt });
/** A gem or trade good: an intended text row (name, price) unless the GM's SRD packs happen to hold it; never counted as missing. */
const G = (name, price, weight = 1, qty = null, alt = []) => ({ ...I(name, price, weight, qty, alt), soft: true });
const T = (name) => ({ name, text: true, price: 0 });
export const STARTER_NOTE = "Items.StarterNote";
export const STARTERS = [
  { id: "shop", kind: "shop", rows: [
    I("Dagger", 2), I("Handaxe", 5), I("Mace", 5), I("Quarterstaff", 0.2), I("Spear", 1), I("Shortsword", 10), I("Longsword", 15), I("Rapier", 25), I("Shortbow", 25), I("Light Crossbow", 25, 1, 3),
    I("Arrows", 1, 1, null, ["Arrow", "Arrow (20)", "Arrows (20)"]), I("Crossbow Bolts", 1, 1, null, ["Crossbow Bolt", "Crossbow Bolts (20)", "Bolt", "Bolts", "Bolt (20)", "Bolts (20)"]),
    I("Padded Armor", 5, 1, 2, ["Padded"]), I("Leather Armor", 10, 1, 3, ["Leather"]), I("Studded Leather Armor", 45, 1, 2, ["Studded Leather"]), I("Chain Shirt", 50, 1, 2), I("Shield", 10, 1, 4),
    I("Explorer's Pack", 10), I("Dungeoneer's Pack", 12), I("Backpack", 2), I("Bedroll", 1), I("Rope", 1, 1, null, ["Rope, Hempen (50 feet)", "Hempen Rope (50 feet)"]), I("Torch", 0.01), I("Rations", 0.5, 1, null, ["Rations (1 day)"]), I("Waterskin", 0.2), I("Tinderbox", 0.5),
    I("Potion of Healing", 50, 1, 5),
  ] },
  { id: "apothecary", kind: "shop", rows: [
    I("Potion of Healing", 50, 1, 5), I("Antitoxin", 50, 1, 3), I("Healer's Kit", 5), I("Herbalism Kit", 5), I("Holy Water", 25, 1, 3, ["Holy Water (flask)"]), I("Acid", 25, 1, 2, ["Acid (vial)"]), I("Alchemist's Fire", 50, 1, 2, ["Alchemist's Fire (flask)"]),
    I("Spell Scroll (Cantrip)", 25, 1, 2, ["Spell Scroll, Cantrip"]), I("Spell Scroll (1st Level)", 75, 1, 2, ["Spell Scroll, 1st Level"]),
  ] },
  { id: "loot", kind: "roll", rows: [
    T("A pouch of 2d6 silver pieces"), T("A pouch of 3d6 gold pieces"), T("A pouch of 4d6 gold pieces and a small brass key"),
    G("Azurite", 10, 2), G("Turquoise", 10, 2), G("Tiger Eye", 10, 2), I("Potion of Healing", 50, 3), I("Potion of Climbing", 180, 1), I("Potion of Animal Friendship", 100, 1), I("Spell Scroll (Cantrip)", 25, 2, null, ["Spell Scroll, Cantrip"]),
    I("Ammunition, +1", 100, 1, null, ["Ammunition +1", "Arrow, +1", "Arrows, +1"]), I("Dagger", 2, 2), I("Rations", 0.5, 2, null, ["Rations (1 day)"]), I("Healer's Kit", 5, 1),
  ] },
  { id: "trinkets", kind: "roll", rows: [
    "A chipped bone die with every face showing a different star", "A brass button stamped with a tiny lighthouse", "A child's wooden horse missing one ear", "A folded tavern bill for a feast nobody remembers", "A glass eye that is slightly too large for any face",
    "A coin from a kingdom that is not on any map you know", "A pressed blue flower inside a torn page", "A key that fits no lock you have tried yet", "A small bell with its clapper tied off with red thread", "A half-finished letter that ends mid-word",
    "A candle stub that smells of cinnamon", "A shard of mirror that never shows quite the right reflection", "A whistle carved from a gull's bone", "A patch of embroidered cloth showing a three-towered keep", "A ticket stub for a ferry that sank years ago",
    "A tiny pewter frog with a garnet eye", "A lock of grey hair tied with a ribbon", "A map of a town's sewers, drawn from memory", "A dried mushroom that glows faintly in the dark", "A pair of dice that both land on three",
  ].map(T) },
  { id: "merchant", kind: "roll", merge: ["shop", "apothecary"], rows: [] },
  { id: "loot-gear", kind: "roll", rows: [
    I("Dagger", 2, 3), I("Handaxe", 5, 2), I("Spear", 1, 2), I("Shortsword", 10, 2), I("Rapier", 25, 1), I("Warhammer", 15, 1), I("Shortbow", 25, 1), I("Light Crossbow", 25, 1), I("Longbow", 50, 1),
    I("Leather Armor", 10, 2, null, ["Leather"]), I("Studded Leather Armor", 45, 1, null, ["Studded Leather"]), I("Chain Shirt", 50, 1), I("Shield", 10, 2),
    I("Rope", 1, 3, null, ["Rope, Hempen (50 feet)", "Hempen Rope (50 feet)"]), I("Torch", 0.01, 3), I("Rations", 0.5, 3, null, ["Rations (1 day)"]), I("Waterskin", 0.2, 2), I("Bedroll", 1, 2), I("Healer's Kit", 5, 2), I("Thieves' Tools", 25, 1), I("Crowbar", 2, 2), I("Lantern, Hooded", 5, 1, null, ["Hooded Lantern"]), I("Climber's Kit", 25, 1),
  ] },
  { id: "loot-trade", kind: "roll", rows: [
    G("Salt", 0.05, 3, null, ["Salt (1 lb.)"]), G("Flour", 0.02, 3, null, ["Flour (1 lb.)"]), G("Iron", 0.1, 2, null, ["Iron (1 lb.)"]), G("Copper", 0.5, 2, null, ["Copper (1 lb.)"]), G("Silver", 5, 1, null, ["Silver (1 lb.)"]), G("Saffron", 15, 1, null, ["Saffron (1 lb.)"]),
    G("Azurite", 10, 2), G("Turquoise", 10, 2), G("Tiger Eye", 10, 2), G("Obsidian", 10, 2), G("Malachite", 10, 1), G("Moonstone", 50, 1), G("Onyx", 50, 1), G("Citrine", 50, 1), G("Carnelian", 50, 1), G("Jade", 100, 1), G("Garnet", 100, 1), G("Pearl", 100, 1), G("Amethyst", 100, 1),
  ] },
  { id: "loot-potions", kind: "roll", rows: [
    I("Potion of Healing", 50, 4), I("Potion of Greater Healing", 150, 1), I("Potion of Climbing", 180, 1), I("Potion of Animal Friendship", 100, 1), I("Antitoxin", 50, 2), I("Holy Water", 25, 2, null, ["Holy Water (flask)"]), I("Acid", 25, 2, null, ["Acid (vial)"]), I("Alchemist's Fire", 50, 2, null, ["Alchemist's Fire (flask)"]),
    I("Spell Scroll (Cantrip)", 25, 3, null, ["Spell Scroll, Cantrip"]), I("Spell Scroll (1st Level)", 75, 2, null, ["Spell Scroll, 1st Level"]),
  ] },
  { id: "scrolls", kind: "both", rows: [I("Spell Scroll (Cantrip)", 25, 3, 4, ["Spell Scroll, Cantrip"]), I("Spell Scroll (1st Level)", 75, 2, 3, ["Spell Scroll, 1st Level"])] },
];
export const starterById = (id) => STARTERS.find((s) => s.id === id);
/** A starter's rows, with merge lists expanded (the same item once). */
const starterRows = (s) => (s.merge ? [...new Map(s.merge.flatMap((m) => starterRows(starterById(m))).map((r) => [r.name, r])).values()] : s.rows);

/** Find a starter item in the item list by its name (or a listed alternative). */
export function findByName(list, r) {
  const names = [r.name, ...(r.alt ?? [])].map(fold);
  return list.find((i) => names.includes(fold(i.name))) ?? null;
}
/** A draft from a starter: each row points at the SRD item when it is installed (its picture and type used; our rough price stays); otherwise it stays a text row. */
export function draftFromStarter(id, list) {
  const s = starterById(id);
  if (!s) return null;
  const srd = list.filter((i) => i.src === "srd");
  const rows = starterRows(s).map((r) => {
    if (r.text) return rowOf({ name: r.name, type: "text", price: 0, weight: 1 });
    const hit = findByName(srd, r);
    if (!hit && r.soft) return rowOf({ name: r.name, type: "text", price: r.price, weight: r.weight });
    return rowOf({ uuid: hit?.uuid ?? null, name: hit?.name ?? r.name, img: hit?.img, type: hit?.type ?? "loot", price: r.price, weight: r.weight, qty: r.qty });
  });
  return { id: null, name: L(`Items.Starter.${id}.Name`), kind: s.kind, rows, starter: id, readonly: true };
}
/** How many of a draft's rows are items with nothing behind them (an SRD item that is not installed). */
export const missingCount = (draft) => draft.rows.filter((r) => !r.uuid && r.type !== "text").length;

/* ---------------------------------------------------------------- the window (pure markup) */

export const newItemTables = () => ({ text: "", sort: "name", type: "", mine: false, sugOpen: false, sugIndex: 0, draft: newDraft(), msg: "", roll: null });

const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;
/** ctx: { items: the indexed list, saved: [{ id, name, kind }], busy, gm, ix: the index status (enabled, age, progress), now }. */
export function itemTablesTab(s, ctx = {}) {
  const items = ctx.items ?? [], off = ctx.busy ? "disabled" : "", ixOn = ctx.ix?.enabled !== false;
  const shown = sortItems(filterItems(items, s), s.sort), groups = s.sugOpen ? suggestItems(items, s.text) : [];
  const active = groups.length ? Math.min(s.sugIndex ?? 0, groups[0].items.length - 1) : -1;
  const d = s.draft, inTable = new Set(d.rows.map((r) => r.uuid).filter(Boolean)), ro = isReadonly(d) ? "disabled" : "";
  const list = shown.slice(0, MAX_SHOWN).map((i) => `<li class="ddt-it-item" draggable="true" data-it-drag="${esc(i.uuid)}"><img src="${esc(i.img)}" alt="" width="28" height="28" loading="lazy"><span class="ddt-it-name">${esc(i.name)}<small>${esc(i.type)}${i.src === "mine" ? ` \u00b7 ${esc(i.pack)}` : ""}</small></span><span class="ddt-it-price">${esc(fmtPrice(i.price))}</span>${infoButtonHtml(i.uuid, i.name)}<button type="button" data-it-act="add" data-uuid="${esc(i.uuid)}" ${inTable.has(i.uuid) || isReadonly(d) ? "disabled" : off} aria-label="${esc(L("Items.AddAria", { name: i.name }))}"><i class="fa-solid fa-plus" inert></i></button></li>`).join("");
  const rows = ranges(d.rows).map(({ row: r, lo, hi }, i) => `<li class="ddt-it-row"><img src="${esc(r.img || "icons/svg/item-bag.svg")}" alt="" width="28" height="28"><span class="ddt-it-name">${esc(r.name)}<small>${r.uuid ? esc(r.type) : esc(L("Items.TextRow"))} \u00b7 ${lo === hi ? lo : `${lo}-${hi}`}</small></span>
    <label>${esc(L("Items.Col.Price"))}<input type="number" min="0" step="0.01" ${ro} data-it="price" data-i="${i}" value="${r.price}" aria-label="${esc(L("Items.PriceAria", { name: r.name }))}"></label>
    <label>${esc(L("Items.Col.Weight"))}<input type="number" min="1" max="999" step="1" ${ro} data-it="weight" data-i="${i}" value="${r.weight}" aria-label="${esc(L("Items.WeightAria", { name: r.name }))}"></label>
    <label>${esc(L("Items.Col.Stock"))}<input type="number" min="0" max="999" step="1" ${ro} data-it="qty" data-i="${i}" value="${r.qty ?? ""}" placeholder="${esc(L("Items.Unlimited"))}" aria-label="${esc(L("Items.StockAria", { name: r.name }))}"></label>
    <button type="button" data-it-act="remove" data-i="${i}" ${off || ro} aria-label="${esc(L("Items.RemoveAria", { name: r.name }))}"><i class="fa-solid fa-xmark" inert></i></button></li>`).join("");
  const saved = (ctx.saved ?? []).map((t) => `<li><button type="button" data-it-act="open" data-id="${esc(t.id)}" aria-pressed="${d.id === t.id}" ${off}>${esc(t.name)}</button></li>`).join("");
  const starters = STARTERS.map((st) => `<li><button type="button" data-it-act="starter" data-id="${st.id}" aria-pressed="${d.starter === st.id}" ${off}>${esc(L(`Items.Starter.${st.id}.Name`))}</button></li>`).join("");
  const miss = missingCount(d);
  return `<section class="ddt-vault-it">
    <aside class="ddt-it-side"><h3>${esc(L("Items.Yours"))}</h3><ul class="ddt-it-tabs" aria-label="${esc(L("Items.Yours"))}">${saved || `<li class="hint">${esc(L("Items.NoneSaved"))}</li>`}</ul>
      <h3>${esc(L("Items.Starters"))}</h3><ul class="ddt-it-tabs">${starters}</ul><p class="hint">${esc(L("Dup.Hint"))}</p>
      <button type="button" data-it-act="new" ${off}><i class="fa-solid fa-plus" inert></i> ${esc(L("Items.New"))}</button></aside>
    <div class="ddt-it-cols">
      <section class="ddt-it-col" aria-label="${esc(L("Items.Available"))}"><h3>${esc(L("Items.Available"))}</h3>
        ${searchBoxHtml({ id: "ddt-it-q", value: s.text, placeholder: L("Items.SearchHint"), label: L("Items.Search"), data: { key: "data-it", value: "text" }, focus: "it-text", groups, active, listLabel: L("Items.Suggest"), groupLabel: () => L("Items.Suggest"), kindLabel: () => L("Items.One"), suggestAttr: "data-it-suggest" })}
        <div class="ddt-it-filters"><label>${esc(L("Items.Sort"))}<select data-it="sort">${SORTS.map((k) => opt(k, s.sort, L(`Items.SortBy.${k}`))).join("")}</select></label>
          <label>${esc(L("Items.Type"))}<select data-it="type">${opt("", s.type, L("Filter.Any"))}${typesOf(items).map((t) => opt(t, s.type, t[0].toUpperCase() + t.slice(1))).join("")}</select></label></div>
        ${includeMineHtml({ checked: s.mine, enabled: ixOn, attr: 'data-it="mine"', label: L("Items.Mine") })}
        ${ctx.ix ? syncBarHtml(ctx.ix, ctx.now) : ""}
        <p class="hint" aria-live="polite">${esc(L("Items.Count", { shown: Math.min(shown.length, MAX_SHOWN), total: shown.length }))} ${esc(L(s.mine && ixOn ? "Items.SourcesMine" : "Items.SourcesSrd"))}</p>
        <ul class="ddt-it-list">${list || `<li class="hint">${esc(L("Items.NoMatch"))}</li>`}</ul></section>
      <section class="ddt-it-col ddt-it-drop" data-it-drop aria-label="${esc(L("Items.Table"))}"><h3>${esc(L("Items.Table"))}</h3>
        <div class="ddt-it-head"><label>${esc(L("Items.Name"))}<input type="text" data-it="name" ${ro} value="${esc(d.name)}" maxlength="80"></label>
          <label>${esc(L("Items.SaveAs"))}<select data-it="kind" ${ro}>${KINDS.map((k) => opt(k, d.kind, L(`Items.Kind.${k}`))).join("")}</select></label>
          <span class="hint">${esc(L("Items.Die", { formula: formulaOf(d.rows) }))}</span></div>
        ${d.starter ? `<p class="ddt-it-note" role="note">${esc(L(STARTER_NOTE))}</p>` : ""}
        ${ro ? `<div class="ddt-it-dup"><p class="hint" role="note">${esc(L("Dup.ReadOnly"))}</p><button type="button" class="ddt-vault-primary" data-it-act="duplicate" ${off}><i class="fa-solid fa-copy" inert></i> ${esc(L("Dup.Button"))}</button><p class="hint">${esc(L("Dup.Hint"))}</p></div>` : ""}
        ${miss ? `<p class="hint" role="status">${esc(L(miss === 1 ? "Items.MissingOne" : "Items.Missing", { count: miss }))}</p>` : ""}
        <ul class="ddt-it-rows">${rows || `<li class="hint">${esc(L("Items.DropHere"))}</li>`}</ul>
        <div class="ddt-vault-actions">
          <button type="button" class="ddt-vault-primary" data-it-act="save" ${ctx.gm === false || !d.rows.length || ro ? "disabled" : off}><i class="fa-solid fa-floppy-disk" inert></i> ${esc(L("Items.Save"))}</button>
          <button type="button" data-it-act="roll" ${d.rows.length ? off : "disabled"}><i class="fa-solid fa-dice-d20" inert></i> ${esc(L("Items.Roll"))}</button>
          <button type="button" data-it-act="shop" ${d.id ? off : "disabled"}><i class="fa-solid fa-store" inert></i> ${esc(L("Items.OpenShop"))}</button>
          <button type="button" class="ddt-vault-quiet" data-it-act="delete" ${d.id ? off : "disabled"}><i class="fa-solid fa-trash" inert></i> ${esc(L("Items.Delete"))}</button></div>
        <p class="hint" role="status" aria-live="polite">${esc(s.roll ? L("Items.Rolled", { roll: s.roll.roll, name: s.roll.row.name }) : s.msg)}</p>
      </section></div></section>`;
}

/** An input in the tab. The return value says what to do: "soon" draw after typing pauses, true draw now, "reload" re-read the packs, false nothing. */
export function itemInput(s, el, type) {
  const k = el.dataset.it;
  if (k === "text") { if (type === "input") { s.text = String(el.value ?? ""); s.sugOpen = true; s.sugIndex = 0; return "soon"; } return false; }
  if (type !== "change") return false;
  if (isReadonly(s.draft) && ["name", "kind", "price", "weight", "qty"].includes(k)) return true;
  if (k === "sort") { s.sort = SORTS.includes(el.value) ? el.value : "name"; return true; }
  if (k === "type") { s.type = String(el.value ?? ""); return true; }
  if (k === "mine") { s.mine = !!el.checked; return "reload"; }
  if (k === "name") { s.draft.name = cleanName(el.value) || s.draft.name; return false; }
  if (k === "kind") { s.draft.kind = cleanKind(el.value); return false; }
  if (["price", "weight", "qty"].includes(k)) { setField(s.draft, Number(el.dataset.i), k, el.value); return true; }
  return false;
}

export const ITEMS_STYLE = `
.ddt-vault-it { flex:1; min-height:0; display:grid; grid-template-columns:200px minmax(0,1fr); }
.ddt-it-side { display:flex; flex-direction:column; gap:8px; padding:12px; border-right:1px solid var(--line); overflow:auto; }
.ddt-it-side h3, .ddt-it-col h3 { margin:0; border:0; font-size:17px; color:var(--brass); }
.ddt-it-tabs { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-vault-root .ddt-it-tabs button { width:100%; text-align:left; height:auto; min-height:30px; padding:4px 10px; }
.ddt-vault-root .ddt-it-tabs button[aria-pressed="true"] { border-color:var(--brass); background:#2b2430; }
.ddt-it-cols { display:grid; grid-template-columns:repeat(2, minmax(0,1fr)); gap:0; min-height:0; }
.ddt-it-col { display:flex; flex-direction:column; gap:8px; padding:12px; min-height:0; overflow:auto; }
.ddt-it-col + .ddt-it-col { border-left:1px solid var(--line); }
.ddt-it-filters, .ddt-it-head { display:flex; flex-wrap:wrap; gap:8px 12px; align-items:end; }
.ddt-it-filters label, .ddt-it-head label, .ddt-it-row label { display:flex; flex-direction:column; font-size:11px; color:var(--dim); gap:2px; }
.ddt-it-list, .ddt-it-rows { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-it-item, .ddt-it-row { display:flex; align-items:center; gap:8px; padding:4px 6px; border:1px solid var(--line); border-radius:3px; background:#1a171d; }
.ddt-it-item { cursor:grab; }
.ddt-it-name { flex:1; min-width:0; display:flex; flex-direction:column; }
.ddt-it-name small { color:var(--dim); font-size:11px; }
.ddt-it-price { color:#d6cbb2; font-size:12px; white-space:nowrap; }
.ddt-it-row input { width:64px; height:26px; }
.ddt-vault-root .ddt-it-item button, .ddt-vault-root .ddt-it-row > button { height:26px; padding:0 8px; }
.ddt-it-drop[data-over] { outline:2px dashed var(--brass); outline-offset:-4px; }
.ddt-it-note { font-size:12px; color:#d6cbb2; border:1px solid var(--line-hi); border-radius:4px; background:#1f1b23; padding:6px 10px; }
`;

/* ---------------------------------------------------------------- Foundry side */

/** The Item rows of the shared compendium index (the SRD packs, and the GM's own when mine is true). Nothing is read here but the index; nothing is written. */
export async function loadItemIndex(mine, index = compIndex) {
  return index.rowsFor({ kind: "Item", mine });
}

/** The saved tables (world RollTables this tool made), by name. */
export function savedTables(tables = game.tables) {
  return tables.filter((t) => t.flags?.[ID]?.itemTable).map((t) => ({ id: t.id, name: t.name, kind: cleanKind(t.flags[ID].kind) })).sort((a, b) => a.name.localeCompare(b.name));
}

async function ensureFolder(type) {
  return game.folders.find((f) => f.type === type && f.name === FOLDER) ?? Folder.create({ name: FOLDER, type });
}

/**
 * Save the draft as the GM asked: a RollTable always (the list of saved tables and the roll macro read it) and a shop journal when
 * the kind is shop or both, replacing what this draft made before. GM only. Returns { table, journal }.
 * deps (tests): { user, RollTable, Journal, folder, tables, journals }.
 */
export async function saveDraft(draft, deps = {}) {
  if (!(deps.user ?? game.user).isGM) throw new Error(L("Items.GmOnly"));
  if (!draft.rows.length) throw new Error(L("Items.Empty"));
  const Table = deps.RollTable ?? getDocumentClass("RollTable"), Journal = deps.Journal ?? JournalEntry;
  const folder = deps.folder ?? ensureFolder;
  const data = rollTableData(draft);
  let table = draft.id ? (deps.tables ?? game.tables).get(draft.id) : null, journal;
  const shopId = table?.flags?.[ID]?.shop;
  if (table) {
    await table.deleteEmbeddedDocuments("TableResult", table.results.map((r) => r.id));
    await table.update({ name: data.name, formula: data.formula, flags: { [ID]: data.flags[ID] } });
    await table.createEmbeddedDocuments("TableResult", data.results);
  } else table = await Table.create({ ...data, folder: (await folder("RollTable"))?.id ?? null });
  draft.id = table.id;
  if (draft.kind === "roll") return { table, journal: null };
  const html = shopHtml(draft), old = shopId ? (deps.journals ?? game.journal).get(shopId) : null;
  if (old) { journal = old; await old.update({ name: data.name }); await old.pages.contents[0]?.update({ name: data.name, "text.content": html }); }
  else journal = await Journal.create({ name: data.name, pages: [{ name: data.name, type: "text", text: { format: 1, content: html } }], folder: (await folder("JournalEntry"))?.id ?? null, ownership: { default: 2 }, flags: { [ID]: { itemTableShop: table.id } } });
  await table.update({ [`flags.${ID}.shop`]: journal.id });
  return { table, journal };
}

/** Delete a saved table and its shop page (the GM confirmed). GM only. */
export async function deleteSaved(id, deps = {}) {
  if (!(deps.user ?? game.user).isGM) throw new Error(L("Items.GmOnly"));
  const table = (deps.tables ?? game.tables).get(id);
  if (!table) return false;
  const shop = table.flags?.[ID]?.shop;
  if (shop) await (deps.journals ?? game.journal).get(shop)?.delete();
  await table.delete();
  return true;
}

/** A dragged or added item uuid as a list item (from the indexed list, else read from the document). */
export async function itemForUuid(uuid, list, resolve = (u) => fromUuid(u)) {
  const hit = list.find((i) => i.uuid === uuid);
  if (hit) return hit;
  const doc = await resolve(uuid);
  if (!doc || doc.documentName !== "Item") return null;
  return { uuid: doc.uuid, name: doc.name, type: doc.type, img: doc.img, price: priceGp(doc.system), weight: 1, src: "mine", pack: "" };
}

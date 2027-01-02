/**
 * Decks > "Include my compendiums": search the creatures of the SRD pack (and, when ticked, the GM's own Actor compendiums) from the
 * shared compendium index, sorted by CR, type or name, and add the ones you want to the encounter card. Each row keeps its uuid, so an
 * info icon opens the sheet before or after adding. Pure markup and card arithmetic; the drop itself stays in decks.mjs.
 */
import { L, esc, fold, matchCreature, nameIndex } from "./catalog.mjs";
import { searchBoxHtml } from "./search-box.mjs";
import { infoButtonHtml, syncBarHtml, includeMineHtml } from "./compendium-index.mjs";
import { XP_BY_CR } from "./decks-data.mjs";

const xpOf = (cr) => XP_BY_CR[cr] ?? 0;

export const SORTS = ["cr", "type", "name"];
export const MAX_SHOWN = 40;
export const MAX_CARD = 12, MAX_SAME = 8;
export const crText = (cr) => (cr == null ? "?" : cr === 0.125 ? "1/8" : cr === 0.25 ? "1/4" : cr === 0.5 ? "1/2" : String(cr));
const byName = (a, b) => a.name.localeCompare(b.name);

/** Creature rows: every word typed must be in the name or type; the same name from two packs is listed once (SRD first); sorted. */
export function creatureRows(rows, { text = "", type = "", sort = "cr" } = {}) {
  const words = fold(text).split(/\s+/).filter(Boolean), seen = new Set();
  const cmp = { cr: (a, b) => (a.cr ?? 99) - (b.cr ?? 99) || byName(a, b), type: (a, b) => a.ctype.localeCompare(b.ctype) || (a.cr ?? 99) - (b.cr ?? 99) || byName(a, b), name: byName }[sort] ?? byName;
  return rows.filter((r) => r.kind === "Actor" && (!type || r.ctype === type) && words.every((w) => fold(`${r.name} ${r.ctype}`).includes(w)))
    .sort((a, b) => (b.src === "srd") - (a.src === "srd"))
    .filter((r) => { const k = fold(r.name); if (seen.has(k)) return false; seen.add(k); return true; })
    .sort(cmp);
}
export const creatureTypes = (rows) => [...new Set(rows.filter((r) => r.kind === "Actor" && r.ctype).map((r) => r.ctype))].sort();

/** Autocomplete groups for the typed text: names starting with it first. */
export function suggestCreatures(rows, text, max = 8) {
  const q = fold(text);
  if (!q) return [];
  const hit = creatureRows(rows, { text, sort: "name" }).sort((a, b) => (fold(b.name).startsWith(q) - fold(a.name).startsWith(q)) || byName(a, b)).slice(0, max);
  return hit.length ? [{ kind: "Creatures", items: hit.map((r) => ({ kind: "creature", label: r.name, uuid: r.uuid, hint: `CR ${crText(r.cr)}` })) }] : [];
}

/** A card member from an index row. slug: the catalog token that matches by name, when there is one. */
export function memberFromRow(row, list = []) {
  const shop = list.filter((c) => !c.premium), slug = shop.length ? matchCreature(shop, row.name, nameIndex(shop))?.slug ?? null : null;
  return { name: row.name, cr: row.cr, xp: xpOf(row.cr), count: 1, slug, src: { kind: "pack", pack: row.packId, id: row.id }, uuid: row.uuid };
}

/** The card's XP and how much of the budget it fills, after its members changed. */
export function recount(card) {
  card.xp = card.members.reduce((n, m) => n + m.xp * m.count, 0);
  card.fill = card.budget ? card.xp / card.budget : 0;
  return card;
}
/** Add a creature to the card (a card of our own is made when there is none). The same creature again adds one more. Returns "added", "noxp" (no CR we can budget) or "full". */
export function addMember(s, row, list = [], budget = 0) {
  if (row.cr == null || XP_BY_CR[row.cr] == null) return "noxp";
  if (!s.card) s.card = { setting: s.setting, theme: "custom", hook: L("DeckMine.Hook"), tip: "", budget, xp: 0, fill: 0, members: [], source: "mine" };
  const c = s.card, have = c.members.find((m) => m.src?.id === row.id && m.src?.pack === row.packId);
  if (c.members.reduce((n, m) => n + m.count, 0) >= MAX_CARD) return "full";
  if (have) { if (have.count >= MAX_SAME) return "full"; have.count++; } else c.members.push(memberFromRow(row, list));
  c.members.sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name));
  recount(c);
  s.dropped = []; s.droppedScene = null; s.placed = [];
  return "added";
}

/** The panel: the tick, the sync line, a search box with suggestions, sort and type, and the list. ctx: { rows, ix, now }. */
export function minePanel(s, ctx = {}, off = "") {
  const rows = ctx.rows ?? [], ixOn = ctx.ix?.enabled !== false;
  const shown = creatureRows(rows, { text: s.mineText, type: s.mineType, sort: s.mineSort });
  const groups = s.mineSug ? suggestCreatures(rows, s.mineText) : [];
  const active = groups.length ? Math.min(s.mineSugIndex ?? 0, groups[0].items.length - 1) : -1;
  const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;
  const list = shown.slice(0, MAX_SHOWN).map((r) => `<li class="ddt-dm-row"><span class="ddt-dm-name">${esc(r.name)}<small>${esc(r.ctype || "-")} \u00b7 CR ${esc(crText(r.cr))}${r.src === "mine" ? ` \u00b7 ${esc(r.pack)}` : ""}</small></span>${infoButtonHtml(r.uuid, r.name)}<button type="button" data-deck-act="mine-add" data-uuid="${esc(r.uuid)}" aria-label="${esc(L("DeckMine.AddAria", { name: r.name }))}" ${off}><i class="fa-solid fa-plus" inert></i> ${esc(L("DeckMine.Add"))}</button>${s.setting?.startsWith("custom:") ? `<button type="button" data-deck-act="table-add" data-uuid="${esc(r.uuid)}" aria-label="${esc(L("Dup.AddTableAria", { name: r.name }))}" ${off}><i class="fa-solid fa-table-list" inert></i> ${esc(L("Dup.AddTable"))}</button>` : ""}</li>`).join("");
  return `<details class="ddt-dm" data-deck-open="mine" ${s.mineOpen || s.mine ? "open" : ""}><summary>${esc(L("DeckMine.Title"))}</summary>
    ${includeMineHtml({ checked: s.mine, enabled: ixOn, attr: 'data-deck="mine"', label: L("Items.Mine") })}
    ${ctx.ix ? syncBarHtml(ctx.ix, ctx.now) : ""}
    ${searchBoxHtml({ id: "ddt-deck-q", value: s.mineText, placeholder: L("DeckMine.SearchHint"), label: L("DeckMine.Search"), data: { key: "data-deck", value: "mineText" }, focus: "deck-mineText", groups, active, listLabel: L("DeckMine.Suggest"), groupLabel: () => L("DeckMine.Suggest"), kindLabel: () => L("DeckMine.One"), suggestAttr: "data-deck-suggest" })}
    <div class="ddt-deck-controls"><label>${esc(L("Items.Sort"))}<select data-deck="mineSort">${SORTS.map((k) => opt(k, s.mineSort, L(`DeckMine.SortBy.${k}`))).join("")}</select></label>
      <label>${esc(L("Items.Type"))}<select data-deck="mineType">${opt("", s.mineType, L("Filter.Any"))}${creatureTypes(rows).map((t) => opt(t, s.mineType, t[0].toUpperCase() + t.slice(1))).join("")}</select></label></div>
    <p class="hint" aria-live="polite">${esc(L("Items.Count", { shown: Math.min(shown.length, MAX_SHOWN), total: shown.length }))}</p>
    <ul class="ddt-dm-list">${list || `<li class="hint">${esc(L("DeckMine.NoMatch"))}</li>`}</ul></details>`;
}

export const MINE_STYLE = `
.ddt-dm { border:1px solid var(--line); border-radius:4px; padding:6px 10px 10px; background:#1a171d; display:flex; flex-direction:column; gap:6px; }
.ddt-dm summary { cursor:pointer; font-weight:600; color:#f0e2c2; }
.ddt-dm-list { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; max-height:320px; overflow:auto; }
.ddt-dm-row { display:flex; align-items:center; gap:8px; padding:3px 6px; border:1px solid var(--line); border-radius:3px; }
.ddt-dm-name { flex:1; min-width:0; display:flex; flex-direction:column; }
.ddt-dm-name small { color:var(--dim); font-size:11px; }
`;

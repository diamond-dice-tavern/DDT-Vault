/**
 * Decks > "Duplicate to customise": the ready-made environment tables (forest, road, ...) are read-only. A GM who wants their own makes a
 * copy, which is kept in a world setting, can be renamed, and can have creatures removed or added (from the creature search of
 * Include my compendiums). A copy draws exactly from its own list. Nothing here touches the built-in tables or any compendium.
 */
import { ID, L, esc } from "./catalog.mjs";
import { SETTINGS, XP_BY_CR } from "./decks-data.mjs";

export const KEY = "decksCustom";
export const MAX_TABLES = 20, MAX_POOL = 60;
export const isCustom = (id) => typeof id === "string" && id.startsWith("custom:");
const clean = (n) => String(n ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
const crLabel = (v) => (v === 0.125 ? "1/8" : v === 0.25 ? "1/4" : v === 0.5 ? "1/2" : String(v));

/** A copy of a built-in table: the same themes and creatures, no rule that pulls other creatures in. Returns { id, def } or null. */
export function copySetting(baseId, customs = {}, now = Date.now()) {
  const base = SETTINGS[baseId] ?? customs[baseId];
  if (!base || Object.keys(customs).length >= MAX_TABLES) return null;
  const id = `custom:${now.toString(36)}${Object.keys(customs).length}`;
  const name = L("Dup.CopyEnv", { name: base.name ?? L(`Decks.Setting.${baseId}`) });
  return { id, def: { name, base: baseId, tips: [...base.tips], themes: base.themes.map((t) => ({ id: t.id, w: t.w, hook: t.hook, pool: t.pool.map((r) => [...r]) })) } };
}
/** Remove a creature from a theme of a copy. Themes left empty are dropped (a table keeps at least one). */
export function removeCreature(def, themeId, name) {
  const t = def.themes.find((x) => x.id === themeId);
  if (!t || def.themes.reduce((n, x) => n + x.pool.length, 0) <= 1) return false;
  const before = t.pool.length;
  t.pool = t.pool.filter(([n]) => n !== name);
  if (!t.pool.length) def.themes = def.themes.filter((x) => x !== t);
  return t.pool.length !== before;
}
/** Add a creature (an index row with a CR) to the copy's own theme, once. Returns "added", "have", "noxp" or "full". */
export function addCreature(def, row) {
  if (row.cr == null || XP_BY_CR[row.cr] == null) return "noxp";
  if (def.themes.some((t) => t.pool.some(([n]) => n === row.name))) return "have";
  if (def.themes.reduce((n, x) => n + x.pool.length, 0) >= MAX_POOL) return "full";
  let mine = def.themes.find((t) => t.id === "mine");
  if (!mine) def.themes.push(mine = { id: "mine", w: 2, hook: L("Dup.MineHook"), pool: [] });
  mine.pool.push([row.name, row.cr, 3]);
  return "added";
}
export const renameSetting = (def, name) => { def.name = clean(name) || def.name; };

/** The environment table panel. s.setting is a built-in id (read only, with Duplicate) or a custom id (editable). s.customs: { id: def }. */
export function tablePanel(s, off = "") {
  const custom = isCustom(s.setting), def = custom ? s.customs?.[s.setting] : SETTINGS[s.setting];
  if (!def) return "";
  const themes = def.themes.map((t) => `<li><strong>${esc(t.hook)}</strong><ul class="ddt-dc-pool">${t.pool.map(([n, cr]) => `<li>${esc(n)} <small>CR ${esc(crLabel(cr))}</small>${custom ? ` <button type="button" class="ddt-ix-link" data-deck-act="table-remove" data-theme="${esc(t.id)}" data-name="${esc(n)}" aria-label="${esc(L("Dup.RemoveAria", { name: n }))}" ${off}><i class="fa-solid fa-xmark" inert></i></button>` : ""}</li>`).join("")}</ul></li>`).join("");
  return `<details class="ddt-dc" data-deck-open="table" ${s.tableOpen ? "open" : ""}><summary>${esc(L("Dup.TableTitle"))}</summary>
    ${custom ? `<label>${esc(L("Dup.NameLabel"))}<input type="text" data-deck="tableName" value="${esc(def.name)}" maxlength="60" ${off}></label>
      <p class="hint">${esc(L("Dup.AddHint"))}</p>
      <button type="button" data-deck-act="table-delete" ${off}><i class="fa-solid fa-trash" inert></i> ${esc(L("Dup.DeleteTable"))}</button>`
    : `<p class="hint" role="note">${esc(L("Dup.ReadOnly"))}</p>
      <button type="button" class="ddt-vault-primary" data-deck-act="table-duplicate" ${off}><i class="fa-solid fa-copy" inert></i> ${esc(L("Dup.Button"))}</button>
      <p class="hint">${esc(L("Dup.Hint"))}</p>`}
    <ul class="ddt-dc-themes">${themes}</ul></details>`;
}

export const CUSTOM_STYLE = `
.ddt-dc { border:1px solid var(--line); border-radius:4px; padding:6px 10px 10px; background:#1a171d; display:flex; flex-direction:column; gap:6px; }
.ddt-dc summary { cursor:pointer; font-weight:600; color:#f0e2c2; }
.ddt-dc-themes, .ddt-dc-pool { margin:0; padding-left:18px; }
.ddt-dc-pool { display:flex; flex-wrap:wrap; gap:2px 14px; list-style:none; padding-left:0; }
`;

/** The GM's copies from the world setting. */
export const readCustoms = () => { try { const v = game.settings.get(ID, KEY); return v?.tables && typeof v.tables === "object" ? structuredClone(v.tables) : {}; } catch { return {}; } };
export const saveCustoms = (tables) => { try { return game.settings.set(ID, KEY, { tables }); } catch { return undefined; } };

Hooks.once("init", () => {
  game.settings.register(ID, KEY, { scope: "world", config: false, type: Object, default: { tables: {} }, restricted: true });
});

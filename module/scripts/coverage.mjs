/**
 * Effects coverage: a GM-only window that lists the world's items (and the items on its actors) with the effect each activity
 * would play, and the statuses on its actors' effects, so gaps show. Read only. Computed once when it opens (and on Refresh):
 * no hooks, nothing kept. Rows are filtered and paged in memory, so a big world draws only one page at a time.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID, L, esc } from "./catalog.mjs";
import { resolveRecipe, aaHandles, aaCustomized, markFor, isMirror, slug, loadAutoData } from "./auto-fx.mjs";
import { keyOf } from "./fx-browser.mjs";
import { loadFx, entryExact } from "./fx.mjs";
import { AUTOMATION_STYLE } from "./automation.mjs";

export const PAGE = 40;
export const STATES = ["own", "auto", "aa", "nothing"];
const STEP_KEYS = ["cast", "travel", "impact", "after", "transfer", "transferImpact"];
const SHOWN_ACTIVITIES = ["attack", "save", "damage", "heal"];
const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);

/** D&D Beyond content belongs to DDB Muncher: anything from an import, or from a ddb compendium, is never written. */
export function isDdb(item) {
  if (item?.flags?.ddbimporter || item?.actor?.flags?.ddbimporter || item?.parent?.flags?.ddbimporter) return true;
  return /^(?:[\w-]+\.)?ddb/i.test(String(item?.pack ?? item?.compendium?.collection ?? ""));
}
/** May the GM attach an effect here through the picker: not D&D Beyond content, and the user may change it. */
export const editable = (item, user) => !isDdb(item) && !!(item?.canUserModify ? item.canUserModify(user, "update") : item?.isOwner);

/** The effect keys of a flag entry or a recipe, with how ready the first one is: "ready" (one is downloaded), "get" (published, not downloaded), "none". */
export function keyState(entry, env) {
  const keys = [...new Set(STEP_KEYS.flatMap((k) => asList(entry?.[k])).filter((k) => typeof k === "string"))];
  if (!keys.length) return { keys, ready: "none" };
  if (keys.some((k) => env.has?.(k))) return { keys, ready: "ready" };
  return { keys, ready: keys.some((k) => env.known?.has(k)) ? "get" : "none" };
}

/**
 * What one activity of an item would play: { state: "own" | "auto" | "aa" | "nothing", keys, ready, source? }.
 * Own: the item's ddt-vault fx flag names the activity (or "*"). Else, by the autoFx mode (env.mode: off | fill | ours):
 * Automated Animations when it is customised or (fill) would animate it by name, else our table's recipe, else Automated Animations, else nothing. Pure.
 */
export function classify(item, activity, env, { thrown = false, ammo = [] } = {}) {
  const flag = item?.flags?.[ID]?.fx;
  const aa = () => [undefined, ...ammo].some((a) => aaHandles({ item, activity, ammo: a }, env.aa));
  if (flag && typeof flag === "object") {
    const own = flag[activity?.id] ?? flag["*"];
    if (own) return { state: "own", ...keyState(own, env) };
    return aa() ? { state: "aa", keys: [], ready: "ready" } : { state: "nothing", keys: [], ready: "none" };
  }
  const mode = env.mode ?? "off";
  const aaOn = env.aa?.active && env.aa?.AA;
  if (aaOn && aaCustomized(item, activity)) return { state: "aa", keys: [], ready: "ready" };
  if (mode === "fill" && aa()) return { state: "aa", keys: [], ready: "ready" };
  if (mode !== "off") {
    const r = resolveRecipe(item, activity, env.data, { thrown });
    // A general (by damage type) recipe yields to Automated Animations, as at play time.
    if (r && !(r.source === "fallback" && aa())) return { state: "auto", source: r.source, ...(r.fallback ? { fallback: r.fallback } : {}), ...keyState(r.flag, env) };
  }
  return aa() ? { state: "aa", keys: [], ready: "ready" } : { state: "nothing", keys: [], ready: "none" };
}

/** The same for an ActiveEffect: a status or buff mark from our table (any mode but off), else Automated Animations' effect menu, else nothing. Pure. */
export function classifyEffect(effect, env) {
  const mode = env.mode ?? "off";
  const mark = mode !== "off" ? markFor(effect, env.data, { any: true }) : null;
  const mir = mode !== "off" && isMirror(effect, env.data);
  if (mark || mir) {
    // The same order as the runtime: a customised AA effect stops ours, and in fill mode so does one AA would animate.
    if (env.aa?.active && env.aa?.AA && aaCustomized(effect)) return { state: "aa", keys: [], ready: "ready" };
    if (mode === "fill" && aaHandles({ effect }, env.aa)) return { state: "aa", keys: [], ready: "ready" };
    return mark ? { state: "auto", ...(mir ? { source: "mirror" } : {}), ...keyState({ cast: mark }, env) } : { state: "auto", source: "mirror", keys: [], ready: "ready" };
  }
  return aaHandles({ effect }, env.aa) ? { state: "aa", keys: [], ready: "ready" } : { state: "nothing", keys: [], ready: "none" };
}

/** The rows for the world's items: one per attack, save, damage or heal activity. owner: the actor (or null for a world item). Pure apart from the classifier. */
export function itemRows(item, env, owner = null) {
  const acts = item?.system?.activities;
  const all = !acts ? [] : acts.contents ?? (acts instanceof Map ? [...acts.values()] : Array.isArray(acts) ? acts : Object.values(acts));
  const can = editable(item, env.user);
  const ammo = item?.type === "weapon" ? ammoOf(owner) : [];
  const props = item?.system?.properties;
  const canThrow = item?.type === "weapon" && (props?.has ? props.has("thr") : Array.isArray(props) && props.includes("thr"));
  const row = (a, extra, note) => ({
    kind: "item", uuid: item.uuid, itemName: item.name, itemType: item.type, actorId: owner?.id ?? "", actorName: owner?.name ?? "",
    activityId: a.id, activityName: (a.name || a.type) + note, editable: can, ddb: isDdb(item), ...extra,
  });
  const out = [];
  for (const a of all.filter((x) => SHOWN_ACTIVITIES.includes(x?.type))) {
    const base = classify(item, a, env, { ammo });
    out.push(row(a, base, ""));
    // A thrown weapon plays the ranged family: list it when that differs from the melee one.
    if (canThrow && a.type === "attack" && !item.flags?.[ID]?.fx) {
      const t = classify(item, a, env, { thrown: true, ammo });
      if (t.state === "auto" && JSON.stringify(t.keys) !== JSON.stringify(base.keys)) out.push(row(a, t, ` (${L("Coverage.Thrown")})`));
    }
  }
  return out;
}
/** The ammunition on an actor: what Automated Animations also reads the name of. */
const ammoOf = (actor) => (actor?.items?.contents ?? actor?.items ?? []).filter((i) => i.type === "consumable" && i.system?.type?.value === "ammo");
export function effectRows(actor, env) {
  const seen = new Set(), out = [];
  for (const e of actor?.effects?.contents ?? actor?.effects ?? []) {
    const id = e.statuses?.size ? [...e.statuses][0] : e.statuses?.[0] ?? slug(e.name);
    if (seen.has(id)) continue;
    seen.add(id);
    out.push({ kind: "effect", uuid: e.uuid, itemName: e.name, itemType: "effect", actorId: actor.id, actorName: actor.name, activityId: "", activityName: id, editable: false, ddb: false, ...classifyEffect(e, env) });
  }
  return out;
}

/** Every row of the world. Yields to the browser every `every` items, so a big world never freezes the window. */
export async function buildRows({ items = [], actors = [] }, env, { every = 25, yielder = () => new Promise((r) => setTimeout(r, 0)) } = {}) {
  const rows = [];
  let n = 0;
  const tick = async () => { if (++n % every === 0) await yielder(); };
  for (const i of items) { rows.push(...itemRows(i, env)); await tick(); }
  for (const a of actors) {
    for (const i of a.items?.contents ?? a.items ?? []) { rows.push(...itemRows(i, env, a)); await tick(); }
    rows.push(...effectRows(a, env));
    await tick();
  }
  return rows;
}

export const newCoverage = () => ({ rows: null, nothing: false, general: false, actor: "*", type: "", limit: PAGE, error: "" });
/** A selector for the control in use (by its data attributes), so a redraw can give it focus again. Null for none. */
export function focusSelector(el) {
  const d = el?.dataset;
  if (!d) return null;
  const q = (k, v) => `[data-${k}="${globalThis.CSS?.escape ? CSS.escape(v) : v}"]`;
  if (d.covPick) return q("cov-pick", d.covPick);
  if (d.covAct) return q("cov-act", d.covAct);
  if (d.cov) return q("cov", d.cov);
  return null;
}
/** A row playing the general effect by damage type (FALLBACK_FX in auto-fx.mjs): automatic, but waiting for a dedicated effect. */
export const isGeneral = (r) => r.state === "auto" && r.source === "fallback";
/** Rows per state, and general: how many of the automatic ones are general (by damage type). */
export const counts = (rows) => ({ ...Object.fromEntries(STATES.map((s) => [s, rows.filter((r) => r.state === s).length])), general: rows.filter(isGeneral).length });
/** The rows to show: filtered by "nothing only", "general only", actor ("*" all, "" world items, an actor id) and type. */
export function filterRows(rows, { nothing = false, general = false, actor = "*", type = "" } = {}) {
  return rows.filter((r) => (!nothing || r.state === "nothing") && (!general || isGeneral(r)) && (actor === "*" || r.actorId === actor) && (!type || r.itemType === type));
}
export const facets = (rows) => ({
  actors: [...new Map(rows.filter((r) => r.actorId).map((r) => [r.actorId, r.actorName])).entries()].sort((a, b) => a[1].localeCompare(b[1])),
  types: [...new Set(rows.map((r) => r.itemType))].sort(),
});

const TONE = { own: "ok", auto: "ok", aa: "warn", nothing: "bad" };
/** Where an automatic row's recipe came from; a general one also says its damage type and delivery. */
function sourceHtml(r) {
  if (!r.source) return "";
  if (!isGeneral(r) || !r.fallback) return ` <span class="why">${esc(L(`Coverage.Source.${r.source}`))}</span>`;
  const how = L("Coverage.GeneralHow", { damage: L(`Coverage.Damage.${r.fallback.damage}`), delivery: L(`Coverage.Delivery.${r.fallback.delivery}`) });
  return ` <span class="ddt-vault-auto-chip" data-tone="dim">${esc(L("Coverage.Source.fallback"))}</span> <span class="why">${esc(how)}</span>`;
}
const opt = (v, t, sel) => `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(t)}</option>`;
function rowHtml(r) {
  const keys = r.keys?.length ? `<div class="why">${esc(r.keys.join(", "))}${r.state === "own" || r.state === "auto" ? ` \u00b7 ${esc(L(`Coverage.Ready.${r.ready}`))}` : ""}</div>` : "";
  const btn = r.kind !== "item" ? "" : r.editable
    ? `<button type="button" data-cov-pick="${esc(r.uuid)}" aria-label="${esc(L("Coverage.PickLabel", { item: r.itemName, activity: r.activityName }))}">${esc(L("Coverage.Pick"))}</button>`
    : `<span class="why">${esc(L(r.ddb ? "Coverage.Ddb" : "Coverage.NoEdit"))}</span>`;
  return `<tr><td>${esc(r.itemName)}${r.actorName ? `<div class="why">${esc(r.actorName)}</div>` : ""}</td>
    <td>${esc(r.kind === "effect" ? L("Coverage.Effect") : r.itemType)}</td><td>${esc(r.activityName)}</td>
    <td><span class="ddt-vault-auto-chip" data-tone="${TONE[r.state]}">${esc(L(`Coverage.State.${r.state}`))}</span>${sourceHtml(r)}${keys}</td>
    <td>${btn}</td></tr>`;
}
/** The window body. s: { rows, nothing, actor, type, limit }; mode: the autoFx setting. */
export function coverageHtml(s, mode = "off") {
  if (s.error) return `<div class="ddt-vault-root ddt-vault-auto"><p class="hint" role="alert">${esc(L("Coverage.Error", { error: s.error }))}</p><div class="ddt-vault-row"><button type="button" data-cov-act="refresh">${esc(L("Coverage.Refresh"))}</button></div></div>`;
  if (!s.rows) return `<div class="ddt-vault-root ddt-vault-auto"><p class="hint" role="status">${esc(L("Coverage.Loading"))}</p></div>`;
  const c = counts(s.rows), f = facets(s.rows), shown = filterRows(s.rows, s), page = shown.slice(0, s.limit);
  return `<div class="ddt-vault-root ddt-vault-auto">
    <p class="ddt-vault-lead">${esc(L("Coverage.Lead"))}</p>
    <p class="hint">${esc(L(`Coverage.Mode.${mode}`))}</p>
    <p role="status" aria-live="polite">${STATES.map((k) => `<span class="ddt-vault-auto-chip" data-tone="${TONE[k]}">${esc(L(`Coverage.State.${k}`))}: ${c[k]}</span>`).join(" ")}</p>
    ${c.general ? `<p class="hint">${esc(L("Coverage.GeneralCount", { count: c.general, auto: c.auto }))}</p>` : ""}
    <div class="ddt-vault-row" role="group" aria-label="${esc(L("Coverage.Filters"))}">
      <label class="ddt-vault-check"><input type="checkbox" data-cov="nothing"${s.nothing ? " checked" : ""}> ${esc(L("Coverage.NothingOnly"))}</label>
      <label class="ddt-vault-check"><input type="checkbox" data-cov="general"${s.general ? " checked" : ""}> ${esc(L("Coverage.GeneralOnly"))}</label>
      <label>${esc(L("Coverage.Actor"))} <select data-cov="actor">${opt("*", L("Coverage.AllActors"), s.actor === "*")}${opt("", L("Coverage.WorldItems"), s.actor === "")}${f.actors.map(([id, n]) => opt(id, n, s.actor === id)).join("")}</select></label>
      <label>${esc(L("Coverage.Type"))} <select data-cov="type">${opt("", L("Coverage.AllTypes"), !s.type)}${f.types.map((t) => opt(t, t === "effect" ? L("Coverage.Effect") : t, s.type === t)).join("")}</select></label>
      <button type="button" data-cov-act="refresh">${esc(L("Coverage.Refresh"))}</button>
    </div>
    <p class="hint" aria-live="polite">${esc(L("Coverage.Showing", { shown: page.length, total: shown.length }))}</p>
    <table><caption class="ddt-vault-sr">${esc(L("Coverage.Title"))}</caption>
      <thead><tr>${["Item", "Type", "Activity", "Plays", "Set"].map((k) => `<th scope="col">${esc(L(`Coverage.Col.${k}`))}</th>`).join("")}</tr></thead>
      <tbody>${page.map(rowHtml).join("") || `<tr><td colspan="5">${esc(L("Coverage.Empty"))}</td></tr>`}</tbody></table>
    ${shown.length > page.length ? `<div class="ddt-vault-row"><button type="button" data-cov-act="more">${esc(L("Coverage.More"))}</button></div>` : ""}</div>`;
}

/** A click or change in the window: updates the state, and says whether rows must be rebuilt. Returns "render" | "reload" | { pick: uuid } | null. Pure. */
export function coverageInput(s, el) {
  const d = el.dataset;
  if (d.covPick) return { pick: d.covPick };
  if (d.covAct === "more") { s.limit += PAGE; return "render"; }
  if (d.covAct === "refresh") { s.rows = null; s.error = ""; return "reload"; }
  if (d.cov === "nothing") s.nothing = !!el.checked;
  else if (d.cov === "general") s.general = !!el.checked;
  else if (d.cov === "actor") s.actor = el.value;
  else if (d.cov === "type") s.type = el.value;
  else return null;
  s.limit = PAGE;
  return "render";
}

/* -------------------- Foundry side -------------------- */

/** The environment the classifier reads: the mode, our table, installed keys (Sequencer), published keys (the catalog), Automated Animations. */
export async function coverageEnv() {
  const [data, list] = await Promise.all([loadAutoData(), loadFx().catch(() => [])]);
  const S = globalThis.Sequencer;
  let mode = "off", disabled = false, off = false;
  try { mode = game.settings.get(ID, "autoFx") ?? "off"; } catch { /* unset */ }
  try { disabled = !!game.settings.get("autoanimations", "disableAutoRec"); } catch { /* AA absent */ }
  try { off = game.settings.get("autoanimations", "killAllAnim") === "off"; } catch { /* AA absent */ }
  return {
    mode, data, user: game.user, known: new Set((list ?? []).map(keyOf)),
    has: (k) => entryExact(S, `${ID}.${k}`),
    aa: { AA: globalThis.AutomatedAnimations, active: !!game.modules?.get("autoanimations")?.active, disabled, off, memo: {} },
  };
}
export const worldSources = () => ({ items: game.items.contents, actors: game.actors.contents });

const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};
export class CoverageWindow extends Base {
  static DEFAULT_OPTIONS = {
    id: `${ID}-coverage`, classes: ["ddt-vault-auto-win"],
    window: { title: "DDTVAULT.Coverage.Title", icon: "fa-solid fa-table-list", resizable: true }, position: { width: 860, height: 640 },
  };
  s = newCoverage();
  mode = "off";
  static show(openPicker) {
    if (!game.user.isGM) return;
    const app = foundry.applications.instances.get(`${ID}-coverage`) ?? new CoverageWindow();
    app.openPicker = openPicker;
    return app.render({ force: true });
  }
  async #load() {
    try {
      const env = await coverageEnv();
      this.mode = env.mode;
      this.s.rows = await buildRows(worldSources(), env);
    } catch (e) {
      console.warn(`${ID} | effects coverage failed`, e);
      this.s.rows = [];
      this.s.error = String(e?.message ?? e);
    }
    if (this.rendered) return this.render(); // closed while reading: nothing to draw
  }
  async _renderHTML() {
    if (!this.s.rows && !this.loading) { this.loading = this.#load().finally(() => { this.loading = null; }); }
    return `<style>${AUTOMATION_STYLE}</style>${coverageHtml(this.s, this.mode)}`;
  }
  _replaceHTML(html, content) {
    // A filter or Show more redraws the list: keep the scroll position and the control that was in use.
    const top = content.scrollTop, key = focusSelector(content.ownerDocument?.activeElement && content.contains(content.ownerDocument.activeElement) ? content.ownerDocument.activeElement : null);
    content.innerHTML = html;
    content.scrollTop = top;
    if (key) content.querySelector(key)?.focus({ preventScroll: true });
  }
  _onRender() {
    const root = this.element;
    const go = (e) => {
      const el = e.target.closest?.("[data-cov], [data-cov-act], [data-cov-pick]");
      if (!el || (e.type === "click" && el.tagName === "INPUT") || (e.type === "change" && el.tagName !== "INPUT" && el.tagName !== "SELECT")) return;
      const r = coverageInput(this.s, el);
      if (r?.pick) return this.openPicker?.(r.pick);
      if (r === "reload") return this.render();
      if (r) return this.render();
    };
    root.onclick = go; root.onchange = go;
  }
}

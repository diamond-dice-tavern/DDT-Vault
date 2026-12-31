/**
 * The pack guide: one window that shows the `guide` of any imported pack (stages and steps, a box to tick each step,
 * and one button for a step's action). It knows nothing about a particular adventure; everything it shows and every
 * button it offers comes from the pack's bundle data, which is cleaned and checked before it is kept (guide-data.mjs).
 * Ticks are saved per world with the pack's record. Only the GM sees and uses it.
 */
import { ID, L, esc } from "./catalog.mjs";
import { cleanHtml, ACTION_TYPES, getRecord, saveRecord, toggled, progress } from "./guide-data.mjs";

/** The window's HTML for a record. Pure. busy: an action is running (buttons wait). */
export function guideHtml(record, { busy = false } = {}) {
  const guide = record?.guide;
  if (!guide && record?.guideBad) return `<div class="ddt-pg"><p class="hint" role="alert">${esc(L("Guide.Bad", { name: "" }))}</p></div>`;
  if (!guide) return `<div class="ddt-pg"><p class="hint">${esc(L("Guide.NoRecord", { name: "" }))}</p></div>`;
  const ticks = new Set(record.ticks ?? []), p = progress(guide, record.ticks), off = busy ? " disabled" : "";
  const modes = record.delivery?.modes ?? [];
  const left = p.required - p.requiredDone;
  const stages = guide.stages.map((st) => `<section class="ddt-pg-stage" aria-labelledby="ddt-pg-${esc(st.id)}"><h3 id="ddt-pg-${esc(st.id)}">${esc(st.title)}</h3>
    <ol class="ddt-pg-steps">${st.steps.map((s, i) => {
    const known = s.action && ACTION_TYPES.includes(s.action.type);
    return `<li class="ddt-pg-step${ticks.has(s.id) ? " done" : ""}" data-step="${esc(s.id)}">
      <input type="checkbox" data-action="tick" data-step="${esc(s.id)}" aria-label="${esc(L("Guide.MarkDone", { step: `${st.title} ${i + 1}` }))}"${ticks.has(s.id) ? " checked" : ""}${off}>
      <div class="ddt-pg-body">${s.required ? `<span class="ddt-pg-req">${esc(L("Guide.Required"))}</span>` : ""}${cleanHtml(s.html)}
        ${known ? `<button type="button" data-action="run" data-step="${esc(s.id)}"${off}>${esc(s.action.label)}</button>`
    : s.action ? `<p class="hint">${esc(L("Guide.NeedsNewer"))}</p>` : ""}</div></li>`;
  }).join("")}</ol></section>`).join("");
  return `<div class="ddt-pg">
    <header><h2>${esc(guide.title)}</h2>
      <p class="ddt-pg-prog" aria-live="polite">${esc(L("Guide.Progress", { done: p.done, total: p.total }))}${p.required ? ` \u00b7 ${esc(L(left ? "Guide.RequiredLeft" : "Guide.RequiredDone", { count: left }))}` : ""}${modes.length > 1 && record.mode ? ` \u00b7 ${esc(L("Delivery.Current", { mode: L(`Delivery.${record.mode}`) }))}` : ""}</p>
      <div class="ddt-pg-bar" role="progressbar" aria-valuemin="0" aria-valuemax="${p.total}" aria-valuenow="${p.done}" aria-label="${esc(L("Guide.Progress", { done: p.done, total: p.total }))}"><span style="width:${p.total ? Math.round((p.done / p.total) * 100) : 0}%"></span></div>
    </header>
    ${guide.intro ? `<div class="ddt-pg-intro">${cleanHtml(guide.intro)}</div>` : ""}${stages}</div>`;
}

/** What each action does, with the Foundry-facing helpers passed in so it can be tried without a world. */
export async function runAction(action, { slug, deps }) {
  const pack = await deps.findPack(slug), name = pack?.name ?? slug, notify = deps.notify;
  const flagged = (d, source) => d.flags?.[ID]?.pack === slug && d.flags?.[ID]?.source === source;
  switch (action.type) {
    case "openScene": {
      const scene = deps.game.scenes.find((s) => flagged(s, `scene:${action.target}`));
      if (!scene) return notify.warn(L("Guide.NoSceneOpen", { name }));
      return scene.view();
    }
    case "openJournal": {
      const entry = deps.game.journal.find((j) => flagged(j, `journal:${action.target}`));
      if (!entry) return notify.warn(L("Guide.NoJournal", { name }));
      return entry.sheet.render({ force: true });
    }
    case "placeTokens": {
      const n = await deps.placePackTokens(pack, action.target);
      return notify.info(L(n ? "Guide.Placed" : "Guide.PlacedNone", { count: n }));
    }
    case "applyArt": {
      const r = await deps.applyPackArt(pack, action.target);
      if (!r.dressed.length && !r.missing.length) return notify.warn(L("Guide.ArtNone"));
      notify.info(L("Guide.ArtDone", { dressed: r.dressed.length }));
      if (r.missing.length) notify.info(L("Guide.ArtMissing", { count: r.missing.length, names: r.missing.slice(0, 8).join(", ") + (r.missing.length > 8 ? ", ..." : "") }));
      return;
    }
    case "assignPlayers": {
      // Only the actors the GM's import recorded for this pack: a pregen flag an owner can set is never trusted alone.
      const recorded = deps.getRecord(slug)?.pregens ?? [];
      const ids = deps.game.actors.filter((a) => Array.isArray(recorded) && recorded.includes(a.id)).map((a) => a.id);
      if (!ids.length) return notify.warn(L("Guide.NoPregens"));
      return deps.openAssign({ actorIds: ids });
    }
    case "toggleDelivery": {
      const rec = deps.getRecord(slug), next = (rec?.mode ?? "download") === "stream" ? "download" : "stream";
      if (!rec?.delivery?.modes?.includes(next)) return notify.warn(L("Guide.NoMode", { name, mode: L(`Delivery.${next}`) }));
      const r = await deps.switchDelivery(pack, next);
      return notify.info(L("Guide.Switched", { name, mode: L(`Delivery.${r.mode}`), count: r.changed }));
    }
    default: return notify.warn(L("Guide.NeedsNewer"));
  }
}

const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};
export class PackGuideWindow extends Base {
  static DEFAULT_OPTIONS = {
    classes: ["ddt-vault", "ddt-pg-win"],
    window: { title: "DDTVAULT.Guide.Open", icon: "fa-solid fa-compass", resizable: true },
    position: { width: 640, height: 720 },
    actions: { tick: PackGuideWindow.#tick, run: PackGuideWindow.#run },
  };
  busy = false;
  constructor(slug, options = {}) { super({ ...options, id: `${ID}-guide-${slug}` }); this.slug = slug; }

  /** Open the guide of an imported pack (GM only). */
  static show(slug) {
    if (!game.user.isGM) return ui.notifications.warn(L("Guide.GmOnly"));
    const rec = getRecord(slug);
    if (!rec?.guide && rec?.guideBad) return ui.notifications.warn(L("Guide.Bad", { name: slug }));
    if (!rec?.guide) return ui.notifications.warn(L("Guide.NoRecord", { name: slug }));
    return (foundry.applications.instances.get(`${ID}-guide-${slug}`) ?? new PackGuideWindow(slug)).render({ force: true });
  }
  /** Whether a pack has a guide in this world (for the Adventures card). */
  static has(slug) { const r = getRecord(slug); return !!(r?.guide || r?.guideBad); }

  get title() { const r = getRecord(this.slug); return L("Guide.Title", { name: r?.name ?? r?.guide?.title?.replace(/:\s*setup\s*$/i, "") ?? this.slug }); }
  async _renderHTML() { return `<style>${GUIDE_STYLE}</style>${guideHtml(getRecord(this.slug), { busy: this.busy })}`; }
  _replaceHTML(html, content) { content.innerHTML = html; }

  static async #tick(_event, target) {
    if (!game.user.isGM) return;
    const guide = getRecord(this.slug)?.guide;
    if (!guide) return;
    // Ticks are toggled on the record as it is at write time, so another GM's tick saved meanwhile is kept.
    await saveRecord(this.slug, (cur) => ({ ticks: toggled(guide, cur.ticks ?? [], target.dataset.step, target.checked) }));
    return this.render();
  }

  static async #run(_event, target) {
    if (!game.user.isGM || this.busy) return;
    const step = (getRecord(this.slug)?.guide?.stages ?? []).flatMap((s) => s.steps).find((s) => s.id === target.dataset.step);
    if (!step?.action) return;
    this.busy = true; await this.render();
    try { await runAction(step.action, { slug: this.slug, deps: await liveDeps() }); }
    catch (e) { console.error(`${ID} | guide step failed`, e); ui.notifications.error(L("Guide.Failed", { reason: e?.message ?? String(e) })); }
    finally { this.busy = false; await this.render(); }
  }
}

/** The real helpers, loaded when a step runs (the importer is large and the guide window opens without it). */
async function liveDeps() {
  const [imp, patron, assign] = await Promise.all([import("./premium-import.mjs"), import("./patron.mjs"), import("./assign.mjs")]);
  return { game, notify: ui.notifications, getRecord, openAssign: assign.openAssign, placePackTokens: imp.placePackTokens, applyPackArt: imp.applyPackArt, switchDelivery: imp.switchDelivery,
    findPack: async (slug) => (await patron.loadFree()).packs.find((p) => p.slug === slug) ?? (await patron.loadPremium()).packs.find((p) => p.slug === slug) };
}

export const GUIDE_STYLE = `
.ddt-pg-win .window-content { padding:0; background:#17151a; overflow:auto; }
.ddt-pg { --brass:#c9a35a; --brass-hi:#e0bf7a; --brass-lo:#6b5636; --line:#3a3022; --line-hi:#5b4a2e; --ink:#e9dfc8; --dim:#a89a80;
  display:flex; flex-direction:column; gap:12px; padding:14px 16px; color:var(--ink); font-family:var(--font-body, Signika, sans-serif); font-size:14px; }
.ddt-pg h2, .ddt-pg h3 { font-family:var(--font-h1, "Modesto Condensed", serif); letter-spacing:.04em; font-weight:normal; border:0; margin:0; }
.ddt-pg h2 { font-size:22px; color:#f0e2c2; }
.ddt-pg h3 { font-size:17px; color:var(--brass); padding-bottom:4px; border-bottom:1px solid var(--line-hi); }
.ddt-pg p { margin:0 0 6px; }
.ddt-pg .hint, .ddt-pg-prog { color:var(--dim); font-size:12px; }
.ddt-pg-bar { height:8px; border:1px solid #4a3f30; border-radius:999px; background:#100e12; overflow:hidden; margin-top:6px; }
.ddt-pg-bar > span { display:block; height:100%; background:linear-gradient(90deg,#a8864a,#e0bf7a); }
.ddt-pg-intro { padding:8px 12px; border:1px solid var(--line); border-radius:4px; background:#1a171d; }
.ddt-pg a { color:#d9b46a; }
.ddt-pg-stage { display:flex; flex-direction:column; gap:8px; }
.ddt-pg-steps { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:8px; }
.ddt-pg-step { display:grid; grid-template-columns:22px 1fr; gap:10px; align-items:start; padding:8px 10px; border:1px solid var(--line); border-radius:4px; background:#1a171d; }
.ddt-pg-step.done { opacity:.7; border-color:#3f6b47; }
.ddt-pg-step input[type=checkbox] { accent-color:var(--brass); width:18px; height:18px; margin:2px 0 0; }
.ddt-pg-body { display:flex; flex-direction:column; gap:6px; align-items:flex-start; }
.ddt-pg-req { font-size:11px; padding:1px 8px; border:1px solid var(--brass); border-radius:999px; color:#f0d08c; background:#2a2318; }
.ddt-pg button { height:32px; padding:0 12px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); font-family:inherit; box-shadow:none; width:auto; }
.ddt-pg button:not(:disabled):hover { border-color:var(--brass-hi); background:#2b2530; }
.ddt-pg button:disabled { opacity:.45; }
`;

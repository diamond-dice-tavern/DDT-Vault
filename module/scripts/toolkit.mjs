/**
 * The Toolkit tab: one place for the GM's tools (Forge, Decks, pack import, Adventures library, Assign players, Wards, Automation check, compendium scan) and the GM starter guide.
 * Pure: it only builds HTML and says where each button goes; the Vault window does the opening, so every gate
 * (Patreon, GM-only) stays where it already is.
 */
import { ID, L, esc, thumbOf } from "./catalog.mjs";
import { freeFileUrl, unlocked } from "./patron.mjs";
import { knownIssuesCard } from "./report.mjs";
import { updateCheckHtml, UPDATE_STYLE } from "./update-check.mjs";
import { srdArtCard } from "./art-order.mjs";
import { firstStepsCard, STEPS_STYLE } from "./first-steps.mjs";
import { NEWS_STYLE } from "./news.mjs";
import { FX_STYLE } from "./fx.mjs";

const SITE = "https://tavern.woodlandwilds.com";
export const GUIDE_LINKS = [
  { url: `${SITE}/workshop/guides/hosting/`, label: "Toolkit.Guide.Hosting", icon: "fa-server" },
  { url: `${SITE}/workshop/guides/players/`, label: "Toolkit.Guide.Players", icon: "fa-users" },
  { url: `${SITE}/workshop/vault/guide/`, label: "Toolkit.Guide.Vault", icon: "fa-book-open" },
];
export const TIPS = ["Toolkit.Tip.One", "Toolkit.Tip.Two", "Toolkit.Tip.Three"];

/** gm: only the GM sees it; gate: its Patreon gate state is shown on the card. */
export const CARDS = [
  { id: "forge", action: "tk-forge", icon: "fa-hammer", title: "Toolkit.Forge.Title", text: "Toolkit.Forge.Text", button: "Toolkit.Forge.Button", gm: true },
  { id: "decks", action: "tk-decks", icon: "fa-clone", title: "Toolkit.Decks.Title", text: "Toolkit.Decks.Text", button: "Toolkit.Decks.Button", gm: true },
  { id: "items", action: "tk-items", icon: "fa-scroll", title: "Toolkit.Items.Title", text: "Toolkit.Items.Text", button: "Toolkit.Items.Button", gm: true },
  { id: "names", action: "tk-names", icon: "fa-signature", title: "Toolkit.Names.Title", text: "Toolkit.Names.Text", button: "Toolkit.Names.Button", gm: true },
  { id: "loot", action: "tk-loot", icon: "fa-sack-dollar", title: "Loot.Card.Title", text: "Loot.Card.Text", button: "Loot.Card.Button", gm: true },
  { id: "assign", action: "tk-assign", icon: "fa-user-group", title: "Toolkit.Assign.Title", text: "Toolkit.Assign.Text", button: "Toolkit.Assign.Button", gm: true },
  { id: "wards", action: "tk-wards", icon: "fa-book-sparkles", title: "Toolkit.Wards.Title", text: "Toolkit.Wards.Text", button: "Toolkit.Wards.Button" },
  { id: "automation", action: "tk-automation", icon: "fa-gears", title: "Toolkit.Automation.Title", text: "Toolkit.Automation.Text", button: "Toolkit.Automation.Button", gm: true },
  { id: "report", action: "tk-report", icon: "fa-bug", title: "Toolkit.Report.Title", text: "Toolkit.Report.Text", button: "Toolkit.Report.Button", gm: true },
];

/** Where a card's button goes: a Vault tab (with the Scan source), the Ward window, or the Automation check. Null for anything else. */
export function target(action) {
  switch (action) {
    case "tk-forge": return { tab: "forge" };
    case "tk-decks": return { tab: "decks" };
    case "tk-import": return { tab: "adventures" };
    case "tk-items": return { tab: "itemtables" };
    case "tk-names": return { tab: "names" };
    case "tk-loot": return { tab: "loot" };
    case "tk-scan": return { tab: "scan", source: "packs" };
    case "tk-wards": return { wards: true };
    case "tk-automation": return { automation: true };
    case "tk-assign": return { assign: true };
    case "tk-report": return { report: true };
    case "tk-coverage": return { coverage: true };
    case "tk-art-first": return { artFirst: true };
    case "tk-art-undo": return { artUndo: true };
    case "tk-art-config": return { artConfig: true };
    case "tk-fx-get": return { fx: true };
    case "tk-fx-all": return { fxAll: true };
    case "tk-fx-missing": return { fxMissing: true };
    case "tk-fx-copy": return { fxCopy: true };
    case "tk-adv-import": return { adventure: true };
    case "tk-adv-guide": return { guide: true };
    case "tk-adv-reset": return { reset: true };
    case "tk-adv-clear": return { advClear: true };
    default: return null;
  }
}

/** The pack-import gate, by the patron status (see patron.mjs status()). The real check stays in the Patron tab. */
export function importGate(st) {
  if (!st?.linked) return "NotLinked";
  if (st.level < 0) return "NotMember";
  if (st.level < 1) return "FreeMember";
  if (st.expired) return "Expired";
  return "Ready";
}

/** The actor whose Book of Wards to open: a selected token first, then the player's own character. */
export function wardActor(controlled, character) {
  const has = (a) => a?.items?.some?.((i) => i.system?.identifier === "book-of-wards");
  return controlled.map((t) => t.actor).find(has) ?? (has(character) ? character : null);
}

/**
 * The starter adventure card's state from the free index: no pack yet is "soon"; a pack never imported is "import";
 * one whose installed revision (kept on its root folders) differs is "update"; the same revision is "again".
 * busy: the progress text while it imports.
 */
export function packState(pack, folders = [], busy = "") {
  if (!pack) return { mode: "soon", label: "Toolkit.Adventures.Soon2", disabled: true };
  if (busy) return { mode: "busy", label: null, text: busy, disabled: true };
  const mine = folders.filter((f) => f.flags?.[ID]?.pack === pack.slug);
  if (!mine.length) return { mode: "import", label: "Toolkit.Adventures.Import" };
  // Only the root folders carry the revision; subfolders (folder key set) are skipped. No root left: offer the update.
  const roots = mine.filter((f) => !f.flags?.[ID]?.folder);
  return !roots.length || roots.some((f) => f.flags?.[ID]?.rev !== pack.rev) ? { mode: "update", label: "Toolkit.Adventures.Update" } : { mode: "again", label: "Toolkit.Adventures.Again" };
}

const CATEGORIES = ["starter", "official", "premium"];
export const ADV_CHIPS = ["all", "starter", "official", "premium", "imported"];
export const ADV_SORTS = ["recommended", "name", "newest", "size"];
/** A saved or typed view, made safe: text a string, chip and sort from the known lists. */
export function cleanView(v) {
  return { text: typeof v?.text === "string" ? v.text.slice(0, 80) : "", chip: ADV_CHIPS.includes(v?.chip) ? v.chip : "all", sort: ADV_SORTS.includes(v?.sort) ? v.sort : "recommended" };
}
const isPremium = (p) => p.category === "premium" || p.tier > 0;
/** The packs to show: filtered by the search words (title, description, category), then the chip, then sorted. Works on the loaded list only; never mutates it. */
export function advView(packs = [], folders = [], view = {}) {
  const v = cleanView(view), q = v.text.trim().toLowerCase();
  const imported = (p) => folders.some((f) => f.flags?.[ID]?.pack === p.slug);
  const chip = { all: () => true, starter: (p) => p.category === "starter", official: (p) => p.category === "official", premium: isPremium, imported };
  const hay = (p) => [p.name, p.description, p.category].filter((x) => typeof x === "string").join(" ").toLowerCase();
  const day = (p) => Date.parse(p.released) || 0;
  const by = { recommended: () => 0, name: (a, b) => a.name.localeCompare(b.name), newest: (a, b) => day(b) - day(a), size: (a, b) => (b.sizeMB ?? 0) - (a.sizeMB ?? 0) };
  return sortPacks(packs).filter((p) => (!q || hay(p).includes(q)) && chip[v.chip](p)).sort(by[v.sort]);
}

/** The search box, filter chips, sort select and count above the list. */
function advToolbar(view, shown, total) {
  return `<div class="ddt-vault-tk-bar">
      <input type="search" data-adv="text" value="${esc(view.text)}" placeholder="${esc(L("Toolkit.Adventures.SearchPlaceholder"))}" aria-label="${esc(L("Toolkit.Adventures.Search"))}" autocomplete="off">
      <div class="ddt-vault-seg ddt-vault-tk-chips" role="group" aria-label="${esc(L("Toolkit.Adventures.FilterLabel"))}">${ADV_CHIPS.map((c) => `<button type="button" data-adv-chip="${c}" aria-pressed="${view.chip === c}">${esc(L(`Toolkit.Adventures.Filter.${c}`))}</button>`).join("")}</div>
      <select data-adv="sort" aria-label="${esc(L("Toolkit.Adventures.SortLabel"))}">${ADV_SORTS.map((s) => `<option value="${s}"${view.sort === s ? " selected" : ""}>${esc(L(`Toolkit.Adventures.Sort.${s}`))}</option>`).join("")}</select>
      <span class="ddt-vault-tk-count" role="status" aria-live="polite">${esc(L("Toolkit.Adventures.Count", { shown, total }))}</span>
    </div>`;
}
/** Free index packs in display order: the optional "order" first, then by name. Never mutates the index. */
export function sortPacks(packs = []) {
  return [...packs].sort((a, b) => (a.order ?? 1e9) - (b.order ?? 1e9) || a.name.localeCompare(b.name));
}

/** Packs are download only: the art is always copied into the world's data folder, so the card offers no choice. */
export function deliveryChoice() { return { modes: ["download"], mode: "download" }; }

/**
 * The pregenerated heroes one imported pack made (a row's Assign players offers only these). recorded: the actor ids the
 * GM's import wrote in the pack's GM-only record; a pregen flag on an actor is never trusted on its own (an owner can set it).
 */
export const packPregenIds = (actors, _slug, recorded) => (Array.isArray(recorded) ? actors.filter((a) => recorded.includes(a.id)).map((a) => a.id) : []);

/** The "Adventures" library: one row per pack of the free index. Optional fields: category, description, sizeMB, order, pregens, delivery. records: the world's pack records (guide, mode); delivery: pending choices by slug. */
export function adventuresSection({ packs = [], folders = [], busy = "", busySlug = null, lmop = false, records = {}, view, kind = "adventures", patron = {}, tiers = [] } = {}) {
  const v = cleanView(view), shown = advView(packs, folders, v);
  const tierName = (lv) => tiers.find((t) => t.level === lv)?.title ?? L("Patron.Level", { level: lv });
  const rows = shown.map((p) => {
    const st = packState(p, folders, busySlug === p.slug ? busy : busy && !busySlug ? busy : "");
    const done = st.mode === "again" || st.mode === "update";
    const prem = p.tier > 0, locked = prem && !unlocked(p, patron);
    const thumb = p.files?.thumb ? `<img src="${esc(prem ? thumbOf({ ...p, premium: true }) : freeFileUrl(p.files.thumb))}" alt="" loading="lazy" width="96" height="96">` : "";
    const cat = CATEGORIES.includes(p.category) ? L(`Toolkit.Adventures.Cat.${p.category}`) : (p.category ?? "");
    const state = done ? (st.mode === "update" ? L("Toolkit.Adventures.StateUpdate") : L("Toolkit.Adventures.StateIn", { rev: p.rev })) : L("Toolkit.Adventures.StateNot");
    const size = Number.isFinite(p.sizeMB) ? L("Toolkit.Adventures.Size", { mb: p.sizeMB }) : "";
    const label = st.text ?? L(st.label);
    const rec = done ? records[p.slug] : null;
    return `<li class="ddt-vault-tk-adv" data-state="${st.mode}">
      <span class="ddt-vault-tk-adv-art">${thumb}</span>
      <div class="ddt-vault-tk-adv-body">
        <h4 id="ddt-tk-adv-${esc(p.slug)}">${esc(p.name)}</h4>
        <p class="ddt-vault-tk-gate">${[cat, size, state, locked ? L("Toolkit.Adventures.NeedsTier", { tier: tierName(p.tier) }) : ""].filter(Boolean).map(esc).join(" \u00b7 ")}</p>
        ${p.description ? `<p class="ddt-vault-tk-desc">${esc(p.description)}</p>` : ""}
        ${typeof p.notice === "string" && p.notice ? `<p class="ddt-vault-tk-notice">${esc(p.notice)}</p>` : ""}
      </div>
      <div class="ddt-vault-tk-adv-act">
        ${locked && !patron.linked ? `<button type="button" data-action="patron-link" aria-label="${esc(L("Toolkit.Adventures.LinkAria", { name: p.name }))}"><i class="fa-brands fa-patreon" inert></i> ${esc(L("Patron.Link"))}</button>`
    : locked ? `<button type="button" disabled>${esc(L("Toolkit.Adventures.NeedsTier", { tier: tierName(p.tier) }))}</button>`
      : `<button type="button" data-action="tk-adv-import" data-pack="${esc(p.slug)}"${prem ? ' data-premium="1"' : ""} aria-label="${esc(L("Toolkit.Adventures.ImportAria", { action: label, name: p.name }))}"${st.disabled ? " disabled" : ""}>${esc(label)}</button>`}
        ${done && !locked ? `<button type="button" class="ddt-vault-tk-reset" data-action="tk-adv-reset" data-pack="${esc(p.slug)}" aria-label="${esc(L("Toolkit.Adventures.ResetAria", { name: p.name }))}"><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Toolkit.Adventures.Reset"))}</button>` : ""}
        ${done && rec?.guide ? `<button type="button" data-action="tk-adv-guide" data-pack="${esc(p.slug)}" aria-label="${esc(L("Toolkit.Adventures.GuideAria", { name: p.name }))}"><i class="fa-solid fa-compass" inert></i> ${esc(L("Toolkit.Adventures.OpenGuide"))}</button>` : ""}
        ${done && p.pregens ? `<button type="button" data-action="tk-assign" data-pack="${esc(p.slug)}" aria-label="${esc(L("Toolkit.Adventures.AssignAria", { name: p.name }))}">${esc(L("Toolkit.Assign.Button"))}</button>` : ""}
      </div>
    </li>`;
  }).join("");
  return `<article class="ddt-vault-tk-card ddt-vault-tk-adventures" aria-labelledby="ddt-tk-adventures">
    <h3 id="ddt-tk-adventures"><i class="fa-solid ${kind === "maps" ? "fa-map" : "fa-map-location-dot"}" inert></i> ${esc(L(kind === "maps" ? "Toolkit.Maps.Title" : "Toolkit.Adventures.Title"))}</h3>
    <p>${esc(L(kind === "maps" ? "Toolkit.Maps.Text" : "Toolkit.Adventures.Text"))}</p>
    ${lmop ? `<p class="ddt-vault-tk-gate" data-lmop><i class="fa-solid fa-circle-info" inert></i> ${esc(L("Toolkit.Adventures.LmopNote"))}</p>` : ""}
    ${packs.length ? advToolbar(v, shown.length, packs.length) : ""}
    ${rows ? `<ul class="ddt-vault-tk-advs">${rows}</ul>` : packs.length ? `<p class="ddt-vault-tk-empty" data-empty>${esc(L("Toolkit.Adventures.NoMatch"))} <button type="button" data-action="tk-adv-clear">${esc(L("Toolkit.Adventures.Clear"))}</button></p>` : `<p class="ddt-vault-tk-gate">${esc(L(kind === "maps" ? "Toolkit.Maps.Soon" : "Toolkit.Adventures.Soon"))}</p>`}
  </article>`;
}

/** A map-only pack (its index entry says kind or category "map"). */
export const isMapPack = (p) => p?.kind === "map" || p?.category === "map";
/** The packs of one list tab: the free index and the premium catalog together (premium rows keep their tier; a locked one offers to link Patreon). */
export function packsFor(kind, free = [], premium = []) {
  const all = [...free, ...premium.map((p) => ({ ...p, category: p.category ?? "premium" }))];
  return all.filter((p) => (kind === "maps") === isMapPack(p));
}

/** firstSteps: the checklist state (GM only; left out when not given). newsHtml: the What's new strip (GM only). updates: the Update check result (GM only; left out when not given). known: Known issues matching this world. srdArt: the SRD monster art card state ({ status, canUndo }; GM only, left out when not given). fx: the spell effects card state ({ families, have, sequencer }; GM only, left out when not given). */
export function toolkitTab({ gm, patron, known = [], updates, srdArt, firstSteps, newsHtml = "" }) {
  const cards = CARDS.filter((c) => gm || !c.gm).map((c) => {
    const gate = c.gate ? importGate(patron) : null;
    const label = L(c.button);
    return `<article class="ddt-vault-tk-card" aria-labelledby="ddt-tk-${c.id}">
      <h3 id="ddt-tk-${c.id}"><i class="fa-solid ${c.icon}" inert></i> ${esc(L(c.title))}</h3>
      <p>${esc(L(c.text))}</p>
      ${gate ? `<p class="ddt-vault-tk-gate" data-gate="${gate}"><i class="fa-solid ${gate === "Ready" ? "fa-circle-check" : "fa-lock"}" inert></i> ${esc(L(`Toolkit.Gate.${gate}`))}</p>` : ""}
      <button type="button" data-action="${c.action}" aria-describedby="ddt-tk-${c.id}">${esc(label)}</button>
    </article>`;
  }).join("");
  return `<section class="ddt-vault-tk">
    ${gm ? newsHtml : ""}
    <p>${esc(L("Toolkit.Intro"))}</p>
    <div class="ddt-vault-tk-cards">${gm && firstSteps ? firstStepsCard(firstSteps) : ""}${gm ? knownIssuesCard(known) : ""}${gm && updates ? updateCheckHtml(updates) : ""}${gm && srdArt ? srdArtCard(srdArt) : ""}${cards}</div>
    <aside class="ddt-vault-tk-guide" aria-labelledby="ddt-tk-guide">
      <h3 id="ddt-tk-guide"><i class="fa-solid fa-compass" inert></i> ${esc(L("Toolkit.Guide.Title"))}</h3>
      <p>${esc(L("Toolkit.Guide.Intro"))}</p>
      <ul class="ddt-vault-tk-links">${GUIDE_LINKS.map((g) => `<li><a href="${esc(g.url)}" target="_blank" rel="noopener"><i class="fa-solid ${g.icon}" inert></i> ${esc(L(g.label))}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a></li>`).join("")}</ul>
      <ul class="ddt-vault-tk-tips">${TIPS.map((t) => `<li>${esc(L(t))}</li>`).join("")}</ul>
    </aside>
  </section>`;
}

export const TOOLKIT_STYLE = `${FX_STYLE}${UPDATE_STYLE}${STEPS_STYLE}${NEWS_STYLE}
.ddt-vault-tk { display:flex; flex-direction:column; gap:14px; padding:14px; overflow:auto; min-height:0; }
.ddt-vault-tk-cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:12px; }
.ddt-vault-tk-card, .ddt-vault-tk-guide { border:1px solid var(--line); border-radius:4px; padding:10px 14px 14px; background:#1a171d; }
.ddt-vault-tk-card { display:flex; flex-direction:column; gap:8px; }
.ddt-vault-tk h3 { margin:0; border:0; font-size:18px; color:#f0e2c2; }
.ddt-vault-tk h3 i { color:var(--brass); }
.ddt-vault-tk-card p, .ddt-vault-tk-guide p { margin:0; }
.ddt-vault-tk-card button { margin-top:auto; }
.ddt-vault-tk-row { display:flex; flex-wrap:wrap; gap:6px; margin-top:auto; }
.ddt-vault-tk-row button { margin-top:0; flex:1 1 auto; }
.ddt-vault-tk-gate { font-size:12px; color:#b3a78f; }
.ddt-vault-tk-gate[data-gate="Ready"] i { color:#8fbf8f; }
.ddt-vault-tk-links { list-style:none; display:flex; flex-wrap:wrap; gap:6px 18px; margin:8px 0; padding:0; }
.ddt-vault-tk-links a { color:#d9b46a; }
.ddt-vault-tk-tips { margin:6px 0 0; padding-left:18px; font-size:13px; color:#b3a78f; }
.ddt-vault-tk-adventures { grid-column:1 / -1; }
.ddt-vault-tk-advs { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:10px; }
.ddt-vault-tk-bar { display:flex; flex-wrap:wrap; align-items:center; gap:8px 10px; margin:2px 0 4px; }
.ddt-vault-root .ddt-vault-tk-bar input[type="search"] { flex:1 1 200px; min-width:0; height:30px; padding:0 8px; }
.ddt-vault-tk-chips { grid-template-columns:repeat(5, auto); }
.ddt-vault-tk-chips button { padding:0 12px; }
.ddt-vault-root .ddt-vault-tk-bar select { height:30px; width:auto; flex:none; }
.ddt-vault-root .ddt-vault-tk-bar .ddt-vault-tk-chips { flex:none; width:auto; }
.ddt-vault-tk-count { font-size:12px; color:#b3a78f; margin-left:auto; }
.ddt-vault-tk-empty { padding:14px 0; color:#b3a78f; }
.ddt-vault-tk-empty button { margin-left:8px; height:26px !important; font-size:12px; }
.ddt-vault-tk-desc { font-size:13px; color:#d6cbb2; }
.ddt-vault-tk-notice { margin-top:3px !important; font-size:11px; line-height:1.3; color:#8f8676; }
.ddt-vault-tk-adv { display:grid; grid-template-columns:96px 1fr auto; gap:10px 12px; align-items:center; border-top:1px solid var(--line); padding-top:8px; }
.ddt-vault-tk-adv-art img { display:block; width:96px; height:96px; object-fit:cover; border:1px solid var(--line); border-radius:3px; }
.ddt-vault-tk-adv h4 { margin:0 0 2px; font-size:16px; color:#f0e2c2; }
.ddt-vault-tk-adv-act { display:flex; flex-direction:column; gap:6px; }
.ddt-vault-tk-delivery { display:flex; align-items:center; gap:8px; margin-top:6px; font-size:13px; color:#c8bca4; }
.ddt-vault-tk-delivery select { background:var(--well); border:1px solid #4a3f30; border-radius:4px; color:var(--ink); }
.ddt-vault-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
`;

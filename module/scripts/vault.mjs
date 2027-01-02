/**
 * The Vault window. Browse: filter our token art by book, adventure, type and size; preview a token; copy its link,
 * download it into your data folder, or put it on actors of your choosing (search your Actors tab). Your modules: what
 * the Vault can use in this world. Scan: find every world actor that matches our catalog and put our art on them in one go.
 */
import { ID, L, esc, fold, loadCatalog, filterCreatures, facets, namesOf, nameIndex, matchCreature, downloaded, forgetDownloads, isDownloaded, linkOf, download, applyArt, restoreArt, importSrd, resetCatalog, retryLive, thumbOf, outdated, catalogStatus, onCatalogPhase, checkCatalogNow } from "./catalog.mjs";
import { registerLootPile } from "./loot-pile.mjs";
import { moduleStatus } from "./modules.mjs";
import { searchBoxHtml, sugKey } from "./search-box.mjs";
import { guideLinkHtml, startLinkHtml, GUIDE_LINK_STYLE } from "./guide-links.mjs";
import { navHtml, NAV_STYLE, cleanNav, remember, allowed } from "./nav.mjs";
import { compIndex, INDEX_STYLE, openInfo, refreshSyncBars, typingIn } from "./compendium-index.mjs";
import { LOOT_STYLE, lootTab, lootInput, lootClick, newLoot, generateLoot, ourTables, chosenTables } from "./loot.mjs";
import { ENC_STYLE, resetParty, encInput, encClick, live, bossLootRequest } from "./encounter-gen.mjs";
import { resolveNow, placePartyFlow, undoPlace, canUndoPlace } from "./party.mjs";
import { readWorld } from "./decks-sources.mjs";
import { NPCGEN_STYLE } from "./npc-gen.mjs";
import { CUSTOM_STYLE } from "./decks-custom.mjs";
import { MINE_STYLE, suggestCreatures } from "./decks-mine.mjs";
import { NAMES_STYLE, namesTab, namesInput, namesClick, newNames } from "./names.mjs";
import { EDITOR_STYLE, editorHtml, myMacrosHtml, problemsHtml, splitMacros, newEditor, editorFor, checkScript, completions, applyCompletion, compHtml, gutterHtml, worldSnapshot, saveMine, deleteMine, testScript } from "./macro-editor.mjs";
import { MACROS_STYLE, MACROS, macrosTab, macrosClick, macrosInput, newMacros, encounterHtml } from "./macros.mjs";
import { ITEMS_STYLE, itemTablesTab, itemInput, newItemTables, loadItemIndex, savedTables, saveDraft, deleteSaved, itemForUuid, addRow, removeRow, draftFromStarter, draftFromTable, duplicateDraft, newDraft, drawRow, suggestItems } from "./item-tables.mjs";
import { newForge, prepareForge, forgeTab, forgeInput, forgeClick, FORGE_STYLE } from "./forge.mjs";
import { importCreation, importPack } from "./premium-import.mjs";
import { PackGuideWindow } from "./guide.mjs";
import { getRecords, getRecord } from "./guide-data.mjs";
import { openAssign } from "./assign.mjs";
import { registerWards, WardWindow, isPackScene } from "./wards.mjs";
import { registerLights } from "./lights.mjs";
import { registerAutoFx } from "./auto-fx.mjs";
import { registerFx, registerFxSettings, fxView, fxCard, getFamily, getAllFx, autoFx, copyText, bindPreviews, loadFx } from "./fx.mjs";
import { registerWelcome, registerClaimSetting } from "./welcome.mjs";
import { fxbTab, fxbContext, fxbMedia, bindTilePreviews, releaseMedia, fxbInput, carryTyping, fxbKey, fxbClick, fxbPick, newFxb, FXB_STYLE } from "./fx-browser.mjs";
import { decksTab, decksInput, decksClick, addFromUuid, newDecks, drawEncounter, SETTING_IDS, DECKS_STYLE } from "./decks.mjs";
import { AutomationWindow, BACKUP_KEY } from "./automation.mjs";
import { CoverageWindow } from "./coverage.mjs";
import { ReportWindow, installCapture, loadKnownIssues, knownIssuesFor } from "./report.mjs";
import { assess, collect, loadTested, maybeNotice } from "./update-check.mjs";
import { registerArtOrderSetting, currentStatus as artStatusNow, canUndo as artCanUndo, useOursFirst, undoArtOrder, openArtConfig } from "./art-order.mjs";
import { registerCalm } from "./calm.mjs";
import { registerIcons } from "./icons.mjs";
import { registerNews, startNews, currentNews, markNewsSeen } from "./news.mjs";
import { STEPS, stepsState, tick as tickStep, dismiss as dismissSteps } from "./first-steps.mjs";
import { registerFirstSteps } from "./first-steps.mjs";
import { registerChannelSetting } from "./channel.mjs";
import { toolkitTab, adventuresSection, packsFor, TOOLKIT_STYLE, target as toolkitTarget, wardActor, packPregenIds, cleanView } from "./toolkit.mjs";
import { listActorPacks, compScanHtml, compScanAction, sourceSwitch } from "./compendium-scan.mjs";
import { status as patronStatus, unlocked, link as patronLink, check as patronCheck, unlink as patronUnlink, autoCheck, loadPremium, resetPremium, loadFree } from "./patron.mjs";

const SIZE_KEYS = { tiny: "Tiny", sm: "Small", med: "Medium", lg: "Large", huge: "Huge", grg: "Gargantuan" };
const cr = (v) => (v == null ? "" : v === 0.125 ? "1/8" : v === 0.25 ? "1/4" : v === 0.5 ? "1/2" : String(v));
const sizeLabel = (s) => (SIZE_KEYS[s] ? L(`Size.${SIZE_KEYS[s]}`) : s ?? "");
const REDUCED = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const FOCUS_KEYS = ["data-adv", "data-adv-chip", "data-focus", "data-filter", "data-pick", "data-tab", "data-action", "data-apply", "data-restore", "data-scan-tick", "data-forge", "data-forge-act", "data-forge-pick", "data-deck", "data-deck-act", "data-deck-kind", "data-enc", "data-enc-act", "data-enc-hero", "data-loot", "data-loot-act", "data-loot-table", "data-source", "data-comp-pack", "data-delivery", "data-fxb", "data-fxb-focus"];
const thumb = (c) => thumbOf(c);

/**
 * Search suggestions for the typed text: creatures (names first, then other names they go by), then books, then
 * adventures, each with how many tokens it holds. [{ kind: "Creatures"|"Books"|"Adventures", items: [{ kind, label, slug?, count? }] }]
 */
export function suggestions(list, f, text, max = { creature: 6, book: 3, adventure: 3 }) {
  const q = fold(text);
  if (!q) return [];
  const starts = (v) => fold(v).startsWith(q), has = (v) => fold(v).includes(q);
  const rank = (a, b, name) => (starts(name(b)) - starts(name(a))) || name(a).localeCompare(name(b));
  const creatures = list.filter((c) => [...namesOf(c)].some((n) => n.includes(q))).sort((a, b) => rank(a, b, (c) => c.name))
    .slice(0, max.creature).map((c) => ({ kind: "creature", label: c.name, slug: c.slug }));
  const tagged = (key, kind) => f[key].filter(has).sort((a, b) => rank(a, b, (v) => v)).slice(0, max[kind])
    .map((v) => ({ kind, label: v, count: list.filter((c) => c[key]?.includes(v)).length }));
  return [["Creatures", creatures], ["Books", tagged("books", "book")], ["Adventures", tagged("adventures", "adventure")]]
    .filter(([, items]) => items.length).map(([kind, items]) => ({ kind, items }));
}

/** World actors wearing an older version of our art, each with its catalog entry. */
export function staleActors(list, actors) {
  const bySlug = new Map(list.map((c) => [c.slug, c]));
  return actors.map((actor) => ({ actor, c: bySlug.get(actor.flags?.[ID]?.art) })).filter(({ actor, c }) => c && outdated(c, actor));
}

/** World actors to offer for a token: matches by name first, then the search's hits; at most 30. */
export function actorChoices(creature, actors, search) {
  const names = namesOf(creature), q = fold(search);
  const match = actors.filter((a) => names.has(fold(a.name)) || a.flags?.[ID]?.art === creature.slug);
  const hits = q ? actors.filter((a) => fold(a.name).includes(q) && !match.includes(a)) : [];
  return [...match.map((a) => ({ actor: a, match: true })), ...hits.map((a) => ({ actor: a, match: false }))].slice(0, 30);
}

/**
 * Scan the world's actors against the catalog. One row per matching actor, sorted by creature then actor name:
 * { actor, c, status: "new" | "newer" | "ours", placed } where placed counts the tokens on the given scenes.
 */
export function scanActors(list, actors, scenes = []) {
  const index = nameIndex(list);
  const rows = [];
  for (const actor of actors) {
    const c = matchCreature(list, actor.name, index);
    if (!c) continue;
    const mine = actor.flags?.[ID]?.art === c.slug;
    // Art from our Lost Mine of Phandelver pack is the same painting: count it as ours, so a scan does not offer it again.
    const fromPack = [actor.img, actor.prototypeToken?.texture?.src].some((p) => typeof p === "string" && p.startsWith("modules/ddt-lmop/"));
    const status = mine && outdated(c, actor) ? "newer" : mine ? "ours" : fromPack ? "pack" : "new";
    const placed = scenes.reduce((n, sc) => n + sc.tokens.filter((t) => t.actorId === actor.id).length, 0);
    rows.push({ actor, c, status, placed });
  }
  return rows.sort((a, b) => a.c.name.localeCompare(b.c.name) || a.actor.name.localeCompare(b.actor.name));
}

/** Rows that start ticked: every one that is not already wearing our current art (from the Vault or our Lost Mine pack). */
export const defaultTicks = (rows) => new Set(rows.filter((r) => r.status !== "ours" && r.status !== "pack").map((r) => r.actor.id));

/**
 * Put our art on each row, one after the other; a failure is kept and the rest go on. `deps` lets tests stand in for
 * Foundry. Returns { actors, placed, failed: [{ actor, error }] }.
 */
export async function applyRows(rows, scenes, { onProgress, ...deps } = {}) {
  const dl = deps.download ?? download, have = deps.downloaded ?? downloaded, put = deps.applyArt ?? applyArt, got = deps.isDownloaded ?? isDownloaded;
  const out = { actors: 0, placed: 0, failed: [] };
  let i = 0;
  for (const { actor, c } of rows) {
    onProgress?.(++i, rows.length);
    try {
      if (!got(c, await have())) await dl(c);
      out.placed += await put(c, actor, scenes, await have());
      out.actors++;
    } catch (error) { out.failed.push({ actor, error }); }
  }
  return out;
}

/** Where this client was last (tab, and the last Advanced entry), a client setting that never leaves this browser. */
const readNav = () => cleanNav(game.settings.get(ID, "navLast"), game.user?.isGM);
const saveNav = (tab) => { try { Promise.resolve(game.settings.set(ID, "navLast", remember(readNav(), tab, game.user?.isGM))).catch(() => {}); } catch { /* remembering the place never stops the window opening */ } };

/** The Adventures search, chip and sort, kept per client (a client setting; never leaves this browser). */
const readAdvView = () => cleanView(game.settings.get(ID, "advView"));
const saveAdvView = (v) => game.settings.set(ID, "advView", cleanView(v));

export class VaultApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${ID}-vault`,
    classes: ["ddt-vault"],
    window: { title: "DDTVAULT.Title", icon: "fa-solid fa-vault", resizable: true },
    position: { width: 1120, height: 760 },
  };

  state = { tab: "browse", text: "", book: "", adventure: "", type: "", size: "", inWorld: false, slug: null, actorText: "", busy: false, scan: null, ticked: new Set(), progress: "", sugOpen: false, sugIndex: 0, premKind: "all", forge: newForge(), decks: newDecks(), fxb: newFxb(), macros: { ...newMacros(), editor: null, snap: null }, names: newNames(), loot: newLoot(), lootResult: null, items: newItemTables(), advOpen: false, itemIndex: null };
  /** The search suggestions on screen, in order (picked by index). */
  #sugg = [];

  async _renderHTML() {
    const packsTab = this.state.tab === "adventures" || this.state.tab === "maps";
    const [list, have, prem] = await Promise.all([loadCatalog(), downloaded(), this.state.tab === "patron" || packsTab ? loadPremium() : null]);
    const free = packsTab ? await loadFree() : null;
    const known = this.state.tab === "toolkit" && game.user.isGM ? knownIssuesFor(await loadKnownIssues(), new Map([...game.modules.entries()].filter(([, m]) => m.active).map(([id, m]) => [id, m.version]))) : [];
    const tested = this.state.tab === "toolkit" && game.user.isGM ? await loadTested() : null;
    const updates = tested ? assess(collect(game, tested), tested) : null;
    const srdArt = this.state.tab === "toolkit" && game.user.isGM ? { status: artStatusNow(), canUndo: artCanUndo() } : null;
    const fx = this.state.tab === "fx" && game.user.isGM ? await fxView(patronStatus()) : null;
    const fxbx = this.state.tab === "fx" && game.user.isGM ? await fxbContext(this.state.fxb, patronStatus()) : null;
    const items = this.state.tab === "itemtables" && game.user.isGM ? await this.#items() : null;
    const root = document.createElement("div");
    // ddt-vault-main: only this window's root is held to the window's height; Report, Automation and Wards share ddt-vault-root and must scroll.
    root.className = "ddt-vault-root ddt-vault-main";
    const ix = compIndex.status();
    const partyNow = this.state.tab === "decks" && game.user.isGM ? resolveNow(this.state.decks.gen) : null;
    if (this.state.tab === "decks" && game.user.isGM) this.state.decks.rows = await compIndex.rowsFor({ kind: "Actor", mine: (this.state.decks.kind === "random" ? this.state.decks.gen.mine : this.state.decks.mine) && ix.enabled });
    const forge = this.state.tab === "forge" ? forgeTab(this.state.forge, await prepareForge(this.state.forge, list), this.state.busy) : "";
    root.innerHTML = `<style>${STYLE}${NAV_STYLE}${GUIDE_LINK_STYLE}${MACROS_STYLE}${EDITOR_STYLE}${INDEX_STYLE}${MINE_STYLE}${CUSTOM_STYLE}${NPCGEN_STYLE}${ENC_STYLE}${LOOT_STYLE}${ITEMS_STYLE}${NAMES_STYLE}${FORGE_STYLE}${DECKS_STYLE}${FXB_STYLE}${TOOLKIT_STYLE}</style>
      <header class="ddt-vault-head">${this.#headButtons()}${catalogLine(this.state.busy)}</header>
      ${navHtml({ tab: this.state.tab, gm: game.user.isGM, open: this.state.advOpen, last: readNav().adv })}
      <div class="ddt-vault-body">${this.state.tab === "forge" ? forge : this.state.tab === "itemtables" && items ? itemTablesTab(this.state.items, items) : this.state.tab === "names" && game.user.isGM ? namesTab(this.state.names, { busy: this.state.busy }) : this.state.tab === "loot" && game.user.isGM ? lootTab(this.state.loot, await this.#lootCtx(ix)) : this.state.tab === "macros" ? this.#macrosBody() : packsTab && game.user.isGM ? adventuresSection({ packs: packsFor(this.state.tab, free?.packs, prem?.packs), tiers: prem?.tiers ?? [], patron: patronStatus(), kind: this.state.tab, folders: game.folders.contents, busy: this.state.progress, busySlug: this.state.packBusy, lmop: !!game.modules.get("ddt-lmop")?.active, records: getRecords(), view: readAdvView() }) : this.state.tab === "fx" && fxbx ? `<div class="ddt-vault-fxwrap"><p class="ddt-vault-fxbar"><button type="button" data-action="tk-coverage"><i class="fa-solid fa-table-list" inert></i> ${esc(L("Toolkit.Coverage.Button"))}</button></p>${fxbTab(this.state.fxb, fxbx)}${fx ? `<details class="ddt-vault-fxdl"><summary>${esc(L("Toolkit.Fx.Title"))}</summary><div class="ddt-vault-tk-cards">${fxCard({ ...fx, patron: patronStatus() })}</div></details>` : ""}</div>` : this.state.tab === "decks" && game.user.isGM ? decksTab(this.state.decks, { canUndoPlace: canUndoPlace(), list, busy: this.state.busy, suggest: suggestions, rows: this.state.decks.rows, ix, now: Date.now(), party: partyNow }) : this.state.tab === "toolkit" ? toolkitTab({ gm: game.user.isGM, patron: patronStatus(), known, updates, srdArt, newsHtml: currentNews(), firstSteps: game.user.isGM ? stepsState(getRecords()) : null }) : this.state.tab === "browse" ? this.#browse(list, have) : this.state.tab === "scan" ? this.#scan(list) : this.state.tab === "patron" ? this.#patron(prem, have) : this.#modules()}</div>
      <footer class="ddt-vault-notice ddt-vault-foot"><span>${esc(L("Notice"))}</span>${startLinkHtml()}</footer>`;
    return root;
  }

  _replaceHTML(result, content) {
    // Keep keyboard focus on the same control, and keep the preview playing when the picked token did not change.
    const a = document.activeElement, caret = a?.selectionStart;
    const key = a && content.contains(a) ? FOCUS_KEYS.map((k) => a.getAttribute(k) != null && `[${k}="${CSS.escape(a.getAttribute(k))}"]`).find(Boolean) : null;
    const oldVideo = content.querySelector("video[data-slug]"), newVideo = result.querySelector("video[data-slug]");
    if (oldVideo && newVideo && oldVideo.dataset.slug === newVideo.dataset.slug && oldVideo.getAttribute("src") === newVideo.getAttribute("src")) newVideo.replaceWith(oldVideo);
    // The player's video and sound keep playing when only the search or a filter changed.
    if (!this.state.fxb.fresh) for (const sel of ["video[data-fxb-video]", "audio[data-fxb-audio]"]) {
      const o = content.querySelector(sel), n = result.querySelector(sel);
      if (o && n && o.getAttribute("src") === n.getAttribute("src")) n.replaceWith(o);
    }
    releaseMedia(content); // whatever was not carried over is stopped and freed (stop, distance, Replay, other tab)
    content.replaceChildren(result);
    if (key) { const el = content.querySelector(key); if (a.matches?.("input[type=search], input[type=text]")) carryTyping(a, el); el?.focus(); if (caret != null && el?.setSelectionRange) el.setSelectionRange(caret, caret); }
  }

  /** A Toolkit card was pressed: go to the tab where the tool already lives, or open the Ward window. */
  #openTool(tk) {
    if (tk.automation) return AutomationWindow.show();
    if (tk.coverage) return CoverageWindow.show((uuid) => openVault("fx", { attachFor: uuid }));
    if (tk.report) return ReportWindow.show(patronStatus);
    if (tk.artFirst) return useOursFirst().then(() => this.render());
    if (tk.artUndo) return undoArtOrder().then(() => this.render());
    if (tk.artConfig) return openArtConfig();
    if (tk.assign) return openAssign();
    if (tk.wards) {
      if (!isPackScene(canvas.scene)) return ui.notifications.warn(L("Wards.NotHere"));
      const actor = wardActor(canvas.tokens?.controlled ?? [], game.user.character);
      if (!actor) return ui.notifications.warn(L("Toolkit.Wards.NoBook"));
      return WardWindow.show(actor);
    }
    if (tk.source) this.state.source = tk.source;
    return this.#goTab(tk.tab);
  }

  /** The header's own buttons, in order: Report a problem (GM), the Patreon badge (opens Premium) and the Guide link. */
  #headButtons() {
    const st = patronStatus(), on = st.linked && !st.expired && st.level >= 0;
    return `<div class="ddt-vault-headbtns">${game.user.isGM ? `<button type="button" data-action="tk-report" title="${esc(L("Toolkit.Report.Button"))}"><i class="fa-solid fa-bug" inert></i> ${esc(L("Nav.Report"))}</button>` : ""}<button type="button" data-tab="patron" title="${esc(L("Nav.PatreonHint"))}"><i class="fa-brands fa-patreon" inert></i> ${esc(L(on ? "Nav.PatreonOn" : "Nav.PatreonOff"))}</button>${guideLinkHtml(this.state.tab, { editor: !!this.state.macros.editor })}</div>`;
  }

  /** The Macros tab: the editor (when open), My Macros, then the included library. */
  #macrosBody() {
    const gm = game.user.isGM, s = this.state.macros;
    return `<div class="ddt-vault-macrowrap">${s.editor ? editorHtml(s.editor, { gm }) : ""}${gm ? myMacrosHtml(splitMacros(game.macros).mine, { gm }) : ""}${macrosTab(s, { gm })}</div>`;
  }

  /** The world as the editor's checks and suggestions see it (effect families we publish come from the effects manifest; offline, none). */
  async #snapshot() {
    let fams = [];
    try { fams = (await loadFx()).map((c) => `${c.family}.${c.colour}`); } catch { /* offline: the check still works */ }
    return (this.state.macros.snap = worldSnapshot(fams));
  }

  /** Typing in the editor: no full redraw (the caret and scroll stay); the line numbers and suggestions are patched in place. */
  #meInput(t) {
    const e = this.state.macros.editor;
    if (!e) return;
    if (t.dataset.me === "name") { e.name = t.value; return; }
    e.src = t.value; e.problems = null;
    e.comp = completions(e.src, t.selectionStart, this.state.macros.snap ?? undefined); e.compIndex = 0;
    this.#patchEditor();
  }
  #patchEditor() {
    const e = this.state.macros.editor, root = this.element;
    if (!e || !root) return;
    const g = root.querySelector(".ddt-me-gutter"), c = root.querySelector(".ddt-me-compwrap"), r = root.querySelector("#ddt-me-problems");
    if (g) g.innerHTML = gutterHtml(e.src, e.problems);
    if (c) c.innerHTML = compHtml(e.comp, e.compIndex);
    if (r) r.innerHTML = problemsHtml(e.problems);
  }
  /** Insert suggestion i into the text area. */
  #meApply(i) {
    const e = this.state.macros.editor, ta = this.element?.querySelector('textarea[data-me="src"]');
    if (!e || !ta) return;
    const r = applyCompletion(e.src, ta.selectionStart, e.comp, i);
    e.src = ta.value = r.src; ta.setSelectionRange(r.cursor, r.cursor); ta.focus();
    e.comp = completions(e.src, r.cursor, this.state.macros.snap ?? undefined); e.compIndex = 0;
    this.#patchEditor();
  }

  /** A click in the editor or My Macros. */
  async #meClick(b) {
    const s = this.state.macros, act = b.dataset.action, e = s.editor, mine = () => game.macros.get(b.dataset.mid ?? e?.id);
    const confirmRun = async () => {
      if (game.settings.get(ID, "macroTestOk") === true) return true;
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("MacroEd.Confirm.Title") }, content: `<p>${esc(L("MacroEd.Confirm.Text"))}</p>`, yes: { label: L("MacroEd.Confirm.Yes") }, rejectClose: false }).catch(() => false);
      if (ok) await game.settings.set(ID, "macroTestOk", true);
      return !!ok;
    };
    if (act === "me-new") { s.editor = newEditor(); await this.#snapshot(); return this.render(); }
    if (act === "me-close") { s.editor = null; return this.render(); }
    if (act === "me-clone") { s.editor = editorFor({ included: MACROS.find((m) => m.id === b.dataset.macro) }); await this.#snapshot(); return this.render(); }
    if (act === "me-edit") { const m = splitMacros(game.macros).mine.find((x) => x.id === b.dataset.mid); if (m) { s.editor = editorFor({ mine: m }); await this.#snapshot(); return this.render(); } return; }
    if (act === "me-check" && e) { e.problems = checkScript(e.src, await this.#snapshot()); e.comp = { from: 0, to: 0, items: [] }; return this.render(); }
    if (act === "me-save" && e) {
      return this.#busy(async () => { const m = await saveMine(e); e.id = m.id; e.msg = L("MacroEd.Saved", { name: m.name }); ui.notifications.info(e.msg); });
    }
    if (act === "me-test" && e) {
      if (!await confirmRun()) return;
      return this.#busy(async () => { try { await testScript(e.src, e.name); e.msg = ""; } catch (err) { e.msg = err.message; console.error(`${ID} | macro test`, err); } });
    }
    if (act === "me-run") { const m = mine(); if (m && await confirmRun()) return this.#busy(async () => m.execute()); return; }
    if (act === "me-hotbar") {
      const m = mine();
      if (!m) return;
      if (!Object.values(game.user.hotbar ?? {}).includes(m.id)) await game.user.assignHotbarMacro(m);
      return ui.notifications.info(L("Macros.Added", { name: m.name, slot: Object.entries(game.user.hotbar ?? {}).find(([, id]) => id === m.id)?.[0] ?? "" }));
    }
    if (act === "me-copy") {
      const m = mine();
      const ok = m ? await game.clipboard.copyPlainText(m.command).then(() => true, () => false) : false;
      return ui.notifications[ok ? "info" : "warn"](L(ok ? "Macros.Copied" : "Macros.CopyBlocked", { name: m?.name ?? "" }));
    }
    if (act === "me-delete") {
      const m = mine();
      if (!m) return;
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("MacroEd.DeleteTitle", { name: m.name }) }, content: `<p>${esc(L("MacroEd.DeleteText"))}</p>`, rejectClose: false }).catch(() => false);
      if (!ok) return;
      return this.#busy(async () => { await deleteMine(m.id); if (e?.id === m.id) s.editor = null; ui.notifications.info(L("MacroEd.Deleted", { name: m.name })); });
    }
  }

  /** Switch tab: closes the Advanced menu and remembers the place. */
  #goTab(tab) {
    const s = this.state;
    if (!allowed(tab, game.user.isGM)) return;
    s.tab = tab; s.slug = null; s.fxb.attachFor = null; s.advOpen = false; resetParty(s.decks.gen);
    saveNav(tab);
    return this.render().then(() => this.element?.querySelector(`.ddt-vault-tablist [data-tab="${tab}"], .ddt-vault-advbtn`)?.focus());
  }

  /** The Item tables tab's data: the indexed items (the SRD packs, and the GM's own when ticked; kept until the tick changes) and the saved tables. */
  async #items() {
    const s = this.state, ix = compIndex.status(), want = !!s.items.mine && ix.enabled;
    s.itemIndex = { mine: want, list: await loadItemIndex(want) };
    return { items: s.itemIndex.list, saved: savedTables(), busy: s.busy, gm: game.user.isGM, ix, now: Date.now() };
  }

  #browse(list, have) {
    const s = this.state, f = facets(list);
    const worldNames = s.inWorld ? new Set(game.actors.contents.map((a) => fold(a.name))) : null;
    const shown = filterCreatures(list, { ...s, inWorld: worldNames });
    const pick = list.find((c) => c.slug === s.slug) ?? null;
    const stale = staleActors(list, game.actors.contents);
    const groups = s.sugOpen ? suggestions(list, f, s.text) : [];
    const flat = groups.flatMap((g) => g.items);
    this.#sugg = flat;
    const active = flat.length ? Math.min(s.sugIndex ?? 0, flat.length - 1) : -1;
    const select = (key, values, fmt = (v) => v) => `<select data-filter="${key}" aria-label="${esc(L(`Filter.${key[0].toUpperCase() + key.slice(1)}`))}"><option value="">${esc(L("Filter.Any"))}</option>${values.map((v) => `<option value="${esc(v)}" ${s[key] === v ? "selected" : ""}>${esc(fmt(v))}</option>`).join("")}</select>`;
    const summary = [s.type && s.type[0].toUpperCase() + s.type.slice(1), s.size && sizeLabel(s.size), s.book, s.adventure].filter(Boolean).join(" · ");
    return `<section class="ddt-vault-browse">
      <aside class="ddt-vault-filters">
        ${searchBoxHtml({ id: "ddt-vault-q", listId: "ddt-vault-sugg", value: s.text, placeholder: L("Filter.SearchHint"), label: L("Filter.Search"), data: { key: "data-filter", value: "text" }, focus: "text", groups, active, listLabel: L("Suggest.Label"), groupLabel: (k) => L(`Suggest.${k}`), kindLabel: (k) => L(`Suggest.One.${k}`) })}
        <fieldset><legend>${esc(L("Filter.Book"))}</legend>${select("book", f.books)}</fieldset>
        <fieldset><legend>${esc(L("Filter.Adventure"))}</legend>${select("adventure", f.adventures)}</fieldset>
        <fieldset><legend>${esc(L("Filter.Type"))}</legend>${select("type", f.types, (v) => v[0].toUpperCase() + v.slice(1))}</fieldset>
        <fieldset><legend>${esc(L("Filter.Size"))}</legend><div class="ddt-vault-seg" role="group" aria-label="${esc(L("Filter.Size"))}">${["", ...Object.keys(SIZE_KEYS).filter((z) => f.sizes.includes(z))].map((z) => `<button type="button" data-size="${esc(z)}" aria-pressed="${s.size === z}">${esc(z ? sizeLabel(z) : L("Filter.Any"))}</button>`).join("")}</div></fieldset>
        <label class="ddt-vault-check"><input type="checkbox" data-filter="inWorld" ${s.inWorld ? "checked" : ""}> ${esc(L("Filter.InWorld"))}</label>
        ${stale.length ? `<div class="ddt-vault-stale"><p>${esc(L("Update.Count", { count: stale.length }))}</p><button type="button" data-action="update-all" ${s.busy ? "disabled" : ""}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Update.All"))}</button></div>` : ""}
        <p class="ddt-vault-count" aria-live="polite">${esc(L("Filter.Count", { shown: shown.length, total: list.length }))}</p>
      </aside>
      <section class="ddt-vault-gridwrap" aria-label="${esc(L("Grid.Label"))}">
        <div class="ddt-vault-gridhead"><h2>${esc(L("Grid.Title"))}</h2>${summary ? `<span>${esc(summary)}</span>` : ""}</div>
        <ul class="ddt-vault-grid">${shown.map((c) => `<li><button type="button" data-pick="${esc(c.slug)}" aria-pressed="${c.slug === s.slug}" aria-label="${esc(isDownloaded(c, have) ? L("Grid.Downloaded", { name: c.name }) : c.name)}">
          <span class="ddt-vault-card-art"><img src="${esc(thumb(c))}" alt="" loading="lazy" width="96" height="96"></span>${isDownloaded(c, have) ? `<i class="fa-solid fa-circle-down ddt-vault-have" inert aria-hidden="true"></i>` : ""}
          <span class="ddt-vault-card-name">${esc(c.name)}</span></button></li>`).join("") || `<li class="hint">${esc(L("Grid.None"))}</li>`}</ul>
      </section>
      <aside class="ddt-vault-detail">${pick ? this.#detail(pick, have) : `<p class="hint">${esc(L("Detail.Pick"))}</p>`}</aside>
    </section>`;
  }

  #detail(c, have) {
    const s = this.state, got = isDownloaded(c, have), off = s.busy ? "disabled" : "";
    const meta = [c.type && c.type[0].toUpperCase() + c.type.slice(1), sizeLabel(c.size), c.cr != null && L("Detail.CR", { cr: cr(c.cr) })].filter(Boolean).join(" · ");
    const tags = [...(c.books ?? []), ...(c.adventures ?? [])];
    const choices = actorChoices(c, game.actors.contents, s.actorText);
    return `<div class="ddt-vault-preview">${linkOf(c, have) ? `<video data-slug="${esc(c.slug)}" src="${esc(linkOf(c, have))}" poster="${esc(thumb(c))}" ${REDUCED() ? "controls" : "autoplay"} muted loop playsinline aria-label="${esc(L("Detail.Preview", { name: c.name }))}"></video>`
    : `<img class="ddt-vault-still" src="${esc(thumb(c))}" alt="${esc(L("Detail.Preview", { name: c.name }))}">`}</div>
      <div><h2 class="ddt-vault-title">${esc(c.name)}</h2>${meta ? `<p class="ddt-vault-meta">${esc(meta)}</p>` : ""}</div>
      ${tags.length ? `<ul class="ddt-vault-tags" aria-label="${esc(L("Detail.Books"))}">${tags.slice(0, 3).map((t) => `<li>${esc(t)}</li>`).join("")}${tags.length > 3 ? `<li title="${esc(tags.slice(3).join(", "))}">+${tags.length - 3}</li>` : ""}</ul>` : ""}
      <button type="button" class="ddt-vault-primary" data-action="goto-actors" ${off}><i class="fa-solid fa-user-plus" inert></i> ${esc(L("Detail.PutOn"))}</button>
      <div class="ddt-vault-actions">
        ${got ? `<span class="ddt-vault-ok"><i class="fa-solid fa-circle-check" inert></i> ${esc(L("Detail.Downloaded"))}</span>`
    : `<button type="button" data-action="download" ${off}><i class="fa-solid fa-download" inert></i> ${esc(L("Detail.Download"))}</button>`}
        <button type="button" data-action="copy" ${off} title="${esc(L("Detail.CopyHint"))}"><i class="fa-solid fa-link" inert></i> ${esc(L("Detail.Copy"))}</button>
        ${c.srd ? `<button type="button" data-action="import" ${off}><i class="fa-solid fa-file-import" inert></i> ${esc(L("Detail.Import"))}</button>` : ""}
      </div>
      ${got ? `<label class="ddt-vault-path">${esc(L("Detail.Path"))}<input type="text" readonly data-path value="${esc(linkOf(c, have))}"></label>` : ""}
      <fieldset class="ddt-vault-apply"><legend>${esc(L("Apply.Title"))}</legend>
      <p class="hint">${esc(L("Apply.Hint"))}</p>
      <input type="search" data-actor-search data-focus="actor" value="${esc(s.actorText)}" placeholder="${esc(L("Apply.Search"))}" aria-label="${esc(L("Apply.Search"))}">
      <ul class="ddt-vault-actors">${choices.map(({ actor, match }) => {
    const ours = actor.flags?.[ID]?.art === c.slug && !outdated(c, actor), old = outdated(c, actor), prev = actor.flags?.[ID]?.previous;
    return `<li><img src="${esc(actor.prototypeToken?.texture?.src?.match(/\.(webm|mp4)$/i) ? actor.img : actor.prototypeToken?.texture?.src || actor.img)}" alt="" width="32" height="32">
          <span>${esc(actor.name)}${match ? ` <em>(${esc(L("Apply.Match"))})</em>` : ""}</span>
          ${ours ? `<span class="ddt-vault-ok">${esc(L("Apply.Done"))}</span>`
    : old ? `<button type="button" data-apply="${esc(actor.id)}" ${off} title="${esc(L("Update.Hint"))}" aria-label="${esc(L("Update.ButtonNamed", { actor: actor.name }))}"><i class="fa-solid fa-rotate" inert></i> ${esc(L("Update.Button"))}</button>`
    : `<button type="button" data-apply="${esc(actor.id)}" ${off} aria-label="${esc(L("Apply.ButtonNamed", { name: c.name, actor: actor.name }))}">${esc(L("Apply.Button"))}</button>`}
          ${prev ? `<button type="button" data-restore="${esc(actor.id)}" ${off} title="${esc(L("Apply.RestoreHint"))}" aria-label="${esc(L("Apply.RestoreNamed", { actor: actor.name }))}">${esc(L("Apply.Restore"))}</button>` : ""}</li>`;
  }).join("") || `<li class="hint">${esc(L(s.actorText ? "Apply.NoHits" : "Apply.NoMatch"))}</li>`}</ul></fieldset>`;
  }

  /** The Patron tab: the membership card, a creatures/characters switch, then our premium creations (greyed out with the tier's name until it is in reach). */
  #patron(prem, have) {
    const s = this.state, st = patronStatus(), off = s.busy ? "disabled" : "";
    const tierName = (lv) => prem.tiers.find((t) => t.level === lv)?.title ?? L("Patron.Level", { level: lv });
    const when = (t) => new Date(t).toLocaleDateString(game.i18n.lang, { year: "numeric", month: "long", day: "numeric" });
    const good = st.linked && !st.expired && st.level >= 0;
    const title = !st.linked ? L("Patron.NotLinkedTitle") : st.level < 0 ? L("Patron.NotMemberTitle") : L("Patron.LinkedTitle");
    const line = !st.linked ? L("Patron.NotLinked") : st.level < 0 ? L("Patron.NotMember") : st.expired ? L("Patron.Expired")
      : L("Patron.Unlocked", { count: prem.creatures.filter((c) => unlocked(c, st)).length, date: when(st.exp) });
    const kind = s.premKind ?? "all";
    const count = (k) => prem.creatures.filter((c) => k === "all" || (c.kind ?? "character") === k).length;
    const list = prem.creatures.filter((c) => kind === "all" || (c.kind ?? "character") === kind);
    const pick = prem.creatures.find((c) => c.slug === s.slug) ?? null;
    const stale = good ? staleActors(prem.creatures.filter((c) => unlocked(c, st)), game.actors.contents) : [];
    return `<section class="ddt-vault-patron">
      <div class="ddt-vault-member">
        <div class="ddt-vault-member-text">
          <p class="ddt-vault-member-title"><i class="fa-solid ${good ? "fa-circle-check" : "fa-circle-info"}" inert></i> ${esc(title)}${good ? ` <span class="ddt-vault-pill">${esc(st.level === 0 ? L("Patron.Free") : tierName(st.level))}</span>` : ""}</p>
          <p aria-live="polite">${esc(line)}</p>
          <p class="hint">${esc(L("Patron.Keep"))}</p>
        </div>
        <div class="ddt-vault-member-actions">
          ${st.linked ? `<button type="button" data-action="patron-check" ${off}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Patron.Check"))}</button>
          <button type="button" class="ddt-vault-quiet" data-action="patron-unlink" ${off}>${esc(L("Patron.Unlink"))}</button>`
    : `<button type="button" class="ddt-vault-primary" data-action="patron-link" ${off}><i class="fa-brands fa-patreon" inert></i> ${esc(L("Patron.Link"))}</button>`}
          <a href="https://www.patreon.com/cw/DiamondDiceTavern" target="_blank" rel="noopener">${esc(L("Patron.Join"))}</a>
        </div>
      </div>
      ${stale.length ? `<div class="ddt-vault-stale ddt-vault-stale-inline"><p>${esc(L("Update.Count", { count: stale.length }))}</p><button type="button" data-action="update-all" ${off}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Update.All"))}</button></div>` : ""}
      ${prem.creatures.length ? `<div class="ddt-vault-seg ddt-vault-seg-inline" role="group" aria-label="${esc(L("Patron.Show"))}">${["all", "creature", "character"].map((k) => `<button type="button" data-premkind="${k}" aria-pressed="${kind === k}">${esc(L(`Patron.Kind.${k}`))} ${count(k)}</button>`).join("")}</div>
      <div class="ddt-vault-patron-body">
        <ul class="ddt-vault-grid" aria-label="${esc(L("Patron.Grid"))}">${list.map((c) => { const open = unlocked(c, st); return `<li class="${open ? "" : "ddt-vault-locked"}"><button type="button" data-pick="${esc(c.slug)}" aria-pressed="${c.slug === s.slug}" aria-label="${esc(open ? c.name : L("Patron.LockedNamed", { name: c.name, tier: tierName(c.tier) }))}">
          <span class="ddt-vault-card-art"><img src="${esc(thumb(c))}" alt="" loading="lazy" width="96" height="96">${open ? "" : `<span class="ddt-vault-premium" aria-hidden="true">${esc(tierName(c.tier))}</span>`}</span>${open && isDownloaded(c, have) ? `<i class="fa-solid fa-circle-down ddt-vault-have" inert aria-hidden="true"></i>` : ""}
          <span class="ddt-vault-card-name">${esc(c.name)}</span></button></li>`; }).join("")}</ul>
        <aside class="ddt-vault-detail">${!pick ? `<p class="hint">${esc(L("Patron.Pick"))}</p>`
    : unlocked(pick, st) || isDownloaded(pick, have) ? this.#detail(pick, have) + this.#actorImport(pick, st, off)
      : `<div class="ddt-vault-preview"><img class="ddt-vault-still ddt-vault-dim" src="${esc(thumb(pick))}" alt=""></div><h2 class="ddt-vault-title">${esc(pick.name)}</h2><p>${esc(L("Patron.Needs", { tier: tierName(pick.tier) }))}</p>`}</aside>
      </div>` : `<p class="hint">${esc(L("Patron.Soon"))}</p>`}
      <p class="hint ddt-vault-packs-note">${esc(L("Patron.PacksMoved"))}</p>
    </section>`;
  }

  /** "Import as actor" under a premium creation that carries an actor recipe (its SRD actor, changed, with our art). */
  #actorImport(c, st, off) {
    if (!c.files?.actor || !unlocked(c, st)) return "";
    return `<div class="ddt-vault-import"><button type="button" class="ddt-vault-primary" data-action="import-actor" ${off}><i class="fa-solid fa-user-plus" inert></i> ${esc(L("Import.Actor"))}</button><p class="hint">${esc(L("Import.ActorHint"))}</p></div>`;
  }

  /** The scan results, rebuilt from the world each render so statuses follow applies and restores. */
  #scanRows(list) {
    const bySlug = new Map(list.map((c) => [c.slug, c]));
    const wanted = new Map((this.state.scan ?? []).map((id) => [id, true]));
    return scanActors(list, game.actors.contents.filter((a) => wanted.has(a.id)), game.scenes.contents).filter((r) => bySlug.has(r.c.slug));
  }

  #scan(list) {
    const s = this.state, rows = s.scan ? this.#scanRows(list) : [];
    if (s.source === "packs") return sourceSwitch(s) + compScanHtml(s, listActorPacks(game.packs));
    const ticked = rows.filter((r) => s.ticked.has(r.actor.id));
    const applyN = ticked.filter((r) => r.status !== "ours").length, restoreN = ticked.filter((r) => r.actor.flags?.[ID]?.previous).length;
    const off = s.busy ? "disabled" : "";
    const art = (r) => (r.actor.img || "icons/svg/mystery-man.svg");
    const head = ["Tick", "Current", "Ours", "Actor", "Creature", "Placed", "Status"].map((k) => `<th scope="col">${esc(L(`Scan.Head.${k}`))}</th>`).join("");
    return `<section class="ddt-vault-scan">
      ${sourceSwitch(s)}
      <p>${esc(L("Scan.Intro"))}</p>
      <div class="ddt-vault-actions">
        <button type="button" data-action="scan" ${off}><i class="fa-solid fa-magnifying-glass" inert></i> ${esc(L("Scan.Button"))}</button>
        ${rows.length ? `<button type="button" data-action="scan-all" ${off}>${esc(L("Scan.SelectAll"))}</button>
        <button type="button" data-action="scan-none" ${off}>${esc(L("Scan.UnselectAll"))}</button>
        <button type="button" data-action="scan-apply" ${off || applyN ? off : "disabled"}><i class="fa-solid fa-wand-magic-sparkles" inert></i> ${esc(L("Scan.Apply", { count: applyN }))}</button>
        <button type="button" data-action="scan-restore" ${off || restoreN ? off : "disabled"}><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Scan.Restore", { count: restoreN }))}</button>` : ""}
      </div>
      <p class="hint" aria-live="polite">${esc(s.progress || (s.scan ? L("Scan.Found", { count: rows.length }) : ""))}</p>
      ${s.scan && !rows.length ? `<p class="hint">${esc(L("Scan.None"))}</p>` : ""}
      ${rows.length ? `<div class="ddt-vault-scan-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.map((r) => `<tr class="ddt-vault-scan-${r.status}">
        <td><input type="checkbox" data-scan-tick="${esc(r.actor.id)}" ${s.ticked.has(r.actor.id) ? "checked" : ""} ${off} aria-label="${esc(L("Scan.TickNamed", { actor: r.actor.name }))}"></td>
        <td><img src="${esc(art(r))}" alt="" width="40" height="40" loading="lazy"></td>
        <td><img src="${esc(thumb(r.c))}" alt="" width="40" height="40" loading="lazy"></td>
        <td>${esc(r.actor.name)}</td><td>${esc(r.c.name)}</td><td>${r.placed}</td>
        <td>${esc(L(`Scan.Status.${r.status}`))}</td></tr>`).join("")}</tbody></table></div>` : ""}
      <p class="hint">${esc(L("Scan.Hint"))}</p>
    </section>`;
  }

  #modules() {
    const icon = { ok: "fa-circle-check", warn: "fa-triangle-exclamation", missing: "fa-circle-xmark" };
    return `<section class="ddt-vault-modules"><p>${esc(L("Modules.Intro"))}</p><table><thead><tr><th scope="col">${esc(L("Modules.Head.State"))}</th><th scope="col">${esc(L("Modules.Head.Module"))}</th><th scope="col">${esc(L("Modules.Head.Why"))}</th><th scope="col">${esc(L("Modules.Head.Link"))}</th></tr></thead><tbody>${moduleStatus().map((m) => `<tr class="ddt-vault-row-${m.state}">
        <td><i class="fa-solid ${icon[m.state]}" role="img" aria-label="${esc(L(`Modules.State.${m.state}`))}"></i></td>
        <td><strong>${esc(m.label)}</strong>${m.version ? ` <span class="hint">${esc(m.version)}${m.edition ? ` · ${esc(L(`Modules.Edition.${m.edition}`))}` : ""}</span>` : ""}
          ${m.reason ? `<br><span class="hint">${esc(L(`Modules.Reason.${m.reason}`))}</span>` : ""}</td>
        <td>${esc(L(m.why))}</td>
        <td>${m.state === "ok" ? "" : `<a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(L("Modules.Get"))}</a>`}</td></tr>`).join("")}</tbody></table></section>`;
  }

  _onRender(context, options) {
    super._onRender?.(context, options);
    // Show "checking…" and "downloading…" while the live catalog is read.
    this.#unwatch ??= onCatalogPhase(() => { if (this.rendered) this.render(); });
    // The compendium index reports progress while it reads: at most twice a second, only the sync status lines are redrawn. When the
    // sync ends the lists may have new rows, so the window draws once more, unless a text field or the editor has focus (then it happens when focus leaves).
    this.#unwatchIx ??= compIndex.onChange((st) => {
      if (!this.rendered) return;
      if (this.#ixSyncing && !st.syncing) this.#ixEnded = true;
      this.#ixSyncing = st.syncing;
      if (this.#ixTimer) return;
      this.#ixTimer = setTimeout(() => {
        this.#ixTimer = null;
        if (!this.rendered) return;
        refreshSyncBars(this.element, compIndex.status());
        if (this.#ixEnded && !typingIn(this.element)) { this.#ixEnded = false; this.render(); }
      }, 500);
    });
    const root = this.element;
    fxbMedia(root, this.state.fxb);
    if (root.dataset.wired) return;
    root.dataset.wired = "1"; // listeners sit on the window, which survives re-renders
    // the deferred redraw after a sync ends happens as soon as focus leaves a text field
    root.addEventListener("focusout", () => setTimeout(() => {
      if (this.rendered && this.#ixEnded && !typingIn(this.element)) { this.#ixEnded = false; this.render(); }
    }, 0));
    root.addEventListener("click", (e) => this.#click(e));
    root.addEventListener("input", (e) => this.#input(e));
    root.addEventListener("change", (e) => this.#input(e));
    root.addEventListener("toggle", (e) => { if (e.target?.dataset?.deckOpen != null) decksInput(this.state.decks, e.target, "toggle"); }, true);
    root.addEventListener("focusin", (e) => { if (e.target.matches?.("input[data-path]")) e.target.select(); });
    root.addEventListener("keydown", (e) => this.#key(e));
    root.addEventListener("scroll", (e) => { if (e.target.matches?.('textarea[data-me="src"]')) { const g = root.querySelector(".ddt-me-gutter"); if (g) g.scrollTop = e.target.scrollTop; } }, true);
    root.addEventListener("dragstart", (e) => { const li = e.target.closest?.("[data-it-drag]"); if (li) e.dataTransfer.setData("text/plain", JSON.stringify({ type: "Item", uuid: li.dataset.itDrag })); });
    root.addEventListener("dragover", (e) => { const z = e.target.closest?.("[data-it-drop]"); if (z) { e.preventDefault(); z.dataset.over = "1"; } });
    root.addEventListener("dragleave", (e) => { e.target.closest?.("[data-it-drop]")?.removeAttribute("data-over"); });
    root.addEventListener("drop", (e) => {
      const z = e.target.closest?.("[data-it-drop]");
      if (!z) return;
      e.preventDefault(); z.removeAttribute("data-over");
      let data; try { data = JSON.parse(e.dataTransfer.getData("text/plain")); } catch { return; }
      if (data?.type === "Item" && typeof data.uuid === "string") this.#addItem(data.uuid);
    });
    bindPreviews(root);
    bindTilePreviews(root);
  }

  /** Up and Down move through the suggestions, Enter picks one, Escape closes the list (and not the window). */
  async #key(e) {
    if (this.state.advOpen) {
      const items = [...this.element.querySelectorAll(".ddt-vault-advmenu button")];
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); this.state.advOpen = false; return this.render().then(() => this.element?.querySelector(".ddt-vault-advbtn")?.focus()); }
      if ((e.key === "ArrowDown" || e.key === "ArrowUp") && items.length) { e.preventDefault(); const i = items.indexOf(document.activeElement); items[(i + (e.key === "ArrowDown" ? 1 : items.length - 1) + (i < 0 ? 1 : 0)) % items.length].focus(); return; }
    }
    if (e.target.dataset?.me === "src" && this.state.macros.editor?.comp?.items?.length) {
      const ed = this.state.macros.editor, n = ed.comp.items.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") { e.preventDefault(); ed.compIndex = (ed.compIndex + (e.key === "ArrowDown" ? 1 : n - 1)) % n; return this.#patchEditor(); }
      if (e.key === "Tab" || e.key === "Enter") { e.preventDefault(); return this.#meApply(ed.compIndex); }
      if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); ed.comp = { from: 0, to: 0, items: [] }; return this.#patchEditor(); }
    }
    if (e.target.dataset?.it === "text") {
      const list = this.state.itemIndex?.list ?? [], n = suggestItems(list, this.state.items.text)[0]?.items.length ?? 0;
      const r = sugKey(this.state.items, e.key, n);
      if (!r) return;
      e.preventDefault(); if (r === "close") e.stopPropagation();
      if (r.pick != null) { const it = suggestItems(list, this.state.items.text)[0].items[r.pick]; this.state.items.sugOpen = false; return this.#addItem(it.uuid); }
      return this.render().then(() => this.element?.querySelector("#ddt-it-q")?.focus());
    }
    if (e.target.dataset?.deck === "mineText") {
      const d = this.state.decks, n = suggestCreatures(d.rows ?? [], d.mineText)[0]?.items.length ?? 0;
      const st = { get sugOpen() { return d.mineSug; }, set sugOpen(v) { d.mineSug = v; }, get sugIndex() { return d.mineSugIndex; }, set sugIndex(v) { d.mineSugIndex = v; } };
      const r = sugKey(st, e.key, n);
      if (!r) return;
      e.preventDefault(); if (r === "close") e.stopPropagation();
      if (r.pick != null) { const it = suggestCreatures(d.rows ?? [], d.mineText)[0].items[r.pick]; d.mineSug = false; addFromUuid(d, it.uuid, { list: await loadCatalog() }); return this.render().then(() => this.element?.querySelector('input[data-deck="mineText"]')?.focus()); }
      return this.render().then(() => this.element?.querySelector('input[data-deck="mineText"]')?.focus());
    }
    if (e.target.dataset?.fxb === "text") {
      const r = fxbKey(this.state.fxb, e, this.state.fxb.n);
      if (!r) return;
      const pick = (i) => loadFx().then((list) => { fxbPick(this.state.fxb, list, i); return this.render(); }).then(() => this.element?.querySelector("#ddt-fxb-q")?.focus());
      if (r.pick != null) return pick(r.pick);
      return this.render().then(() => { if (r.thenPick != null) return pick(r.thenPick); });
    }
    if (e.key === "Enter" && e.target.dataset?.forge === "text") { e.preventDefault(); return this.render(); }
    if (!e.target.matches?.('input[data-filter="text"]')) return;
    const s = this.state, n = this.#sugg.length;
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      if (!s.sugOpen) { s.sugOpen = true; s.sugIndex = 0; return this.render(); }
      if (!n) return;
      s.sugIndex = ((s.sugIndex ?? 0) + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
      return this.render();
    }
    if (e.key === "Enter" && s.sugOpen && n) {
      e.preventDefault();
      // Typed faster than the list refreshed: refresh first, so Enter picks from what the box says now.
      if (e.target.value !== s.text) { s.text = e.target.value; s.sugIndex = 0; return this.render().then(() => this.#pickSuggestion(this.#sugg[0])); }
      return this.#pickSuggestion(this.#sugg[Math.min(s.sugIndex ?? 0, n - 1)]);
    }
    if (e.key === "Escape" && s.sugOpen) { e.preventDefault(); e.stopPropagation(); s.sugOpen = false; return this.render(); }
  }

  #pickSuggestion(it) {
    if (!it) return;
    const s = this.state;
    s.sugOpen = false; s.sugIndex = 0;
    if (it.kind === "creature") { s.slug = it.slug; s.text = it.label; s.actorText = ""; }
    else { s[it.kind === "book" ? "book" : "adventure"] = it.label; s.text = ""; }
    // Keep typing where it was: the search box keeps focus after a pick.
    return this.render().then(() => this.element?.querySelector("#ddt-vault-q")?.focus());
  }

  #input(e) {
    const t = e.target;
    if (t.dataset.fxb != null) { const r = fxbInput(this.state.fxb, t, e.type); if (r === "soon") this.#soon(); else if (r) this.render(); return; }
    if (t.dataset.deck != null || t.dataset.deckArt != null || t.dataset.deckSrc != null) { const r = decksInput(this.state.decks, t, e.type); if (r === "soon") this.#soon(250); else if (r) this.render(); return; }
    if (t.dataset.me != null) return this.#meInput(t);
    if (t.dataset.loot != null || t.dataset.lootTable != null) { if (lootInput(this.state.loot, t)) this.render(); return; }
    if (t.dataset.enc != null || t.dataset.encHero != null) { if (encInput(this.state.decks.gen, t)) this.render(); return; }
    if (t.dataset.names != null) { if (namesInput(this.state.names, t)) this.render(); return; }
    if (t.dataset.macros != null) { if (e.type === "input" && macrosInput(this.state.macros, t)) this.#soon(); return; }
    if (t.dataset.it != null) { const r = itemInput(this.state.items, t, e.type); if (r === "soon") this.#soon(); else if (r) this.render(); return; }
    if (t.dataset.forge != null) { if (forgeInput(this.state.forge, t, e.type)) this.render(); return; }
    if (t.tagName === "SELECT" && e.type === "input" && (t.dataset.adv || t.dataset.filter)) return; // a select fires input and change: act on change only
    if (t.dataset.adv) {
      if (t.dataset.adv === "text" && e.type === "change") return; // typing already re-rendered
      saveAdvView({ ...readAdvView(), [t.dataset.adv]: t.value });
      return t.dataset.adv === "text" ? this.#soon() : this.render();
    }
    if (t.dataset.filter === "text" && e.type === "input") { this.state.sugOpen = true; this.state.sugIndex = 0; }
    if (t.dataset.filter) {
      if (t.type === "search" && e.type === "change") return; // typing already re-rendered
      this.state[t.dataset.filter] = t.type === "checkbox" ? t.checked : t.value;
      if (t.type === "search") this.#soon(); else this.render();
    } else if (t.dataset.compPack != null && e.type === "change") {
      const st = (this.state.comp ??= { packId: "", rows: null, ticked: new Set() });
      st.packId = t.value; st.rows = null; st.ticked = new Set(); this.state.progress = "";
      this.render();
    } else if (t.dataset.scanTick != null && e.type === "change" && this.state.source === "packs") {
      this.state.comp.ticked[t.checked ? "add" : "delete"](t.dataset.scanTick);
      this.render();
    } else if (t.dataset.scanTick != null && e.type === "change") {
      this.state.ticked[t.checked ? "add" : "delete"](t.dataset.scanTick);
      this.render();
    } else if (t.dataset.actorSearch != null && e.type === "input") {
      this.state.actorText = t.value;
      this.#soon();
    }
  }

  #unwatch;
  _onClose(options) {
    super._onClose?.(options);
    releaseMedia(this.element);
    this.#unwatch?.(); this.#unwatch = undefined;
    this.#unwatchIx?.(); this.#unwatchIx = undefined; clearTimeout(this.#ixTimer); this.#ixTimer = null; this.#ixSyncing = false; this.#ixEnded = false;
  }

  #unwatchIx; #ixTimer; #ixSyncing; #ixEnded;
  /** The loot tab's data: the SRD items, our tables resolved against them, the GM's saved tables, and the loot drawn for the current choices. */
  async #lootCtx(ix) {
    const s = this.state, l = s.loot, items = await loadItemIndex(l.mine && ix.enabled), party = resolveNow(s.decks.gen);
    const ours = ourTables(items.filter((i) => i.src === "srd"), draftFromStarter);
    const saved = savedTables().map((t) => ({ id: t.id, name: t.name, draft: draftFromTable(game.tables.get(t.id)) }));
    const level = l.level ?? party.level;
    s.lootResult = l.made ? generateLoot({ container: l.container, richness: l.richness, level, tables: chosenTables(l, ours, saved), mine: items.filter((i) => i.src === "mine"), magic: items.filter((i) => i.rarity && (i.src === "srd" || l.mine)), seed: l.seed, rolls: l.rolls }) : null;
    return { loot: s.lootResult, ours, saved, characters: (party.roster.length ? party.roster : game.actors.contents.filter((a) => a.type === "character")).map((a) => ({ id: a.id, name: a.name })), party, ix, now: Date.now(), gm: game.user.isGM, busy: s.busy };
  }
  /** The sync line and info icons of the shared compendium index. */
  #ixClick(b) {
    if (b.dataset.ixInfo) return openInfo(b.dataset.ixInfo).then((ok) => { if (!ok) ui.notifications.warn(L("Index.NotFound")); });
    if (b.dataset.ixAct === "stop") { compIndex.stop(); return this.render(); }
    if (b.dataset.ixAct === "resync") { compIndex.resync().catch((e) => console.warn(`${ID} | resync`, e)); return this.render(); }
  }

  /** Re-render once typing pauses (150 ms), not on every keystroke. */
  #timer;
  #soon() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.render(), 150);
  }

  async #click(e) {
    // A click anywhere outside the search closes its suggestions.
    if (this.state.sugOpen && !e.target.closest(".ddt-vault-search")) { this.state.sugOpen = false; this.render(); }
    if (this.state.advOpen && !e.target.closest(".ddt-vault-advwrap")) { this.state.advOpen = false; this.render(); }
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    if (b.dataset.action === "nav-adv") {
      this.state.advOpen = !this.state.advOpen;
      return this.render().then(() => { if (this.state.advOpen) this.element?.querySelector(".ddt-vault-advmenu [aria-checked=true], .ddt-vault-advmenu button")?.focus(); });
    }
    if (b.dataset.lootAct === "duplicate") {
      const items = await loadItemIndex(false), d = draftFromStarter(b.dataset.id, items);
      if (d) { this.state.items.draft = duplicateDraft(d); this.state.items.msg = L("Dup.Made", { name: this.state.items.draft.name }); }
      return this.#goTab("itemtables");
    }
    if (b.dataset.lootAct != null) {
      const l = this.state.loot, giveActor = l.giveTo === "selected" ? canvas.tokens?.controlled?.[0]?.actor : game.actors.get(l.giveTo);
      return this.#busy(async () => { try { await lootClick(l, b, { loot: this.state.lootResult, giveActor }); } catch (err) { l.msg = err.message; } });
    }
    if (b.dataset.encAct === "boss-loot") {
      const lv = live(this.state.decks.gen, resolveNow(this.state.decks.gen));
      Object.assign(this.state.loot, bossLootRequest(lv));
      return this.#goTab("loot");
    }
    if (b.dataset.encAct != null) {
      return this.#busy(async () => encClick(this.state.decks, b, { list: await loadCatalog(), rows: this.state.decks.rows, party: resolveNow(this.state.decks.gen), placeParty: (g) => placePartyFlow(g), undoPlace, world: readWorld(game.actors.contents) }));
    }
    if (b.dataset.namesAct != null) { if (await namesClick(this.state.names, b)) this.render(); return; }
    if (b.dataset.ixAct != null || b.dataset.ixInfo != null) return this.#ixClick(b);
    if (b.dataset.itAct != null || b.dataset.itSuggest != null) return this.#itemsClick(b);
    if (b.dataset.action?.startsWith("me-")) return this.#meClick(b);
    if (b.dataset.mePick != null) return this.#meApply(Number(b.dataset.mePick));
    if (b.dataset.action?.startsWith("macro-") || b.dataset.macroGroup) { if (await macrosClick(this.state.macros, b)) this.render(); return; }
    if (b.dataset.suggest != null) return this.#pickSuggestion(this.#sugg[Number(b.dataset.suggest)]);
    if (b.dataset.fxbAct != null || b.dataset.fxbSugg != null) {
      return this.#busy(async () => fxbClick(this.state.fxb, b, await fxbContext(this.state.fxb, patronStatus())))
        .then(() => { if (b.dataset.fxbSugg != null) this.element?.querySelector("#ddt-fxb-q")?.focus(); });
    }
    if (b.dataset.size != null) { this.state.size = b.dataset.size; return this.render(); }
    if (b.dataset.forgeAct != null || b.dataset.forgePick != null) return this.#busy(async () => forgeClick(this.state.forge, b, await loadCatalog()));
    if (b.dataset.deckAct != null || b.dataset.deckKind != null || b.dataset.deckSuggest != null) {
      return this.#busy(async () => decksClick(this.state.decks, b, { list: await loadCatalog(), app: this, suggest: suggestions }))
        .then(() => { if (this.state.decks.pick) this.element?.querySelector('input[data-deck="pickText"]')?.focus(); });
    }
    if (b.dataset.advChip) { saveAdvView({ ...readAdvView(), chip: b.dataset.advChip }); return this.render(); }
    if (b.dataset.premkind) { this.state.premKind = b.dataset.premkind; return this.render(); }
    if (b.dataset.action === "goto-actors") {
      const box = this.element.querySelector("input[data-actor-search]");
      box?.scrollIntoView({ block: "center", behavior: REDUCED() ? "auto" : "smooth" }); box?.focus();
      return;
    }
    if (b.dataset.action === "tk-news-seen") { await markNewsSeen(); return this.render(); }
    if (b.dataset.action === "tk-steps-dismiss") { await dismissSteps(); return this.render(); }
    if (b.dataset.action === "tk-step-tick") { await tickStep(b.dataset.step, b.getAttribute("aria-checked") !== "true"); return this.render(); }
    if (b.dataset.action === "tk-step-go") {
      const step = STEPS.find((x) => x.id === b.dataset.step);
      if (!step) return;
      await tickStep(step.id);
      if (step.url) { window.open(step.url, "_blank", "noopener"); return this.render(); }
      if (step.pack) return this.#importPack(step.pack, true);
      return this.#openTool(toolkitTarget(step.action));
    }
    const tk = b.dataset.action?.startsWith("tk-") ? toolkitTarget(b.dataset.action) : null;
    if (tk?.advClear) { saveAdvView({}); return this.render(); }
    if (tk?.fxCopy) return void copyText(b.dataset.copy ?? "");
    if (tk?.fx || tk?.fxAll || tk?.fxMissing) {
      return this.#busy(async () => {
        try { const n = tk.fx ? await getFamily(b.dataset.fx) : tk.fxMissing ? ((await autoFx(patronStatus(), { quiet: true }))?.files ?? 0) : await getAllFx(patronStatus()); ui.notifications.info(L("Toolkit.Fx.Done", { count: n })); }
        catch (e) { ui.notifications.warn(e.message); }
      });
    }
    if (tk?.adventure) return this.#importPack(b.dataset.pack, !b.dataset.premium);
    if (tk?.reset) return this.#resetPack(b.dataset.pack);
    if (tk?.guide) return PackGuideWindow.show(b.dataset.pack);
    if (tk?.assign && b.dataset.pack) {
      // A pack row's Assign players offers that pack's own pregens only.
      const ids = packPregenIds(game.actors.contents, b.dataset.pack, getRecord(b.dataset.pack)?.pregens);
      return ids.length ? openAssign({ actorIds: ids }) : ui.notifications.warn(L("Guide.NoPregens"));
    }
    if (tk) return this.#openTool(tk);
    const list = await loadCatalog();
    const c = this.state.tab === "patron" ? (await loadPremium()).creatures.find((x) => x.slug === this.state.slug) : list.find((x) => x.slug === this.state.slug);
    if (b.dataset.tab) return this.#goTab(b.dataset.tab);
    if (b.dataset.action === "patron-link") {
      return this.#busy(async () => {
        try { await patronLink({ askCode }); }
        catch (e) { return ui.notifications.warn(L(e.message === "closed" ? "Patron.Closed" : e.message === "timeout" ? "Patron.Timeout" : e.message === "cancelled" ? "Patron.Cancelled" : e.message === "expired" ? "Patron.CodeExpired" : "Patron.Failed")); }
        resetPremium();
        const st = patronStatus();
        ui.notifications.info(L(st.level < 0 ? "Patron.NotMember" : "Patron.Done"));
      });
    }
    if (b.dataset.action === "patron-check") {
      return this.#busy(async () => {
        const r = await patronCheck();
        resetPremium();
        ui.notifications[r === "ok" ? "info" : "warn"](L(r === "ok" ? "Patron.Checked" : r === "relink" ? "Patron.Relink" : "Patron.Offline"));
      });
    }
    if (b.dataset.action === "patron-unlink") { await patronUnlink(); ui.notifications.info(L("Patron.Unlinked")); return this.render(); }
    if (b.dataset.pick) { this.state.slug = b.dataset.pick; this.state.actorText = ""; return this.render(); }
    if (b.dataset.action === "check-catalog") {
      return this.#busy(async () => {
        const { added, changed, source } = await checkCatalogNow();
        forgetDownloads();
        if (source !== "live") return ui.notifications.warn(L("Catalog.CheckFailed"));
        ui.notifications.info(added || changed ? L("Catalog.Found", { added, changed }) : L("Catalog.Nothing"));
      });
    }
    if (b.dataset.action === "update-all") {
      // In the Patron tab the notice counts premium tokens; in Browse, free ones.
      const from = this.state.tab === "patron" ? (await loadPremium()).creatures : list;
      return this.#busy(async () => {
        let actors = 0, placed = 0;
        for (const { actor, c: entry } of staleActors(from, game.actors.contents)) {
          if (!isDownloaded(entry, await downloaded())) await download(entry);
          placed += await applyArt(entry, actor, game.scenes.contents, await downloaded());
          actors++;
        }
        ui.notifications.info(L("Update.Done", { actors, placed }));
      });
    }
    if (b.dataset.action === "scan-source") { this.state.source = b.dataset.source; this.state.progress = ""; return this.render(); }
    if (b.dataset.action?.startsWith("scan") && (this.state.source === "packs" || b.dataset.action === "scan-comp" || b.dataset.action === "scan-import")) {
      return compScanAction(this.state, b.dataset.action, { list, busy: (fn) => this.#busy(fn), render: () => this.render(), notify: ui.notifications, thumb: (c) => thumb(c) });
    }
    if (b.dataset.action?.startsWith("scan")) return this.#scanClick(b.dataset.action, list);
    if (!c) return;
    await this.#busy(async () => {
      if (b.dataset.action === "import-actor") {
        const actor = await importCreation(c);
        autoFx(patronStatus()); // quietly fetch the spell effects the imported items name
        return ui.notifications.info(L("Import.ActorDone", { name: c.name, actor: actor.name }));
      }
      if (b.dataset.action === "copy") {
        // Download first, so the copied link is a path in the GM's own data folder that keeps working offline.
        if (!isDownloaded(c, await downloaded())) await download(c);
        // A browser may refuse or never answer a clipboard write that comes long after the click (the download took a
        // while, or the tab lost focus): give it 3 s, then point at the path shown in the window instead.
        const copied = await Promise.race([
          game.clipboard.copyPlainText(linkOf(c, await downloaded())).then(() => true, () => false),
          new Promise((r) => { setTimeout(() => r(false), 3000); }),
        ]);
        return copied ? ui.notifications.info(L("Detail.Copied", { name: c.name })) : ui.notifications.warn(L("Detail.CopyBlocked", { name: c.name }));
      }
      if (b.dataset.action === "download") {
        await download(c);
        ui.notifications.info(L("Detail.DownloadedNamed", { name: c.name }));
      } else if (b.dataset.action === "import") {
        const actor = await importSrd(c);
        ui.notifications.info(L("Detail.Imported", { name: c.name, actor: actor.name }));
      } else if (b.dataset.apply) {
        const actor = game.actors.get(b.dataset.apply);
        if (!actor) return;
        // Download first, so the token reads from the GM's own server and keeps working offline.
        if (!isDownloaded(c, await downloaded())) await download(c);
        const placed = await applyArt(c, actor, game.scenes.contents, await downloaded());
        ui.notifications.info(L("Apply.Applied", { name: c.name, actor: actor.name, placed }));
      } else if (b.dataset.restore) {
        const actor = game.actors.get(b.dataset.restore);
        if (!actor) return;
        const placed = await restoreArt(actor, game.scenes.contents);
        ui.notifications.info(L("Apply.Restored", { actor: actor.name, placed }));
      }
    });
  }

  /** Put an item (by uuid) into the table being built. */
  async #addItem(uuid) {
    const it = await itemForUuid(uuid, this.state.itemIndex?.list ?? []);
    const s = this.state.items;
    if (!it) s.msg = L("Items.NotAnItem");
    else { s.msg = addRow(s.draft, it) ? "" : L(s.draft.readonly ? "Dup.ReadOnly" : "Items.AlreadyThere"); s.roll = null; }
    return this.render();
  }

  /** A click in the Item tables tab. */
  async #itemsClick(b) {
    const s = this.state.items, list = this.state.itemIndex?.list ?? [];
    if (b.dataset.itSuggest != null) {
      const it = suggestItems(list, s.text)[0]?.items[Number(b.dataset.itSuggest)];
      s.sugOpen = false;
      return it ? this.#addItem(it.uuid) : undefined;
    }
    const act = b.dataset.itAct;
    if (act === "add") return this.#addItem(b.dataset.uuid);
    if (act === "remove") { removeRow(s.draft, Number(b.dataset.i)); s.roll = null; return this.render(); }
    if (act === "new") { s.draft = newDraft(); s.msg = ""; s.roll = null; return this.render(); }
    if (act === "starter") { s.draft = draftFromStarter(b.dataset.id, list) ?? s.draft; s.msg = ""; s.roll = null; return this.render(); }
    if (act === "open") { s.draft = draftFromTable(game.tables.get(b.dataset.id)) ?? s.draft; s.msg = ""; s.roll = null; return this.render(); }
    if (act === "roll") { s.roll = drawRow(s.draft.rows); return this.render(); }
    if (act === "duplicate") { s.draft = duplicateDraft(s.draft); s.msg = L("Dup.Made", { name: s.draft.name }); s.roll = null; return this.render(); }
    if (act === "shop") { game.journal.get(game.tables.get(s.draft.id)?.flags?.[ID]?.shop)?.sheet?.render(true); return; }
    if (act === "save") {
      return this.#busy(async () => {
        const { table, journal } = await saveDraft(s.draft);
        s.msg = L(journal ? "Items.SavedBoth" : "Items.Saved", { name: table.name });
        ui.notifications.info(s.msg);
      });
    }
    if (act === "delete") {
      const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("Items.DeleteTitle", { name: s.draft.name }) }, content: `<p>${esc(L("Items.DeleteText"))}</p>`, rejectClose: false }).catch(() => false);
      if (!ok) return;
      return this.#busy(async () => { await deleteSaved(s.draft.id); s.draft = newDraft(); });
    }
  }

  /** "Reset to ours": the full rebuild of a pack's documents, after a confirm that says it overwrites the GM's edits. */
  async #resetPack(slug) {
    const pack = (await loadFree()).packs.find((p) => p.slug === slug) ?? (await loadPremium()).packs.find((p) => p.slug === slug);
    if (!pack || !game.user.isGM) return;
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("Toolkit.Adventures.ResetTitle", { name: pack.name }) }, content: `<p>${esc(L("Toolkit.Adventures.ResetText", { name: pack.name }))}</p>`,
      yes: { label: L("Toolkit.Adventures.ResetYes") }, rejectClose: false }).catch(() => false);
    if (ok) return this.#importPack(slug, pack.tier === 0, true);
  }

  /** free: a pack of the free index, found by slug (no Patreon). */
  async #importPack(slug, free = false, reset = false) {
    const pack = free ? (await loadFree()).packs.find((p) => p.slug === slug) : (await loadPremium()).packs.find((p) => p.slug === slug);
    if (!pack) return;
    const s = this.state;
    let made = null, opened = false;
    await this.#busy(async () => {
      s.packBusy = pack.slug;
      try {
        const n = await importPack(pack, { reset, onProgress: (done, total) => { s.progress = L("Import.Progress", { done, total }); this.render(); } });
        autoFx(patronStatus()); // quietly fetch the spell effects the imported items name
        ui.notifications.info(L("Import.PackDone", { name: pack.name, scenes: n.scenes, actors: n.actors, items: n.items, journal: n.journal }));
        if (n.baselineSeeded) ui.notifications.info(L("Import.FirstUpdate"));
        const src = { world: "Import.SrcWorld", compendium: "Import.SrcCompendium", recipe: "Import.SrcRecipe" };
        ui.notifications.info(L("Import.PackSources", { list: n.sources.map((x) => `${x.name} (${L(src[x.from])})`).join(", ") }));
        if (game.user.isGM && n.guide) opened = true;
        else if (free && game.user.isGM && n.pregens?.length) made = n.pregens;
      } finally { s.progress = ""; s.packBusy = null; }
    });
    // After the import is over (the card already reads imported): a pack with a guide opens it (its "assign players" step hands out the characters); one without asks about its characters straight away.
    if (opened) return PackGuideWindow.show(pack.slug);
    if (made && await foundry.applications.api.DialogV2.confirm({ window: { title: L("Assign.Title") }, content: `<p>${esc(L("Import.AssignAsk", { name: pack.name }))}</p>`, rejectClose: false }).catch(() => false)) await openAssign({ actorIds: made });
  }

  async #scanClick(action, list) {
    const s = this.state;
    if (action === "scan") {
      return this.#busy(async () => {
        const rows = scanActors(list, game.actors.contents, game.scenes.contents);
        s.scan = rows.map((r) => r.actor.id);
        s.ticked = defaultTicks(rows);
        s.progress = "";
      });
    }
    const rows = this.#scanRows(list);
    if (action === "scan-all") { s.ticked = defaultTicks(rows); return this.render(); }
    if (action === "scan-none") { s.ticked = new Set(); return this.render(); }
    if (action === "scan-apply") {
      const todo = rows.filter((r) => s.ticked.has(r.actor.id) && r.status !== "ours");
      return this.#busy(async () => {
        const out = await applyRows(todo, game.scenes.contents, { onProgress: (n, total) => { s.progress = L("Scan.Progress", { n, total }); this.render(); } });
        s.progress = "";
        ui.notifications.info(L("Scan.Done", { actors: out.actors, placed: out.placed }));
        if (out.failed.length) {
          for (const f of out.failed) console.error(`${ID} |`, f.actor.name, f.error);
          ui.notifications.warn(L("Scan.Failed", { count: out.failed.length, names: out.failed.map((f) => f.actor.name).join(", ") }));
        }
        s.ticked = new Set([...s.ticked].filter((id) => out.failed.some((f) => f.actor.id === id)));
      });
    }
    if (action === "scan-restore") {
      const todo = rows.filter((r) => s.ticked.has(r.actor.id) && r.actor.flags?.[ID]?.previous);
      return this.#busy(async () => {
        let actors = 0, placed = 0;
        for (const r of todo) {
          try { placed += await restoreArt(r.actor, game.scenes.contents); actors++; s.ticked.delete(r.actor.id); } catch (err) { console.error(`${ID} |`, err); ui.notifications.warn(L("Scan.Failed", { count: 1, names: r.actor.name })); }
        }
        ui.notifications.info(L("Scan.Restored", { actors, placed }));
      });
    }
  }

  /** Run one action with the buttons disabled; report a failure instead of throwing. */
  async #busy(fn) {
    if (this.state.busy) return; // a second click before the buttons show disabled
    this.state.busy = true; await this.render();
    try { await fn(); } catch (err) { console.error(`${ID} |`, err); ui.notifications.error(err.message ?? String(err)); }
    finally { this.state.busy = false; await this.render(); }
  }
}

/** Ask the GM for the code the Patreon "Linked" page shows. Resolves with the text, or null when cancelled. */
async function askCode(wrong) {
  const D = foundry.applications.api.DialogV2;
  try {
    return await D.prompt({
      window: { title: L("Patron.CodeTitle") },
      content: `<p>${esc(L(wrong ? "Patron.CodeWrong" : "Patron.CodeHint"))}</p><input type="text" name="code" autocomplete="one-time-code" spellcheck="false" maxlength="9" placeholder="ABC-DEF" style="font-family:monospace;font-size:20px;letter-spacing:.12em;text-transform:uppercase;text-align:center" autofocus>`,
      ok: { label: L("Patron.CodeOk"), callback: (_e, button) => button.form.elements.code.value.trim() || null },
      rejectClose: false,
    });
  } catch { return null; }
}

/** The catalog status line: "Live catalog: up to date · <when>" with a Check again button. */
function catalogLine(busy) {
  const st = catalogStatus();
  const when = (t) => new Date(t).toLocaleString(game.i18n.lang, { year: "numeric", month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" });
  let cls, text, tip = "";
  if (st.phase) { cls = "work"; text = L(st.phase === "checking" ? "Catalog.Checking" : "Catalog.Downloading"); }
  else if (st.source === "live") { cls = "ok"; text = L("Catalog.UpToDate", { when: when(st.checkedAt) }); tip = L("Catalog.LiveHint") + (st.published ? " " + L("Catalog.Published", { when: when(st.published) }) : ""); }
  else if (st.source === "bundled") { cls = "warn"; text = L("Catalog.Offline"); tip = L("Catalog.Bundled"); }
  else { cls = "off"; text = L("Catalog.TurnedOff"); tip = L("Catalog.Off"); }
  const button = st.source === "off" ? "" : `<button type="button" data-action="check-catalog" ${busy || st.phase ? "disabled" : ""} title="${esc(L("Catalog.CheckHint"))}"><i class="fa-solid fa-arrows-rotate" inert></i> ${esc(L("Catalog.Check"))}</button>`;
  return `<div class="ddt-vault-catalog" aria-live="polite"${tip ? ` title="${esc(tip)}"` : ""}><p>${esc(L("Catalog.Label"))} <span class="ddt-vault-status ${cls}">${esc(text)}</span></p>${button}</div>`;
}

const STYLE = `
.ddt-vault .window-content { padding:0; background:#17151a; color:#e9dfc8; }
.ddt-vault-root { --brass:#c9a35a; --brass-hi:#e0bf7a; --brass-lo:#6b5636; --line:#3a3022; --line-hi:#5b4a2e; --ink:#e9dfc8; --dim:#a89a80; --panel:#1f1b23; --well:#100e12;
  display:flex; flex-direction:column; background:#17151a; color:var(--ink); font-family:var(--font-body, Signika, sans-serif); font-size:14px; }
.ddt-vault-main { height:100%; position:relative; overflow:clip; }
.ddt-vault-root h2, .ddt-vault-legend, .ddt-vault-root legend, .ddt-vault-tabs button { font-family:var(--font-h1, "Modesto Condensed", serif); letter-spacing:.04em; }
.ddt-vault-root button { font-family:inherit; }
.ddt-vault-root p { margin:0; }
.ddt-vault-root .hint { color:var(--dim); font-size:12px; }
.ddt-vault-head { display:flex; justify-content:flex-end; align-items:center; gap:8px; padding:6px 14px; background:#1c1920; border-bottom:1px solid var(--line-hi); }
.ddt-vault-tabs { display:flex; gap:2px; padding:6px 14px 0; background:#1a171d; border-bottom:1px solid var(--line); }
.ddt-vault-tabs button { flex:0 0 auto; width:auto; height:auto; padding:8px 16px 6px; margin-bottom:-1px; background:transparent; border:1px solid transparent; border-bottom:2px solid transparent; border-radius:4px 4px 0 0; color:#b3a78f; font-size:16px; box-shadow:none; }
.ddt-vault-tabs button:hover { color:#f0d08c; background:transparent; }
.ddt-vault-tabs button[aria-selected="true"] { background:#17151a; border-color:var(--line-hi); border-bottom:2px solid var(--brass); color:#f0e2c2; }
.ddt-vault-body { flex:1; min-height:0; display:flex; flex-direction:column; }
.ddt-vault-root button:not(.ddt-vault-tabs button):not(.ddt-vault-grid button):not(.ddt-vault-seg button):not(.ddt-vault-sugg button) { height:34px; padding:0 12px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); }
.ddt-vault-root button:not(:disabled):hover { border-color:var(--brass-hi); }
.ddt-vault-root .ddt-vault-primary { height:40px !important; width:100%; background:linear-gradient(#c9a35a,#a8864a) !important; border:1px solid var(--brass-hi) !important; color:#17151a !important; font-weight:600; box-shadow:inset 0 1px 0 rgba(255,255,255,.35), 0 0 0 3px #2a2318; }
.ddt-vault-root .ddt-vault-quiet { background:transparent !important; border-color:#4a3f30 !important; color:#b3a78f !important; }
.ddt-vault-root select, .ddt-vault-root input[type="search"], .ddt-vault-root input[type="text"] { background:var(--well); border:1px solid #4a3f30; border-radius:4px; color:var(--ink); }
.ddt-vault-root fieldset { margin:0; border:1px solid var(--line); border-radius:4px; padding:6px 10px 10px; }
.ddt-vault-root legend { padding:0 6px; color:var(--brass); font-size:15px; }
.ddt-vault-legend { display:block; color:var(--brass); font-size:15px; margin-bottom:4px; }
.ddt-vault-browse { flex:1; min-height:0; display:grid; grid-template-columns:230px minmax(0,1fr) 300px; }
.ddt-vault-filters { display:flex; flex-direction:column; gap:12px; padding:12px; border-right:1px solid var(--line); overflow:auto; }
.ddt-vault-filters select { width:100%; }
.ddt-vault-search { position:relative; }
.ddt-vault-searchbox { display:flex; align-items:center; gap:8px; padding:0 10px; height:36px; background:var(--well); border:1px solid #4a3f30; border-radius:4px; }
.ddt-vault-searchbox:focus-within { border-color:var(--brass); box-shadow:0 0 0 3px rgba(201,163,90,.15); }
.ddt-vault-searchbox i { color:var(--brass); }
.ddt-vault-root .ddt-vault-searchbox input { flex:1; min-width:0; height:34px; padding:0; background:transparent !important; border:none !important; outline:none !important; box-shadow:none !important; }
.ddt-vault-sugg { position:absolute; left:0; right:0; top:calc(100% + 4px); z-index:10; list-style:none; margin:0; padding:6px 0; background:var(--panel); border:1px solid var(--brass); border-radius:4px; box-shadow:0 10px 24px rgba(0,0,0,.55); max-height:340px; overflow:auto; }
.ddt-vault-sugg-group { padding:6px 12px 2px; font-size:11px; letter-spacing:.08em; text-transform:uppercase; color:var(--dim); }
.ddt-vault-sugg button { display:flex; align-items:center; gap:8px; width:100%; height:auto; padding:6px 12px; background:transparent; border:0; border-radius:0; color:var(--ink); font-size:13px; text-align:left; box-shadow:none; }
.ddt-vault-sugg [aria-selected="true"] button, .ddt-vault-sugg button:hover { background:#2b2430; }
.ddt-vault-sugg-kind { color:var(--brass); font-size:11px; min-width:62px; }
.ddt-vault-sugg-label { flex:1; }
.ddt-vault-sugg-count { color:var(--dim); font-size:12px; }
.ddt-vault-sugg-hint { padding:6px 12px 2px; font-size:11px; color:var(--dim); }
.ddt-vault-seg { display:grid; grid-template-columns:repeat(4, minmax(0,1fr)); border:1px solid #4a3f30; border-radius:4px; overflow:hidden; }
.ddt-vault-seg-inline { display:inline-grid; grid-template-columns:repeat(3, auto); align-self:flex-start; }
.ddt-vault-seg button { height:30px; padding:0 8px; background:transparent; border:0; border-left:1px solid #4a3f30; border-top:1px solid #4a3f30; border-radius:0; margin:-1px 0 0 -1px; color:#c8bca4; font-size:12px; box-shadow:none; }
.ddt-vault-seg button[aria-pressed="true"] { background:var(--brass); color:#17151a; font-weight:600; }
.ddt-vault-check { display:flex; align-items:center; gap:8px; font-size:13px; color:#c8bca4; }
.ddt-vault-check input { accent-color:var(--brass); }
.ddt-vault-count { margin-top:auto !important; font-size:12px; color:var(--dim); }
.ddt-vault-stale { border:1px solid #a8622f; border-radius:4px; padding:8px; font-size:12.5px; background:#26190f; display:flex; flex-direction:column; gap:6px; }
.ddt-vault-stale-inline { flex-direction:row; align-items:center; justify-content:space-between; }
.ddt-vault-gridwrap { display:flex; flex-direction:column; gap:10px; padding:12px; min-height:0; }
.ddt-vault-gridhead { display:flex; align-items:baseline; gap:10px; padding-bottom:8px; border-bottom:1px solid var(--line); }
.ddt-vault-gridhead h2 { margin:0; border:0; font-size:19px; color:#f0e2c2; }
.ddt-vault-gridhead span { font-size:12px; color:var(--dim); }
.ddt-vault-grid { list-style:none; margin:0; padding:2px; display:grid; grid-template-columns:repeat(auto-fill, minmax(118px, 1fr)); gap:10px; overflow:auto; align-content:start; min-height:0; }
.ddt-vault-grid button { position:relative; display:flex; flex-direction:column; align-items:stretch; gap:6px; width:100%; height:auto; padding:6px; background:var(--panel); border:1px solid var(--line); border-radius:4px; color:var(--ink); box-shadow:none; }
.ddt-vault-grid button:hover { border-color:#a8864a; }
.ddt-vault-grid button[aria-pressed="true"] { border-color:var(--brass-hi); box-shadow:0 0 0 2px var(--line-hi), 0 0 14px rgba(224,191,122,.25); }
.ddt-vault-card-art { position:relative; display:block; aspect-ratio:1; border-radius:3px; background:radial-gradient(circle at 50% 55%, #2a2530, #141216 70%); overflow:hidden; }
.ddt-vault-card-art img { border:none; width:100%; height:100%; object-fit:contain; }
.ddt-vault-card-name { font-size:12.5px; line-height:1.15; text-align:center; }
.ddt-vault-have { position:absolute; top:9px; right:9px; color:#6fcf86; filter:drop-shadow(0 0 2px #000); }
.ddt-vault-detail { display:flex; flex-direction:column; gap:10px; padding:12px; border-left:1px solid var(--line); background:#1a171d; overflow:auto; }
.ddt-vault-preview { border:1px solid var(--line-hi); border-radius:4px; padding:6px; background:radial-gradient(circle at 50% 45%, #2c2733, #141216 72%); }
.ddt-vault-preview video, .ddt-vault-preview img { display:block; width:100%; aspect-ratio:1; object-fit:contain; border:none; }
.ddt-vault-dim { filter:grayscale(1) brightness(.55); }
.ddt-vault-title { margin:0; border:0; font-size:22px; color:#f0e2c2; }
.ddt-vault-meta { font-size:12.5px; color:var(--dim); margin-top:2px !important; }
.ddt-vault-tags { list-style:none; margin:0; padding:0; display:flex; flex-wrap:wrap; gap:6px; }
.ddt-vault-tags li { padding:2px 8px; border:1px solid #4a3f30; border-radius:3px; font-size:11.5px; color:#c8bca4; }
.ddt-vault-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.ddt-vault-actions button { flex:1 1 auto; width:auto; }
.ddt-vault-path { display:flex; flex-direction:column; gap:2px; font-size:12px; color:var(--dim); }
.ddt-vault-path input { font-family:monospace; font-size:12px; }
.ddt-vault-apply { display:flex; flex-direction:column; gap:6px; }
.ddt-vault-actors { list-style:none; margin:0; padding:0; }
.ddt-vault-actors li { display:flex; gap:6px; align-items:center; margin:4px 0; }
.ddt-vault-actors li span { flex:1; }
.ddt-vault-actors img { border:none; object-fit:contain; }
.ddt-vault-actors button { flex:0 0 auto; width:auto; height:30px !important; }
.ddt-vault-ok { color:#8fd19e; }
.ddt-vault-catalog { display:flex; align-items:center; gap:8px; font-size:12px; }
.ddt-vault-catalog p { display:flex; align-items:center; gap:6px; padding:3px 10px; border:1px solid var(--line-hi); border-radius:999px; background:#141216; }
.ddt-vault-catalog p::before { content:""; width:7px; height:7px; border-radius:50%; background:currentColor; opacity:.9; }
.ddt-vault-catalog p:has(.ok) { color:#a9d8b2; border-color:#3f6b47; background:#1b2a1f; }
.ddt-vault-catalog p:has(.warn) { color:#e8c27a; }
.ddt-vault-catalog p:has(.work) { color:#8cc4ee; }
.ddt-vault-root .ddt-vault-catalog button { height:26px !important; padding:0 10px !important; font-size:12px; }
.ddt-vault-status { font-weight:500; }
.ddt-vault-scan, .ddt-vault-modules, .ddt-vault-patron { display:flex; flex-direction:column; gap:10px; flex:1; min-height:0; padding:14px; }
.ddt-vault-scan-table { overflow:auto; flex:1; min-height:0; border:1px solid var(--line); border-radius:4px; }
.ddt-vault-scan table, .ddt-vault-modules table { width:100%; border-collapse:collapse; margin:0; background:transparent; border:0; }
.ddt-vault-scan th, .ddt-vault-modules th { background:#1f1b23; color:var(--brass); font-family:var(--font-h1, serif); font-weight:normal; letter-spacing:.04em; text-align:start; padding:6px 8px; border-bottom:1px solid var(--line-hi); }
.ddt-vault-scan td, .ddt-vault-modules td { padding:5px 8px; border-bottom:1px solid #2a2430; vertical-align:middle; text-align:start; }
.ddt-vault-scan img { border:none; object-fit:contain; }
.ddt-vault-root tbody tr { background:transparent; }
.ddt-vault-root tbody tr:nth-child(even) { background:#1c1920; }
tr.ddt-vault-scan-ours td { opacity:0.7; }
tr.ddt-vault-row-ok i { color:#6fcf86; }
tr.ddt-vault-row-warn i { color:#e0a030; }
tr.ddt-vault-row-missing i { color:#e07a6a; }
.ddt-vault-member { display:grid; grid-template-columns:minmax(0,1fr) auto; gap:16px; align-items:center; padding:12px 16px; border:1px solid var(--line-hi); border-radius:6px; background:var(--panel); box-shadow:inset 0 0 0 1px #2a2430; }
.ddt-vault-member-text { display:flex; flex-direction:column; gap:4px; }
.ddt-vault-member-title { font-family:var(--font-h1, serif); font-size:19px; color:#f0e2c2; display:flex; align-items:center; gap:8px; }
.ddt-vault-member-title i { color:var(--brass); font-size:15px; }
.ddt-vault-pill { font-family:var(--font-body, sans-serif); padding:1px 10px; border:1px solid var(--brass); border-radius:999px; background:#2a2318; color:#f0d08c; font-size:12px; font-weight:600; }
.ddt-vault-member-actions { display:flex; gap:8px; align-items:center; }
.ddt-vault-member-actions .ddt-vault-primary { width:auto; padding:0 16px !important; }
.ddt-vault-member-actions a { color:#d9b46a; font-size:13px; }
.ddt-vault-patron-body { flex:1; min-height:0; display:grid; grid-template-columns:minmax(0,1fr) 300px; gap:0; border:1px solid var(--line); border-radius:4px; overflow:hidden; }
.ddt-vault-patron-body .ddt-vault-grid { padding:10px; }
.ddt-vault-import { padding:0 12px 12px; display:flex; flex-direction:column; gap:6px; }
.ddt-vault-packs { border:1px solid var(--line); border-radius:4px; padding:6px 10px 10px; }
.ddt-vault-packs li { display:flex; flex-direction:column; align-items:center; gap:4px; }
.ddt-vault-locked img { filter:grayscale(1) brightness(0.5); }
.ddt-vault-premium { position:absolute; left:50%; top:50%; transform:translate(-50%,-50%) rotate(-10deg); white-space:nowrap; background:#6e2418; color:#f6e7c6; font-size:10.5px; letter-spacing:.1em; text-transform:uppercase; padding:2px 9px; border:1px solid #d9b46a; }
.ddt-vault-macrowrap { flex:1; min-height:0; overflow:auto; display:flex; flex-direction:column; gap:12px; padding:14px; }
.ddt-vault-macrowrap .ddt-vault-macros { padding:0; overflow:visible; }
.ddt-vault-included { margin:0; border:0; font-size:18px; color:var(--brass); }
.ddt-vault-fxwrap { flex:1; min-height:0; display:flex; flex-direction:column; overflow:auto; }
.ddt-vault-fxbar { padding:8px 14px 0; }
.ddt-vault-fxdl { margin:10px 14px 14px; }
.ddt-vault-fxdl summary { cursor:pointer; color:var(--brass); font-size:15px; }
.ddt-vault-packs-note { padding:0 12px 12px; }
.ddt-vault-notice { flex:none; padding:4px 14px; border-top:1px solid var(--line); font-size:10px; line-height:1.3; color:#8f8676; }
@media (prefers-reduced-motion: reduce) { .ddt-vault-root * { transition:none !important; } }
`;

/** One Vault window at a time. */
export function openVault(tab, { attachFor } = {}) {
  forgetDownloads(); // files may have been removed by hand since the last look
  retryLive(); // the live catalog may be reachable again
  const open = foundry.applications.instances?.get(`${ID}-vault`);
  const pre = (a) => { resetParty(a.state.decks.gen); a.state.tab = tab || (open ? a.state.tab : readNav().tab); saveNav(a.state.tab); if (attachFor) { a.state.fxb.attachFor = attachFor; a.state.fxb.msg = L("Coverage.PickHint"); } };
  if (open) { pre(open); return open.render({ force: true }); }
  const app = new VaultApp();
  pre(app);
  return app.render(true);
}

registerWards();
registerLights();
registerFx();
registerAutoFx();
registerWelcome();
registerCalm();
registerLootPile();
registerIcons();
registerNews();
registerFirstSteps();

Hooks.once("init", () => {
  game.settings.register(ID, "folder", {
    name: "DDTVAULT.Settings.Folder", hint: "DDTVAULT.Settings.FolderHint",
    scope: "world", config: true, type: String, default: "ddt-vault/tokens", restricted: true,
  });
  game.settings.register(ID, "live", {
    name: "DDTVAULT.Settings.Live", hint: "DDTVAULT.Settings.LiveHint",
    scope: "world", config: true, type: Boolean, default: true, restricted: true,
    onChange: () => { resetCatalog(); foundry.applications.instances?.get(`${ID}-vault`)?.render(); },
  });
  // The Patreon pass is this browser's own (a client setting): it is never sent to players or saved in the world.
  game.settings.register(ID, "advView", { scope: "client", config: false, type: Object, default: {} });
  game.settings.register(ID, "patron", { scope: "client", config: false, type: Object, default: {} });
  // Per world, one record per imported pack: art delivery mode (download or stream), revision and ticked steps; the guide
  // itself is in the pack's GM-only guide journal so this setting stays small. GM writes only.
  game.settings.register(ID, "packs", { scope: "world", config: false, type: Object, default: {}, restricted: true });
  // The last Automation check apply (old values, for Undo). World scope, so any GM can undo it.
  game.settings.register(ID, BACKUP_KEY, { scope: "world", config: false, type: Object, default: {}, restricted: true });
  // Update check notice: off by default, per client, never sent anywhere; the last problem announced is remembered so it shows once.
  game.settings.register(ID, "updateNotice", { name: "DDTVAULT.Settings.UpdateNotice", hint: "DDTVAULT.Settings.UpdateNoticeHint", scope: "client", config: true, type: Boolean, default: false });
  game.settings.register(ID, "updateNoticeSeen", { scope: "client", config: false, type: String, default: "" });
  // Claim cards: who claimed which hero and the Undo data, written by the GM's client only (players can forge chat flags, not this).
  registerClaimSetting();
  registerArtOrderSetting();
  registerFxSettings();
  // Release or alpha content (hosted lists and files): hidden at release except on an alpha build or with ?ddt-alpha.
  registerChannelSetting();
  // Where this browser was last in the Vault window (tab and Advanced entry), never shared.
  // The first Test of a macro asks for a confirmation; once accepted this browser does not ask again.
  game.settings.register(ID, "macroTestOk", { scope: "client", config: false, type: Boolean, default: false });
  game.settings.register(ID, "navLast", { scope: "client", config: false, type: Object, default: {} });
  // What the ready-made macros draw on: the encounter deck (GM clients only).
  const mod = game.modules.get(ID);
  if (mod) mod.api = { encounter: Object.assign((p) => { const card = drawEncounter({ setting: p.setting, level: p.level, size: p.size, difficulty: p.difficulty, seed: Math.floor(Math.random() * 2 ** 31) }); return card && { card, html: encounterHtml(card) }; }, { settings: SETTING_IDS.map((k) => [k, k[0].toUpperCase() + k.slice(1)]), difficulties: [["easy", "Easy"], ["medium", "Medium"], ["hard", "Hard"], ["deadly", "Deadly"]] }) };
  if (mod) Object.assign(mod.api, { placeParty: (g) => placePartyFlow(g ?? {}), undoPlaceParty: undoPlace });
  game.settings.registerMenu(ID, "vault", {
    name: "DDTVAULT.Title", label: "DDTVAULT.Open", hint: "DDTVAULT.Hint",
    icon: "fa-solid fa-vault", type: VaultApp, restricted: true,
  });
});

/** A Vault button in the Actors sidebar's header, for GMs. */
Hooks.on("renderActorDirectory", (_app, html) => {
  if (!game.user.isGM) return;
  const actions = html.querySelector?.(".header-actions");
  if (!actions || actions.querySelector(`.${ID}-open`)) return;
  const button = document.createElement("button");
  button.type = "button";
  button.className = `${ID}-open`;
  button.innerHTML = `<i class="fa-solid fa-vault" inert></i> <span>${esc(L("Open"))}</span>`;
  button.addEventListener("click", () => openVault());
  actions.append(button);
  // The Toolkit button sits beside it and opens the window straight on the Toolkit tab.
  const tool = document.createElement("button");
  tool.type = "button";
  tool.className = `${ID}-open ${ID}-toolkit`;
  tool.innerHTML = `<i class="fa-solid fa-toolbox" inert></i> <span>${esc(L("Toolkit.Open"))}</span>`;
  tool.addEventListener("click", () => openVault("toolkit"));
  actions.append(tool);
  const adv = document.createElement("button");
  adv.type = "button";
  adv.className = `${ID}-open ${ID}-adventures`;
  adv.innerHTML = `<i class="fa-solid fa-map-location-dot" inert></i> <span>${esc(L("Tab.Adventures"))}</span>`;
  adv.addEventListener("click", () => openVault("adventures"));
  actions.append(adv);
});

/** Renew a GM's Patreon pass once it has run out (about every two weeks), without asking. */
Hooks.once("ready", () => {
  if (!game.user.isGM) return;
  try { installCapture(); } catch { /* the report still works without captured errors */ }
  maybeNotice().catch(() => {});
  // Who is playing changes as players sign in and out: refresh the tabs that show the party.
  Hooks.on("userConnected", () => { if (!game.user.isGM) return; const app = foundry.applications.instances?.get(`${ID}-vault`); if (app && ["decks", "loot"].includes(app.state?.tab)) app.render(); });
  startNews(() => foundry.applications.instances?.get(`${ID}-vault`)?.render());
  autoCheck().then((r) => { if (r === "relink") ui.notifications.warn(L("Patron.Relink")); }).catch(() => {});
});

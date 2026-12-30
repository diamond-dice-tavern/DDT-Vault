/**
 * The Vault window. Browse: filter our token art by book, adventure, type and size; preview a token; copy its link,
 * download it into your data folder, or put it on actors of your choosing (search your Actors tab). Your modules: what
 * the Vault can use in this world. Scan: find every world actor that matches our catalog and put our art on them in one go.
 */
import { ID, L, esc, fold, loadCatalog, filterCreatures, facets, namesOf, nameIndex, matchCreature, downloaded, forgetDownloads, isDownloaded, linkOf, download, applyArt, restoreArt, importSrd, resetCatalog, retryLive, thumbOf, outdated, catalogStatus, onCatalogPhase, checkCatalogNow } from "./catalog.mjs";
import { moduleStatus } from "./modules.mjs";
import { status as patronStatus, unlocked, link as patronLink, check as patronCheck, unlink as patronUnlink, autoCheck, loadPremium, resetPremium } from "./patron.mjs";

const SIZE_KEYS = { tiny: "Tiny", sm: "Small", med: "Medium", lg: "Large", huge: "Huge", grg: "Gargantuan" };
const cr = (v) => (v == null ? "" : v === 0.125 ? "1/8" : v === 0.25 ? "1/4" : v === 0.5 ? "1/2" : String(v));
const sizeLabel = (s) => (SIZE_KEYS[s] ? L(`Size.${SIZE_KEYS[s]}`) : s ?? "");
const REDUCED = () => globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
const FOCUS_KEYS = ["data-focus", "data-filter", "data-pick", "data-tab", "data-action", "data-apply", "data-restore", "data-scan-tick"];
const thumb = (c) => thumbOf(c);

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

export class VaultApp extends foundry.applications.api.ApplicationV2 {
  static DEFAULT_OPTIONS = {
    id: `${ID}-vault`,
    classes: ["ddt-vault"],
    window: { title: "DDTVAULT.Title", icon: "fa-solid fa-vault", resizable: true },
    position: { width: 1000, height: 720 },
  };

  state = { tab: "browse", text: "", book: "", adventure: "", type: "", size: "", inWorld: false, slug: null, actorText: "", busy: false, scan: null, ticked: new Set(), progress: "" };

  async _renderHTML() {
    const [list, have, prem] = await Promise.all([loadCatalog(), downloaded(), this.state.tab === "patron" ? loadPremium() : null]);
    const root = document.createElement("div");
    root.className = "ddt-vault-root";
    const tabs = [["browse", "fa-images", "Tab.Browse"], ["scan", "fa-magnifying-glass", "Tab.Scan"], ["modules", "fa-puzzle-piece", "Tab.Modules"], ["patron", "fa-crown", "Tab.Patron"]];
    root.innerHTML = `<style>${STYLE}</style>
      <nav class="ddt-vault-tabs" role="tablist">${tabs.map(([t, icon, label]) => `<button type="button" role="tab" data-tab="${t}" aria-selected="${this.state.tab === t}"><i class="fa-solid ${icon}" inert></i> ${esc(L(label))}</button>`).join("")}</nav>
      ${this.state.tab === "browse" ? this.#browse(list, have) : this.state.tab === "scan" ? this.#scan(list) : this.state.tab === "patron" ? this.#patron(prem, have) : this.#modules()}
      <p class="ddt-vault-notice hint">${esc(L("Notice"))}</p>`;
    return root;
  }

  _replaceHTML(result, content) {
    // Keep keyboard focus on the same control, and keep the preview playing when the picked token did not change.
    const a = document.activeElement, caret = a?.selectionStart;
    const key = a && content.contains(a) ? FOCUS_KEYS.map((k) => a.getAttribute(k) != null && `[${k}="${CSS.escape(a.getAttribute(k))}"]`).find(Boolean) : null;
    const oldVideo = content.querySelector("video[data-slug]"), newVideo = result.querySelector("video[data-slug]");
    if (oldVideo && newVideo && oldVideo.dataset.slug === newVideo.dataset.slug && oldVideo.getAttribute("src") === newVideo.getAttribute("src")) newVideo.replaceWith(oldVideo);
    content.replaceChildren(result);
    if (key) { const el = content.querySelector(key); el?.focus(); if (caret != null && el?.setSelectionRange) el.setSelectionRange(caret, caret); }
  }

  #browse(list, have) {
    const s = this.state, f = facets(list);
    const worldNames = s.inWorld ? new Set(game.actors.contents.map((a) => fold(a.name))) : null;
    const shown = filterCreatures(list, { ...s, inWorld: worldNames });
    const pick = list.find((c) => c.slug === s.slug) ?? null;
    const stale = staleActors(list, game.actors.contents);
    const opt = (key, values, label, fmt = (v) => v) => `<label>${esc(L(label))}<select data-filter="${key}"><option value="">${esc(L("Filter.Any"))}</option>${values.map((v) => `<option value="${esc(v)}" ${s[key] === v ? "selected" : ""}>${esc(fmt(v))}</option>`).join("")}</select></label>`;
    return `<section class="ddt-vault-browse">
      <aside class="ddt-vault-filters">
        <label>${esc(L("Filter.Search"))}<input type="search" data-filter="text" data-focus="text" value="${esc(s.text)}" placeholder="${esc(L("Filter.SearchHint"))}"></label>
        ${opt("book", f.books, "Filter.Book")}${opt("adventure", f.adventures, "Filter.Adventure")}${opt("type", f.types, "Filter.Type", (v) => v[0].toUpperCase() + v.slice(1))}${opt("size", f.sizes, "Filter.Size", sizeLabel)}
        <label class="ddt-vault-check"><input type="checkbox" data-filter="inWorld" ${s.inWorld ? "checked" : ""}> ${esc(L("Filter.InWorld"))}</label>
        <p class="hint" aria-live="polite">${esc(L("Filter.Count", { shown: shown.length, total: list.length }))}</p>
        ${catalogLine(s.busy)}
        ${stale.length ? `<div class="ddt-vault-stale"><p>${esc(L("Update.Count", { count: stale.length }))}</p><button type="button" data-action="update-all" ${s.busy ? "disabled" : ""}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Update.All"))}</button></div>` : ""}
      </aside>
      <ul class="ddt-vault-grid" aria-label="${esc(L("Grid.Label"))}">${shown.map((c) => `<li><button type="button" data-pick="${esc(c.slug)}" aria-pressed="${c.slug === s.slug}" aria-label="${esc(isDownloaded(c, have) ? L("Grid.Downloaded", { name: c.name }) : c.name)}">
          <img src="${esc(thumb(c))}" alt="" loading="lazy" width="96" height="96">${isDownloaded(c, have) ? `<i class="fa-solid fa-circle-down ddt-vault-have" inert aria-hidden="true"></i>` : ""}
          <span>${esc(c.name)}</span></button></li>`).join("") || `<li class="hint">${esc(L("Grid.None"))}</li>`}</ul>
      <aside class="ddt-vault-detail">${pick ? this.#detail(pick, have) : `<p class="hint">${esc(L("Detail.Pick"))}</p>`}</aside>
    </section>`;
  }

  #detail(c, have) {
    const s = this.state, got = isDownloaded(c, have);
    const meta = [c.type && c.type[0].toUpperCase() + c.type.slice(1), sizeLabel(c.size), c.cr != null && L("Detail.CR", { cr: cr(c.cr) })].filter(Boolean).join(" · ");
    const choices = actorChoices(c, game.actors.contents, s.actorText);
    return `<h2>${esc(c.name)}</h2>
      ${linkOf(c, have) ? `<video data-slug="${esc(c.slug)}" src="${esc(linkOf(c, have))}" poster="${esc(thumb(c))}" ${REDUCED() ? "controls" : "autoplay"} muted loop playsinline aria-label="${esc(L("Detail.Preview", { name: c.name }))}"></video>`
    : `<img class="ddt-vault-still" src="${esc(thumb(c))}" alt="${esc(L("Detail.Preview", { name: c.name }))}">`}
      <p>${esc(meta)}</p>
      ${c.books?.length ? `<p class="hint">${esc(L("Detail.Books"))}: ${esc(c.books.join(", "))}</p>` : ""}
      ${c.adventures?.length ? `<p class="hint">${esc(L("Detail.Adventures"))}: ${esc(c.adventures.join(", "))}</p>` : ""}
      <div class="ddt-vault-actions">
        <button type="button" data-action="copy" ${s.busy ? "disabled" : ""} title="${esc(L("Detail.CopyHint"))}"><i class="fa-solid fa-link" inert></i> ${esc(L("Detail.Copy"))}</button>
        ${c.srd ? `<button type="button" data-action="import" ${s.busy ? "disabled" : ""}><i class="fa-solid fa-file-import" inert></i> ${esc(L("Detail.Import"))}</button>` : ""}
        ${got ? `<span class="ddt-vault-ok"><i class="fa-solid fa-circle-check" inert></i> ${esc(L("Detail.Downloaded"))}</span>`
    : `<button type="button" data-action="download" ${s.busy ? "disabled" : ""}><i class="fa-solid fa-download" inert></i> ${esc(L("Detail.Download"))}</button>`}
      </div>
      ${got ? `<label class="ddt-vault-path">${esc(L("Detail.Path"))}<input type="text" readonly data-path value="${esc(linkOf(c, have))}"></label>` : ""}
      <h3>${esc(L("Apply.Title"))}</h3>
      <p class="hint">${esc(L("Apply.Hint"))}</p>
      <input type="search" data-actor-search data-focus="actor" value="${esc(s.actorText)}" placeholder="${esc(L("Apply.Search"))}" aria-label="${esc(L("Apply.Search"))}">
      <ul class="ddt-vault-actors">${choices.map(({ actor, match }) => {
    const ours = actor.flags?.[ID]?.art === c.slug && !outdated(c, actor), old = outdated(c, actor), prev = actor.flags?.[ID]?.previous;
    return `<li><img src="${esc(actor.prototypeToken?.texture?.src?.match(/\.(webm|mp4)$/i) ? actor.img : actor.prototypeToken?.texture?.src || actor.img)}" alt="" width="32" height="32">
          <span>${esc(actor.name)}${match ? ` <em>(${esc(L("Apply.Match"))})</em>` : ""}</span>
          ${ours ? `<span class="ddt-vault-ok">${esc(L("Apply.Done"))}</span>`
    : old ? `<button type="button" data-apply="${esc(actor.id)}" ${s.busy ? "disabled" : ""} title="${esc(L("Update.Hint"))}" aria-label="${esc(L("Update.ButtonNamed", { actor: actor.name }))}"><i class="fa-solid fa-rotate" inert></i> ${esc(L("Update.Button"))}</button>`
    : `<button type="button" data-apply="${esc(actor.id)}" ${s.busy ? "disabled" : ""} aria-label="${esc(L("Apply.ButtonNamed", { name: c.name, actor: actor.name }))}">${esc(L("Apply.Button"))}</button>`}
          ${prev ? `<button type="button" data-restore="${esc(actor.id)}" ${s.busy ? "disabled" : ""} title="${esc(L("Apply.RestoreHint"))}" aria-label="${esc(L("Apply.RestoreNamed", { actor: actor.name }))}">${esc(L("Apply.Restore"))}</button>` : ""}</li>`;
  }).join("") || `<li class="hint">${esc(L(s.actorText ? "Apply.NoHits" : "Apply.NoMatch"))}</li>`}</ul>`;
  }

  /** The Patron tab: the Patreon link, then our premium creations (greyed out with a label until the tier is in reach). */
  #patron(prem, have) {
    const s = this.state, st = patronStatus(), off = s.busy ? "disabled" : "";
    const tierName = (lv) => prem.tiers.find((t) => t.level === lv)?.title ?? L("Patron.Level", { level: lv });
    const when = (t) => new Date(t).toLocaleDateString(game.i18n.lang, { year: "numeric", month: "long", day: "numeric" });
    const line = !st.linked ? L("Patron.NotLinked") : st.level < 0 ? L("Patron.NotMember") : st.expired ? L("Patron.Expired")
      : L("Patron.Linked", { tier: st.level === 0 ? L("Patron.Free") : tierName(st.level), date: when(st.exp) });
    const pick = prem.creatures.find((c) => c.slug === s.slug) ?? null;
    return `<section class="ddt-vault-patron">
      <div class="ddt-vault-patron-head">
        <p>${esc(L("Patron.Intro"))}</p>
        <p class="ddt-vault-patron-status" aria-live="polite"><i class="fa-solid ${st.linked && !st.expired && st.level >= 0 ? "fa-circle-check" : "fa-circle-info"}" inert></i> ${esc(line)}</p>
        <div class="ddt-vault-actions">
          ${st.linked ? `<button type="button" data-action="patron-check" ${off}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Patron.Check"))}</button>
          <button type="button" data-action="patron-unlink" ${off}>${esc(L("Patron.Unlink"))}</button>`
    : `<button type="button" data-action="patron-link" ${off}><i class="fa-brands fa-patreon" inert></i> ${esc(L("Patron.Link"))}</button>`}
          <a href="https://www.patreon.com/cw/DiamondDiceTavern" target="_blank" rel="noopener">${esc(L("Patron.Join"))}</a>
        </div>
        <p class="hint">${esc(L("Patron.Keep"))}</p>
      </div>
      ${prem.creatures.length ? `<div class="ddt-vault-browse ddt-vault-patron-body">
        <ul class="ddt-vault-grid" aria-label="${esc(L("Patron.Grid"))}">${prem.creatures.map((c) => { const open = unlocked(c, st); return `<li class="${open ? "" : "ddt-vault-locked"}"><button type="button" data-pick="${esc(c.slug)}" aria-pressed="${c.slug === s.slug}" aria-label="${esc(open ? c.name : L("Patron.LockedNamed", { name: c.name, tier: tierName(c.tier) }))}">
          <img src="${esc(thumb(c))}" alt="" loading="lazy" width="96" height="96">${open ? (isDownloaded(c, have) ? `<i class="fa-solid fa-circle-down ddt-vault-have" inert aria-hidden="true"></i>` : "") : `<span class="ddt-vault-premium" aria-hidden="true">${esc(L("Patron.Premium"))}</span>`}
          <span>${esc(c.name)}</span></button></li>`; }).join("")}</ul>
        <div class="ddt-vault-detail">${!pick ? `<p class="hint">${esc(L("Patron.Pick"))}</p>`
    : unlocked(pick, st) || isDownloaded(pick, have) ? this.#detail(pick, have)
      : `<h2>${esc(pick.name)}</h2><img class="ddt-vault-still" src="${esc(thumb(pick))}" alt=""><p>${esc(L("Patron.Needs", { tier: tierName(pick.tier) }))}</p>`}</div>
      </div>` : `<p class="hint">${esc(L("Patron.Soon"))}</p>`}
    </section>`;
  }

  /** The scan results, rebuilt from the world each render so statuses follow applies and restores. */
  #scanRows(list) {
    const bySlug = new Map(list.map((c) => [c.slug, c]));
    const wanted = new Map((this.state.scan ?? []).map((id) => [id, true]));
    return scanActors(list, game.actors.contents.filter((a) => wanted.has(a.id)), game.scenes.contents).filter((r) => bySlug.has(r.c.slug));
  }

  #scan(list) {
    const s = this.state, rows = s.scan ? this.#scanRows(list) : [];
    const ticked = rows.filter((r) => s.ticked.has(r.actor.id));
    const applyN = ticked.filter((r) => r.status !== "ours").length, restoreN = ticked.filter((r) => r.actor.flags?.[ID]?.previous).length;
    const off = s.busy ? "disabled" : "";
    const art = (r) => (r.actor.img || "icons/svg/mystery-man.svg");
    const head = ["Tick", "Current", "Ours", "Actor", "Creature", "Placed", "Status"].map((k) => `<th scope="col">${esc(L(`Scan.Head.${k}`))}</th>`).join("");
    return `<section class="ddt-vault-scan">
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
    const root = this.element;
    if (root.dataset.wired) return;
    root.dataset.wired = "1"; // listeners sit on the window, which survives re-renders
    root.addEventListener("click", (e) => this.#click(e));
    root.addEventListener("input", (e) => this.#input(e));
    root.addEventListener("change", (e) => this.#input(e));
    root.addEventListener("focusin", (e) => { if (e.target.matches?.("input[data-path]")) e.target.select(); });
  }

  #input(e) {
    const t = e.target;
    if (t.dataset.filter) {
      if (t.type === "search" && e.type === "change") return; // typing already re-rendered
      this.state[t.dataset.filter] = t.type === "checkbox" ? t.checked : t.value;
      if (t.type === "search") this.#soon(); else this.render();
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
    this.#unwatch?.(); this.#unwatch = undefined;
  }

  /** Re-render once typing pauses (150 ms), not on every keystroke. */
  #timer;
  #soon() {
    clearTimeout(this.#timer);
    this.#timer = setTimeout(() => this.render(), 150);
  }

  async #click(e) {
    const b = e.target.closest("button");
    if (!b || b.disabled) return;
    const list = await loadCatalog();
    const c = this.state.tab === "patron" ? (await loadPremium()).creatures.find((x) => x.slug === this.state.slug) : list.find((x) => x.slug === this.state.slug);
    if (b.dataset.tab) { this.state.tab = b.dataset.tab; this.state.slug = null; return this.render(); }
    if (b.dataset.action === "patron-link") {
      return this.#busy(async () => {
        try { await patronLink(); }
        catch (e) { return ui.notifications.warn(L(e.message === "popup" ? "Patron.Popup" : e.message === "closed" ? "Patron.Closed" : "Patron.Timeout")); }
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
      return this.#busy(async () => {
        let actors = 0, placed = 0;
        for (const { actor, c: entry } of staleActors(list, game.actors.contents)) {
          if (!isDownloaded(entry, await downloaded())) await download(entry);
          placed += await applyArt(entry, actor, game.scenes.contents, await downloaded());
          actors++;
        }
        ui.notifications.info(L("Update.Done", { actors, placed }));
      });
    }
    if (b.dataset.action?.startsWith("scan")) return this.#scanClick(b.dataset.action, list);
    if (!c) return;
    await this.#busy(async () => {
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
.ddt-vault-root { display:flex; flex-direction:column; gap:8px; height:100%; }
.ddt-vault-tabs { display:flex; gap:6px; }
.ddt-vault-tabs button { flex:0 0 auto; width:auto; }
.ddt-vault-tabs button[aria-selected="true"] { outline:2px solid var(--color-warm-2, #c9593f); }
.ddt-vault-browse { display:grid; grid-template-columns:190px 1fr 300px; gap:10px; flex:1; min-height:0; }
.ddt-vault-filters { display:flex; flex-direction:column; gap:8px; overflow:auto; }
.ddt-vault-filters label { display:flex; flex-direction:column; gap:2px; font-size:0.85em; }
.ddt-vault-filters .ddt-vault-check { flex-direction:row; align-items:center; gap:6px; }
.ddt-vault-grid { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(110px, 1fr)); gap:8px; overflow:auto; align-content:start; }
.ddt-vault-grid button { position:relative; display:flex; flex-direction:column; align-items:center; gap:4px; height:auto; padding:6px; width:100%; }
.ddt-vault-grid button[aria-pressed="true"] { outline:2px solid var(--color-warm-2, #c9593f); }
.ddt-vault-grid img { border:none; width:96px; height:96px; object-fit:contain; }
.ddt-vault-grid span { font-size:0.8em; line-height:1.15; text-align:center; }
.ddt-vault-stale { border:1px solid var(--color-warm-2, #c9593f); border-radius:4px; padding:6px; font-size:0.85em; }
.ddt-vault-stale p { margin:0 0 4px; }
.ddt-vault-path { display:flex; flex-direction:column; gap:2px; font-size:0.8em; margin-top:6px; }
.ddt-vault-path input { font-family:monospace; font-size:0.95em; }
.ddt-vault-catalog { font-size:0.85em; display:flex; flex-direction:column; gap:4px; }
.ddt-vault-catalog p { margin:0; }
.ddt-vault-status.ok { color:#4caf50; font-weight:bold; }
.ddt-vault-status.work { color:#4fa3e0; font-style:italic; }
.ddt-vault-status.warn { color:#e0a040; }
.ddt-vault-status.off { opacity:0.75; }
.ddt-vault-have { position:absolute; top:4px; right:4px; color:#4caf50; }
.ddt-vault-detail { overflow:auto; }
.ddt-vault-detail video { width:100%; aspect-ratio:1; object-fit:contain; background:rgba(0,0,0,0.35); border-radius:4px; }
.ddt-vault-actions { display:flex; gap:6px; align-items:center; flex-wrap:wrap; }
.ddt-vault-actions button { width:auto; flex:0 0 auto; }
.ddt-vault-actors { list-style:none; margin:6px 0 0; padding:0; }
.ddt-vault-actors li { display:flex; gap:6px; align-items:center; margin:4px 0; }
.ddt-vault-actors li span { flex:1; }
.ddt-vault-actors img { border:none; object-fit:contain; }
.ddt-vault-actors button { width:auto; flex:0 0 auto; }
.ddt-vault-ok { color:#4caf50; }
.ddt-vault-scan { display:flex; flex-direction:column; gap:6px; flex:1; min-height:0; }
.ddt-vault-scan p { margin:0; }
.ddt-vault-scan-table { overflow:auto; flex:1; min-height:0; }
.ddt-vault-scan table { width:100%; }
.ddt-vault-scan td, .ddt-vault-scan th { padding:3px 6px; text-align:start; vertical-align:middle; }
.ddt-vault-scan img { border:none; object-fit:contain; }
tr.ddt-vault-scan-ours td { opacity:0.7; }
.ddt-vault-modules table { width:100%; }
.ddt-vault-modules td, .ddt-vault-modules th { padding:6px; vertical-align:top; text-align:start; }
tr.ddt-vault-row-ok i { color:#4caf50; }
tr.ddt-vault-row-warn i { color:#e0a030; }
tr.ddt-vault-row-missing i { color:#d9534f; }
.ddt-vault-notice { margin:0; font-size:0.7em; line-height:1.3; opacity:0.6; }
.ddt-vault-patron { display:flex; flex-direction:column; gap:8px; flex:1; min-height:0; }
.ddt-vault-patron-head p { margin:4px 0; }
.ddt-vault-patron-status i { color:#d9a441; }
.ddt-vault-patron-body { grid-template-columns:1fr 300px; flex:1; min-height:0; }
.ddt-vault-locked img { filter:grayscale(1) brightness(0.55); }
.ddt-vault-locked button { position:relative; }
.ddt-vault-premium { position:absolute; left:50%; top:38%; transform:translate(-50%,-50%) rotate(-12deg); background:#7a2a1d; color:#f3e2c0; font-size:11px; letter-spacing:.08em; text-transform:uppercase; padding:2px 8px; border:1px solid #d9a441; }
.ddt-vault-still { width:100%; max-width:320px; }
`;

/** One Vault window at a time. */
export function openVault() {
  forgetDownloads(); // files may have been removed by hand since the last look
  retryLive(); // the live catalog may be reachable again
  const open = foundry.applications.instances?.get(`${ID}-vault`);
  if (open) return open.render({ force: true });
  return new VaultApp().render(true);
}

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
  game.settings.register(ID, "patron", { scope: "client", config: false, type: Object, default: {} });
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
});

/** Renew a GM's Patreon pass once it has run out (about every two weeks), without asking. */
Hooks.once("ready", () => {
  if (!game.user.isGM) return;
  autoCheck().then((r) => { if (r === "relink") ui.notifications.warn(L("Patron.Relink")); }).catch(() => {});
});

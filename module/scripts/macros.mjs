/**
 * Advanced > Macros: a library of ready macros a GM adds to the hotbar in one click, or copies to edit.
 *
 * Each macro is written below as a plain function (so eslint checks it and the tests can run it), then turned into the script text
 * of a Foundry script Macro. A macro only touches what the user controls or owns, checks isGM before anything that changes the
 * scene or the world, plays one of our effects when Sequencer and the effect are there and works without them, and never writes
 * a world setting. The hotbar and the Macro document are made by the GM's own client, like any macro a GM makes by hand.
 * Everything above the "Foundry side" line is pure.
 */
import { ID, L, esc, fold } from "./catalog.mjs";

/* ---------------------------------------------------------------- the scripts (each body runs as a script Macro) */

/** Light a torch: 20 ft bright, 40 ft dim on every token you control; run it again to put the torch out. */
async function torch() {
  const toks = canvas.tokens.controlled.filter((t) => t.document.isOwner);
  if (!toks.length) return ui.notifications.warn("Select one or more of your tokens first.");
  const has = (k) => { try { return !!globalThis.Sequencer?.Database?.entryExists?.(k); } catch { return false; } };
  for (const t of toks) {
    const doc = t.document;
    if (doc.getFlag("ddt-vault", "torch")) {
      await doc.update({ light: doc.getFlag("ddt-vault", "torchPrev") ?? { bright: 0, dim: 0 }, "flags.ddt-vault.torch": new foundry.data.operators.ForcedDeletion(), "flags.ddt-vault.torchPrev": new foundry.data.operators.ForcedDeletion() });
    } else {
      if (has("ddt-vault.pulse.ember")) new globalThis.Sequence().effect().file("ddt-vault.pulse.ember").atLocation(t).scaleToObject(2).play();
      await doc.update({ light: { bright: 20, dim: 40, color: "#ff9a3c", alpha: 0.25, animation: { type: "torch", speed: 3, intensity: 3 } }, "flags.ddt-vault.torch": true, "flags.ddt-vault.torchPrev": foundry.utils.deepClone(doc._source.light) });
    }
  }
}

/** Teleport to a click: target a token (T), run the macro, click the spot. GM only. */
async function teleport() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can teleport tokens.");
  const toks = game.user.targets.size ? [...game.user.targets] : [...canvas.tokens.controlled];
  if (!toks.length) return ui.notifications.warn("Target or select a token first.");
  const has = (k) => { try { return !!globalThis.Sequencer?.Database?.entryExists?.(k); } catch { return false; } };
  const fx = (at) => { if (has("ddt-vault.burst.violet")) new globalThis.Sequence().effect().file("ddt-vault.burst.violet").atLocation(at).scale(0.9).play(); };
  const spot = await new Promise((resolve) => {
    ui.notifications.info("Click where the token should appear (Escape to cancel).");
    const done = (p) => { canvas.stage.off("pointerdown", onClick); document.removeEventListener("keydown", onKey); resolve(p); };
    const onClick = (e) => done(e.getLocalPosition(canvas.stage));
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    canvas.stage.on("pointerdown", onClick);
    document.addEventListener("keydown", onKey);
  });
  if (!spot) return;
  const at = canvas.grid.getSnappedPoint(spot, { mode: CONST.GRID_SNAPPING_MODES.CENTER });
  for (const t of toks) {
    fx(t.center);
    await t.document.update({ x: at.x - t.w / 2, y: at.y - t.h / 2 }, { animate: false });
    fx(at);
  }
}

/** Place the party: the heroes who are playing (Vault: Primary Party, users signed in, tokens here) go around the spot you click. GM only. */
async function placeParty() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can place the party.");
  const api = game.modules.get("ddt-vault")?.api;
  if (!api?.placeParty) return ui.notifications.warn("The Diamond Dice Tavern Vault is not active.");
  try {
    const r = await api.placeParty();
    if (r) ui.notifications.info(`Placed ${r.created}, moved ${r.moved}${r.skipped.length ? `, no room or kept: ${r.skipped.join(", ")}` : ""}. Undo place is in the Vault's Random encounter tab.`);
  } catch (err) { ui.notifications.warn(err.message); }
}

/** Toggle darkvision (60 ft) on the tokens you control; run it again to put their old sight back. */
async function darkvision() {
  const toks = canvas.tokens.controlled.filter((t) => t.document.isOwner);
  if (!toks.length) return ui.notifications.warn("Select one or more of your tokens first.");
  for (const t of toks) {
    const doc = t.document;
    if (doc.getFlag("ddt-vault", "darkvision")) {
      const prev = doc.getFlag("ddt-vault", "darkvisionPrev") ?? { visionMode: "basic", range: 0 };
      await doc.update({ "sight.visionMode": prev.visionMode, "sight.range": prev.range, "flags.ddt-vault.darkvision": new foundry.data.operators.ForcedDeletion(), "flags.ddt-vault.darkvisionPrev": new foundry.data.operators.ForcedDeletion() });
    } else {
      const prev = { visionMode: doc._source.sight.visionMode, range: doc._source.sight.range };
      await doc.update({ "sight.enabled": true, "sight.visionMode": "darkvision", "sight.range": 60, "flags.ddt-vault.darkvision": true, "flags.ddt-vault.darkvisionPrev": prev });
    }
  }
}

/** Pick one of your downloaded effects and play it once on the tokens you control. */
async function playEffect() {
  const S = globalThis.Sequencer;
  if (!S?.Database) return ui.notifications.warn("Sequencer is not active, so there is nothing to play.");
  const toks = canvas.tokens.controlled.filter((t) => t.document.isOwner);
  if (!toks.length) return ui.notifications.warn("Select one or more of your tokens first.");
  const keys = [...new Set((S.Database.flattenedEntries ?? []).filter((e) => e.startsWith("ddt-vault.") && !e.startsWith("ddt-vault.sound.")).map((e) => e.split(".").slice(0, 3).join(".")))].sort();
  if (!keys.length) return ui.notifications.warn("No Diamond Dice Tavern effects are downloaded yet. Open the Vault, then Advanced, then Effects.");
  const key = await foundry.applications.api.DialogV2.prompt({
    window: { title: "Play an effect" },
    content: `<p><select name="fx">${keys.map((k) => `<option value="${k}">${k.replace("ddt-vault.", "")}</option>`).join("")}</select></p>`,
    ok: { label: "Play", callback: (_e, button) => button.form.elements.fx.value },
    rejectClose: false,
  });
  if (!key) return;
  for (const t of toks) new globalThis.Sequence().effect().file(key).atLocation(t).scaleToObject(2.5).play();
}

/** Open or close the door nearest the cursor (within about half a square); a locked door only says so. GM only. */
async function door() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can open doors from a macro.");
  const p = canvas.mousePosition, reach = canvas.grid.size * 0.6;
  const near = (w) => {
    const [x0, y0, x1, y1] = w.document.c, dx = x1 - x0, dy = y1 - y0, len = dx * dx + dy * dy;
    const u = len ? Math.max(0, Math.min(1, ((p.x - x0) * dx + (p.y - y0) * dy) / len)) : 0;
    return Math.hypot(p.x - (x0 + u * dx), p.y - (y0 + u * dy));
  };
  const doors = canvas.walls.placeables.filter((w) => w.document.door > 0 && near(w) <= reach).sort((a, b) => near(a) - near(b));
  if (!doors.length) return ui.notifications.warn("No door under the cursor.");
  const S = CONST.WALL_DOOR_STATES, doc = doors[0].document;
  if (doc.ds === S.LOCKED) return ui.notifications.info("That door is locked.");
  await doc.update({ ds: doc.ds === S.OPEN ? S.CLOSED : S.OPEN });
}

/** Draw a random encounter from a Vault deck and whisper the card to the GM. GM only. */
async function encounter() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can draw encounters.");
  const api = game.modules.get("ddt-vault")?.api;
  if (!api?.encounter) return ui.notifications.warn("The Diamond Dice Tavern Vault is not active.");
  const pcs = game.actors.filter((a) => a.type === "character" && a.hasPlayerOwner);
  const level = Math.max(1, Math.round(pcs.reduce((n, a) => n + (a.system.details?.level ?? 1), 0) / (pcs.length || 1)));
  const opt = (list, pick) => list.map(([v, label]) => `<option value="${v}"${v === pick ? " selected" : ""}>${label}</option>`).join("");
  const form = await foundry.applications.api.DialogV2.prompt({
    window: { title: "Random encounter" },
    content: `<p><label>Setting <select name="setting">${opt(api.encounter.settings, "forest")}</select></label></p>
      <p><label>Party level <input type="number" name="level" min="1" max="20" value="${level}"></label>
      <label>Party size <input type="number" name="size" min="1" max="8" value="${Math.min(8, pcs.length || 4)}"></label></p>
      <p><label>Difficulty <select name="difficulty">${opt(api.encounter.difficulties, "medium")}</select></label></p>`,
    ok: { label: "Draw", callback: (_e, button) => Object.fromEntries(new FormData(button.form)) },
    rejectClose: false,
  });
  if (!form) return;
  const card = api.encounter(form);
  if (!card) return ui.notifications.warn("Nothing fits that setting and budget. Try another difficulty.");
  await ChatMessage.create({ content: card.html, whisper: game.users.filter((u) => u.isGM).map((u) => u.id), speaker: { alias: "Encounter deck" } });
}

/** Roll one of your Vault item tables and post the result to chat. GM only. */
async function itemTable() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can roll item tables.");
  const tables = game.tables.filter((t) => t.getFlag("ddt-vault", "itemTable"));
  if (!tables.length) return ui.notifications.warn("No item tables yet. Open the Vault, then Advanced, then Toolkit, then Item tables, and save one as a roll table.");
  const id = await foundry.applications.api.DialogV2.prompt({
    window: { title: "Roll an item table" },
    content: `<p><select name="table">${tables.map((t) => `<option value="${t.id}">${foundry.utils.escapeHTML?.(t.name) ?? t.name}</option>`).join("")}</select></p>`,
    ok: { label: "Roll", callback: (_e, button) => button.form.elements.table.value },
    rejectClose: false,
  });
  if (id) await game.tables.get(id)?.draw();
}

/** Click the map: a glowing rune and a ping show everyone where to look. */
async function markSpot() {
  const has = (k) => { try { return !!globalThis.Sequencer?.Database?.entryExists?.(k); } catch { return false; } };
  const spot = await new Promise((resolve) => {
    ui.notifications.info("Click the spot to mark (Escape to cancel).");
    const done = (p) => { canvas.stage.off("pointerdown", onClick); document.removeEventListener("keydown", onKey); resolve(p); };
    const onClick = (e) => done(e.getLocalPosition(canvas.stage));
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    canvas.stage.on("pointerdown", onClick);
    document.addEventListener("keydown", onKey);
  });
  if (!spot) return;
  if (has("ddt-vault.disk.gold")) new globalThis.Sequence().effect().file("ddt-vault.disk.gold").atLocation(spot).scale(0.8).fadeOut(1500).play();
  await canvas.ping(spot);
}

/** Hide or reveal the selected tokens with a short shimmer. GM only. */
async function shimmer() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can hide or reveal tokens.");
  const toks = canvas.tokens.controlled;
  if (!toks.length) return ui.notifications.warn("Select one or more tokens first.");
  const has = (k) => { try { return !!globalThis.Sequencer?.Database?.entryExists?.(k); } catch { return false; } };
  for (const t of toks) {
    if (has("ddt-vault.glint.silver")) new globalThis.Sequence().effect().file("ddt-vault.glint.silver").atLocation(t).scaleToObject(2).play();
    await t.document.update({ hidden: !t.document.hidden });
  }
}

/** Drop a campfire light where you click; click within a square of one again to take it away. GM only. */
async function dropLight() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can place lights.");
  const spot = await new Promise((resolve) => {
    ui.notifications.info("Click where the light goes, or on one of these lights to remove it (Escape to cancel).");
    const done = (p) => { canvas.stage.off("pointerdown", onClick); document.removeEventListener("keydown", onKey); resolve(p); };
    const onClick = (e) => done(e.getLocalPosition(canvas.stage));
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    canvas.stage.on("pointerdown", onClick);
    document.addEventListener("keydown", onKey);
  });
  if (!spot) return;
  const mine = canvas.scene.lights.filter((l) => l.getFlag("ddt-vault", "dropped") && Math.hypot(l.x - spot.x, l.y - spot.y) <= canvas.grid.size);
  if (mine.length) return canvas.scene.deleteEmbeddedDocuments("AmbientLight", mine.map((l) => l.id));
  const at = canvas.grid.getSnappedPoint(spot, { mode: CONST.GRID_SNAPPING_MODES.CENTER });
  await canvas.scene.createEmbeddedDocuments("AmbientLight", [{ x: at.x, y: at.y, config: { bright: 20, dim: 40, color: "#ff9a3c", alpha: 0.3, animation: { type: "torch", speed: 3, intensity: 3 } }, flags: { "ddt-vault": { dropped: true } } }]);
}

/** Open the short-rest dialog for every player character that has a token in the scene. GM only. */
async function shortRest() {
  if (!game.user.isGM) return ui.notifications.warn("Only the GM can rest the party.");
  const actors = [...new Map(canvas.tokens.placeables.filter((t) => t.actor?.type === "character" && t.actor.hasPlayerOwner).map((t) => [t.actor.id, t.actor])).values()];
  if (!actors.length) return ui.notifications.warn("No player characters in this scene.");
  for (const actor of actors) await actor.shortRest();
}

/* ---------------------------------------------------------------- the library */

/** The script text of a function: its body, dedented, under a comment line. Pure. */
export function scriptOf(fn, title) {
  const src = fn.toString(), body = src.slice(src.indexOf("{") + 1, src.lastIndexOf("}")).replace(/^\s*\n/, "").replace(/\s+$/, "");
  const pad = Math.min(...body.split("\n").filter((l) => l.trim()).map((l) => l.match(/^ */)[0].length));
  return `// ${title} (Diamond Dice Tavern Vault)\n${body.split("\n").map((l) => l.slice(pad)).join("\n")}\n`;
}

/** group: the filter chip; icon: a Font Awesome class; fx: the effect keys it plays when present; gm: the script checks isGM. */
export const MACROS = [
  { id: "torch", group: "lights", icon: "fa-fire", fn: torch, fx: ["ddt-vault.pulse.ember"], gm: false },
  { id: "teleport", group: "movement", icon: "fa-person-walking-arrow-right", fn: teleport, fx: ["ddt-vault.burst.violet"], gm: true },
  { id: "placeParty", group: "movement", icon: "fa-people-group", fn: placeParty, fx: [], gm: true },
  { id: "darkvision", group: "lights", icon: "fa-eye", fn: darkvision, fx: [], gm: false },
  { id: "playEffect", group: "effects", icon: "fa-wand-sparkles", fn: playEffect, fx: [], gm: false },
  { id: "door", group: "scene", icon: "fa-door-open", fn: door, fx: [], gm: true },
  { id: "encounter", group: "tables", icon: "fa-clone", fn: encounter, fx: [], gm: true },
  { id: "itemTable", group: "tables", icon: "fa-dice-d20", fn: itemTable, fx: [], gm: true },
  { id: "markSpot", group: "effects", icon: "fa-location-dot", fn: markSpot, fx: ["ddt-vault.disk.gold"], gm: false },
  { id: "shimmer", group: "effects", icon: "fa-ghost", fn: shimmer, fx: ["ddt-vault.glint.silver"], gm: true },
  { id: "dropLight", group: "lights", icon: "fa-lightbulb", fn: dropLight, fx: [], gm: true },
  { id: "shortRest", group: "scene", icon: "fa-campground", fn: shortRest, fx: [], gm: true },
];
export const GROUPS = ["all", "lights", "movement", "effects", "scene", "tables"];
export const nameOf = (m) => `DDT: ${L(`Macros.Item.${m.id}.Name`)}`;
/** The script a macro gets. */
export const commandOf = (m) => scriptOf(m.fn, L(`Macros.Item.${m.id}.Name`));

/** Macros matching the chip and the words typed (name and description). Never mutates the list. */
export function filterMacros(list, { group = "all", text = "" } = {}) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return list.filter((m) => (group === "all" || m.group === group) && words.every((w) => fold(`${L(`Macros.Item.${m.id}.Name`)} ${L(`Macros.Item.${m.id}.Text`)}`).includes(w)));
}

/* ---------------------------------------------------------------- the encounter card the macro posts */

/** The chat card for a drawn encounter (escaped). Pure. */
export function encounterHtml(card) {
  const rows = card.members.map((m) => `<li>${m.count} x ${esc(m.name)} <small>(CR ${esc(String(m.cr))})</small></li>`).join("");
  return `<div class="ddt-encounter-card"><h3>${esc(card.theme)}</h3><p><em>${esc(card.hook ?? "")}</em></p><ul>${rows}</ul><p><small>${esc(String(card.xp))} / ${esc(String(card.budget))} XP. ${esc(card.tip ?? "")}</small></p></div>`;
}

/* ---------------------------------------------------------------- Foundry side */

export const newMacros = () => ({ group: "all", text: "" });

/**
 * Add a macro to the GM's hotbar: reuse the one this tool made before (found by flag), else create it; put it in the first free slot
 * unless it is on the hotbar already. deps (tests): { user, Macro, folder }. Returns { macro, slot, created }.
 */
export async function addToHotbar(m, deps = {}) {
  const user = deps.user ?? game.user;
  if (!user.isGM) throw new Error(L("Macros.GmOnly"));
  const Macro = deps.Macro ?? getDocumentClass("Macro");
  const list = deps.macros ?? game.macros;
  let macro = list.find((x) => x.getFlag?.(ID, "macro") === m.id && (x.isOwner ?? true)), created = false;
  const data = { name: nameOf(m), type: "script", img: "icons/svg/d20-grey.svg", scope: "global", command: commandOf(m), flags: { [ID]: { macro: m.id } } };
  if (!macro) { macro = await Macro.create(data); created = true; }
  else if (macro.command !== data.command) await macro.update({ command: data.command });
  const slot = Object.entries(user.hotbar ?? {}).find(([, id]) => id === macro.id)?.[0];
  if (slot) return { macro, slot: Number(slot), created };
  await user.assignHotbarMacro(macro);
  return { macro, slot: Number(Object.entries(user.hotbar ?? {}).find(([, id]) => id === macro.id)?.[0]) || null, created };
}

/** A click in the Macros tab. Returns true when the window should re-render. deps: { copy, notify } (tests). */
export async function macrosClick(s, b, deps = {}) {
  if (b.dataset.macroGroup) { s.group = GROUPS.includes(b.dataset.macroGroup) ? b.dataset.macroGroup : "all"; return true; }
  const m = MACROS.find((x) => x.id === b.dataset.macro);
  if (!m || b.dataset.action === "me-clone") return false;
  const notify = deps.notify ?? ui.notifications;
  if (b.dataset.action === "macro-hotbar") {
    try {
      const r = await addToHotbar(m, deps.hotbar);
      notify.info(L("Macros.Added", { name: nameOf(m), slot: r.slot ?? "" }));
    } catch (e) { notify.warn(e.message); }
    return false;
  }
  if (b.dataset.action === "macro-copy") {
    const ok = await (deps.copy ?? ((t) => game.clipboard.copyPlainText(t).then(() => true, () => false)))(commandOf(m));
    notify[ok ? "info" : "warn"](L(ok ? "Macros.Copied" : "Macros.CopyBlocked", { name: nameOf(m) }));
    return false;
  }
  return false;
}
export function macrosInput(s, el) {
  if (el.dataset.macros === "text") { s.text = String(el.value ?? ""); return "soon"; }
  return false;
}

/** The tab (GM only). */
export function macrosTab(s, { gm = true } = {}) {
  if (!gm) return `<section class="ddt-vault-macros"><p class="hint">${esc(L("Macros.GmOnly"))}</p></section>`;
  const shown = filterMacros(MACROS, s);
  return `<section class="ddt-vault-macros">
    <h3 class="ddt-vault-included">${esc(L("Macros.Included"))}</h3>
    <p>${esc(L("Macros.Intro"))}</p>
    <div class="ddt-vault-tk-bar">
      <input type="search" data-macros="text" data-focus="macros" value="${esc(s.text)}" placeholder="${esc(L("Macros.Search"))}" aria-label="${esc(L("Macros.Search"))}" autocomplete="off">
      <div class="ddt-vault-seg ddt-vault-macro-chips" role="group" aria-label="${esc(L("Macros.Filter"))}">${GROUPS.map((g) => `<button type="button" data-macro-group="${g}" aria-pressed="${s.group === g}">${esc(L(`Macros.Group.${g}`))}</button>`).join("")}</div>
    </div>
    ${shown.length ? `<ul class="ddt-vault-macro-grid">${shown.map((m) => `<li class="ddt-vault-macro">
      <h3><i class="fa-solid ${m.icon}" inert></i> ${esc(L(`Macros.Item.${m.id}.Name`))}</h3>
      <p>${esc(L(`Macros.Item.${m.id}.Text`))}</p>
      ${m.gm ? `<p class="hint">${esc(L("Macros.GmNote"))}</p>` : ""}${m.fx.length ? `<p class="hint">${esc(L("Macros.FxNote"))}</p>` : ""}
      <div class="ddt-vault-actions"><button type="button" data-action="macro-hotbar" data-macro="${m.id}" aria-label="${esc(L("Macros.HotbarAria", { name: L(`Macros.Item.${m.id}.Name`) }))}"><i class="fa-solid fa-plus" inert></i> ${esc(L("Macros.Hotbar"))}</button>
      <button type="button" data-action="macro-copy" data-macro="${m.id}" aria-label="${esc(L("Macros.CopyAria", { name: L(`Macros.Item.${m.id}.Name`) }))}"><i class="fa-solid fa-copy" inert></i> ${esc(L("Macros.Copy"))}</button>
      <button type="button" data-action="me-clone" data-macro="${m.id}" aria-label="${esc(L("MacroEd.CloneAria", { name: L(`Macros.Item.${m.id}.Name`) }))}"><i class="fa-solid fa-clone" inert></i> ${esc(L("MacroEd.Clone"))}</button></div>
      <details><summary>${esc(L("Macros.Script"))}</summary><pre>${esc(commandOf(m))}</pre></details></li>`).join("")}</ul>` : `<p class="hint" data-empty>${esc(L("Macros.None"))}</p>`}
    <p class="hint">${esc(L("Macros.Later"))}</p>
  </section>`;
}

export const MACROS_STYLE = `
.ddt-vault-macros { display:flex; flex-direction:column; gap:12px; padding:14px; overflow:auto; min-height:0; }
.ddt-vault-macro-grid { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(300px, 1fr)); gap:12px; }
.ddt-vault-macro { display:flex; flex-direction:column; gap:8px; border:1px solid var(--line); border-radius:4px; background:#1a171d; padding:10px 14px 12px; }
.ddt-vault-macro h3 { margin:0; border:0; font-size:18px; color:#f0e2c2; }
.ddt-vault-macro h3 i { color:var(--brass); }
.ddt-vault-macro .ddt-vault-actions { margin-top:auto; }
.ddt-vault-macro details { font-size:12px; color:var(--dim); }
.ddt-vault-macro pre { margin:6px 0 0; max-height:220px; overflow:auto; padding:8px; background:var(--well); border:1px solid #4a3f30; border-radius:4px; white-space:pre; font-size:11px; color:#d6cbb2; user-select:text; }
.ddt-vault-macro-chips { grid-template-columns:repeat(6, auto); }
`;

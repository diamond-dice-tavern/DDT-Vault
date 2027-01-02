/**
 * The Effects tab of the Vault: search our spell effects like the token search (autocomplete, filters), see each one loop,
 * play it with its sound in the window, play it on the canvas, and attach it to an item's power without editing flags.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID, L, esc, fold } from "./catalog.mjs";
import { KINDS, NAMESPACE, AA_OPTOUT, stateOf, localPath, fxView, getFamily, plan, run, knownKeys, rangedKeys, entryExact } from "./fx.mjs";
import { unlocked } from "./patron.mjs";

/** Colour -> damage types, so "fire" finds the ember families. */
export const DAMAGE = { ember: ["fire"], frost: ["cold"], azure: ["lightning"], storm: ["lightning"], verdant: ["poison", "acid"], violet: ["force"], grave: ["necrotic"], gold: ["radiant"], silver: ["force", "radiant"] };
export const STEPS = ["cast", "travel", "impact", "sound", "transfer", "transferImpact"];
export const PAGE = 24;
const KEY = /^[a-z0-9-]+\.[a-z0-9-]+$/;
const DIST = /-(\d\d)ft$/;
const baseName = (key) => key.split("/").pop();

/** Damage types plus any tags the manifest gives, in that order: manifest tags first. */
export const tagsOf = (c) => [...new Set([...(Array.isArray(c?.tags) ? c.tags.filter((t) => typeof t === "string").map(fold) : []), ...(DAMAGE[c?.colour] ?? [])])];

/** The sound families made for a visual effect ("sound-<family>-<colour>", with or without a distance suffix). */
export function companionsOf(c, list) {
  if (!c || c.kind === "sound") return [];
  const own = `sound-${c.family}-${c.colour}`;
  return list.filter((x) => x.kind === "sound" && (x.id === own || (x.id.startsWith(`${own}-`) && DIST.test(x.id) && x.id.replace(DIST, "") === own)));
}
/** What the grid lists: everything except the sounds that belong to a visual effect. */
export function browsable(list) {
  const owned = new Set(list.flatMap((c) => companionsOf(c, list).map((x) => x.id)));
  return list.filter((c) => !owned.has(c.id));
}
export function filterFx(list, { text = "", kind = "", colour = "" } = {}) {
  const words = fold(text).split(/\s+/).filter(Boolean);
  return list.filter((c) => (!kind || c.kind === kind) && (!colour || c.colour === colour)
    && words.every((w) => fold([c.title, c.family, c.colour, c.kind, ...tagsOf(c)].join(" ")).includes(w)));
}
export function fxFacets(list) {
  return { kinds: KINDS.filter((k) => list.some((c) => c.kind === k)), colours: [...new Set(list.filter((c) => c.kind !== "sound").map((c) => c.colour))].sort() };
}
/** Suggestions for typed text, grouped: effects, kinds, colours, damage types. */
export function fxSuggestions(list, text, max = { effect: 6, kind: 3, colour: 3, damage: 3 }) {
  const q = fold(text);
  if (!q) return [];
  const rank = (a, b) => (a.startsWith(q) === b.startsWith(q) ? a.localeCompare(b) : a.startsWith(q) ? -1 : 1);
  const has = (v) => fold(v).includes(q);
  const effect = list.filter((c) => has(c.title)).sort((a, b) => rank(fold(a.title), fold(b.title))).slice(0, max.effect)
    .map((c) => ({ kind: "effect", value: c.id, label: c.title, count: 0 }));
  const count = (f) => list.filter(f).length;
  const kind = fxFacets(list).kinds.filter(has).slice(0, max.kind).map((k) => ({ kind: "kind", value: k, label: L(`FxB.Kind.${k}`), count: count((c) => c.kind === k) }));
  const colour = fxFacets(list).colours.filter(has).slice(0, max.colour).map((v) => ({ kind: "colour", value: v, label: v, count: count((c) => c.colour === v) }));
  const damage = [...new Set(list.flatMap(tagsOf))].filter(has).sort(rank).slice(0, max.damage).map((v) => ({ kind: "damage", value: v, label: v, count: count((c) => tagsOf(c).includes(v)) }));
  return [["effect", effect], ["kind", kind], ["colour", colour], ["damage", damage]].filter(([, items]) => items.length).map(([k, items]) => ({ kind: k, items }));
}
const flatSugg = (list, s) => (s.sugOpen ? fxSuggestions(list, s.text).flatMap((g) => g.items) : []);

/**
 * What the window can play for an effect: the video (the chosen distance variant), the sound beside it, and the distances on offer.
 * Only files that are downloaded count. mode: the client's "fx" setting; anything but "on" has no sound.
 */
export function sourcesOf(c, list, have, root, { distance, mode = "on" } = {}) {
  const here = (x) => x.files.filter((f) => have.get(x.id)?.has(baseName(f.key)));
  const path = (x, f) => localPath(x, f, root);
  const near = (files, want, dist) => files.find((f) => dist(f) === want) ?? files.find((f) => dist(f) == null) ?? files[0] ?? null;
  const out = { video: null, audio: null, distance: null, distances: [], silent: mode !== "on" };
  if (c.kind !== "sound") {
    out.distances = [...new Set(c.files.map((f) => f.distance).filter(Boolean))].sort((a, b) => a - b);
    out.distance = out.distances.includes(distance) ? distance : (out.distances[0] ?? null);
    const f = near(here(c), out.distance, (x) => x.distance ?? null);
    out.video = f ? path(c, f) : null;
  }
  if (mode === "on") {
    const pool = c.kind === "sound" ? [c] : companionsOf(c, list);
    const hit = near(pool.flatMap((x) => here(x).map((f) => ({ x, f, d: Number((x.id.match(DIST) ?? [])[1]) || null }))), out.distance, (e) => e.d);
    out.audio = hit ? path(hit.x, hit.f) : null;
  }
  return out;
}
/** The families to download for an effect (it and its sounds) that are missing and that this patron may fetch. */
export const toFetch = (c, list, have, patron = {}) => [c, ...companionsOf(c, list)].filter((x) => stateOf(x, have.get(x.id)) !== "all" && (x.tier === 0 || unlocked(x, patron)));

/* ---- steps and the flag ---- */

const DEFAULT_STEP = { projectile: "travel", burst: "impact", impact: "impact", aura: "cast", disk: "cast", pulse: "cast", cone: "impact", wall: "impact", sound: "sound" };
export const defaultStep = (kind) => DEFAULT_STEP[kind] ?? "impact";
/** The Sequencer key of a family ("bolt.ember"); a sound's distance variant is named by its parent key. */
export const keyOf = (c) => (c.kind === "sound" ? `sound.${c.colour.replace(DIST, "")}` : `${c.family}.${c.colour}`);
export const soundKeyFor = (c, list) => (c.kind !== "sound" && companionsOf(c, list).length ? `sound.${c.family}-${c.colour}` : null);
const keyForStep = (c, list, step) => (c.kind === "sound" || step === "sound" ? (c.kind === "sound" ? keyOf(c) : soundKeyFor(c, list)) : keyOf(c));

const clone = (o) => JSON.parse(JSON.stringify(o ?? {}));
/** The fx object with one step set on one activity ("*" for all). Other steps and activities are kept. Throws on a bad activity, step or key. */
export function attachFx(old, { activity, step, key, scale }) {
  if (typeof activity !== "string" || !activity) throw new Error("activity");
  if (!STEPS.includes(step)) throw new Error("step");
  if (typeof key !== "string" || !KEY.test(key)) throw new Error("key");
  const next = clone(old);
  const e = (next[activity] = { ...(next[activity] ?? {}) });
  e[step] = key;
  const n = Number(scale);
  if (scale !== "" && scale != null && Number.isFinite(n)) e.scale = Math.min(4, Math.max(0.25, n));
  return next;
}
/** One step of an activity's entry, or the whole entry; an entry with no step left goes. */
export function removeFx(old, { activity, step }) {
  const next = clone(old);
  if (!next[activity]) return next;
  if (step) delete next[activity][step]; else delete next[activity];
  if (next[activity] && !STEPS.some((k) => k in next[activity])) delete next[activity];
  return next;
}
/** The item update for going from one fx object to another (deleted keys are written as "-=" entries). optOut adds Automated Animations' opt-out. */
export function fxUpdate(old, next, { optOut = false } = {}) {
  old = old ?? {}; next = next ?? {};
  const fx = {};
  for (const [id, entry] of Object.entries(next)) {
    fx[id] = { ...entry };
    for (const k of Object.keys(old[id] ?? {})) if (!(k in entry)) fx[id][`-=${k}`] = null;
  }
  for (const id of Object.keys(old)) if (!(id in next)) fx[`-=${id}`] = null;
  const u = { "flags.ddt-vault.fx": fx };
  if (optOut) { u["flags.autoanimations.killAnim"] = AA_OPTOUT.killAnim; u["flags.autoanimations.version"] = AA_OPTOUT.version; }
  return u;
}
export const previewText = (next, activity) => (next?.[activity] ? JSON.stringify(next[activity], null, 1) : "");

/** An item's activities as [{ id, name }], from a Collection, a Map, an array or a plain object. */
export function activitiesOf(item) {
  const a = item?.system?.activities;
  const all = !a ? [] : a.contents ?? (a instanceof Map ? [...a.values()] : Array.isArray(a) ? a : Object.values(a));
  return all.map((x) => ({ id: x.id, name: x.name || x.type || x.id }));
}
/** Items the user may change: the selected token's items first, then world items (filtered by name). At most 60. */
export function itemChoices({ world = [], selected = [], user, text = "" }) {
  const q = fold(text), seen = new Set(), out = [];
  const can = (i) => (i.canUserModify ? i.canUserModify(user, "update") : !!i.isOwner);
  const add = (list) => list.filter((i) => can(i) && !seen.has(i.uuid) && (!q || fold(i.name).includes(q)))
    .sort((a, b) => a.name.localeCompare(b.name)).forEach((i) => { seen.add(i.uuid); out.push({ uuid: i.uuid, name: i.name, group: i.parent?.name ?? "" }); });
  add(selected); add(world);
  return out.slice(0, 60);
}
/** The flag a canvas play uses: the effect on the step its kind suggests, with its sound. */
export function canvasFlag(c, list) {
  const flag = { [defaultStep(c.kind)]: keyOf(c) };
  if (c.kind !== "sound") { const snd = soundKeyFor(c, list); if (snd) flag.sound = snd; }
  return flag;
}

/** What Save would write for the attach panel's choices: { next, entry, error }. */
export function attachPlan(c, list, a, item) {
  const old = item?.flags?.[ID]?.fx ?? {};
  const step = c.kind === "sound" ? "sound" : a.step;
  try {
    const key = keyForStep(c, list, step);
    if (!key) throw new Error("nosound");
    let next = attachFx(old, { activity: a.activity, step, key, scale: a.scale });
    const snd = a.withSound && step !== "sound" ? soundKeyFor(c, list) : null;
    if (snd) next = attachFx(next, { activity: a.activity, step: "sound", key: snd });
    return { old, next, entry: previewText(next, a.activity), error: null };
  } catch (e) { return { old, next: null, entry: "", error: e.message }; }
}

/* ---- the tab ---- */

export const newFxb = () => ({ text: "", kind: "", colour: "", sugOpen: false, sugIndex: 0, limit: PAGE, play: null, attach: null, fresh: false, msg: "", undo: null, n: 0 });

const can = (c, patron) => c.tier === 0 || unlocked(c, patron);
const opt = (v, label, sel) => `<option value="${esc(v)}"${sel ? " selected" : ""}>${esc(label)}</option>`;
const kindLabel = (k) => L(`FxB.Kind.${k}`);
const btn = (act, focus, label, { aria, primary = false, icon = "", extra = "" } = {}) =>
  `<button type="button"${primary ? ' class="ddt-vault-primary"' : ""} data-fxb-act="${act}" data-fxb-focus="${esc(focus)}"${aria ? ` aria-label="${esc(aria)}"` : ""} ${extra}>${icon ? `<i class="fa-solid ${icon}" inert></i> ` : ""}${esc(label)}</button>`;

function tile(c, x) {
  const st = stateOf(c, x.have.get(c.id)), ok = can(c, x.patron);
  const src = sourcesOf(c, x.list, x.have, x.root, { mode: "off" });
  const stateLabel = st === "all" ? L("Toolkit.Fx.Ready") : st === "part" ? L("Toolkit.Fx.Part") : !ok ? L("Toolkit.Fx.Locked") : L("Toolkit.Fx.None");
  const media = src.video
    ? `<video class="ddt-fxb-prev" data-fxb-preview muted loop playsinline preload="metadata" tabindex="-1" aria-hidden="true" src="${esc(`${src.video}#t=0.1`)}"></video>`
    : `<span class="ddt-fxb-prev ddt-fxb-ph" aria-hidden="true"><i class="fa-solid ${c.kind === "sound" ? "fa-volume-high" : "fa-wand-sparkles"}" inert></i></span>`;
  const meta = [kindLabel(c.kind), c.colour, ...tagsOf(c)].join(" · ");
  const play = ok ? btn("play", `play:${c.id}`, L("FxB.Play"), { icon: "fa-play", aria: L("FxB.PlayAria", { name: c.title }) }) : "";
  const get = x.gm && ok && st !== "all" ? btn("get", `get:${c.id}`, L("Toolkit.Fx.Get"), { icon: "fa-download", aria: L("Toolkit.Fx.GetAria", { name: c.title }) }) : "";
  return `<li class="ddt-fxb-tile" data-fx="${esc(c.id)}" data-state="${st}">${media}
    <div class="ddt-fxb-info"><strong>${esc(c.title)}</strong>${c.tier > 0 ? ` <span class="ddt-vault-tk-gate">${esc(L("Toolkit.Fx.Premium"))}</span>` : ""}
      <span class="ddt-fxb-meta">${esc(meta)}</span><span class="ddt-fxb-state">${esc(stateLabel)}</span></div>
    <div class="ddt-fxb-btns">${play}${get}</div></li>`;
}

function player(s, x) {
  const c = x.list.find((e) => e.id === s.play?.id);
  if (!c) return "";
  const src = sourcesOf(c, x.list, x.have, x.root, { distance: s.play.distance, mode: x.mode });
  const ready = src.video || src.audio;
  const dist = src.distances.length > 1 ? `<label>${esc(L("FxB.Distance"))} <select data-fxb="distance" aria-label="${esc(L("FxB.Distance"))}">${src.distances.map((d) => opt(d, L("FxB.Feet", { ft: d }), d === src.distance)).join("")}</select></label>` : "";
  return `<section class="ddt-fxb-player" aria-label="${esc(L("FxB.PlayerAria", { name: c.title }))}">
    <h3>${esc(c.title)}</h3>
    ${src.video ? `<video class="ddt-fxb-stage" data-fxb-video muted playsinline preload="auto" src="${esc(src.video)}"></video>` : ""}
    ${src.audio ? `<audio data-fxb-audio preload="auto" src="${esc(src.audio)}"></audio>` : ""}
    ${!ready ? `<p class="hint" data-empty>${esc(L("FxB.NotReady"))}</p>` : ""}
    ${src.silent ? `<p class="hint" data-silent>${esc(L("FxB.Silent"))}</p>` : ""}
    <div class="ddt-fxb-row">${dist}${ready ? btn("replay", "replay", L("FxB.Replay"), { icon: "fa-rotate-right" }) : ""}
      ${x.gm && x.sequencer && ready ? btn("canvas", "canvas", L("FxB.Canvas"), { icon: "fa-bullseye" }) : ""}
      ${x.gm ? btn("attach", "attach", L("FxB.Attach"), { icon: "fa-link" }) : ""}
      ${btn("stop", "stop", L("FxB.Close"), { icon: "fa-xmark" })}</div></section>`;
}

function attachPanel(s, x) {
  const a = s.attach, c = x.list.find((e) => e.id === a?.id);
  if (!c) return "";
  const item = x.items?.get(a.uuid) ?? null;
  const acts = item ? activitiesOf(item) : [];
  const groups = [...new Set(x.choices.map((i) => i.group))];
  const items = `<option value="">${esc(L("FxB.ChooseItem"))}</option>${groups.map((g) => { const o = x.choices.filter((i) => i.group === g).map((i) => opt(i.uuid, i.name, i.uuid === a.uuid)).join(""); return g ? `<optgroup label="${esc(g)}">${o}</optgroup>` : o; }).join("")}`;
  const step = c.kind === "sound" ? "sound" : a.step;
  const p = item ? attachPlan(c, x.list, a, item) : null;
  const here = item?.flags?.[ID]?.fx?.[a.activity];
  const snd = soundKeyFor(c, x.list);
  return `<section class="ddt-fxb-attach" aria-label="${esc(L("FxB.AttachTitle", { name: c.title }))}">
    <h3>${esc(L("FxB.AttachTitle", { name: c.title }))}</h3>
    <p class="hint">${esc(L("FxB.AttachHint"))}</p>
    <div class="ddt-fxb-form">
      <label>${esc(L("FxB.FindItem"))} <input type="search" data-fxb="attachText" value="${esc(a.text)}" autocomplete="off"></label>
      <label>${esc(L("FxB.Item"))} <select data-fxb="attachItem">${items}</select></label>
      <label>${esc(L("FxB.Activity"))} <select data-fxb="attachActivity"${item ? "" : " disabled"}>${opt("*", L("FxB.AllActivities"), a.activity === "*")}${acts.map((e) => opt(e.id, e.name, e.id === a.activity)).join("")}</select></label>
      <label>${esc(L("FxB.StepLabel"))} <select data-fxb="attachStep"${c.kind === "sound" ? " disabled" : ""}>${STEPS.map((k) => opt(k, L(`FxB.Step.${k}`), k === step)).join("")}</select></label>
      <label>${esc(L("FxB.Scale"))} <input type="number" data-fxb="attachScale" min="0.25" max="4" step="0.25" value="${esc(a.scale)}" placeholder="1"></label>
      ${snd && step !== "sound" ? `<label class="ddt-vault-check"><input type="checkbox" data-fxb="attachSound"${a.withSound ? " checked" : ""}> ${esc(L("FxB.WithSound"))}</label>` : ""}
    </div>
    ${here ? `<p class="hint">${esc(L("FxB.Current"))}</p><pre data-fxb-current>${esc(JSON.stringify(here, null, 1))}</pre>` : ""}
    ${p?.error ? `<p class="hint" role="alert">${esc(L(p.error === "nosound" ? "FxB.NoSound" : "FxB.BadChoice"))}</p>` : ""}
    <p class="hint">${esc(L("FxB.WillWrite"))}</p>
    <pre data-fxb-entry aria-live="polite">${esc(p?.entry ?? "")}</pre>
    <p class="hint">${esc(L("FxB.OptOut"))}</p>
    <div class="ddt-fxb-row">${btn("attach-save", "attach-save", L("FxB.Save"), { primary: true, icon: "fa-floppy-disk", extra: item && p?.next ? "" : "disabled" })}
      ${here ? btn("remove", "remove", L("FxB.Remove"), { icon: "fa-trash" }) : ""}
      ${btn("attach-cancel", "attach-cancel", L("FxB.Cancel"), { icon: "fa-xmark" })}</div></section>`;
}

/** The whole tab. s: the tab's state; x: { list, have, root, patron, mode, sequencer, gm, reduced, choices, items }. */
export function fxbTab(s, x) {
  const base = browsable(x.list), fc = fxFacets(base);
  const shown = filterFx(base, s);
  const flat = flatSugg(base, s), active = flat.length ? Math.min(s.sugIndex ?? 0, flat.length - 1) : -1;
  let n = -1;
  const groups = s.sugOpen ? fxSuggestions(base, s.text) : [];
  const sel = (key, label, values, fmt = (v) => v) => `<fieldset><legend>${esc(label)}</legend><select data-fxb="${key}" aria-label="${esc(label)}"><option value="">${esc(L("Filter.Any"))}</option>${values.map((v) => opt(v, fmt(v), s[key] === v)).join("")}</select></fieldset>`;
  const sugg = flat.length ? `<ul id="ddt-fxb-sugg" class="ddt-vault-sugg" role="listbox" aria-label="${esc(L("Suggest.Label"))}">${groups.map((g) => `<li class="ddt-vault-sugg-group" role="presentation">${esc(L(`FxB.Sugg.${g.kind}`))}</li>${g.items.map((it) => { n++; return `<li role="option" id="ddt-fxb-sugg-${n}" aria-selected="${n === active}"><button type="button" tabindex="-1" data-fxb-sugg="${n}" data-fxb-focus="sugg:${n}"><span class="ddt-vault-sugg-kind">${esc(L(`FxB.SuggOne.${it.kind}`))}</span><span class="ddt-vault-sugg-label">${esc(it.label)}</span>${it.count ? `<span class="ddt-vault-sugg-count">${it.count}</span>` : ""}</button></li>`; }).join("")}`).join("")}<li class="ddt-vault-sugg-hint" role="presentation">${esc(L("Suggest.Keys"))}</li></ul>` : "";
  return `<section class="ddt-fxb">
    <aside class="ddt-vault-filters">
      <div class="ddt-vault-search"><label for="ddt-fxb-q" class="ddt-vault-legend">${esc(L("Filter.Search"))}</label>
        <div class="ddt-vault-searchbox"><i class="fa-solid fa-magnifying-glass" inert></i>
          <input id="ddt-fxb-q" type="search" role="combobox" aria-autocomplete="list" aria-expanded="${flat.length > 0}" aria-controls="ddt-fxb-sugg"${active >= 0 ? ` aria-activedescendant="ddt-fxb-sugg-${active}"` : ""} autocomplete="off" spellcheck="false" data-fxb="text" value="${esc(s.text)}" placeholder="${esc(L("FxB.SearchHint"))}"></div>
        ${sugg}</div>
      ${sel("kind", L("FxB.KindLabel"), fc.kinds, kindLabel)}${sel("colour", L("FxB.ColourLabel"), fc.colours)}
      ${s.text || s.kind || s.colour ? btn("clear", "clear", L("FxB.Clear"), { icon: "fa-eraser" }) : ""}
      <p class="hint">${esc(L("FxB.Intro"))}</p>
      <p class="hint" data-autofx="${esc(x.auto ?? "fill")}">${esc(L("FxB.AutoNote", { mode: L(`Settings.AutoFx.${{ off: "Off", ours: "Ours" }[x.auto] ?? "Fill"}`) }))}</p>
    </aside>
    <div class="ddt-fxb-main">
      <p class="ddt-fxb-msg" role="status" aria-live="polite">${esc(s.msg)}</p>
      ${s.undo ? `<div class="ddt-vault-actrow">${btn("undo", "undo", L("FxB.Undo"), { icon: "fa-rotate-left" })}</div>` : ""}
      ${player(s, x)}${attachPanel(s, x)}
      <p class="hint">${esc(L("FxB.Count", { shown: Math.min(shown.length, s.limit), total: shown.length }))}</p>
      ${shown.length ? `<ul class="ddt-fxb-grid" aria-label="${esc(L("FxB.Results"))}">${shown.slice(0, s.limit).map((c) => tile(c, x)).join("")}</ul>` : `<p class="hint" data-empty>${esc(L("FxB.Empty"))}</p>`}
      ${shown.length > s.limit ? btn("more", "more", L("FxB.More", { count: shown.length - s.limit })) : ""}
    </div></section>`;
}

/** Up/Down move through the suggestions, Enter picks, Escape closes. n: how many are listed. Returns what the window should do, or null. */
export function fxbKey(s, e, n) {
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (!s.sugOpen) { s.sugOpen = true; s.sugIndex = 0; return { render: true }; }
    if (!n) return null;
    s.sugIndex = ((s.sugIndex ?? 0) + (e.key === "ArrowDown" ? 1 : n - 1)) % n;
    return { render: true };
  }
  if (e.key === "Enter" && s.sugOpen && n) {
    e.preventDefault();
    if (e.target.value !== s.text) { s.text = e.target.value; s.sugIndex = 0; return { render: true, thenPick: 0 }; }
    return { pick: Math.min(s.sugIndex ?? 0, n - 1) };
  }
  if (e.key === "Escape" && s.sugOpen) { e.preventDefault(); e.stopPropagation(); s.sugOpen = false; return { render: true }; }
  return null;
}
export function pickSuggestion(s, it) {
  if (!it) return;
  s.sugOpen = false; s.sugIndex = 0; s.limit = PAGE;
  if (it.kind === "kind") { s.kind = it.value; s.text = ""; }
  else if (it.kind === "colour") { s.colour = it.value; s.text = ""; }
  else s.text = it.label;
}

/** A change in a control. Returns "soon" (re-render after a pause), true (re-render now) or false. */
/** A re-render that began before the last keystrokes would put back a stale box: keep what was typed (and the caret) in the new box. */
export function carryTyping(live, fresh) {
  if (!live || !fresh || typeof live.value !== "string" || live.value === fresh.value) return;
  fresh.value = live.value;
  const c = live.selectionStart ?? live.value.length;
  fresh.setSelectionRange?.(c, c);
}
export function fxbInput(s, el, type) {
  const k = el.dataset?.fxb;
  if (!k) return false;
  if (el.tagName === "SELECT" && type === "input") return false; // a select fires input and change: act on change only
  if (el.type === "search" && type === "change") return false; // typing already re-rendered
  const a = s.attach;
  switch (k) {
    case "text": s.text = el.value; s.sugOpen = true; s.sugIndex = 0; s.limit = PAGE; return "soon";
    case "kind": case "colour": s[k] = el.value; s.limit = PAGE; return true;
    case "distance": if (s.play) { s.play.distance = Number(el.value); s.fresh = true; } return true;
    case "attachText": if (a) a.text = el.value; return "soon";
    case "attachItem": if (a) { a.uuid = el.value; a.activity = "*"; } return true;
    case "attachActivity": if (a) a.activity = el.value; return true;
    case "attachStep": if (a) a.step = el.value; return true;
    case "attachScale": if (a) a.scale = el.value; return "soon";
    case "attachSound": if (a) a.withSound = el.checked; return true;
    default: return false;
  }
}

export const FXB_STYLE = `
.ddt-fxb { display:grid; grid-template-columns:260px 1fr; flex:1; min-height:0; }
.ddt-fxb-main { padding:12px; overflow:auto; display:flex; flex-direction:column; gap:10px; }
.ddt-fxb-grid { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fill,minmax(200px,1fr)); gap:10px; }
.ddt-fxb-tile { display:flex; flex-direction:column; gap:6px; padding:8px; background:var(--panel); border:1px solid var(--line); border-radius:6px; }
.ddt-fxb-prev { width:100%; height:120px; object-fit:contain; background:var(--well); border-radius:4px; display:flex; align-items:center; justify-content:center; color:var(--dim); font-size:28px; }
.ddt-fxb-info { display:flex; flex-direction:column; gap:2px; min-width:0; }
.ddt-fxb-meta, .ddt-fxb-state { font-size:11px; color:var(--dim); }
.ddt-fxb-btns, .ddt-fxb-row { display:flex; flex-wrap:wrap; gap:6px; align-items:center; }
.ddt-fxb-player, .ddt-fxb-attach { border:1px solid var(--brass-lo); border-radius:6px; padding:10px; background:var(--panel); display:flex; flex-direction:column; gap:8px; }
.ddt-fxb-player h3, .ddt-fxb-attach h3 { margin:0; }
.ddt-fxb-stage { width:100%; max-height:260px; object-fit:contain; background:var(--well); border-radius:4px; }
.ddt-fxb-form { display:grid; grid-template-columns:repeat(auto-fit,minmax(180px,1fr)); gap:8px; }
.ddt-fxb-form label { display:flex; flex-direction:column; gap:2px; font-size:12px; color:var(--dim); }
.ddt-fxb pre { margin:0; padding:6px 8px; background:var(--well); border:1px solid var(--line); border-radius:4px; white-space:pre-wrap; font-size:12px; min-height:1.5em; }
`;

/* -------------------- Foundry side -------------------- */

const reduced = () => !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const itemOf = async (uuid) => (uuid ? await fromUuid(uuid) : null);

/** The data the tab renders from. Also remembers how many suggestions are listed (for the arrow keys). */
export async function fxbContext(s, patron) {
  const v = await fxView(patron);
  const gm = !!game.user.isGM;
  const x = { auto: v.auto, list: v.families, have: v.have, root: v.root, sequencer: v.sequencer, patron, mode: game.settings.get(ID, "fx"), gm, reduced: reduced(), choices: [], items: new Map() };
  s.n = flatSugg(browsable(x.list), s).length;
  if (gm && s.attach) {
    const world = game.items.contents, selected = (canvas.tokens?.controlled ?? []).flatMap((t) => t.actor?.items.contents ?? []);
    x.choices = itemChoices({ world, selected, user: game.user, text: s.attach.text });
    for (const i of [...selected, ...world]) x.items.set(i.uuid, i);
    if (s.attach.uuid && !x.items.has(s.attach.uuid)) { const i = await itemOf(s.attach.uuid); if (i) x.items.set(i.uuid, i); }
    if (s.attach.uuid && !x.choices.some((c) => c.uuid === s.attach.uuid) && x.items.has(s.attach.uuid)) { const i = x.items.get(s.attach.uuid); x.choices.unshift({ uuid: i.uuid, name: i.name, group: i.parent?.name ?? "" }); }
  }
  return x;
}

/** Hover or keyboard focus on a tile plays its preview, leaving pauses it; with reduced motion it stays on the still frame. */
export function tilePreview(tileEl, on, reducedMotion) {
  const v = tileEl?.querySelector?.("video[data-fxb-preview]");
  if (!v) return;
  if (!on) { v.pause?.(); return; }
  if (!reducedMotion) v.play?.()?.catch?.(() => {});
}
/** Stop and free every video and sound under root before it is replaced or removed, so nothing keeps playing unseen. */
export function releaseMedia(root) {
  if (!root?.querySelectorAll) return;
  for (const m of root.querySelectorAll("video[data-fxb-video], audio[data-fxb-audio], video[data-fxb-preview]")) {
    try { m.pause?.(); m.removeAttribute?.("src"); m.load?.(); } catch { /* already gone */ }
  }
}
/** Wire tile hover and focus on the window once. */
export function bindTilePreviews(root) {
  const tileOf = (e) => e.target?.closest?.(".ddt-fxb-tile");
  const go = (e, on) => { const t = tileOf(e); if (t && !(e.relatedTarget && t.contains(e.relatedTarget))) tilePreview(t, on, reduced()); };
  root.addEventListener("mouseover", (e) => go(e, true));
  root.addEventListener("mouseout", (e) => go(e, false));
  root.addEventListener("focusin", (e) => go(e, true));
  root.addEventListener("focusout", (e) => go(e, false));
}

/** After a render: start the player's video and sound together when the user just pressed play. */
export function fxbMedia(root, s) {
  if (!s.fresh || !root) return;
  s.fresh = false;
  const v = root.querySelector("video[data-fxb-video]"), a = root.querySelector("audio[data-fxb-audio]");
  for (const m of [v, a]) if (m) { try { m.currentTime = 0; } catch { /* not loaded yet */ } m.play?.().catch?.(() => {}); }
}

async function fetchFor(c, x) {
  let files = 0;
  for (const f of toFetch(c, x.list, x.have, x.patron)) files += await getFamily(f.id);
  return files;
}

/** Play on the scene: from the controlled token to the first target (or at the token). Warns and returns false when it cannot. */
export async function playOnCanvas(c, x, distance, S = globalThis.Sequencer) {
  const Seq = globalThis.Sequence ?? S?.Sequence;
  if (!S?.Database?.entryExists || !Seq) return !!ui.notifications.warn(L("FxB.NeedsSequencer")) && false;
  const mode = game.settings.get(ID, "fx");
  if (mode === "off") return !!ui.notifications.warn(L("FxB.FxOff")) && false;
  const flag = canvasFlag(c, x.list);
  const known = knownKeys(flag, (k) => entryExact(S, `${NAMESPACE}.${k}`));
  const src = canvas.tokens?.controlled?.[0] ?? null;
  let targets = [...(game.user.targets ?? [])];
  if (!src && c.kind !== "sound") return !!ui.notifications.warn(L("FxB.NeedToken")) && false;
  if (flag.travel && !targets.length) return !!ui.notifications.warn(L("FxB.NeedTarget")) && false;
  if (!targets.length && src && !flag.cast) targets = [src];
  const gs = canvas.grid?.size, to = targets[0]?.center;
  const squares = src && to && gs ? Math.hypot(to.x - src.center.x, to.y - src.center.y) / gs : distance ? distance / 5 : undefined;
  const ready = game.settings.get(ID, "fxReady"), notes = [], ranged = rangedKeys(ready?.tree);
  // A wall or beam needs two points: with no target it is drawn from the token along its facing, at the chosen distance (30 ft by default).
  let templates = [];
  const keyed = flag.impact;
  if (src && !(game.user.targets?.size) && keyed && (ranged.has(keyed) || /^(wall|beam)\./.test(keyed))) {
    const rot = (Number(src.document?.rotation ?? src.rotation ?? 0) + 90) % 360;
    templates = [{ x: src.center.x, y: src.center.y, rotation: rot, type: "line", length: ((distance ?? 30) / (Number(canvas.scene?.grid?.distance) || 5)) * (gs ?? 100) }];
    targets = [];
  }
  const steps = plan(flag, { targets, templates, known, durations: ready?.durations ?? {}, mode, squares, ranged, notes });
  if (notes.length) console.info(`${ID} | ${notes.join("; ")}`);
  if (!steps.length) return !!ui.notifications.warn(L("FxB.NotRegistered")) && false;
  await run(steps, Seq, src);
  return true;
}

const guard = async (s, fn) => { try { return await fn(); } catch (e) { s.msg = e.message ?? String(e); ui.notifications.warn(s.msg); } };

/** A button was pressed. Mutates the state; the window re-renders afterwards. */
export async function fxbClick(s, b, x) {
  const act = b.dataset.fxbAct, base = browsable(x.list);
  s.msg = "";
  if (b.dataset.fxbSugg != null) return pickSuggestion(s, flatSugg(base, s)[Number(b.dataset.fxbSugg)]);
  const c = x.list.find((e) => e.id === (b.closest("[data-fx]")?.dataset.fx ?? s.play?.id ?? s.attach?.id));
  switch (act) {
    case "clear": s.text = ""; s.kind = ""; s.colour = ""; s.limit = PAGE; s.sugOpen = false; return;
    case "more": s.limit += PAGE; return;
    case "stop": s.play = null; s.attach = null; s.attachFor = null; return;
    case "replay": s.fresh = true; return;
    case "get": return void await guard(s, async () => { const n = await fetchFor(c, x); s.msg = L("Toolkit.Fx.Done", { count: n }); });
    case "play": return void await guard(s, async () => {
      if (stateOf(c, x.have.get(c.id)) !== "all") await fetchFor(c, x);
      s.play = { id: c.id, distance: s.play?.id === c.id ? s.play.distance : undefined }; s.attach = null; s.fresh = true;
    });
    case "canvas": return void await guard(s, () => playOnCanvas(c, x, s.play?.distance));
    case "attach": s.attach = { id: c.id, uuid: s.attachFor ?? "", activity: "*", step: defaultStep(c.kind), scale: "", withSound: !!soundKeyFor(c, x.list), text: "" }; return;
    case "attach-cancel": s.attach = null; s.attachFor = null; return;
    case "attach-save": return void await guard(s, async () => {
      const a = s.attach, item = await itemOf(a.uuid);
      if (!item?.canUserModify?.(game.user, "update")) throw new Error(L("FxB.NoPermission"));
      const p = attachPlan(c, x.list, a, item);
      if (!p.next) throw new Error(L("FxB.BadChoice"));
      await item.update(fxUpdate(p.old, p.next, { optOut: true }));
      s.undo = { uuid: item.uuid, from: p.next, to: p.old }; s.msg = L("FxB.Saved", { item: item.name }); s.attachFor = null;
    });
    case "remove": return void await guard(s, async () => {
      const a = s.attach, item = await itemOf(a.uuid);
      if (!item?.canUserModify?.(game.user, "update")) throw new Error(L("FxB.NoPermission"));
      const old = item.flags?.[ID]?.fx ?? {}, next = removeFx(old, { activity: a.activity });
      await item.update(fxUpdate(old, next));
      s.undo = { uuid: item.uuid, from: next, to: old }; s.msg = L("FxB.Removed", { item: item.name });
    });
    case "undo": return void await guard(s, async () => {
      const u = s.undo, item = await itemOf(u.uuid);
      if (!item?.canUserModify?.(game.user, "update")) throw new Error(L("FxB.NoPermission"));
      await item.update(fxUpdate(u.from, u.to)); s.undo = null; s.msg = L("FxB.Undone", { item: item.name });
    });
    default:
  }
}
/** Pick the suggestion at an index (the arrow keys' Enter). */
export const fxbPick = (s, list, i) => pickSuggestion(s, flatSugg(browsable(list), s)[i]);

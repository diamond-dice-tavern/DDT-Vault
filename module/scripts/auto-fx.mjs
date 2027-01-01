/**
 * Auto effects. Our effects for items, spells, natural attacks, buffs and conditions that carry no ddt-vault fx flag, matched at
 * play time from a table (data/auto-fx.json). Nothing is ever written to an item, so D&D Beyond imports stay untouched.
 *   - An activity used (dnd5e.postUseActivity), or an attack rolled (dnd5e.rollAttackV2, with its hit or miss), resolves a recipe:
 *     a spell by system.identifier (else its name), a weapon by system.type.baseItem (else a weapon word in its name), a natural
 *     attack by name (bite, claw, ...), else the activity's shape (area, ranged attack, heal) coloured by its first damage type.
 *     The recipe is an ordinary fx entry ({ cast, travel, impact, sound }, each a key or a list: the first one downloaded plays), so
 *     a key that is not published yet is skipped silently. Only the user who acted plays it; Sequencer broadcasts.
 *   - A buff or condition is an ActiveEffect: on create the active GM starts a persisted overlay on the actor's tokens, named for
 *     the effect's uuid; on delete (or disabling) it ends; after a reload a sweep ends overlays whose effect is gone and starts
 *     missing ones.
 * Setting "autoFx" (world): off | fill (skip what Automated Animations would animate) | ours (ours first, AA is stopped for it).
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID } from "./catalog.mjs";
import { NAMESPACE, playFlag } from "./fx.mjs";

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const PHYSICAL = ["slashing", "piercing", "bludgeoning"];
const STEPS = ["cast", "travel", "impact", "sound", "transfer", "transferImpact"];
/** "Hunter's Mark" -> "hunters-mark". */
export const slug = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const letters = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");

/** A recipe's steps with {c} run over the colours (each key of a list too); duplicates go. Pure. */
export function expand(recipe, colours) {
  const out = {};
  for (const [step, v] of Object.entries(recipe ?? {})) {
    if (step === "scale") { out.scale = v; continue; }
    const keys = asList(v).flatMap((k) => (k.includes("{c}") ? colours.map((c) => k.replaceAll("{c}", c)) : [k]));
    if (keys.length) out[step] = [...new Set(keys)];
  }
  return out;
}
/** A weapon recipe wearing a magic extra damage's colours: each steel or stone key gains the tinted key in front of it. */
export function tinted(flag, tint) {
  if (!tint?.length) return flag;
  const out = { ...flag };
  for (const step of STEPS) {
    if (!out[step]) continue;
    out[step] = [...new Set(asList(out[step]).flatMap((k) => { const [fam, col] = k.split("."); return col === "steel" || col === "stone" ? [...tint.map((c) => `${fam}.${c}`), k] : [k]; }))];
  }
  return out;
}

/** The colours for an activity: the first damage type (a magic extra over the physical base), else the spell school, else the default; tint: the magic extra's colours. Pure. */
export function coloursOf(item, activity, data) {
  const typesOf = (p) => [...(p?.types ?? [])];
  const all = [...(activity?.damage?.parts ?? []).flatMap(typesOf), ...typesOf(item?.system?.damage?.base)].filter((t) => data?.damage?.[t]);
  const magic = all.find((t) => !PHYSICAL.includes(t));
  const first = magic ?? all[0];
  const school = item?.system?.school;
  const colours = first ? data.damage[first] : data?.schools?.[school] ?? data?.fallbackColours ?? ["violet"];
  return { colours, tint: magic ? data.damage[magic] : [] };
}

/** The generic shape of an activity (a key of data.shapes), or null. Spells get any; other items only an area. */
export function shapeOf(item, activity) {
  if (!activity) return null;
  const t = activity.target?.template?.type;
  if (t) return { cone: "cone", line: "line", wall: "wall" }[t] ?? "burst";
  if (item?.type !== "spell") return null;
  if (activity.type === "heal") return "heal";
  if (activity.type === "attack") return activity.attack?.type?.value === "ranged" ? "attack-ranged" : "attack-melee";
  return activity.damage?.parts?.length ? "target" : "self";
}

const indexes = new WeakMap();
const indexOf = (data) => {
  let x = indexes.get(data);
  if (!x) {
    const weapons = Object.entries(data.weapons ?? {}).map(([k, v]) => [letters(k), v]).sort((a, b) => b[0].length - a[0].length);
    x = { weapons, natural: (data.natural ?? []).map((n) => [new RegExp(n.match, "i"), n.family]) };
    indexes.set(data, x);
  }
  return x;
};

/**
 * What to play for an item and activity: { flag, source: "spell" | "weapon" | "natural" | "shape", shape? } (flag is an fx entry), or null. Pure.
 * The item's own ddt-vault fx flag is not looked at here: the caller leaves flagged items to their flag.
 */
export function resolveRecipe(item, activity, data) {
  if (!item || !activity || !data) return null;
  const { colours, tint } = coloursOf(item, activity, data);
  const idx = indexOf(data);
  if (item.type === "spell") {
    const r = data.spells?.[slug(item.identifier ?? item.system?.identifier)] ?? data.spells?.[slug(item.system?.identifier)] ?? data.spells?.[slug(item.name)];
    if (r) return { flag: expand(r, colours), source: "spell" };
  } else if (activity.type === "attack") {
    const ranged = activity.attack?.type?.value === "ranged";
    const pick = (v) => (typeof v === "string" ? v : ranged ? v?.ranged : v?.melee);
    if (item.type === "weapon") {
      const base = letters(item.system?.type?.baseItem);
      const byBase = base && idx.weapons.find(([k]) => k === base);
      const found = byBase || idx.weapons.find(([k]) => letters(item.name).includes(k));
      const fam = found && pick(found[1]);
      if (fam && data.families?.[fam]) return { flag: tinted(expand(data.families[fam], colours), tint), source: "weapon" };
    }
    const names = [activity.name, item.name].filter(Boolean);
    const nat = idx.natural.find(([re]) => names.some((n) => re.test(n)));
    if (nat && data.families?.[nat[1]]) return { flag: tinted(expand(data.families[nat[1]], colours), tint), source: "natural" };
  }
  const shape = shapeOf(item, activity);
  return shape && data.shapes?.[shape] ? { flag: expand(data.shapes[shape], colours), source: "shape", shape } : null;
}

/** The targets an attack roll missed: under their armour class, or a fumble (a critical hits all). A target with no armour class counts as hit. Pure. */
export function hitTargets(roll, targets) {
  const missed = new Set();
  if (!roll || roll.isCritical) return missed;
  for (const t of targets ?? []) {
    const ac = t?.actor?.system?.attributes?.ac?.value;
    if (roll.isFumble || (Number.isFinite(ac) && Number(roll.total) < ac)) missed.add(t);
  }
  return missed;
}

/* ---- Automated Animations ---- */

const rinse = (n) => n?.replace(/\s+/g, "").toLowerCase();
/** AA only honours an item's own flags with this schema version (see AA_OPTOUT in fx.mjs). */
const aaFlags = (doc) => { const f = doc?.flags?.autoanimations; return Number(f?.version) >= 5 ? f : null; };
/**
 * Whether Automated Animations would animate this (its rule, read from AA 8.0.10: killAnim or isEnabled false on the item or the
 * activity switches it off; isCustomized always plays; else a name in AA's automatic recognition menus, by exact label or by a
 * label contained in the name unless an excluded term is there; effects use only the aefx menu). env: { AA, active, disabled }. Pure.
 */
export function aaHandles({ item, activity, effect } = {}, env = aaEnv()) {
  if (!env.active || !env.AA) return false;
  const docs = effect ? [effect] : [activity, item];
  const flags = docs.map(aaFlags);
  if (flags.some((f) => f && (f.killAnim || f.isEnabled === false))) return false;
  if (flags.some((f) => f?.isCustomized)) return true;
  if (env.disabled) return false;
  let entries;
  try { entries = env.AA.AutorecManager?.getAutorecEntries?.(); } catch { return false; }
  if (!entries) return false;
  const menus = effect ? asList(entries.aefx) : Object.entries(entries).filter(([k, v]) => k !== "version" && k !== "aefx" && Array.isArray(v)).flatMap(([, v]) => v);
  const list = menus.filter((e) => e?.label);
  const exact = list.filter((e) => e.advanced?.exactMatch), best = list.filter((e) => !e.advanced?.exactMatch).sort((a, b) => rinse(b.label).length - rinse(a.label).length);
  const names = (effect ? [effect.name] : [activity?.name, item?.name]).filter(Boolean);
  return names.some((name) => { const r = rinse(name); return exact.some((e) => e.label === name) || best.some((e) => r.includes(rinse(e.label)) && !e.advanced?.excludedTerms?.some((t) => t && r.includes(rinse(t)))); });
}
function aaEnv() {
  let disabled = false;
  try { disabled = !!game.settings.get("autoanimations", "disableAutoRec"); } catch { /* AA absent */ }
  return { AA: globalThis.AutomatedAnimations, active: !!game.modules?.get("autoanimations")?.active, disabled };
}

/* ---- buffs and conditions ---- */

export const AUTO = "ddt-auto-";
/** The Sequencer name of the overlays for one effect. */
export const markName = (uuid) => `${AUTO}e:${uuid}`;
/** The keys (first downloaded plays) of the overlay for an ActiveEffect: by status, else by its origin item's identifier, else by its name. Null for none, a disabled or a suppressed effect. Pure. */
export function markFor(effect, data) {
  if (!effect || effect.disabled || effect.isSuppressed || !data) return null;
  for (const st of effect.statuses ?? []) if (data.conditions?.[st]) return data.conditions[st];
  let id = null;
  if (effect.origin) { try { const o = globalThis.fromUuidSync?.(effect.origin); id = o?.identifier ?? o?.system?.identifier ?? null; } catch { /* unresolved origin */ } }
  return (id && data.buffs?.[slug(id)]) || data.buffs?.[slug(effect.name)] || null;
}

/* -------------------- Foundry side -------------------- */

let data = null, loading = null;
export const setAutoData = (d) => { data = d; };
/** The mapping table: the module's own copy, read once. Null when it cannot be read. */
export async function loadAutoData() {
  if (data) return data;
  loading ??= (async () => {
    try { const r = await fetch(foundry.utils.getRoute(`modules/${ID}/data/auto-fx.json`), { cache: "no-cache" }); const j = r.ok ? await r.json() : null; if (j?.schema === 1) data = j; } catch { /* stays null; the next call tries again */ }
    loading = null;
    return data;
  })();
  return loading;
}
const autoMode = () => { try { return game.settings.get(ID, "autoFx") ?? "off"; } catch { return "off"; } };
const hasKey = (S) => (k) => !!S?.Database?.entryExists?.(`${NAMESPACE}.${k}`);
const warn = (what) => (e) => console.warn(`${ID} | auto effect ${what} failed`, e);

/** Play what the table has for a used activity (phase "use", not an attack) or a rolled attack (phase "attack", with its rolls). False when nothing played. */
export async function playAuto(activity, phase, { results, rolls } = {}, S = globalThis.Sequencer) {
  const mode = autoMode();
  const item = activity?.item;
  if (mode === "off" || !item || item.flags?.[ID]?.fx) return false;
  const attack = activity.type === "attack";
  if (attack !== (phase === "attack")) return false;
  const table = await loadAutoData();
  const r = resolveRecipe(item, activity, table);
  if (!r) return false;
  if (mode === "fill" && aaHandles({ item, activity })) return false;
  const missed = attack ? hitTargets(rolls?.[0], [...(game.user.targets ?? [])]) : null;
  return playFlag(r.flag, activity, results, S, { hold: !attack, missed });
}

/** Start the persisted overlay for an effect on its actor's tokens (active GM only). False when nothing started. */
export async function startMark(effect, S = globalThis.Sequencer) {
  if (!game.user?.isActiveGM) return false;
  const mode = autoMode();
  if (mode === "off") return false;
  const table = await loadAutoData();
  const keys = markFor(effect, table);
  if (!keys) return false;
  const Seq = globalThis.Sequence ?? S?.Sequence;
  if (!Seq || !S?.Database?.entryExists) return false;
  const key = keys.find(hasKey(S));
  if (!key || !effect.uuid) return false;
  if (mode === "fill" && aaHandles({ effect })) return false;
  const name = markName(effect.uuid);
  if (S.EffectManager?.getEffects?.({ name })?.length) return false;
  const tokens = effect.parent?.getActiveTokens?.() ?? [];
  if (!tokens.length) return false;
  const seq = new Seq();
  for (const t of tokens) {
    const e = seq.effect().file(`${NAMESPACE}.${key}`).attachTo(t).scaleToObject(1.4).persist().name(name).opacity(key.startsWith("aura.") ? 0.55 : 0.8).fadeIn(400).fadeOut(400);
    if (key.startsWith("aura.")) e.belowTokens();
  }
  await seq.play();
  return true;
}
/** End an effect's overlays (every client sees it: Sequencer broadcasts). False when there was none. */
export function endMark(uuid, S = globalThis.Sequencer) {
  const em = S?.EffectManager, name = markName(uuid);
  if (!uuid || !em?.getEffects) return false;
  try { if (!em.getEffects({ name }).length) return false; em.endEffects({ name }); return true; } catch (e) { warn("end")(e); return false; }
}
export const onCreateEffect = (effect, S) => (game.user?.isActiveGM ? startMark(effect, S) : Promise.resolve(false));
export const onDeleteEffect = (effect, S) => (game.user?.isActiveGM && effect?.uuid ? endMark(effect.uuid, S) : false);
/** An effect switched off ends its overlay, switched on starts it. Any other update is ignored at once. */
export async function onUpdateEffect(effect, changes, S) {
  if (!changes || !("disabled" in changes) || !game.user?.isActiveGM) return false;
  return changes.disabled ? endMark(effect?.uuid, S) : startMark(effect, S);
}

/**
 * After a reload, or on a scene: the active GM ends the overlays (Sequencer restored them) whose effect is gone, switched off or no
 * longer matched, and (opts.start) starts the ones that are missing for effects on the scene's tokens. Returns { ended, started }.
 */
export async function sweepMarks(S = globalThis.Sequencer, { start = true } = {}) {
  const out = { ended: 0, started: 0 };
  const em = S?.EffectManager;
  if (!game.user?.isActiveGM || !em) return out;
  let list;
  try { list = em.effects ?? em.getEffects?.({}) ?? []; } catch { return out; }
  const present = new Set([...list].map((e) => e?.data?.name).filter((n) => typeof n === "string" && n.startsWith(AUTO)));
  const mode = autoMode();
  const table = mode === "off" ? null : await loadAutoData();
  for (const name of present) {
    let eff;
    try { eff = globalThis.fromUuidSync?.(name.slice(AUTO.length + 2)); } catch { /* unresolved: treated as gone */ }
    if (eff && table && markFor(eff, table)) continue;
    try { em.endEffects({ name }); out.ended++; } catch (e) { warn("sweep")(e); }
  }
  if (start && table) {
    const seen = new Set();
    for (const t of globalThis.canvas?.tokens?.placeables ?? []) for (const effect of t?.actor?.effects ?? []) {
      if (!effect?.uuid || seen.has(effect.uuid)) continue;
      seen.add(effect.uuid);
      if (present.has(markName(effect.uuid))) continue;
      if (await startMark(effect, S)) out.started++;
    }
  }
  return out;
}

/** Automated Animations' workflow start: in "ours first" mode, stop its animation for an item or effect we have something to play for. */
export function onAAStart(cd, S = globalThis.Sequencer) {
  if (!cd || !data || autoMode() !== "ours") return;
  const has = hasKey(S);
  if (cd.activeEffect) {
    if (cd.item?.statuses && markFor(cd.item, data)?.some(has)) cd.stopWorkflow = true;
    return;
  }
  const item = cd.item;
  if (!item || item.flags?.[ID]?.fx) return;
  const r = resolveRecipe(item, cd.activity, data);
  if (r && STEPS.some((s) => asList(r.flag[s]).some(has))) cd.stopWorkflow = true;
}

export function registerAutoFx() {
  Hooks.on("dnd5e.postUseActivity", (activity, _config, results) => {
    if (!activity?.item || activity.type === "attack" || autoMode() === "off") return;
    playAuto(activity, "use", { results }).catch(warn("play"));
  });
  Hooks.on("dnd5e.rollAttackV2", (rolls, info) => {
    const activity = info?.subject;
    if (!activity?.item || autoMode() === "off") return;
    playAuto(activity, "attack", { rolls }).catch(warn("attack"));
  });
  Hooks.on("createActiveEffect", (effect) => { if (game.user?.isActiveGM) onCreateEffect(effect).catch(warn("mark")); });
  Hooks.on("deleteActiveEffect", (effect) => { onDeleteEffect(effect); });
  Hooks.on("updateActiveEffect", (effect, changes) => { onUpdateEffect(effect, changes).catch(warn("mark")); });
  Hooks.on("AutomatedAnimations-WorkflowStart", (cd) => { onAAStart(cd); });
  Hooks.on("canvasReady", () => { sweepMarks(undefined, { start: false }).catch(warn("sweep")); });
  // Sequencer restores its persisted effects after canvasReady: end the stale ones and start the missing ones once it has.
  Hooks.on("sequencerEffectManagerReady", () => { sweepMarks().catch(warn("sweep")); });
  Hooks.on("ready", () => { loadAutoData().then(() => (globalThis.Sequencer?.EffectManager ? sweepMarks() : null)).catch(warn("sweep")); });
}

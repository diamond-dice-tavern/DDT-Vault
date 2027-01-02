/**
 * Auto effects. Our effects for items, spells, natural attacks, buffs and conditions that carry no ddt-vault fx flag, matched at
 * play time from a table (data/auto-fx.json). Nothing is ever written to an item, so D&D Beyond imports stay untouched.
 *   - An activity used (dnd5e.postUseActivity), or an attack rolled (dnd5e.rollAttackV2, with its hit or miss), resolves a recipe:
 *     a spell by system.identifier (else its name); any other item by system.identifier or name (items: oil, a healing potion), then
 *     by a feature pattern on the activity or item name (features: grapple, life drain, wild shape); a weapon by system.type.baseItem
 *     (else a weapon word in its name), a natural attack by name (bite, claw, ...); an unlisted enchantment with a save and no damage
 *     by its school (schoolShapes); else the activity's shape (area, ranged attack, heal) coloured by its first damage type.
 *     Last, an attack or save that deals damage takes a general effect by its damage type and delivery (FALLBACK_FX), which
 *     never stops an Automated Animations match.
 *   - A spell whose damage type is chosen at the damage roll (Chromatic Orb, Sorcerous Burst, Glyph of Warding: onDamage in the
 *     table) plays on that roll (dnd5e.rollDamageV2), its {c} coloured by the chosen type and byDamage picking its keys; its attack
 *     or use plays nothing, except an attack that misses every target (no damage roll follows): its bolt flies wide at once in
 *     the onDamageMiss colour.
 *     The recipe is an ordinary fx entry ({ cast, travel, impact, sound }, each a key or a list: the first one downloaded plays), so
 *     a key that is not published yet is skipped silently. Only the user who acted plays it; Sequencer broadcasts.
 *   - A buff or condition is an ActiveEffect: on create the active GM starts a persisted overlay on the actor's tokens (for an effect
 *     on an owned item, a transferred one or an applied weapon enchantment, the owner's tokens), named for
 *     the effect's uuid; on delete (or disabling) it ends; after a reload a sweep ends overlays whose effect is gone and starts
 *     missing ones.
 * Setting "autoFx" (world): off | fill (skip what Automated Animations would animate) | ours (ours first, AA is stopped for it).
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID, loadCatalog } from "./catalog.mjs";
import { NAMESPACE, playFlag, preloadSteps, alignSound, run, soundKey, landingMs, entryExact } from "./fx.mjs";

const asList = (v) => (Array.isArray(v) ? v : v ? [v] : []);
const PHYSICAL = ["slashing", "piercing", "bludgeoning"];
const STEPS = ["cast", "travel", "impact", "after", "sound", "travelSound", "transfer", "transferImpact"];
/** The sound family of a key: "arrow.steel" -> "sound.arrow-steel" (its distance variants are found by the plan). */
const soundOf = (k) => `sound.${k.replace(".", "-")}`;
/** A recipe with a sound derived from its own keys (travel, then impact, cast, after; what is not published is skipped at play time), after any sound it already names. */
export function withSounds(flag) {
  const sounds = (st) => asList(flag[st]).filter((k) => !k.startsWith("sound.")).map(soundOf);
  const travelSnd = sounds("travel");
  // A cast that the travel starts after: the cast plays the cast's sound, and the travel its own, chained to it (travelSound).
  const split = asList(flag.cast).length > 0 && travelSnd.length > 0;
  const own = split ? asList(flag.sound).filter((k) => !travelSnd.includes(k)) : asList(flag.sound);
  const all = [...new Set([...own, ...(split ? ["cast", "impact", "after"] : ["travel", "impact", "cast", "after"]).flatMap(sounds)])];
  const out = all.length ? { ...flag, sound: all } : { ...flag };
  if (split && !own.length) out.travelSound = travelSnd;
  return out;
}
/** "Hunter's Mark" -> "hunters-mark". */
export const slug = (s) => String(s ?? "").toLowerCase().normalize("NFKD").replace(/['\u2019]/g, "").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "");
const letters = (s) => String(s ?? "").toLowerCase().replace(/[^a-z]/g, "");

/** A recipe's steps with {c} run over the colours (each key of a list too); duplicates go. Pure. */
export function expand(recipe, colours) {
  const out = {};
  for (const [step, v] of Object.entries(recipe ?? {})) {
    if (step === "scale") { out.scale = v; continue; }
    if (step === "arrive") { out.arrive = v; continue; }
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
export function coloursOf(item, activity, data, damageType = null) {
  if (damageType && data?.damage?.[damageType]) return { colours: data.damage[damageType], tint: PHYSICAL.includes(damageType) ? [] : data.damage[damageType] };
  const typesOf = (p) => [...(p?.types ?? [])];
  const all = [...(activity?.damage?.parts ?? []).flatMap(typesOf), ...typesOf(item?.system?.damage?.base)].filter((t) => data?.damage?.[t]);
  const magic = all.find((t) => !PHYSICAL.includes(t));
  const first = magic ?? all[0];
  const school = item?.system?.school;
  const colours = first ? data.damage[first] : data?.schools?.[school] ?? data?.fallbackColours ?? ["violet"];
  return { colours, tint: magic ? data.damage[magic] : [] };
}

/** The generic shape of an activity (a key of data.shapes), or null. Spells get any; other items an area or a heal (heal-item). */
export function shapeOf(item, activity) {
  if (!activity) return null;
  const t = activity.target?.template?.type;
  if (t) return { cone: "cone", line: "line", wall: "wall" }[t] ?? "burst";
  if (item?.type !== "spell") return activity.type === "heal" ? "heal-item" : null;
  if (activity.type === "heal") return "heal";
  if (activity.type === "attack") return activity.attack?.type?.value === "ranged" ? "attack-ranged" : "attack-melee";
  return activity.damage?.parts?.length ? "target" : "self";
}

/**
 * The general effect for an attack or save that deals damage and matched nothing else (Radiant Flame, Arcane Burst, Withering
 * Touch): chosen by its primary damage type (a magic type over a physical one, as coloursOf) and how it is delivered:
 *   melee  - a melee attack (a touch, claw or strike)       ranged - a ranged attack (a bolt)
 *   area   - a save on an area or on several creatures      target - a save on one creature
 * Every key is a published family (the live fx.json); a list plays its first downloaded key. It is tried last: a table match, a
 * weapon or natural attack, a shape, the item's own flag and an Automated Animations match all come first. The Effects coverage
 * window shows these rows as "General (by damage type)", so they can be given a dedicated effect later.
 */
const bolt = (c, disk = c) => ({ cast: `disk.${disk}`, travel: `bolt.${c}`, impact: `impact.${c}` });
const hue = (c, { disk = c, burst = [`burst.${c}`] } = {}) => ({
  melee: { impact: `impact.${c}` }, ranged: bolt(c, disk), area: { cast: `disk.${disk}`, impact: burst }, target: { cast: `disk.${disk}`, impact: `impact.${c}` },
});
export const FALLBACK_FX = {
  fire: hue("ember"),
  cold: hue("frost"),
  necrotic: hue("grave"),
  radiant: hue("gold"),
  force: hue("violet"),
  poison: hue("verdant"),
  acid: hue("bile", { disk: "verdant", burst: ["burst.verdant"] }),
  psychic: hue("rose", { disk: "violet", burst: ["burst.violet"] }),
  thunder: hue("amber", { disk: "azure", burst: ["pulse.azure", "burst.azure"] }),
  lightning: { ...hue("azure", { disk: "storm" }), ranged: { cast: "disk.storm", travel: ["lightning.storm", "lightning.azure"], impact: "impact.azure" } },
  slashing: { melee: { travel: "slash.steel", impact: "impact.steel" }, ranged: { travel: "knife.steel", impact: "impact.steel" }, area: { travel: "sweep.steel", impact: "impact.steel" }, target: { travel: "slash.steel", impact: "impact.steel" } },
  piercing: { melee: { travel: "thrust.steel", impact: "impact.steel" }, ranged: { travel: "arrow.steel", impact: "impact.steel" }, area: { impact: "impact.steel" }, target: { travel: "thrust.steel", impact: "impact.steel" } },
  bludgeoning: { melee: { travel: ["smash.stone", "smash.steel"], impact: ["impact.stone", "impact.steel"] }, ranged: { travel: "stone.steel", impact: ["impact.stone", "impact.steel"] }, area: { travel: "sweep.steel", impact: ["impact.stone", "impact.steel"] }, target: { travel: ["smash.stone", "smash.steel"], impact: ["impact.stone", "impact.steel"] } },
};
/**
 * How an activity is delivered, for FALLBACK_FX: "melee" | "ranged" (attacks), "area" | "target" (saves), or null. A "melee or
 * ranged" attack (no attack type, as the SRD Mage's Arcane Burst) is ranged when the item reaches further than its reach. Pure.
 */
export function deliveryOf(item, activity, { thrown = false } = {}) {
  if (activity?.type === "attack") {
    const kind = activity.attack?.type?.value, r = item?.system?.range;
    return thrown || kind === "ranged" || (kind !== "melee" && Number(r?.value) > (Number(r?.reach) || 5)) ? "ranged" : "melee";
  }
  if (activity?.type !== "save") return null;
  const t = activity.target ?? {};
  return t.template?.type || t.affects?.type === "space" || Number(t.affects?.count) > 1 ? "area" : "target";
}
/** The primary damage type of an activity (a magic type over a physical one; the item's base damage counts for an attack), or null. Pure. */
export function primaryDamage(item, activity) {
  const typesOf = (p) => [...(p?.types ?? [])];
  const all = [...(activity?.damage?.parts ?? []).flatMap(typesOf), ...(activity?.type === "attack" ? typesOf(item?.system?.damage?.base) : [])].filter((t) => FALLBACK_FX[t]);
  return all.find((t) => !PHYSICAL.includes(t)) ?? all[0] ?? null;
}
/** The general recipe for an attack or save with damage: { flag, source: "fallback", fallback: { damage, delivery } }, or null. Pure. */
export function fallbackOf(item, activity, { thrown = false } = {}) {
  const delivery = deliveryOf(item, activity, { thrown });
  const damage = delivery && primaryDamage(item, activity);
  const recipe = damage && FALLBACK_FX[damage][delivery];
  return recipe ? { flag: expand(recipe, []), source: "fallback", fallback: { damage, delivery } } : null;
}

const indexes = new WeakMap();
const indexOf = (data) => {
  let x = indexes.get(data);
  if (!x) {
    const weapons = Object.entries(data.weapons ?? {}).map(([k, v]) => [letters(k), v]).sort((a, b) => b[0].length - a[0].length);
    x = { weapons, natural: (data.natural ?? []).map((n) => [new RegExp(n.match, "i"), n.family]), features: (data.features ?? []).map((n) => [new RegExp(n.match, "i"), n.on, n.recipe, n.item ?? null, n.actor ? new RegExp(n.actor, "i") : null]) };
    indexes.set(data, x);
  }
  return x;
};

/**
 * What to play for an item and activity: { flag, source: "spell" | "item" | "feature" | "weapon" | "natural" | "school" | "shape" | "fallback", shape?, fallback? } (flag is an fx entry), or null. Pure.
 * A "fallback" recipe (FALLBACK_FX) is general: callers let Automated Animations play instead whenever it would animate the item.
 * The item's own ddt-vault fx flag is not looked at here: the caller leaves flagged items to their flag.
 */
export function resolveRecipe(item, activity, data, opts = {}) {
  const r = recipeOf(item, activity, data, opts);
  return r ? { ...r, flag: withSounds(r.flag) } : null;
}
function recipeOf(item, activity, data, { thrown = false, damageType = null } = {}) {
  if (!item || !activity || !data) return null;
  const { colours, tint } = coloursOf(item, activity, data, damageType);
  const idx = indexOf(data);
  if (item.type === "spell") {
    const found = data.spells?.[slug(item.identifier ?? item.system?.identifier)] ?? data.spells?.[slug(item.system?.identifier)] ?? data.spells?.[slug(item.name)];
    // noEffects: only when the activity applies no effect of its own (else the effect's mark shows it).
    const r = found?.noEffects && activity.effects?.length ? null : found;
    if (r) {
      const { noEffects: _n, onDamage, byDamage, ...steps } = r;
      // byDamage: the chosen damage type's keys (a key or list replaces impact; an object replaces the steps it names)
      const pick = damageType ? byDamage?.[damageType] : null;
      const chosen = pick == null ? steps : typeof pick === "string" || Array.isArray(pick) ? { ...steps, impact: pick } : { ...steps, ...pick };
      return { flag: expand(chosen, colours), source: "spell", ...(onDamage ? { onDamage: true } : {}) };
    }
  } else {
    const byItem = data.items?.[slug(item.identifier || item.system?.identifier)] ?? data.items?.[slug(item.name)];
    if (byItem) return { flag: expand(byItem, colours), source: "item" };
    const on = { activity: [activity.name], item: [item.name] };
    // a feature may name its item (slug of identifier or name) and its actor (a pattern on the actor's name: Swarm of Rats)
    const itemSlugs = [slug(item.identifier || item.system?.identifier), slug(item.name)];
    const actorName = item.actor?.name ?? item.parent?.name ?? "";
    const feat = idx.features.find(([re, where, , only, actor]) => (!only || itemSlugs.includes(only)) && (!actor || actor.test(actorName))
      && (on[where] ?? [activity.name, item.name]).some((n) => n && re.test(n)));
    if (feat) return { flag: expand(feat[2], colours), source: "feature" };
  }
  if (item.type !== "spell" && activity.type === "attack") {
    const ranged = thrown || activity.attack?.type?.value === "ranged";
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
  const school = item.type === "spell" && schoolShape(item, activity, data);
  if (school) return { flag: expand(data.schoolShapes[school], colours), source: "school", shape: school };
  const shape = shapeOf(item, activity);
  if (shape && data.shapes?.[shape]) return { flag: expand(data.shapes[shape], colours), source: "shape", shape };
  // Last: a general effect by damage type (FALLBACK_FX), for an attack or save that deals damage.
  return fallbackOf(item, activity, { thrown });
}

/** The school whose recipe an unlisted spell takes (data.schoolShapes): a saving throw with no damage and no area (Charm, Hold, Command). */
function schoolShape(item, activity, data) {
  const school = item.system?.school;
  if (!school || !data.schoolShapes?.[school] || activity.type !== "save" || activity.damage?.parts?.length || activity.target?.template?.type) return null;
  return school;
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
/** An item or activity carrying its own custom AA animation: AA plays it whatever we do, so ours never stops it. */
export const aaCustomized = (...docs) => docs.some((d) => { const f = aaFlags(d); return f?.isCustomized && !f.killAnim && f.isEnabled !== false; });
/** AA only honours an item's own flags with this schema version (see AA_OPTOUT in fx.mjs). */
const aaFlags = (doc) => { const f = doc?.flags?.autoanimations; return Number(f?.version) >= 5 ? f : null; };
/**
 * Whether Automated Animations would animate this (its rule, read from AA 8.0.10: killAnim or isEnabled false on the item or the
 * activity switches it off; isCustomized always plays; else a name in AA's automatic recognition menus, by exact label or by a
 * label contained in the name unless an excluded term is there; effects use only the aefx menu). env: { AA, active, disabled }. Pure.
 */
export function aaHandles({ item, activity, effect, ammo } = {}, env = aaEnv()) {
  if (!env.active || !env.AA || env.off) return false;
  if (!effect && activity?.description?.chatFlavor?.includes("[noaa]")) return false;
  const docs = effect ? [effect] : [activity, item];
  const flags = docs.map(aaFlags);
  if (flags.some((f) => f && (f.killAnim || f.isEnabled === false))) return false;
  if (flags.some((f) => f?.isCustomized)) return true;
  if (env.disabled) return false;
  const lists = autorecLists(env, !!effect);
  if (!lists) return false;
  const { exact, best } = lists;
  // AA ignores an activity named just "heal" or "summon", and also looks at the ammunition's name.
  const own = activity?.name && !["heal", "summon"].includes(activity.name.trim().toLowerCase()) ? activity.name : null;
  const names = (effect ? [effect.name] : [own, item?.name, ammo?.name]).filter(Boolean);
  return names.some((name) => { const r = rinse(name); return exact.some((e) => e.label === name) || best.some((e) => r.includes(rinse(e.label)) && !e.advanced?.excludedTerms?.some((t) => t && r.includes(rinse(t)))); });
}
/** The exact and best-first label lists of one AA menu. env.memo (an object a caller keeps for one pass over many items) holds them, so they are read and sorted once; without it every call reads them afresh. */
function autorecLists(env, effect) {
  const mk = effect ? "effect" : "item";
  if (env.memo?.[mk]) return env.memo[mk];
  let entries;
  try { entries = env.AA.AutorecManager?.getAutorecEntries?.(); } catch { return null; }
  if (!entries) return null;
  const menus = effect ? asList(entries.aefx) : Object.entries(entries).filter(([k, v]) => k !== "version" && k !== "aefx" && Array.isArray(v)).flatMap(([, v]) => v);
  const list = menus.filter((e) => e?.label);
  const lists = { exact: list.filter((e) => e.advanced?.exactMatch), best: list.filter((e) => !e.advanced?.exactMatch).sort((a, b) => rinse(b.label).length - rinse(a.label).length) };
  if (env.memo) env.memo[mk] = lists;
  return lists;
}
function aaEnv() {
  let disabled = false;
  try { disabled = !!game.settings.get("autoanimations", "disableAutoRec"); } catch { /* AA absent */ }
  let off = false;
  try { off = game.settings.get("autoanimations", "killAllAnim") === "off"; } catch { /* AA absent */ }
  return { AA: globalThis.AutomatedAnimations, active: !!game.modules?.get("autoanimations")?.active, disabled, off };
}

/* ---- buffs and conditions ---- */

export const AUTO = "ddt-auto-";
/** An unlinked token's copy of an effect that lives on its world actor is the same overlay: the world actor's effect stands for both (one name, every token of the actor). */
export function canon(effect) {
  try { const p = effect?.parent; if (p?.isToken && p.baseActor?.effects?.has?.(effect.id)) return p.baseActor.effects.get(effect.id); } catch { /* keep the effect itself */ }
  return effect;
}
/** The Sequencer name of the overlays for one effect. */
export const markName = (uuid) => `${AUTO}e:${uuid}`;
/**
 * The keys (first downloaded plays) of the overlay for an ActiveEffect: by status, else by its origin item's identifier, else by its name.
 * An effect that lives on an item counts only when it reaches the item's owner: a transferred one (Rage) as above, an applied
 * enchantment (Magic Weapon on a sword) from enchantBuffs; a spell's stored effects (applied to others) never. Null for none, a disabled
 * or a suppressed effect. Pure.
 */
export function markFor(effect, data, { any = false } = {}) {
  if (!effect || !data || (!any && (effect.disabled || effect.isSuppressed))) return null;
  if (effect.parent?.documentName === "Item") {
    if (effect.type === "enchantment") return appliedEnchantment(effect) ? enchantMark(effect, data) : null;
    if (!effect.transfer) return null;
  }
  for (const st of effect.statuses ?? []) if (data.conditions?.[st]) return data.conditions[st];
  const id = originIdentifier(effect), name = slug(effect.name);
  return (id && data.buffs?.[slug(id)]) || data.buffs?.[name] || data.buffs?.[data.effectNames?.[name]] || null;
}
/** dnd5e's isAppliedEnchantment: an enchantment put on an item by an activity elsewhere (its origin), not the spell's own stored profile. */
const appliedEnchantment = (e) => e.isAppliedEnchantment ?? (e.type === "enchantment" && !!e.origin && e.origin !== e.parent?.uuid);
/** An applied enchantment's mark: by the enchanting spell's identifier, else by the start of its name ("Magic Weapon +2", "Shillelagh (1d8)"). */
function enchantMark(effect, data) {
  const table = data.enchantBuffs ?? {};
  const id = slug(originIdentifier(effect));
  if (id && table[id]) return table[id];
  const name = slug(effect.name);
  const key = Object.keys(table).find((k) => name === k || name.startsWith(`${k}-`));
  return key ? table[key] : null;
}
/** The actor whose tokens show an effect's overlay: its own actor, or the owner of the item it lives on. */
export function ownerOf(effect) {
  const p = effect?.parent;
  return p?.documentName === "Item" ? p.actor ?? p.parent ?? null : p ?? null;
}
/**
 * The identifier of the spell (or feature) an effect came from. dnd5e 6 points an applied effect at the caster's concentration effect
 * (Bless), or at the spell's activity (Mirror Image's Duplicates); the effect's own dnd5e flags name the item or activity too. Follows
 * the origin up to two steps (effect, then its item). Null when nothing resolves.
 */
export function originIdentifier(effect) {
  const get = (u) => { try { return u ? globalThis.fromUuidSync?.(u) ?? null : null; } catch { return null; } };
  const idOf = (d) => d?.item?.identifier ?? d?.identifier ?? d?.system?.identifier ?? null; // an Activity answers with its item (its own identifier is the activity's, e.g. "use"), an Item with its own
  const f = effect?.flags?.dnd5e;
  for (const u of [f?.item?.uuid, f?.activity?.uuid, effect?.origin]) {
    let d = get(u);
    for (let hop = 0; d && hop < 3; hop++) {
      const id = idOf(d);
      if (id) return id;
      d = get(d.flags?.dnd5e?.item?.uuid ?? d.flags?.dnd5e?.activity?.uuid ?? d.origin);
    }
  }
  return null;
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
const hasKey = (S) => (k) => entryExact(S, `${NAMESPACE}.${k}`);
const warn = (what) => (e) => console.warn(`${ID} | auto effect ${what} failed`, e);

/** The damage type chosen on a damage roll (the first roll's type the table colours), or null. Pure. */
export function chosenDamage(rolls, data) {
  for (const r of rolls ?? []) { const t = r?.options?.type; if (t && data?.damage?.[t]) return t; }
  return null;
}

/**
 * Play what the table has for a used activity (phase "use", not an attack), a rolled attack (phase "attack", with its rolls) or a
 * damage roll (phase "damage": only recipes marked onDamage, coloured by the chosen type). False when nothing played.
 */
export async function playAuto(activity, phase, { results, rolls } = {}, S = globalThis.Sequencer) {
  const mode = autoMode();
  const item = activity?.item;
  if (mode === "off" || !item || item.flags?.[ID]?.fx) return false;
  const attack = activity.type === "attack";
  const damage = phase === "damage";
  if (!damage && attack !== (phase === "attack")) return false;
  const table = await loadAutoData();
  const roll = damage ? null : rolls?.[0];
  // A thrown weapon (dnd5e attack mode "thrown...") plays the ranged family, whatever the activity says.
  let r = resolveRecipe(item, activity, table, { thrown: String(roll?.options?.attackMode ?? "").startsWith("thrown"), damageType: damage ? chosenDamage(rolls, table) : null });
  if (r?.onDamage && attack && !damage) {
    // an attack that misses every target has no damage roll to wait for: its bolt flies wide now, in the neutral colour
    // (onDamageMiss, a damage type of the table; force by default), with no impact
    const targets = [...(game.user.targets ?? [])];
    if (!targets.length || hitTargets(roll, targets).size < targets.length) return false;
    r = resolveRecipe(item, activity, table, { damageType: table.onDamageMiss ?? "force" });
  } else if (!!r?.onDamage !== damage) return false;
  // (otherwise a recipe that waits for the chosen damage type plays on the damage roll only, and nothing else plays on one)
  const ammo = attack && roll?.options?.ammunition ? activity.actor?.items?.get?.(roll.options.ammunition) : null;
  const aaOwn = aaCustomized(item, activity) && aaEnv().active;
  // Automated Animations plays it, and its timing is invisible to us: a fixed wait (missile or strike 1.2 s, area 1.6 s, within the cap) before the foe falls.
  // A general (fallback) recipe yields to Automated Animations in either mode.
  if (aaOwn || ((mode === "fill" || r?.source === "fallback") && aaHandles({ item, activity, ammo }))) {
    claimDeaths(activity, results, [], {}, (results?.templates ?? []).length ? AA_AREA_MS : AA_MS);
    return false;
  }
  if (!r) return false;
  const missed = attack && !damage ? hitTargets(roll, [...(game.user.targets ?? [])]) : null;
  if (r.flag.arrive) expectArrival(activity, r.flag.arrive, S);
  let claim = null;
  const played = await playFlag(r.flag, activity, results, S, {
    hold: !attack, missed,
    onSteps: (steps, durations) => { claim = claimDeaths(activity, results, steps, durations); },
    onRun: () => claim?.run(),
  });
  if (!played) claim?.drop();
  return played;
}

/* ---- teleports: the arrival plays where the token lands ---- */

/** Token id -> { arrive, until }: a teleport spell used, waiting for its caster's token to move. */
const arrivals = new Map();
const ARRIVAL_MS = 30 * 1000;
function expectArrival(activity, arrive, S) {
  const t = activity?.actor?.getActiveTokens?.()?.[0];
  const id = t?.document?.id ?? t?.id;
  if (!id) return;
  arrivals.set(id, { arrive, until: Date.now() + ARRIVAL_MS });
  // The arrival's files are cached now, so the first Misty Step lands on time.
  const has = hasKey(S);
  const fx = asList(arrive.fx).find(has), snd = soundStep(arrive.sound, S);
  preloadSteps([...(fx ? [{ db: fx }] : []), ...snd], S).catch(() => {});
}
/** Play steps now: the sound follows its effect, the files are cached first. */
async function playSteps(steps, src, S) {
  const Seq = globalThis.Sequence ?? S?.Sequence;
  if (!Seq || !steps.length) return false;
  const all = alignSound(steps, game.settings.get(ID, "fxReady")?.durations ?? {});
  await preloadSteps(all, S);
  await run(all, Seq, src);
  return true;
}
/** The sound step for a key (its distance variant if it has them), or none when it is not published or the client is silent. */
function soundStep(key, S) {
  if (!key || game.settings.get(ID, "fx") !== "on") return [];
  const has = hasKey(S);
  const known = new Set([key, ...["05ft", "15ft", "30ft", "60ft", "90ft"].map((f) => `${key}-${f}`)].filter(has));
  const db = soundKey(key, known);
  return db ? [{ role: "sound", db, at: "caster", wait: null, ms: game.settings.get(ID, "fxReady")?.durations?.[db] > 0 ? game.settings.get(ID, "fxReady").durations[db] : null }] : [];
}
/** updateToken: the token of a teleport spell moved (by anyone: the GM may move it for the player): this client, which cast it, plays the arrival effect and its own sound at the centre of where it landed, once. */
export async function onTokenMoved(doc, changes, _userId, S = globalThis.Sequencer) {
  if (!arrivals.size || !changes || !("x" in changes || "y" in changes)) return false;
  const a = arrivals.get(doc?.id);
  if (!a) return false;
  arrivals.delete(doc.id);
  if (a.until < Date.now() || autoMode() === "off" || game.settings.get(ID, "fx") === "off") return false;
  const has = hasKey(S);
  const key = asList(a.arrive.fx).find(has);
  if (!key) return false;
  const gs = globalThis.canvas?.grid?.size ?? 100;
  const at = { x: Math.round(doc.x + ((doc.width ?? 1) * gs) / 2), y: Math.round(doc.y + ((doc.height ?? 1) * gs) / 2) };
  return playSteps([...soundStep(a.arrive.sound, S), { role: "impact", db: key, at, scale: 1, wait: null }], null, S);
}

/* ---- death: an NPC at 0 HP dissolves ---- */

/** The dissolve key for a creature: its type first, then the damage type that killed it, then the default. Pure. */
export function deathKey(actor, table, types = []) {
  const d = table?.death;
  if (!d) return null;
  return d.byType?.[actor?.system?.details?.type?.value] ?? types.map((x) => d.byDamage?.[x]).find(Boolean) ?? d.default ?? null;
}
const lastDamage = new Map(), candidates = new Map(), dying = new Set();
/** A damage calculation: chat cards run it for their previews too, so it is only a candidate until the damage is really applied (onPreApplyDamage). Returns nothing (a false would cancel the damage). */
export function onPreCalculateDamage(actor, damages) {
  if (!actor?.uuid) return;
  const types = [...(damages ?? [])].filter((d) => d?.type).sort((a, b) => (b.value ?? 0) - (a.value ?? 0)).map((d) => d.type);
  if (types.length) candidates.set(actor.uuid, [...new Set(types)]); else candidates.delete(actor.uuid);
}
/** dnd5e.preApplyDamage runs right after the calculation of a real apply (never for a preview): remember what hurt the actor most, and drop what is old. */
export function onPreApplyDamage(actor) {
  const types = candidates.get(actor?.uuid);
  candidates.delete(actor?.uuid);
  const now = Date.now();
  for (const [k, v] of lastDamage) if (now - v.at > 15000) lastDamage.delete(k);
  candidates.clear();
  if (types) lastDamage.set(actor.uuid, { types, at: now });
}
/** How many actors' last damage is remembered (tests). */
export const damageMemory = () => lastDamage.size;
/** A deleted actor is no longer dying. */
export const forgetActor = (uuid) => { dying.delete(uuid); lastDamage.delete(uuid); candidates.delete(uuid); lastHp.delete(uuid); };
const HOSTILE = () => globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;

/*
 * "When a foe falls" (world setting foeFalls): fall (default) tips the token over, shows its still picture (or freezes its video) and
 * adds the dead status, in full colour and fully opaque (bodies stay easy to find and loot), written by the active GM only; fade plays
 * the dissolve; none does nothing. Either waits for the effect that did the damage to land (a cone reaching the creature, a bolt
 * arriving), at most DEATH_CAP_MS after the creature reached 0 HP. The client that plays an auto effect claims the deaths it may cause
 * (its targets; with a placed area, any creature on that scene) for CLAIM_MS, tells the others over the module socket, and says again
 * when the effect has landed (deathLanded). At 0 HP the latest claim in force decides: for a fade its client plays the dissolve when
 * its effect lands; for a fall the active GM writes it when the claim lands. With no claim the active GM acts at once.
 */
export const DEATH_CAP_MS = 3000;
const CLAIM_MS = 10000;
const AA_MS = 1200, AA_AREA_MS = 1600;
let deathCap = DEATH_CAP_MS;
/** Tests: a shorter cap. Returns the one before. */
export const setDeathCap = (ms) => { const p = deathCap; deathCap = ms; return p; };
const CHANNEL = `module.${ID}`;
const foeMode = () => { try { return game.settings.get(ID, "foeFalls") ?? "fall"; } catch { return "fall"; } };
let claimCount = 0;
/** Claims in force: { user, actors: Set | null (any on the scene), scene, at, until, types, landAt (ms, null until it plays), waiters }. */
let landings = [];
export const resetLandings = () => { landings = []; };
const prune = (now) => { if (landings.length) landings = landings.filter((c) => c.until > now).slice(-50); };
/** The activity's damage types, strongest first as listed (the dissolve's colour when this client did not see the damage applied). */
const damageTypes = (activity) => [...new Set((activity?.damage?.parts ?? []).flatMap((p) => [...(p?.types ?? [])]))];
/** onSteps of an auto effect about to play: claim the deaths it may cause, when this client would play a dissolve. Null otherwise. */
function claimDeaths(activity, results, steps, durations, fixedMs = null) {
  const mode = foeMode();
  let on = mode === "fall";
  if (mode === "fade") try { on = !!game.settings.get(ID, "autoDeath"); } catch { /* not registered: no dissolve here */ }
  if (!on || !data?.death || (fixedMs == null && !steps.some((s) => s.role !== "sound"))) return null;
  const now = Date.now();
  prune(now);
  const area = (results?.templates ?? []).length > 0;
  const actors = area ? null : [...(game.user?.targets ?? [])].map((t) => t?.actor?.uuid).filter(Boolean);
  if (actors && !actors.length) return null;
  const ms = fixedMs ?? landingMs(steps, durations);
  const id = `${game.user?.id}.${++claimCount}`;
  const c = { id, user: game.user?.id, actors: actors ? new Set(actors) : null, scene: globalThis.canvas?.scene?.id ?? null, at: now, until: now + CLAIM_MS, types: damageTypes(activity), landAt: null, waiters: [] };
  landings.push(c);
  const emit = (action, arg) => { try { game.socket?.emit?.(CHANNEL, { action, args: [arg] }); } catch (e) { warn("claim")(e); } };
  emit("deathClaim", { id, actors, scene: c.scene, ttl: CLAIM_MS });
  const landed = () => emit("deathLanded", { id });
  if (fixedMs != null) { c.landAt = now + ms; const t = setTimeout(landed, ms); t.unref?.(); return null; }
  return {
    run: () => { c.landAt = Date.now() + ms; c.waiters.splice(0).forEach((w) => w()); const t = setTimeout(landed, ms); t.unref?.(); },
    // Nothing played after all: the claim stays (the others were told), but lands at once.
    drop: () => { c.landAt = Date.now(); c.waiters.splice(0).forEach((w) => w()); landed(); },
  };
}
/** The module socket: another client claimed deaths for its effect (deathClaim), or its effect has landed (deathLanded). False when the message is not a valid one. */
export function onDeathSocket(msg, senderId) {
  if (!Array.isArray(msg?.args) || typeof senderId !== "string") return false;
  if (msg.action === "deathLanded") {
    const c = landings.find((x) => x.id === msg.args[0]?.id && x.user === senderId);
    if (!c || c.landAt != null) return false;
    c.landAt = Date.now(); c.waiters.splice(0).forEach((w) => w());
    return true;
  }
  if (msg.action !== "deathClaim") return false;
  const { id, actors, scene, ttl } = msg.args[0] ?? {};
  if (actors !== null && !(Array.isArray(actors) && actors.every((a) => typeof a === "string"))) return false;
  const sc = typeof scene === "string" ? scene : null;
  const list = actors ? actors.slice(0, 100) : null;
  const gm = !!game.users?.get?.(senderId)?.isGM;
  if (!gm && !mayClaim(senderId, list, sc)) return false;
  const now = Date.now();
  prune(now);
  // Fade only: a non-GM claim moves the dissolve to that client, so it counts only once matching damage is seen (claimFor).
  landings.push({ id: typeof id === "string" ? id : null, user: senderId, actors: list ? new Set(list) : null, scene: sc, at: now, until: now + Math.min(Math.max(Number(ttl) || 0, 0), CLAIM_MS), types: [], landAt: null, waiters: [], unverified: !gm });
  return true;
}
/** Every token document of an actor, on any scene, whatever its disposition. */
function tokenDocs(actor) {
  let docs;
  try { docs = actor.isToken && actor.token ? [actor.token] : actor.getDependentTokens?.() ?? null; } catch { docs = null; }
  docs ??= (actor.getActiveTokens?.() ?? []).map((t) => t.document ?? t);
  return docs.filter(Boolean);
}
/**
 * Could a non-GM sender plausibly affect these actors? A claim names a scene and either actors (each must have a token on that scene,
 * as a target does) or the whole area (the sender must have a template on that scene). Residual risk, accepted: a player can still claim
 * a creature that is on the scene, which only delays the GM's fall by the cap (3 s); it cannot claim other scenes or unknown actors.
 */
function mayClaim(senderId, actors, scene) {
  if (!scene) return false;
  if (actors) {
    const byUuid = globalThis.fromUuidSync;
    if (typeof byUuid !== "function") return false;
    return actors.every((u) => { try { const a = byUuid(u); return !!a && tokenDocs(a).some((d) => d.parent?.id === scene); } catch { return false; } });
  }
  const sc = game.scenes?.get?.(scene);
  if (!sc) return false;
  // v14: an area is a Region on the scene, made by dnd5e (flags.dnd5e.origin: an activity or item uuid) or Midi (flags.midi-qol.sourceTokenUuid).
  const now = Date.now();
  const byUuid = globalThis.fromUuidSync;
  const user = game.users?.get?.(senderId);
  const owns = (uuid) => {
    if (typeof uuid !== "string" || typeof byUuid !== "function" || !user) return false;
    try {
      const doc = byUuid(uuid.replace(/\.Activity\.[^.]+$/, ""));
      const actor = doc?.documentName === "Actor" ? doc : doc?.actor ?? doc?.parent;
      return !!(actor?.testUserPermission?.(user, "OWNER") ?? (doc?.ownership?.[senderId] >= 3));
    } catch { return false; }
  };
  const fresh = (r) => { const t = r?._stats?.createdTime ?? r?.createdTime; return typeof t !== "number" || now - t < REGION_MS; };
  if ([...(sc.regions ?? [])].some((r) => fresh(r) && (owns(r?.flags?.dnd5e?.origin) || owns(r?.flags?.["midi-qol"]?.sourceTokenUuid)))) return true;
  // Older cores: a template of theirs.
  return [...(sc.templates ?? [])].some((t) => (t.author?.id ?? t.user?.id ?? t.author) === senderId);
}
const REGION_MS = 12000;
/** The latest claim in force that covers an actor, or null. */
function claimFor(actor, now, fade = false) {
  let scenes = null; // the scenes the actor's own tokens are on, not the scene this client views
  for (let i = landings.length - 1; i >= 0; i--) {
    const c = landings[i];
    if (c.until <= now) continue;
    if (fade && c.unverified) { const seen = lastDamage.get(actor.uuid); if (!seen || seen.at < c.at) continue; }
    if (c.actors) { if (c.actors.has(actor.uuid)) return c; continue; }
    scenes ??= new Set(tokenDocs(actor).map((d) => d.parent?.id).filter(Boolean));
    if (c.scene && scenes.has(c.scene)) return c;
  }
  return null;
}
/** Resolves when the claim's effect has landed, or after the cap, whichever is first. */
function untilLanded(c) {
  return new Promise((resolve) => {
    let timer = null;
    const done = () => { clearTimeout(timer); resolve(); };
    const land = () => { const left = c.landAt - Date.now(); if (left <= 0) done(); else { clearTimeout(timer); timer = setTimeout(done, Math.min(left, capLeft())); } };
    const t0 = Date.now(), capLeft = () => Math.max(0, deathCap - (Date.now() - t0));
    timer = setTimeout(done, deathCap);
    if (c.landAt != null) land(); else c.waiters.push(land);
  });
}

/* ---- a fallen foe: tipped over, frozen, marked dead (full colour, fully opaque); undone when healed ---- */

const FALL_MS = 400;
const isVideo = (src) => /\.(webm|mp4|m4v|ogv)(\?.*)?$/i.test(String(src ?? ""));
const SECRET = () => globalThis.CONST?.TOKEN_DISPOSITIONS?.SECRET ?? -2;
/** The token documents of an actor whose tokens are foes: hostile, or secret (an undercover villain); never friendly or neutral. Every scene for a linked actor; its own token for an unlinked one. */
function foeDocs(actor) {
  return tokenDocs(actor).filter((d) => d && (d.disposition === HOSTILE() || d.disposition === SECRET()));
}
const fileOf = (p) => String(p ?? "").split("?")[0].split("/").pop();
/** The art a file shows: "token-guard-0c0d426302.webm", "portrait-guard-9a801e6ac8.png" and "guard-token.png" are all "guard". */
const artSlug = (p) => fileOf(p).replace(/\.\w+$/, "").replace(/-[0-9a-f]{10}$/, "").replace(/^(token|portrait)-/, "").replace(/-token$/, "");
/**
 * The actor's picture when it is a still of the token's own art, else null. Vault packs name files token-<slug>-<hash>.webm and
 * portrait-<slug>-<hash>.png, where the PNG is the token's still (a creature's, or a named character's ring portrait); a painted
 * portrait is a WEBP there, so only a PNG counts. Pure.
 */
export function stillFromActor(src, img) {
  if (!isVideo(src) || !/\.png(\?.*)?$/i.test(String(img ?? ""))) return null;
  const a = artSlug(src);
  return a && a === artSlug(img) ? img : null;
}
/** The free catalog's PNG for a token that shows one of its videos (downloaded into the token folder or linked from the art host): the same place, the PNG's name. Pure. */
export function stillFromCatalog(src, creatures) {
  const f = fileOf(src);
  if (!isVideo(src) || !Array.isArray(creatures)) return null;
  const c = creatures.find((x) => fileOf(x?.files?.webm) === f && x?.files?.png);
  if (!c) return null;
  const at = String(src).lastIndexOf(f);
  return `${String(src).slice(0, at)}${fileOf(c.files.png)}`;
}
let catalogSource = null;
/** Tests: where the catalog's creatures come from (null: the Vault's own loadCatalog). */
export const setCatalogSource = (fn) => { catalogSource = fn; };
/** A catalog file name: "<slug>-<hash>.webm" (no token-/portrait- prefix). */
const CATALOG_FILE = /^(?!token-|portrait-)[a-z0-9-]+-[0-9a-f]{10}\.webm$/i;
/**
 * The still picture for a token video, or null (then each client freezes the video, fallenVideo). In order: the same name as a PNG
 * or WEBP beside it (our own tokens), the free catalog's PNG, the actor's picture when it is a still of the same art (Vault packs).
 * Works on anything already imported: nothing is re-imported or rewritten.
 */
async function stillOf(doc, actor) {
  const src = doc.texture?.src;
  if (!isVideo(src)) return null;
  const exists = globalThis.foundry?.utils?.srcExists;
  if (exists) for (const ext of [".png", ".webp"]) {
    const p = src.replace(/\.\w+(\?.*)?$/, ext);
    try { if (await exists(p)) return p; } catch { /* try the next */ }
  }
  if (CATALOG_FILE.test(fileOf(src))) {
    let creatures = null;
    try { creatures = await (catalogSource ?? loadCatalog)(); } catch { /* no catalog: next */ }
    const c = stillFromCatalog(src, creatures);
    if (c) return c;
  }
  return stillFromActor(src, actor?.img ?? doc.actor?.img);
}
const deadId = () => globalThis.CONFIG?.specialStatusEffects?.DEFEATED ?? "dead";
async function setDead(actor, on) {
  if (!!actor.statuses?.has?.(deadId()) === on) return;
  // A small status icon, not the overlay: the big skull would hide the fallen token. The combat tracker still shows defeated (Combatant#isDefeated reads the status).
  try { await actor.toggleStatusEffect?.(deadId(), { active: on, overlay: false }); } catch (e) { warn("dead status")(e); }
}
/** Tip the foe's tokens over (active GM). The token's own rotation and picture are kept in a flag for the way back. */
async function fall(actor, docs) {
  try {
    for (const d of docs) {
      // One token gone (deleted while we waited or looked up its still) must not stop the others or the dead mark.
      try {
        if (!d.parent || !d.id || d.flags?.[ID]?.fallen) continue; // deleted, or synthetic (no id to update)
        const still = await stillOf(d, actor);
        if (!d.parent) continue;
        const was = { rotation: d.rotation ?? 0, src: still ? d.texture.src : null };
        const ch = { rotation: (was.rotation + 90) % 360, [`flags.${ID}.fallen`]: was };
        if (still) ch["texture.src"] = still;
        await d.update(ch, { animation: { duration: FALL_MS } });
      } catch (e) { warn("fall")(e); }
    }
  } finally { await setDead(actor, true); }
}
/** Healed: stand the fallen tokens back up (active GM). False when none had fallen. */
async function rise(actor) {
  // Any disposition: a fallen token later charmed (friendly) must stand up too.
  const docs = tokenDocs(actor).filter((d) => d.flags?.[ID]?.fallen);
  if (!docs.length) return false;
  for (const d of docs) {
    try {
      if (!d.parent || !d.id) continue;
      const was = d.flags[ID].fallen;
      const ch = { rotation: was.rotation ?? 0, [`flags.${ID}.fallen`]: new foundry.data.operators.ForcedDeletion() };
      if (was.src) ch["texture.src"] = was.src;
      await d.update(ch, { animation: { duration: FALL_MS } });
    } catch (e) { warn("rise")(e); }
  }
  await setDead(actor, false);
  return true;
}
/** Actors standing up now (one rise at a time), and each actor's last hit points seen (a foe knocked back to 0 while its heal lands stays down). */
const rising = new Set(), lastHp = new Map();
/** Healed (active GM): stand up once the healing effect has landed, as the fall waits for the damage (the latest claim in force, at most the cap); at once when no effect plays. */
async function riseAfter(actor) {
  if (rising.has(actor.uuid) || !tokenDocs(actor).some((d) => d.flags?.[ID]?.fallen)) return false;
  rising.add(actor.uuid);
  try {
    const claim = landings.length ? claimFor(actor, Date.now()) : null;
    if (claim) await untilLanded(claim);
    if (dying.has(actor.uuid) || !(lastHp.get(actor.uuid) > 0)) return false; // back at 0 meanwhile
    return await rise(actor);
  } finally { rising.delete(actor.uuid); }
}
/** Each client: a fallen token's video (no still beside it) holds its frame; a risen one plays again. Cheap when not ours. */
export function fallenVideo(token) {
  const v = token?.mesh?.texture?.baseTexture?.resource?.source;
  if (!v?.pause) return false;
  if (token.document?.flags?.[ID]?.fallen) { v.pause(); return true; }
  if (v.paused !== false) v.play?.()?.catch?.(() => {});
  return true;
}

/** updateActor: an NPC reaches 0 HP and falls (active GM) or dissolves (the client whose effect did it, else the active GM), once until it is above 0 again; healed, a fallen one stands up. */
export async function onActorUpdate(actor, changes, S = globalThis.Sequencer) {
  const hp = changes?.system?.attributes?.hp;
  if (!hp || !("value" in hp) || !actor?.uuid) return false;
  if (lastHp.size > 500) lastHp.clear();
  lastHp.set(actor.uuid, hp.value);
  if (hp.value > 0) { dying.delete(actor.uuid); if (actor.type === "npc" && game.user?.isActiveGM) await riseAfter(actor); return false; }
  if (hp.value !== 0 || dying.has(actor.uuid) || actor.type !== "npc" || actor.hasPlayerOwner) return false;
  const mode = foeMode();
  if (mode === "none" || (mode === "fade" && autoMode() === "off")) return false;
  const now = Date.now();
  const claim = landings.length ? claimFor(actor, now, mode === "fade") : null;
  if (mode === "fall") return fallAfter(actor, claim);
  if (claim ? claim.user !== game.user?.id : !game.user?.isActiveGM) return false;
  if (autoMode() === "off" || game.settings.get(ID, "fx") === "off" || !game.settings.get(ID, "autoDeath") || !data) return false;
  const tokens = (actor.getActiveTokens?.() ?? []).filter((t) => (t.document?.disposition ?? t.disposition) === HOSTILE());
  if (!tokens.length) return false;
  if (dying.size > 500) dying.clear();
  dying.add(actor.uuid);
  const seen = lastDamage.get(actor.uuid);
  const key = deathKey(actor, data, seen && now - seen.at < 15000 ? seen.types : claim?.types ?? []);
  const has = hasKey(S);
  const use = [key, data.death.default].find((k) => k && has(k));
  if (!use) return false;
  if (claim) {
    await untilLanded(claim);
    if (!dying.has(actor.uuid)) return false; // healed (or deleted) meanwhile
  }
  await Promise.all(tokens.map((t) => playSteps([...soundStep(soundOf(use), S), { role: "cast", db: use, at: "caster", scale: 0.7, above: true, wait: null }], t, S)));
  return true;
}
async function fallAfter(actor, claim) {
  if (!game.user?.isActiveGM) return false;
  const docs = foeDocs(actor);
  if (!docs.length) return false;
  if (dying.size > 500) dying.clear();
  dying.add(actor.uuid);
  if (claim) {
    await untilLanded(claim);
    if (!dying.has(actor.uuid)) return false; // healed (or deleted) meanwhile
  }
  await fall(actor, docs);
  return true;
}

/** Every check that a table key is used only where its manifest kind can play: a cast is placed on the caster, so a key that stretches between two points (projectile, wall, cone, melee) cannot be one. kinds: key -> kind. Pure. */
export function keysProblems(table, kinds) {
  const bad = new Set(["projectile", "wall", "cone", "melee"]), out = [];
  const groups = ["spells", "families", "shapes", "schoolShapes", "items"].map((g) => [g, Object.entries(table?.[g] ?? {})]);
  groups.push(["features", (table?.features ?? []).map((x, i) => [i, x.recipe])]);
  for (const [group, list] of groups) for (const [id, r] of list) {
    for (const k of asList(r?.cast)) if (bad.has(kinds?.[k])) out.push(`${group}.${id}.cast: ${k} is a ${kinds[k]} key`);
  }
  return out;
}

/* Overlays being created: name -> { cancel }. An end that arrives meanwhile cancels the start, or ends the overlay the moment it exists. */
const pending = new Map();
const viewedScene = () => globalThis.canvas?.scene?.id;
/** Every scene the effect's actor has a token on, plus the viewed one (Sequencer looks effects up per scene). */
function sceneIdsOf(effect) {
  const ids = new Set();
  try { for (const t of ownerOf(effect)?.getDependentTokens?.() ?? []) if (t?.parent?.id) ids.add(t.parent.id); } catch { /* none */ }
  if (viewedScene()) ids.add(viewedScene());
  return [...ids];
}

/** Start the persisted overlay for an effect on its actor's tokens that have none yet (active GM only). False when nothing started. */
export async function startMark(effect, S = globalThis.Sequencer, { quiet = false } = {}) {
  if (!game.user?.isActiveGM || !effect?.uuid) return false;
  const ce = canon(effect), name = markName(ce.uuid);
  if (pending.has(name)) return false;
  const p = { cancel: false, seq: ++pendingSeq, key: null };
  pending.set(name, p);
  try { return await beginMark(effect, ce, name, p, S, quiet); } catch (e) { warn("mark")(e); return false; } finally { pending.delete(name); }
}
let pendingSeq = 0;
/** The key an effect's overlay draws: the first of its keys that is downloaded. Null for none (or a disabled effect). */
const drawnKey = (effect, table, S, opts) => markFor(effect, table, opts)?.find(hasKey(S)) ?? null;
/**
 * One mark per key per actor: another live effect of the same owner that draws the same key and whose overlay is up, or is being
 * started ahead of this one (seq), carries it for both (a ring's Invisible and the core status). Null when none does.
 */
function carrierOf(ce, key, table, S, seq = Infinity) {
  const em = S?.EffectManager;
  for (const e of effectsOf(ownerOf(ce))) {
    const c = canon(e);
    if (!c?.uuid || c.uuid === ce.uuid) continue;
    const n = markName(c.uuid), other = pending.get(n);
    if (other) { if (other.seq < seq && other.key === key) return c; continue; }
    if (em?.getEffects?.({ name: n })?.length && drawnKey(c, table, S) === key) return c;
  }
  return null;
}
/** The effect that takes over a mark when the one drawing it ends: a live effect of the same owner asking for the same key, with no overlay of its own. */
function heirOf(ce, key, table, S) {
  if (!key || !table) return null;
  const em = S?.EffectManager;
  for (const e of effectsOf(ownerOf(ce))) {
    const c = canon(e);
    if (!c?.uuid || c.uuid === ce.uuid || pending.has(markName(c.uuid)) || em?.getEffects?.({ name: markName(c.uuid) })?.length) continue;
    if (drawnKey(c, table, S) === key && !mirrorPlan(c, table)) return c;
  }
  return null;
}
async function beginMark(effect, ce, name, p, S, quiet = false) {
  const mode = autoMode();
  if (mode === "off") return false;
  const table = await loadAutoData();
  const keys = markFor(effect, table);
  const mir = mirrorPlan(effect, table);
  if (!keys && !mir) return false;
  const Seq = globalThis.Sequence ?? S?.Sequence;
  if (!Seq || !S?.Database?.entryExists) return false;
  const key = mir && !mir.shimmer ? undefined : keys?.find(hasKey(S)); // a Duplicate is its copy alone: three shimmers would stack
  if (!key && !mir) return false;
  p.key = mir ? null : key;
  if (!mir && carrierOf(ce, key, table, S, p.seq)) return false;
  if (aaCustomized(effect) && aaEnv().active) return false;
  if (mode === "fill" && aaHandles({ effect })) return false;
  const em = S.EffectManager;
  const tokens = (ownerOf(ce)?.getActiveTokens?.() ?? []).filter((t) => !em?.getEffects?.({ name, object: t })?.length);
  if (!tokens.length || p.cancel) return false;
  const snd = key && !quiet ? soundOf(key) : null;
  // Both files in the cache first, so the sound and the overlay start together (a persisted overlay cannot be chained like a swing).
  await preloadSteps([...(key ? [{ db: key }] : []), ...(snd && hasKey(S)(snd) ? [{ db: snd }] : [])], S);
  if (p.cancel) return false;
  const seq = new Seq();
  if (snd && hasKey(S)(snd) && game.settings.get(ID, "fx") === "on") {
    const ms = game.settings.get(ID, "fxReady")?.durations?.[snd];
    const sec = seq.sound().file(`${NAMESPACE}.${snd}`).volume(0.8);
    if (ms > 0) sec.duration(ms);
  }
  if (mir) await playCopies(Seq, tokens.filter(copyable), name, table.mirror, mir.phases);
  for (const t of key ? tokens : []) {
    const e = seq.effect().file(`${NAMESPACE}.${key}`).attachTo(t).scaleToObject(1.4).persist().name(name).opacity(key.startsWith("aura.") ? 0.55 : 0.8).fadeIn(400).fadeOut(400);
    if (key.startsWith("aura.")) e.belowTokens();
  }
  await seq.play();
  if (p.cancel) await endNamed(name, effect, S);
  return true;
}
/** Mirror image: the matching effect is the spell's (origin identifier or name). */
export function isMirror(effect, table) {
  const m = table?.mirror;
  if (!m || effect?.disabled || effect?.isSuppressed) return false;
  const id = slug(originIdentifier(effect));
  return asList(m.identifiers).includes(id) || asList(m.identifiers).includes(slug(effect.name)) || (DUPLICATE.test(effect?.name ?? "") && (!id || asList(m.identifiers).includes(id)));
}
/** dnd5e 6 makes Mirror Image as three effects named "Duplicate A", "Duplicate B", "Duplicate C" (one per image left). */
const DUPLICATE = /^duplicate\b/i;
/** What to draw for a mirror effect: a Duplicate is one copy (spread round the token by its letter), the whole spell effect is all of them with a shimmer under. */
export function mirrorPlan(effect, table) {
  const m = table?.mirror;
  if (!m || !isMirror(effect, table)) return null;
  if (!DUPLICATE.test(effect.name ?? "")) return { phases: Array.from({ length: m.copies }, (_, k) => k), shimmer: true };
  const letter = (/^duplicate\s+([a-z])/i.exec(effect.name)?.[1] ?? "a").toUpperCase().charCodeAt(0) - 65;
  return { phases: [((letter % m.copies) + m.copies) % m.copies], shimmer: false };
}
/** The copies of a token orbiting it (Sequencer copySprite, persisted and attached, ended by the effect's name). Built in its own sequence, so a token Sequencer cannot copy leaves only the shimmer. */
/** Sequencer copies a token by its texture, or for a ring token by cloning it and rendering the clone (then destroying it, which other renders can trip on): only a token that is drawn with a plain, valid texture is copied. */
export function copyable(t) {
  const m = t?.mesh;
  return !!m && !m.destroyed && m.texture?.valid !== false && !t.document?.ring?.enabled && !t.destroyed;
}
async function playCopies(Seq, tokens, name, m, phases) {
  if (!tokens.length) return;
  try {
    const seq = new Seq();
    for (const t of tokens) for (const k of phases) {
      const from = Math.round((k * 360) / m.copies);
      seq.effect().copySprite(t).attachTo(t).persist().name(name).opacity(m.opacity).belowTokens()
        .spriteOffset({ x: m.radius, y: 0 }, { gridUnits: true }).loopProperty("spriteContainer", "rotation", { from, to: from + 360, duration: m.duration, ease: "linear" });
    }
    await seq.play();
  } catch (e) { warn("copies")(e); }
}
/** Queries being ended now (and for a moment after): ending an effect twice, while it fades out, trips Sequencer's renderer. */
const ending = new Set();
/** Forget what is being ended (tests). */
export const resetEnding = () => ending.clear();
async function endOnce(em, q) {
  const key = JSON.stringify(q);
  if (ending.has(key)) return;
  ending.add(key);
  const t = setTimeout(() => ending.delete(key), 1500);
  t.unref?.();
  await em.endEffects(q);
}
/** End the overlays of a name on every scene the effect's tokens are on. True when something was there to end. */
async function endNamed(name, effect, S) {
  const em = S?.EffectManager;
  if (!em?.getEffects) return false;
  let did = false;
  const scenes = sceneIdsOf(effect);
  for (const sceneId of scenes.length ? scenes : [undefined]) {
    const q = sceneId ? { name, sceneId } : { name };
    if (!em.getEffects(q).length) continue;
    await endOnce(em, q);
    did = true;
  }
  return did;
}
/** End an effect's overlays (every client sees it: Sequencer broadcasts), or cancel one still being created. False when there was none. */
export async function endMark(uuid, S = globalThis.Sequencer, effect) {
  if (!uuid) return false;
  const p = pending.get(markName(uuid));
  if (p) p.cancel = true;
  try {
    const did = await endNamed(markName(uuid), effect, S);
    if (did) {
      // Another effect still asks for this mark: it carries it on, quietly (no off-cue, no on-cue).
      const heir = effect && data ? heirOf(effect, drawnKey(effect, data, S, { any: true }), data, S) : null;
      if (heir) await startMark(heir, S, { quiet: true }); else offCue(effect, S);
    }
    return did || !!p;
  } catch (e) { warn("end")(e); return false; }
}
/** deleteItem: the marks of the effects the item carried (an enchanted weapon, a Rage feat) end with it; Foundry fires no deleteActiveEffect for them. Returns how many ended. */
export async function onDeleteItem(item, S = globalThis.Sequencer) {
  if (!game.user?.isActiveGM) return 0;
  let n = 0;
  for (const e of item?.effects ?? []) if (await endMark(canon(e)?.uuid, S, canon(e))) n++;
  return n;
}
/** The overlay's off-cue (sound.mark-off-<colour>), played once when it ends. Never loops; skipped when not published. */
function offCue(effect, S) {
  try {
    if (!effect || !data || game.settings.get(ID, "fx") !== "on") return;
    const has = hasKey(S), Seq = globalThis.Sequence ?? S?.Sequence;
    const key = markFor(effect, data, { any: true })?.find(has);
    const cue = key && `sound.mark-off-${key.split(".")[1]}`;
    if (!cue || !Seq || !has(cue)) return;
    const ms = game.settings.get(ID, "fxReady")?.durations?.[cue];
    const sec = new Seq().sound().file(`${NAMESPACE}.${cue}`).volume(0.8);
    if (ms > 0) sec.duration(ms);
    sec.play();
  } catch (e) { warn("cue")(e); }
}
export const onCreateEffect = (effect, S) => (game.user?.isActiveGM ? startMark(effect, S) : Promise.resolve(false));
export const onDeleteEffect = async (effect, S) => (game.user?.isActiveGM && effect?.uuid ? endMark(canon(effect).uuid, S, canon(effect)) : false);
/** An effect switched off ends its overlay, switched on starts it. Any other update is ignored at once. */
export async function onUpdateEffect(effect, changes, S) {
  if (!changes || !("disabled" in changes) || !game.user?.isActiveGM) return false;
  return changes.disabled ? endMark(canon(effect)?.uuid, S, canon(effect)) : startMark(effect, S);
}
/** The names of the auto overlays Sequencer holds on the viewed scene. */
function autoNames(em) {
  let list;
  try { list = em.effects ?? em.getEffects?.({}) ?? []; } catch { return null; }
  return new Set([...list].map((e) => e?.data?.name).filter((n) => typeof n === "string" && n.startsWith(AUTO)));
}
/** A token about to be deleted: the overlays of its own (unlinked) actor's effects end first, so nothing is left attached to a destroyed mesh. */
export async function onDeleteToken(doc, S = globalThis.Sequencer) {
  const em = S?.EffectManager, uuid = doc?.actor?.uuid;
  if (!game.user?.isActiveGM || !em || !uuid) return 0;
  let n = 0;
  for (const name of autoNames(em) ?? []) {
    if (!name.slice(AUTO.length + 2).startsWith(`${uuid}.`)) continue;
    try { await endOnce(em, doc.parent?.id ? { name, sceneId: doc.parent.id } : { name }); n++; } catch (e) { warn("end")(e); }
  }
  return n;
}
/** The setting went to Off: the active GM ends every auto overlay. Returns how many. */
export async function endAllMarks(S = globalThis.Sequencer) {
  const em = S?.EffectManager;
  if (!game.user?.isActiveGM || !em) return 0;
  let n = 0;
  for (const name of autoNames(em) ?? []) { try { await endOnce(em, { name }); n++; } catch (e) { warn("end")(e); } }
  return n;
}

/**
 * After a reload, or on a scene: the active GM ends the overlays (Sequencer restored them) whose effect is gone, switched off or no
 * longer matched, and (opts.start) starts the ones that are missing for effects on the scene's tokens. Starting must wait until
 * Sequencer has restored its own persisted effects (sequencerEffectManagerReady), or each reload stacks another copy.
 * Returns { ended, started }.
 */
export async function sweepMarks(S = globalThis.Sequencer, { start = true } = {}) {
  const out = { ended: 0, started: 0 };
  const em = S?.EffectManager;
  if (!game.user?.isActiveGM || !em) return out;
  const present = autoNames(em);
  if (!present) return out;
  const mode = autoMode();
  const table = mode === "off" ? null : await loadAutoData();
  const kept = new Set();
  for (const name of present) {
    let eff;
    try { eff = globalThis.fromUuidSync?.(name.slice(AUTO.length + 2)); } catch { /* unresolved: treated as gone */ }
    if (eff && table && markFor(eff, table)) {
      const c = canon(eff), key = mirrorPlan(c, table) ? null : drawnKey(c, table, S);
      const group = key && `${ownerOf(c)?.uuid}|${key}`;
      if (!group || !kept.has(group)) { if (group) kept.add(group); continue; } // the first of a key on an actor stays; later copies go
    }
    try { await endOnce(em, { name }); out.ended++; } catch (e) { warn("sweep")(e); }
  }
  if (start && table) {
    const seen = new Set();
    for (const t of globalThis.canvas?.tokens?.placeables ?? []) for (const effect of effectsOf(t?.actor)) {
      const ce = canon(effect);
      if (!ce?.uuid || seen.has(ce.uuid)) continue;
      seen.add(ce.uuid);
      if (present.has(markName(ce.uuid))) continue;
      if (await startMark(effect, S)) out.started++;
    }
  }
  return out;
}

/** An actor's own effects, then the effects on its items that reach it (transferred, or applied enchantments: markFor sorts them). */
function* effectsOf(actor) {
  yield* actor?.effects ?? [];
  for (const item of actor?.items ?? []) for (const e of item?.effects ?? []) if (e?.transfer || e?.type === "enchantment") yield e;
}

/** Automated Animations' workflow start: in "ours first" mode, stop its animation for an item or effect we have something to play for (never one with its own custom AA animation). */
export function onAAStart(cd, S = globalThis.Sequencer) {
  if (!cd || !data || autoMode() !== "ours") return;
  const has = hasKey(S);
  if (aaCustomized(cd.item, cd.activity)) return;
  if (cd.activeEffect) {
    if (cd.item?.statuses && markFor(cd.item, data)?.some(has)) cd.stopWorkflow = true;
    return;
  }
  const item = cd.item;
  if (!item || item.flags?.[ID]?.fx) return;
  const r = resolveRecipe(item, cd.activity, data);
  // A general (fallback) recipe never stops Automated Animations.
  if (r && r.source !== "fallback" && STEPS.some((s) => asList(r.flag[s]).some(has))) cd.stopWorkflow = true;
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
  Hooks.on("dnd5e.rollDamageV2", (rolls, info) => {
    const activity = info?.subject;
    if (!activity?.item || autoMode() === "off") return;
    playAuto(activity, "damage", { rolls }).catch(warn("damage"));
  });
  Hooks.on("createActiveEffect", (effect) => { if (game.user?.isActiveGM) onCreateEffect(effect).catch(warn("mark")); });
  Hooks.on("deleteActiveEffect", (effect) => { onDeleteEffect(effect); });
  Hooks.on("deleteItem", (item) => { onDeleteItem(item).catch(warn("end")); });
  Hooks.on("updateActiveEffect", (effect, changes) => { onUpdateEffect(effect, changes).catch(warn("mark")); });
  // A token placed with a status already on its actor (its canvas object exists a moment later).
  Hooks.on("createToken", (doc) => {
    if (!game.user?.isActiveGM || autoMode() === "off") return;
    const effects = [...(doc?.actor?.effects ?? [])];
    if (effects.length) setTimeout(() => { for (const e of effects) startMark(e).catch(warn("mark")); }, 300);
  });
  Hooks.on("updateToken", (doc, changes, _o, userId) => {
    onTokenMoved(doc, changes, userId).catch(warn("arrive"));
    const fl = changes?.flags?.[ID];
    if (fl && ("fallen" in fl || "-=fallen" in fl)) setTimeout(() => fallenVideo(doc.object), 50);
  });
  Hooks.on("drawToken", (token) => { if (token?.document?.flags?.[ID]?.fallen) fallenVideo(token); });
  Hooks.on("preDeleteToken", (doc) => { onDeleteToken(doc).catch(warn("end")); });
  Hooks.on("updateActor", (actor, changes) => { onActorUpdate(actor, changes).catch(warn("death")); });
  Hooks.once("setup", () => { game.socket?.on?.(CHANNEL, (msg, senderId) => { onDeathSocket(msg, senderId); }); });
  Hooks.on("dnd5e.preCalculateDamage", (actor, damages) => { onPreCalculateDamage(actor, damages); });
  Hooks.on("dnd5e.preApplyDamage", (actor) => { onPreApplyDamage(actor); });
  Hooks.on("deleteActor", (actor) => { forgetActor(actor?.uuid); });
  Hooks.on("AutomatedAnimations-WorkflowStart", (cd) => { onAAStart(cd); });
  // The setting (fx.mjs onChange): Off ends every overlay, anything else starts the missing ones.
  Hooks.on("ddt-vault.autoFxChanged", (value) => { if (game.user?.isActiveGM) (value === "off" ? endAllMarks() : sweepMarks()).catch(warn("sweep")); });
  // Ending stale overlays is safe at any time; starting waits for Sequencer to restore its own (sequencerEffectManagerReady).
  Hooks.on("canvasReady", () => { sweepMarks(undefined, { start: false }).catch(warn("sweep")); });
  Hooks.on("sequencerEffectManagerReady", () => { sweepMarks().catch(warn("sweep")); });
  Hooks.on("ready", () => { loadAutoData().then(() => (globalThis.Sequencer?.EffectManager ? sweepMarks(undefined, { start: false }) : null)).catch(warn("sweep")); });
}

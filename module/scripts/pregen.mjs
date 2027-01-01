/**
 * Pregenerated player characters. A bundle actor with a "pc" part is not a stat block: it names a species, class,
 * background, gear and spells BY NAME, and the character is assembled here from the GM's own dnd5e SRD 5.2
 * compendiums (classes24, origins24, equipment24, spells24). Nothing of the rules text ships with the pack.
 *
 *   { key, pregen: true, folder?, pc: { species, class, subclass?, background, level, abilities, asi, saves, armor, weapons,
 *     skills: { ath: 1, ste: 2 }, casting?, equipment: ["Shield", { name: "Arrows", qty: 20 }], spells?: ["Light", { name, prepared: false }] },
 *     overrides: { name, img, token: { src, scale, lock }, biography } }
 *
 * The functions here are pure over a ctx: { doc(kind, name) -> compendium document, uuid(uuid) -> document|null,
 * path("@file:..."), randomID() }. premium-import.mjs supplies the real one.
 */
const BAD_KEY = /^[a-z0-9-]+$/;
const isObj = (v) => !!v && typeof v === "object" && !Array.isArray(v);
const ABILITIES = ["str", "dex", "con", "int", "wis", "cha"];
export const STANDARD_ARRAY = [15, 14, 13, 12, 10, 8];
/** The compendium each kind of name is looked up in. */
export const PC_PACKS = { class: "dnd5e.classes24", subclass: "dnd5e.classes24", species: "dnd5e.origins24", background: "dnd5e.origins24",
  equipment: "dnd5e.equipment24", spell: "dnd5e.spells24", lineage: "dnd5e.origins24" };
/** The item type a kind must have (equipment is any kind of gear). */
export const PC_TYPES = { class: "class", subclass: "subclass", species: "race", background: "background", equipment: null, spell: "spell", lineage: "feat" };

/** The species and, on dnd5e 6, its lineage: 5.x has the race "Elf, High", 6.x the race "Elf" plus the lineage feat "High Elf". */
async function speciesDocs(ctx, name) {
  try { return { species: await ctx.doc("species", name), lineage: null }; } catch (e) {
    const m = /^(.+?), (.+)$/.exec(name ?? "");
    if (!m) throw e;
    try { return { species: await ctx.doc("species", m[1]), lineage: await ctx.doc("lineage", `${m[2]} ${m[1]}`) }; } catch { throw e; }
  }
}

const nonEmpty = (v) => typeof v === "string" && v.trim().length > 0;
const entryName = (e) => (typeof e === "string" ? e : e?.name);
const entryOk = (e) => nonEmpty(e) || (isObj(e) && nonEmpty(e.name) && (e.qty == null || (Number.isInteger(e.qty) && e.qty > 0)));
const fold = (s) => String(s ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** A character's recipe: names, a level, and ability scores that are the standard array plus a +2/+1 (or +1/+1/+1) background bonus (pc.asi; pc.abilities are the scores after it) and, from level 4, an optional pc.improve ({ str: 2 } or { str: 1, dex: 1 }) added on import. */
export function validPc(pc) {
  if (!isObj(pc) || ![pc.species, pc.class, pc.background].every(nonEmpty)) return false;
  if (!Number.isInteger(pc.level) || pc.level < 1 || pc.level > 20) return false;
  if (pc.subclass != null && !(nonEmpty(pc.subclass) && pc.level >= 3)) return false;
  const a = pc.abilities, asi = pc.asi ?? {};
  if (!isObj(a) || !ABILITIES.every((k) => Number.isInteger(a[k])) || !isObj(asi)) return false;
  const bonus = Object.entries(asi);
  if (!bonus.every(([k, v]) => ABILITIES.includes(k) && (v === 1 || v === 2))) return false;
  const shape = bonus.map(([, v]) => v).sort().join("");
  if (!["12", "111"].includes(shape)) return false;
  const base = ABILITIES.map((k) => a[k] - (asi[k] ?? 0)).sort((x, y) => y - x);
  if (base.join() !== STANDARD_ARRAY.join()) return false;
  // "improve": the Ability Score Improvement of level 4 and up, added on import to the scores above: +2 to one score or +1 to two, none past 20.
  if (pc.improve != null) {
    const imp = pc.improve, e = isObj(imp) ? Object.entries(imp) : [];
    if (!isObj(imp) || pc.level < 4 || !e.length || !e.every(([k, v]) => ABILITIES.includes(k) && (v === 1 || v === 2))) return false;
    if (e.reduce((n, [, v]) => n + v, 0) !== 2 || e.some(([k, v]) => a[k] + v > 20)) return false;
  }
  if (pc.saves != null && !(Array.isArray(pc.saves) && pc.saves.every((k) => ABILITIES.includes(k)))) return false;
  for (const k of ["armor", "weapons"]) if (pc[k] != null && !(Array.isArray(pc[k]) && pc[k].every(nonEmpty))) return false;
  if (pc.skills != null && !(isObj(pc.skills) && Object.entries(pc.skills).every(([k, v]) => /^[a-z]{3}$/.test(k) && (v === 1 || v === 2)))) return false;
  if (pc.casting != null && !ABILITIES.includes(pc.casting)) return false;
  for (const k of ["equipment", "spells"]) if (pc[k] != null && !(Array.isArray(pc[k]) && pc[k].every(entryOk))) return false;
  return true;
}

/** A bundle actor entry that is a character. */
export const validPcActor = (a) => isObj(a) && typeof a.key === "string" && BAD_KEY.test(a.key) && validPc(a.pc)
  && isObj(a.overrides) && nonEmpty(a.overrides.name) && (a.folder == null || BAD_KEY.test(a.folder));

/** Every compendium name a character needs: [{ kind, name }], in the order they are looked up. */
export function pcNames(pc) {
  return [{ kind: "species", name: pc.species }, { kind: "class", name: pc.class }, ...(pc.subclass ? [{ kind: "subclass", name: pc.subclass }] : []),
    { kind: "background", name: pc.background }, ...(pc.equipment ?? []).map((e) => ({ kind: "equipment", name: entryName(e) })),
    ...(pc.spells ?? []).map((e) => ({ kind: "spell", name: entryName(e) }))];
}

/** The index entry with this name: the right type, else our 2024 SRD ids ("phb...") when the name repeats, else null (never a guess). */
export function pickByName(index, name, type = null) {
  const hits = [...index].filter((e) => fold(e.name) === fold(name) && (!type || e.type === type));
  if (hits.length <= 1) return hits[0] ?? null;
  const own = hits.filter((e) => String(e._id).startsWith("phb"));
  return own.length === 1 ? own[0] : null;
}

const advancements = (o) => Object.entries(o.system?.advancement ?? {}).map(([id, a]) => ({ ...a, _id: a._id ?? id }));
const plain = (v) => JSON.parse(JSON.stringify(v));
const EQUIPPED_ARMOR = new Set(["light", "medium", "heavy", "shield"]);

/** The character's actor data (no _id), items included. Throws when a name is missing from the GM's compendiums. */
export async function buildPc(recipe, ctx) {
  const { pc, overrides: o } = recipe, level = pc.level;
  const data = async (doc, extra = {}) => {
    const x = plain(doc.toObject());
    delete x._id;
    if (doc.uuid) x._stats = { ...(x._stats ?? {}), compendiumSource: doc.uuid };
    return { ...x, ...extra, flags: { ...(x.flags ?? {}), ...(extra.flags ?? {}) } };
  };
  // The non-optional items an item's ItemGrant advancements give up to the level (no advancement dialogs here).
  const grants = async (parentDoc, parentId) => {
    const list = [];
    for (const a of advancements(parentDoc.toObject())) {
      if (a.type !== "ItemGrant" || (a.level ?? 0) > level) continue;
      for (const g of a.configuration?.items ?? []) {
        if (g.optional) continue;
        const d = await ctx.uuid(g.uuid);
        if (d) list.push({ ...(await data(d, { flags: { dnd5e: { advancementOrigin: `${parentId}.${a._id}` } } })), _id: ctx.randomID() });
      }
    }
    return list;
  };

  const { species, lineage } = await speciesDocs(ctx, pc.species);
  const clsDoc = await ctx.doc("class", pc.class), bgDoc = await ctx.doc("background", pc.background);
  const items = [];
  const cls = { ...(await data(clsDoc)), _id: ctx.randomID() };
  cls.system = { ...cls.system, levels: level };
  // Hit points: the most at level 1, the average after. Written onto the class's own advancement list.
  const hpValue = Object.fromEntries(Array.from({ length: level }, (_, k) => [String(k + 1), k ? "avg" : "max"]));
  for (const a of Object.values(cls.system.advancement ?? {})) if (a.type === "HitPoints") a.value = hpValue;
  items.push(cls, ...await grants(clsDoc, cls._id));
  if (pc.subclass) {
    const subDoc = await ctx.doc("subclass", pc.subclass), sub = { ...(await data(subDoc)), _id: ctx.randomID() };
    items.push(sub, ...await grants(subDoc, sub._id));
  }
  const sp = { ...(await data(species)), _id: ctx.randomID() };
  items.push(sp, ...await grants(species, sp._id));
  if (lineage) { const ln = { ...(await data(lineage)), _id: ctx.randomID() }; items.push(ln, ...await grants(lineage, ln._id)); }
  const bg = { ...(await data(bgDoc)), _id: ctx.randomID() };
  items.push(bg, ...await grants(bgDoc, bg._id));

  for (const e of pc.equipment ?? []) {
    const doc = await ctx.doc("equipment", entryName(e)), it = { ...(await data(doc)), _id: ctx.randomID() }, system = it.system = { ...(it.system ?? {}) };
    const worn = it.type === "weapon" || (it.type === "equipment" && EQUIPPED_ARMOR.has(system.type?.value));
    if (worn || e.equipped != null) system.equipped = e.equipped ?? true;
    if (e.equipped === false) system.equipped = false;
    if (e.qty) system.quantity = e.qty;
    items.push(it);
  }
  for (const e of pc.spells ?? []) {
    const doc = await ctx.doc("spell", entryName(e)), it = { ...(await data(doc)), _id: ctx.randomID() };
    it.system = { ...(it.system ?? {}), prepared: e.prepared === false ? 0 : 1, method: "spell", sourceItem: `class:${clsDoc.toObject().system?.identifier ?? ""}` };
    items.push(it);
  }

  const senses = species.toObject().system?.senses ?? {}, dv = senses.ranges?.darkvision ?? senses.darkvision ?? 0; // 6.x keeps ranges under senses.ranges
  const t = o.token ?? {}, path = (v) => (typeof v === "string" && v.startsWith("@file:") ? ctx.path(v.slice(6)) ?? "" : v);
  const saves = pc.saves ?? [];
  return { name: o.name, type: "character", img: o.img ? path(o.img) : "icons/svg/mystery-man.svg",
    system: { abilities: Object.fromEntries(ABILITIES.map((k) => [k, { value: pc.abilities[k] + (pc.improve?.[k] ?? 0), proficient: saves.includes(k) ? 1 : 0 }])),
      attributes: { ac: { calc: "default" }, spellcasting: pc.casting ?? "" },
      skills: Object.fromEntries(Object.entries(pc.skills ?? {}).map(([k, v]) => [k, { value: v }])),
      traits: { armorProf: { value: pc.armor ?? [] }, weaponProf: { value: pc.weapons ?? [] } },
      details: { level, ...(o.biography ? { biography: { value: o.biography } } : {}) } },
    prototypeToken: { name: o.tokenName ?? o.name, actorLink: true, disposition: 1, displayName: 20, displayBars: 20, bar1: { attribute: "attributes.hp" },
      texture: { scaleX: t.scale ?? 1, scaleY: t.scale ?? 1, ...(t.src ? { src: path(t.src) } : {}) }, ring: { enabled: false },
      ...(t.lock != null ? { lockRotation: !!t.lock } : {}), sight: { enabled: true, range: dv, visionMode: dv ? "darkvision" : "basic" } },
    items };
}

/** After the items exist: full hit points and spell slots, and every limited-use feature ready. */
export async function finishPc(actor) {
  const up = { "system.attributes.hp.value": actor.system?.attributes?.hp?.max ?? 0 };
  for (const [k, sl] of Object.entries(actor.system?.spells ?? {})) if (sl?.max) up[`system.spells.${k}.value`] = sl.max;
  await actor.update(up);
  for (const it of actor.items ?? []) if (it.system?.uses?.max && it.system.uses.spent) await it.update({ "system.uses.spent": 0 });
}

/**
 * Decks > Random encounter: pick an environment, a target difficulty and where creatures may come from (the world's actors, the SRD,
 * the GM's own compendiums) and get a group with counts, XP, a one-line hook, catalog tokens and a live difficulty badge:
 * Comfortable (green), Challenging (yellow), Hard (red) or Deadly (dark red), always with the words and the numbers.
 *
 * The XP budget is the 2024 rules' (SRD 5.2), for the party's size and level, prefilled from the world's player characters and
 * stretched or shrunk by a rule of thumb for party strength (hit points, armour class, magic items worn). That adjustment is our own.
 * Creatures whose CR is far above the party's level are flagged. Creature names are the SRD 5.2 ones or the GM's own.
 * Everything above the "Foundry side" line is pure.
 */
import { ID, L, esc, fold } from "./catalog.mjs";
import { BUDGET, SETTINGS } from "./decks-data.mjs";
import { composeSources, poolFor } from "./decks-sources.mjs";
import { XP_BY_CR } from "./decks-data.mjs";
import { LADDER, nearestCr, rng } from "./forge.mjs";
import { infoButtonHtml, syncBarHtml, includeMineHtml } from "./compendium-index.mjs";
import { drawEncounter, resolveMember, clusterLayout, placePoints, snap } from "./decks.mjs";
import { crText } from "./decks-mine.mjs";

/**
 * How experienced the table is shifts every XP line, because an experienced group focuses fire, uses its tools and handles a
 * higher CR: New tightens the 2024 budget, Seasoned and Veteran loosen it. Our own rule of thumb, kept here.
 * GM data point: a level 4 party of 5 veterans beat two CR 8s (7,800 XP). At Veteran x3 that party's lines are 5,625 Moderate,
 * 7,500 Hard and 9,375 Deadly, so the fight reads Hard. Seasoned x1.5 and New x0.8 step down from it (New is forgiving).
 * FAR_ABOVE_BY sits beside it: how many levels above the party a creature's CR may be before it is flagged. Veterans handle
 * more, so their flag starts only above level + 5; New and Seasoned keep level + 2.
 */
export const EXPERIENCE = { new: 0.8, seasoned: 1.5, veteran: 3 };
export const FAR_ABOVE_BY = { new: 2, seasoned: 2, veteran: 5 };
export const DEFAULT_EXPERIENCE = "seasoned";
/**
 * The action-economy check, per hero: the fewest enemies that will not simply be swarmed and locked down on one target, and the most
 * before the table drags. Fewest: half the party (New), three quarters (Seasoned), one each (Veteran). Most: one per hero plus minions
 * (0, 2 or 4 extra). A group holds at most 12.
 */
export const COUNT_RULE = { new: { min: 0.5, extra: 0 }, seasoned: { min: 0.75, extra: 2 }, veteran: { min: 1, extra: 4 } };
export const STRUCTURES = ["group", "solo"];
export const TARGETS = ["comfortable", "challenging", "hard", "deadly"];
export const BADGES = { comfortable: { icon: "fa-circle-check", rank: 0 }, challenging: { icon: "fa-triangle-exclamation", rank: 1 }, hard: { icon: "fa-circle-exclamation", rank: 2 }, deadly: { icon: "fa-skull", rank: 3 } };
export const STRENGTH = [0.75, 1.35];
export const TRIES = 24, FAR_ABOVE = 2, MAX_CARDS = 20;
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));
const round2 = (n) => Math.round(n * 100) / 100;

/* ---------------------------------------------------------------- the party */

/** What a character sheet says: level, hit points, armour class, and how many non-common magic items are worn or attuned. */
export function readPc(a) {
  const sys = a.system ?? {};
  const magic = [...(a.items ?? [])].filter((i) => i.system?.rarity && i.system.rarity !== "common" && (i.system.equipped || i.system.attuned)).length;
  return { id: a.id, name: a.name, level: Number(sys.details?.level) || 1, hp: Number(sys.attributes?.hp?.max) || 0, ac: Number(sys.attributes?.ac?.value) || 10, magic };
}
/** The player characters of the world: { size, level (the average, rounded), pcs }. An empty world gives a party of 4 at level 3. */
export function partyFrom(actors) {
  const pcs = [...actors].filter((a) => a.type === "character" && (a.hasPlayerOwner ?? true)).map(readPc);
  if (!pcs.length) return { size: 4, level: 3, pcs: [] };
  return { size: clamp(pcs.length, 1, 8), level: clamp(pcs.reduce((n, p) => n + p.level, 0) / pcs.length, 1, 20), pcs };
}
export const expectedHp = (level) => 3 + 7 * level;
export const expectedAc = (level) => 14 + Math.floor(level / 5);
export const expectedMagic = (level) => Math.floor(level / 3);

/**
 * How strong the party is against what its level expects, as a factor to stretch every budget by (1 is a typical party).
 * Our own rule of thumb: hit points count most, then armour class (5% a point), then magic items (4% each above the usual).
 * No characters: 1. Clamped to STRENGTH.
 */
export function strengthOf(pcs, level) {
  if (!pcs?.length) return { factor: 1, hp: 1, ac: 1, magic: 1, avg: null };
  const avg = { hp: pcs.reduce((n, p) => n + p.hp, 0) / pcs.length, ac: pcs.reduce((n, p) => n + p.ac, 0) / pcs.length, magic: pcs.reduce((n, p) => n + p.magic, 0) / pcs.length };
  const hp = avg.hp ? (avg.hp / expectedHp(level)) ** 0.7 : 1, ac = 1 + 0.05 * (avg.ac - expectedAc(level)), magic = 1 + 0.04 * (avg.magic - expectedMagic(level));
  return { factor: round2(Math.max(STRENGTH[0], Math.min(STRENGTH[1], hp * ac * magic))), hp: round2(hp), ac: round2(ac), magic: round2(magic), avg };
}

/* ---------------------------------------------------------------- difficulty */

/** The XP lines for a party: low, moderate, high (2024 rules x size x strength) and where Deadly begins (a quarter over high). */
export function thresholds(level, size, factor = 1) {
  const row = BUDGET[clamp(level, 1, 20)], n = clamp(size, 1, 8), f = Number.isFinite(factor) ? factor : 1;
  const at = (i) => Math.round(row[i] * n * f);
  const high = at(2);
  return { low: at(0), moderate: at(1), high, deadly: Math.round(high * 1.25) };
}
/** The badge for an XP total: Comfortable below moderate, Challenging to high, Hard to deadly, then Deadly. */
export function badgeOf(xp, t) {
  const id = xp >= t.deadly ? "deadly" : xp >= t.high ? "hard" : xp >= t.moderate ? "challenging" : "comfortable";
  return { id, ...BADGES[id], ratio: t.high ? round2(xp / t.high) : 0 };
}
/** The budget to aim at for a target: the middle of its band, so the group lands inside it. */
export function aimBudget(target, t) {
  return Math.round({ comfortable: t.low, challenging: (t.moderate + t.high) / 2, hard: t.high * 1.125, deadly: t.high * 1.4 }[target] ?? t.moderate);
}
export const xpOfMembers = (members) => members.reduce((n, m) => n + m.xp * m.count, 0);
/** Members whose CR is more than FAR_ABOVE_BY[experience] above the party's level (two, or five for veterans). */
export const farAbove = (members, level, experience = DEFAULT_EXPERIENCE) => members.filter((m) => m.cr != null && m.cr > level + (FAR_ABOVE_BY[experience] ?? FAR_ABOVE));
const uuidOf = (m) => (m.src?.kind === "pack" ? `Compendium.${m.src.pack}.Actor.${m.src.id}` : m.src?.kind === "world" ? `Actor.${m.src.id}` : null);

/* ---------------------------------------------------------------- sources */

/** The raw creature sources the Decks read, built from the shared index rows (and the world's NPC actors): { world, packs }. */
export function rawFromIndex(rows, world = []) {
  const packs = new Map();
  for (const r of rows.filter((x) => x.kind === "Actor")) {
    if (!packs.has(r.packId)) packs.set(r.packId, { id: r.packId, title: r.pack, ddb: false, srd: r.src === "srd", entries: [] });
    packs.get(r.packId).entries.push({ name: r.name, type: r.ctype, subtype: r.subtype ?? "", cr: r.cr, habitats: r.habitats ?? [], img: r.img, origin: { kind: "pack", pack: r.packId, id: r.id, ddb: false }, art: "pack", legendary: !!r.legendary });
  }
  return { world, packs: [...packs.values()] };
}
/** The creatures the generator may use: the world's actors, the SRD pack and/or the GM's own compendiums, as the gen state ticks them. */
export function sourcesFor(raw, gen, list = []) {
  const off = [];
  if (!gen.world) off.push("world");
  for (const p of raw.packs) if (p.srd ? !gen.srd : !gen.mine) off.push(p.id);
  return composeSources(raw, list.filter((c) => !c.premium), off, {});
}

/* ---------------------------------------------------------------- drawing */

/** A whole encounter for a target, trying a few seeds for one whose badge matches it. Returns the card, or null when nothing fits. */
export function generate({ env, def = null, level, size, target = "challenging", factor = 1, sources = null, have = null, seed = 1, onlyTokens = false, structure = "group", experience = DEFAULT_EXPERIENCE }) {
  const t = thresholds(level, size, factor), aim = aimBudget(target, t), rec = recommendedCount(size, experience);
  if (structure === "solo") {
    for (let i = 0; i < 6; i++) { const solo = soloBoss({ env, def, aim: Math.round(aim * (1 - i * 0.08)), sources, seed: (Number(seed) + i * 7919) >>> 0 }); if (solo) return { ...solo, seed: Number(seed) >>> 0, aim }; }
  }
  let best = null;
  for (let i = 0; i < TRIES; i++) {
    const s = (Number(seed) + i * 7919) >>> 0;
    const card = drawEncounter({ setting: env, level, size, difficulty: "medium", seed: s, have, sources, onlyTokens, def, budget: aim });
    if (!card) continue;
    // A spread that meets the recommended count beats one big creature: the badge comes first, then how far short of the count it falls.
    const miss = Math.abs(badgeOf(card.xp, t).rank - BADGES[target].rank), short = Math.max(0, rec.min - countOf(card));
    if (!best || miss < best.miss || (miss === best.miss && short < best.short)) best = { card: { ...card, seed: s, aim }, miss, short };
    if (!miss && !short) break;
  }
  return best?.card ?? null;
}

/** Swap one creature for another of about the same CR (within one rung of the ladder) from the same sources; the count stays. Returns the new name or null. */
export function swapMember(card, index, sources, seed) {
  const m = card.members[index];
  if (!m || !sources?.creatures?.length) return null;
  const rung = (v) => LADDER.indexOf(nearestCr(v)), have = new Set(card.members.map((x) => fold(x.name)));
  const cands = sources.creatures.filter((c) => !have.has(fold(c.name)) && c.xp > 0 && Math.abs(rung(c.cr) - rung(m.cr)) <= 1);
  if (!cands.length) return null;
  const c = cands[Math.floor(rng((Number(seed) >>> 0) + index)() * cands.length)];
  card.members[index] = { name: c.name, cr: c.cr, xp: c.xp, count: m.count, src: c.origin, slug: c.ours?.slug ?? null, chosen: !!c.chosen, wears: !!c.wears };
  card.members.sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name));
  card.xp = xpOfMembers(card.members);
  return c.name;
}
/** Change one creature's count by a step (1 to 12 in all, at most 8 of one). Returns false when refused. */
export function stepCount(card, index, delta) {
  const m = card.members[index];
  if (!m) return false;
  const total = card.members.reduce((n, x) => n + x.count, 0), next = m.count + delta;
  if (next < 1 || next > 8 || (delta > 0 && total >= 12)) return false;
  m.count = next;
  card.xp = xpOfMembers(card.members);
  return true;
}

/** The recommended number of enemies for a party: { min, max }. */
export function recommendedCount(size, experience = DEFAULT_EXPERIENCE) {
  const n = clamp(size, 1, 8), rule = COUNT_RULE[experience] ?? COUNT_RULE[DEFAULT_EXPERIENCE];
  const min = Math.max(1, Math.ceil(n * rule.min)), max = Math.min(12, Math.max(min, n + rule.extra));
  return { min, max };
}
export const countOf = (card) => card.members.reduce((n, m) => n + m.count, 0);
/** A solo boss: one creature, at or above the party's level. */
export const isSoloBoss = (card, level) => !!card && countOf(card) === 1 && card.members[0].cr >= level;
/** The request that opens the boss loot preview for a party's level. */
export const bossLootRequest = (lv) => ({ container: "boss", level: lv.level, made: true, rolls: {} });

/** One creature for a solo boss: from the environment's themes, near the budget, legendary-action creatures first. Returns a card or null. */
export function soloBoss({ env, def = null, aim, sources, seed }) {
  const S = def ?? SETTINGS[env];
  if (!S || !sources?.creatures?.length) return null;
  const pool = S.themes.flatMap((t) => poolFor(t, sources).map((r) => ({ t, r }))).map(({ t, r }) => ({ t, name: r[0], cr: r[1], w: r[2], xp: XP_BY_CR[r[1]] ?? 0, extra: r[3] }));
  const fits = pool.filter((p) => p.xp > 0 && p.xp <= aim && p.xp >= aim * 0.5);
  if (!fits.length) return null;
  const weight = (p) => p.w * (p.extra?.legendary ? 6 : 1) * (p.xp / aim);
  const total = fits.reduce((n, p) => n + weight(p), 0), r = rng(Number(seed) >>> 0);
  let at = r() * total, pick = fits.at(-1);
  for (const p of fits) { at -= weight(p); if (at < 0) { pick = p; break; } }
  const tips = S.tips;
  return { setting: env, theme: pick.t.id, hook: pick.t.hook, tip: tips[Math.floor(r() * tips.length)], budget: aim, xp: pick.xp, fill: pick.xp / aim, members: [{ name: pick.name, cr: pick.cr, xp: pick.xp, count: 1, ...pick.extra }], source: "sources", solo: true, legendaryFound: fits.some((p) => p.extra?.legendary) };
}

/** The live numbers for a card: thresholds, badge, flags. level/size: the overrides or the party. */
export function live(gen, party) {
  const level = clamp(gen.level ?? party?.level ?? 3, 1, 20), size = clamp(gen.size ?? party?.size ?? 4, 1, 8);
  const exp = EXPERIENCE[gen.experience] ? gen.experience : DEFAULT_EXPERIENCE;
  const st = strengthOf(party?.pcs, level), factor = round2((gen.adjust ? st.factor : 1) * EXPERIENCE[exp]), t = thresholds(level, size, factor);
  const card = gen.card, xp = card ? xpOfMembers(card.members) : 0, rec = recommendedCount(size, exp), count = card ? countOf(card) : 0;
  return { level, size, experience: exp, strength: st, factor, thresholds: t, xp, badge: card ? badgeOf(xp, t) : null, flags: card ? farAbove(card.members, level, exp) : [], recommended: rec, count, swarm: card && gen.structure !== "solo" && count < rec.min ? "few" : card && count > rec.max ? "many" : null, solo: !!card && (gen.structure === "solo" || isSoloBoss(card, level)) };
}

/* ---------------------------------------------------------------- the panel */

/** Forget a hand-set party level and size, so the panel is prefilled from the world's player characters again. */
export const resetParty = (gen) => { gen.level = null; gen.size = null; gen.off = []; gen.extra = []; return gen; };
export const newGen = () => ({ env: "forest", target: "challenging", experience: DEFAULT_EXPERIENCE, structure: "group", level: null, size: null, off: [], extra: [], adjust: false, world: true, srd: true, mine: false, seed: Math.floor(Math.random() * 2 ** 31), card: null, raw: null, sources: null, msg: "", placed: 0 });
const n0 = (n) => new Intl.NumberFormat("en-US").format(n);
const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;

/** The "Who's playing" list: a source line, a tick box per hero (name, level), an Add picker and the place-on-scene buttons. */
export function heroesHtml(party, off = "", ctx = {}) {
  if (!party?.roster) return `<p class="hint">${esc(L("Enc.NoParty"))}</p>`;
  const rows = party.roster.map((h) => `<li><label class="ddt-vault-check"><input type="checkbox" data-enc-hero="${esc(h.id)}" ${h.on ? "checked" : ""} ${off}> ${esc(h.name)} <small>${esc(L("Enc.HeroLevel", { level: h.level }))}</small></label></li>`).join("");
  const add = party.others?.length ? `<label>${esc(L("Enc.AddHero"))}<select data-enc="addHero" ${off}><option value="">${esc(L("Enc.AddPick"))}</option>${party.others.map((o) => opt(o.id, "", o.name)).join("")}</select></label>` : "";
  const gm = ctx.gm === false ? "" : `<div class="ddt-vault-actrow"><button type="button" data-enc-act="place-party" ${party.actors?.length ? "" : "disabled"} ${off}><i class="fa-solid fa-people-group" inert></i> ${esc(L("Party.Place"))}</button>${ctx.canUndoPlace ? `<button type="button" data-enc-act="place-undo" ${off}><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Party.Undo"))}</button>` : ""}</div>`;
  return `<fieldset class="ddt-enc-heroes"><legend>${esc(L("Enc.Who"))}</legend><p class="hint">${esc(party.roster.length ? L(`Enc.Source.${party.source}`) : L("Enc.NoParty"))}</p>
    <ul class="ddt-enc-herolist">${rows}</ul>${add}${gm}</fieldset>`;
}

/** The generator's panel. ctx: { party, rows, ix, now, customs, gm }. */
export function genPanel(gen, ctx = {}, off = "") {
  const lv = live(gen, ctx.party), c = gen.card, ixOn = ctx.ix?.enabled !== false;
  const envs = [...Object.keys(SETTINGS).map((id) => [id, L(`Decks.Setting.${id}`)]), ...Object.entries(ctx.customs ?? {}).map(([id, d]) => [id, L("Dup.MyPrefix", { name: d.name })])];
  const st = lv.strength;
  const band = `${L("Enc.Band", { comfortable: n0(lv.thresholds.moderate), challenging: n0(lv.thresholds.high), hard: n0(lv.thresholds.deadly) })}`;
  const badge = lv.badge ? `<div class="ddt-enc-badge" data-badge="${lv.badge.id}" role="status" aria-live="polite"><i class="fa-solid ${lv.badge.icon}" inert></i> <strong>${esc(L(`Enc.Badge.${lv.badge.id}`))}</strong> <span>${esc(L("Enc.ForParty", { party: L(`Enc.PartyOf.${lv.experience}`) }))}.</span> <span>${esc(L("Enc.Numbers", { xp: n0(lv.xp), high: n0(lv.thresholds.high) }))}</span></div><p class="hint">${esc(L("Enc.Heroes", { size: lv.size, level: lv.level }))} ${esc(band)}</p>
      <p class="ddt-enc-rec" role="status">${esc(L("Enc.Recommended", { min: lv.recommended.min, max: lv.recommended.max, size: lv.size }))}</p>
      ${lv.swarm === "few" ? `<p class="ddt-deck-warn" role="note"><i class="fa-solid fa-triangle-exclamation" inert></i> ${esc(L("Enc.Swarm", { count: lv.count, size: lv.size }))}</p>` : ""}
      ${lv.swarm === "many" ? `<p class="hint" role="note">${esc(L("Enc.TooMany", { count: lv.count, max: lv.recommended.max }))}</p>` : ""}
      ${lv.solo ? `<p class="hint">${esc(L(c?.legendaryFound === false ? "Enc.SoloNoLegendary" : "Enc.SoloNote"))} <button type="button" class="ddt-ix-link" data-enc-act="boss-loot"><i class="fa-solid fa-crown" inert></i> ${esc(L("Enc.BossLoot"))}</button></p>` : ""}` : "";
  const rows = c ? c.members.map((m, i) => { const u = uuidOf(m); return `<li class="ddt-enc-row"><span class="ddt-enc-count"><button type="button" data-enc-act="minus" data-i="${i}" aria-label="${esc(L("Enc.FewerAria", { name: m.name }))}" ${off}><i class="fa-solid fa-minus" inert></i></button><b aria-label="${esc(L("Enc.CountAria", { count: m.count, name: m.name }))}">${m.count}</b><button type="button" data-enc-act="plus" data-i="${i}" aria-label="${esc(L("Enc.MoreAria", { name: m.name }))}" ${off}><i class="fa-solid fa-plus" inert></i></button></span>
      <span class="ddt-enc-name">${esc(m.name)}<small>CR ${esc(crText(m.cr))} \u00b7 ${n0(m.xp)} XP${m.slug ? ` \u00b7 ${esc(L("Enc.HasToken"))}` : ""}${lv.flags.includes(m) ? ` \u00b7 <em class="ddt-enc-far">${esc(L("Enc.FarAbove", { level: lv.level }))}</em>` : ""}</small></span>
      ${u ? infoButtonHtml(u, m.name) : ""}<button type="button" data-enc-act="swap" data-i="${i}" aria-label="${esc(L("Enc.SwapAria", { name: m.name }))}" ${off}><i class="fa-solid fa-shuffle" inert></i> ${esc(L("Enc.Swap"))}</button></li>`; }).join("") : "";
  const result = c ? `<article class="ddt-enc-card" aria-label="${esc(L("Enc.Result"))}">${badge}
      <p class="ddt-deck-hook"><em>${esc(c.hook)}</em></p>
      ${lv.flags.length ? `<p class="ddt-deck-warn" role="note"><i class="fa-solid fa-triangle-exclamation" inert></i> ${esc(L("Enc.FarNote", { names: lv.flags.map((m) => m.name).join(", "), level: lv.level }))}</p>` : ""}
      <ul class="ddt-enc-rows">${rows}</ul>
      ${c.tip ? `<p class="ddt-deck-tip"><i class="fa-solid fa-mountain" inert></i> ${esc(c.tip)}</p>` : ""}
      <div class="ddt-deck-actions"><button type="button" data-enc-act="reroll" ${off}><i class="fa-solid fa-dice" inert></i> ${esc(L("Enc.Reroll"))}</button>
        ${ctx.gm === false ? "" : `<button type="button" class="ddt-vault-primary" data-enc-act="scene" ${off}><i class="fa-solid fa-location-crosshairs" inert></i> ${esc(L("Enc.Scene"))}</button>
        <button type="button" data-enc-act="save" ${off}><i class="fa-solid fa-clone" inert></i> ${esc(L("Enc.Save"))}</button>`}</div></article>` : "";
  return `<div class="ddt-deck-controls">
      <label>${esc(L("Decks.Level"))}<input type="number" min="1" max="20" data-enc="level" value="${lv.level}" ${off}></label>
      <label>${esc(L("Decks.Size"))}<input type="number" min="1" max="8" data-enc="size" value="${lv.size}" ${off}></label>
      <label>${esc(L("Decks.SettingLabel"))}<select data-enc="env" ${off}>${envs.map(([id, label]) => opt(id, gen.env, label)).join("")}</select></label>
      <label>${esc(L("Enc.ExpLabel"))}<select data-enc="experience" ${off}>${Object.keys(EXPERIENCE).map((k) => opt(k, lv.experience, L(`Enc.Exp.${k}`))).join("")}</select></label>
      <label>${esc(L("Enc.StructureLabel"))}<select data-enc="structure" ${off}>${STRUCTURES.map((k) => opt(k, gen.structure, L(`Enc.Structure.${k}`))).join("")}</select></label>
      <label>${esc(L("Enc.TargetLabel"))}<select data-enc="target" ${off}>${TARGETS.map((k) => opt(k, gen.target, L(`Enc.Badge.${k}`))).join("")}</select></label></div>
    ${heroesHtml(ctx.party, off, ctx)}
    <p class="hint">${esc(L(gen.adjust ? "Enc.StrengthApplied" : "Enc.Strength", { factor: st.factor }))}</p>
    <label class="ddt-vault-check"><input type="checkbox" data-enc="adjust" ${gen.adjust ? "checked" : ""} ${off}> ${esc(L("Enc.Adjust"))}</label>
    <fieldset class="ddt-enc-sources"><legend>${esc(L("Enc.Sources"))}</legend>
      <label class="ddt-vault-check"><input type="checkbox" data-enc="world" ${gen.world ? "checked" : ""} ${off}> ${esc(L("Decks.SourceWorld"))}</label>
      <label class="ddt-vault-check"><input type="checkbox" data-enc="srd" ${gen.srd ? "checked" : ""} ${off}> ${esc(L("Enc.Srd"))}</label>
      ${includeMineHtml({ checked: gen.mine, enabled: ixOn, attr: 'data-enc="mine"', label: L("Items.Mine") })}
      ${ctx.ix ? syncBarHtml(ctx.ix, ctx.now) : ""}</fieldset>
    <div class="ddt-deck-actions"><button type="button" class="ddt-vault-primary" data-enc-act="generate" ${off}><i class="fa-solid fa-dice-d20" inert></i> ${esc(L("Enc.Generate"))}</button></div>
    ${result}<p class="ddt-deck-msg" role="status" aria-live="polite">${esc(gen.msg)}</p>`;
}

/** The saved Deck cards, each with Load and Delete. */
export function savedPanel(s, off = "") {
  if (!s.saved?.length) return "";
  return `<div class="ddt-deck-placed"><h4>${esc(L("Enc.SavedTitle"))}</h4><ul>${s.saved.map((c, i) => `<li>${esc(c.title)} <button type="button" data-deck-act="card-load" data-index="${i}" ${off}>${esc(L("Enc.Load"))}</button> <button type="button" data-deck-act="card-delete" data-index="${i}" aria-label="${esc(L("Enc.DeleteAria", { title: c.title }))}" ${off}><i class="fa-solid fa-trash" inert></i></button></li>`).join("")}</ul></div>`;
}

export function encInput(gen, el) {
  if (el.dataset.encHero) { const id = el.dataset.encHero, off = new Set(gen.off ?? []); if (el.checked) off.delete(id); else off.add(id); gen.off = [...off]; gen.level = null; gen.size = null; return true; }
  const k = el.dataset.enc;
  if (k === "level" || k === "size") { gen[k] = clamp(el.value, 1, k === "level" ? 20 : 8); return true; }
  if (k === "addHero") { const id = String(el.value || ""); if (id && !gen.extra?.includes(id)) gen.extra = [...(gen.extra ?? []), id]; gen.off = (gen.off ?? []).filter((x) => x !== id); return !!id; }
  if (k === "env") { gen.env = String(el.value); return true; }
  if (k === "experience") { gen.experience = EXPERIENCE[el.value] ? el.value : DEFAULT_EXPERIENCE; return true; }
  if (k === "structure") { gen.structure = STRUCTURES.includes(el.value) ? el.value : "group"; return true; }
  if (k === "target") { gen.target = TARGETS.includes(el.value) ? el.value : "challenging"; return true; }
  if (["adjust", "world", "srd", "mine"].includes(k)) { gen[k] = !!el.checked; return true; }
  return false;
}

export const ENC_STYLE = `
.ddt-enc-card { border:1px solid var(--line); border-radius:4px; padding:10px 14px 14px; background:#1a171d; display:flex; flex-direction:column; gap:8px; }
.ddt-enc-badge { display:inline-flex; align-items:center; gap:8px; align-self:flex-start; padding:4px 12px; border-radius:14px; border:2px solid; font-size:15px; }
.ddt-enc-badge[data-badge="comfortable"] { color:#9be3a0; border-color:#3f8f47; background:#16261a; }
.ddt-enc-badge[data-badge="challenging"] { color:#f0d26a; border-color:#a98a1c; background:#2a2412; }
.ddt-enc-badge[data-badge="hard"] { color:#ff9c8a; border-color:#b8432f; background:#2c1714; }
.ddt-enc-badge[data-badge="deadly"] { color:#ffd7d0; border-color:#ff5a4a; background:#5a1410; }
.ddt-enc-rows { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-enc-row { display:flex; align-items:center; gap:8px; padding:3px 6px; border:1px solid var(--line); border-radius:3px; }
.ddt-enc-count { display:inline-flex; align-items:center; gap:4px; }
.ddt-vault-root .ddt-enc-count button { height:24px; padding:0 6px; }
.ddt-enc-name { flex:1; min-width:0; display:flex; flex-direction:column; }
.ddt-enc-name small { color:var(--dim); font-size:11px; }
.ddt-enc-far { font-style:normal; color:#ff9c8a; }
.ddt-enc-heroes > label { display:block; width:100%; }
.ddt-enc-heroes .ddt-vault-actrow { margin-top:6px; }
.ddt-enc-herolist { list-style:none; margin:0 0 6px; padding:0; display:flex; flex-wrap:wrap; gap:2px 16px; }
.ddt-enc-sources { border:1px solid var(--line); border-radius:4px; display:flex; flex-wrap:wrap; gap:4px 16px; }
`;

/* ---------------------------------------------------------------- Foundry side */

const requireGM = (deps) => { if (!(deps?.user ?? game.user)?.isGM) throw new Error(L("Decks.GmOnly")); };
export const readCards = () => { try { const v = game.settings.get(ID, "deckCards"); return Array.isArray(v?.cards) ? v.cards : []; } catch { return []; } };
export const saveCards = (cards) => { try { return game.settings.set(ID, "deckCards", { cards }); } catch { return undefined; } };

/** The Decks card for a generated encounter (the same shape a drawn card has), ready to save or to drop. */
export function deckCardOf(gen, party) {
  const lv = live(gen, party), c = gen.card;
  return { setting: gen.env, theme: "custom", hook: c.hook, tip: c.tip ?? "", budget: c.aim ?? lv.thresholds.high, xp: lv.xp, fill: c.aim ? lv.xp / c.aim : 1, members: c.members.map((m) => ({ ...m, src: m.src ? { ...m.src } : m.src })), source: "generator", settingName: gen.settingName };
}

/**
 * Put the encounter on the current scene: SRD creatures are imported as actors with our art (by the Decks' own import path), the
 * tokens are placed hidden and hostile in a loose cluster near the centre of the view. GM only. Returns the tokens made.
 * deps (tests): { user, scene, center, grid, resolve(member) -> { actor, over }, snap }.
 */
export async function placeOnScene(gen, list, deps = {}) {
  requireGM(deps);
  const scene = deps.scene ?? canvas?.scene;
  if (!scene) throw new Error(L("Decks.NoScene"));
  if (!gen.card?.members?.length) throw new Error(L("Decks.NoCard"));
  const center = deps.center ?? { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y }, grid = deps.grid ?? canvas.grid.size;
  const origin = (deps.snap ?? snap)(center);
  const actors = new Map();
  // A creature with neither its own art nor a catalog token would be placed as the mystery man: another of about the same CR
  // takes its place (never one already refused), and when there is none it is left out.
  const bad = new Set(), members = gen.card.members;
  for (let m = members.find((x) => !actors.has(x.name)); m; m = members.find((x) => !actors.has(x.name))) {
    try { actors.set(m.name, await (deps.resolve ?? ((x) => resolveMember({ ...x, slug: x.slug }, list)))(m)); } catch (e) {
      if (e?.code !== "noArt") throw e;
      bad.add(fold(m.name));
      const at = members.indexOf(m), from = { creatures: (gen.sources?.creatures ?? []).filter((c) => !bad.has(fold(c.name))) };
      if (bad.size > 6 || !swapMember(gen.card, at, from, (gen.seed ?? 1) + bad.size)) members.splice(at, 1);
    }
  }
  if (!members.length) throw new Error(L("Decks.NoCard"));
  const flat = gen.card.members.flatMap((m) => Array.from({ length: m.count }, () => actors.get(m.name)));
  const sizes = flat.map(({ actor: a }) => ({ w: Math.max(1, Math.round(a.prototypeToken?.width ?? 1)), h: Math.max(1, Math.round(a.prototypeToken?.height ?? 1)) }));
  const pts = placePoints(clusterLayout(sizes, gen.seed ?? 1), origin, grid);
  const docs = [];
  const hostile = globalThis.CONST?.TOKEN_DISPOSITIONS?.HOSTILE ?? -1;
  for (const [i, { actor: a, over }] of flat.entries()) docs.push((await a.getTokenDocument({ ...over, x: pts[i].x, y: pts[i].y, hidden: true, disposition: hostile })).toObject());
  const made = await scene.createEmbeddedDocuments("Token", docs);
  gen.placed = made.length;
  return made;
}

/** A click in the generator. s: the decks state (it keeps gen, the saved cards and the drawn card). ctx: { list, rows, party, user }. */
export async function encClick(s, b, ctx = {}) {
  const gen = s.gen, act = b.dataset.encAct, i = Number(b.dataset.i);
  if (act === "generate" || act === "reroll") {
    requireGM(ctx);
    gen.seed = Math.floor(Math.random() * 2 ** 31);
    const lv = live(gen, ctx.party), rows = ctx.rows ?? [];
    gen.raw = rawFromIndex(rows, ctx.world ?? []);
    gen.sources = sourcesFor(gen.raw, gen, ctx.list ?? []);
    const have = new Set(rows.filter((r) => r.kind === "Actor" && r.src === "srd").map((r) => fold(r.name)));
    const def = gen.env?.startsWith("custom:") ? s.customs?.[gen.env] : null;
    gen.card = generate({ env: def ? gen.env : SETTINGS[gen.env] ? gen.env : "forest", def, level: lv.level, size: lv.size, target: gen.target, factor: lv.factor, sources: gen.sources, have, seed: gen.seed, structure: gen.structure, experience: lv.experience });
    gen.settingName = def?.name;
    if (gen.card && gen.card.source === "srd") for (const m of gen.card.members) m.src ??= (() => { const r = rows.find((x) => x.kind === "Actor" && x.src === "srd" && fold(x.name) === fold(m.name)); return r ? { kind: "pack", pack: r.packId, id: r.id } : undefined; })();
    gen.msg = gen.card ? "" : L("Enc.NothingFits");
    return true;
  }
  if (act === "place-party") {
    requireGM(ctx);
    const r = await (ctx.placeParty ?? (() => null))(gen);
    gen.msg = r ? L("Party.Done", { created: r.created, moved: r.moved }) + (r.skipped?.length ? ` ${L("Party.Skipped", { names: r.skipped.join(", ") })}` : "") : "";
    return true;
  }
  if (act === "place-undo") {
    requireGM(ctx);
    gen.msg = (await (ctx.undoPlace ?? (() => false))()) ? L("Party.Undone") : L("Party.NothingToUndo");
    return true;
  }
  if (!gen.card) return false;
  if (act === "plus" || act === "minus") { if (!stepCount(gen.card, i, act === "plus" ? 1 : -1)) gen.msg = L("Enc.CountLimit"); else gen.msg = ""; return true; }
  if (act === "swap") {
    const name = swapMember(gen.card, i, gen.sources, Math.floor(Math.random() * 2 ** 31));
    gen.msg = name ? L("Enc.Swapped", { name }) : L("Enc.NoSwap");
    return true;
  }
  if (act === "scene") {
    requireGM(ctx);
    const n = (await (ctx.placeOnScene ?? placeOnScene)(gen, ctx.list ?? [], ctx)).length;
    gen.msg = L("Enc.Placed", { count: n });
    return true;
  }
  if (act === "save") {
    requireGM(ctx);
    const card = deckCardOf(gen, ctx.party);
    s.card = card; s.dropped = []; s.droppedScene = null; s.placed = [];
    const title = `${L("Enc.SavedName", { setting: gen.settingName ?? L(`Decks.Setting.${gen.env}`), n: (s.saved?.length ?? 0) + 1 })}`;
    const full = (s.saved?.length ?? 0) >= MAX_CARDS;
    s.saved = [{ title, card }, ...(s.saved ?? [])].slice(0, MAX_CARDS);
    saveCards(s.saved);
    gen.msg = full ? `${L("Enc.Saved")} ${L("Enc.SavedFull", { max: MAX_CARDS })}` : L("Enc.Saved");
    return true;
  }
  return false;
}

Hooks.once("init", () => {
  game.settings.register(ID, "deckCards", { scope: "world", config: false, type: Object, default: { cards: [] }, restricted: true });
});

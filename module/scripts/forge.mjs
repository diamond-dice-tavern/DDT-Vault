/**
 * The Forge: type "a nervous halfling smuggler, level 4" or "frost wolf pack leader" and get ready, named actors.
 *
 * Everything here runs offline with our own word lists. The statistics are never ours: the nearest SRD 5.2 base is
 * copied at run time from the GM's own dnd5e.actors24 compendium (as importSrd() does), moved toward the target
 * challenge rating with a few small rules (see scaleDeltas), and every change is written into the actor's biography.
 * The best-matching Vault token is downloaded and applied with applyArt().
 *
 * v1 makes NPCs and creatures only. Items, spells and player characters are left for later: dnd5e's own advancement
 * already builds player characters well, and quick items and spell picks need their own tables.
 */
import { rollNpc, clearNpc, rollOptionsHtml, rollOption, npcPreviewHtml, copyCard, applyCard } from "./npc-gen.mjs";
import { ID, L, esc, fold, matchCreature, nameIndex, downloaded, download, isDownloaded, applyArt, thumbOf } from "./catalog.mjs";

export const PACK = "dnd5e.actors24";
export const FOLDER = "Vault Forge";
export const MAX_GROUP = 12;
const ATTRIBUTION = "This work includes material from the System Reference Document 5.2.1 (\"SRD 5.2.1\") by Wizards of the Coast LLC, available at https://www.dndbeyond.com/srd. The SRD 5.2.1 is licensed under the Creative Commons Attribution 4.0 International License, available at https://creativecommons.org/licenses/by/4.0/legalcode.";

// ---------------------------------------------------------------- word lists (our own)

/** Challenge ratings in order; "steps" move along this ladder. */
export const LADDER = [0, 0.125, 0.25, 0.5, ...Array.from({ length: 30 }, (_, i) => i + 1)];
export const nearestCr = (v) => LADDER.reduce((best, x) => (Math.abs(x - v) < Math.abs(best - v) ? x : best), LADDER[0]);
export const stepCr = (cr, steps) => LADDER[Math.max(0, Math.min(LADDER.length - 1, LADDER.indexOf(nearestCr(cr)) + steps))];
export const crLabel = (v) => (v == null ? "" : v === 0.125 ? "1/8" : v === 0.25 ? "1/4" : v === 0.5 ? "1/2" : String(v));

/** What we write into an actor: "drow" is accepted as typed input (SRD 5.2.1 names the lineage) but never appears in created text. */
export const shipText = (t) => String(t ?? "").replace(/\bdrow\b/gi, "dark elf");

/** Species words: the size they imply and a name table. They flavour a humanoid base; they do not change its numbers. */
export const SPECIES = {
  human: { names: "human" }, elf: { names: "elf" }, "wood elf": { names: "elf" }, "high elf": { names: "elf" }, "dark elf": { names: "elf" }, drow: { names: "elf" },
  dwarf: { names: "dwarf" }, halfling: { size: "sm", names: "halfling" }, gnome: { size: "sm", names: "gnome" },
  orc: { names: "orc" }, "half-orc": { names: "orc" }, tiefling: { names: "tiefling" }, dragonborn: { names: "dragonborn" },
  "half-elf": { names: "human" }, goblin: { size: "sm", names: "goblin" }, kobold: { size: "sm", names: "goblin" },
};

/** Role words -> SRD humanoid NPC bases, in rough order of power. The nearest to the target CR is used. */
export const ROLES = {
  guard: ["Guard", "Guard Captain"], watchman: ["Guard", "Guard Captain"], sentry: ["Guard"], soldier: ["Warrior Infantry", "Warrior Veteran"],
  bandit: ["Bandit", "Bandit Captain"], thief: ["Spy", "Bandit"], smuggler: ["Spy", "Bandit"], rogue: ["Spy", "Assassin"], spy: ["Spy"], assassin: ["Assassin"],
  scout: ["Scout"], ranger: ["Scout"], hunter: ["Scout"], archer: ["Scout"], tracker: ["Scout"],
  mage: ["Mage", "Archmage"], wizard: ["Mage", "Archmage"], sorcerer: ["Mage"], warlock: ["Mage"], sage: ["Mage"], archmage: ["Archmage"], apprentice: ["Priest Acolyte", "Mage"],
  priest: ["Priest Acolyte", "Priest"], priestess: ["Priest Acolyte", "Priest"], cleric: ["Priest Acolyte", "Priest"], acolyte: ["Priest Acolyte"], druid: ["Druid"], healer: ["Priest Acolyte", "Priest"],
  cultist: ["Cultist", "Cultist Fanatic"], fanatic: ["Cultist Fanatic"], knight: ["Knight"], paladin: ["Knight"], veteran: ["Warrior Veteran"],
  noble: ["Noble"], merchant: ["Commoner", "Noble"], innkeeper: ["Commoner"], commoner: ["Commoner"], peasant: ["Commoner"], farmer: ["Commoner"], villager: ["Commoner"],
  thug: ["Tough", "Tough Boss"], brute: ["Tough", "Tough Boss"], enforcer: ["Tough", "Tough Boss"], bouncer: ["Tough"], berserker: ["Berserker"], barbarian: ["Berserker"],
  gladiator: ["Gladiator"], champion: ["Gladiator", "Knight"], pirate: ["Pirate", "Pirate Captain"], sailor: ["Pirate"], captain: ["Guard Captain", "Bandit Captain", "Pirate Captain"],
};

const CASTERS = new Set(["mage", "wizard", "sorcerer", "warlock", "priest", "priestess", "cleric", "druid"]);
/** Species words that mean the dark elves (typed "dark elf" or "drow"): the actor's subtype says "Elf (dark elf)". */
export const DARK_ELF = new Set(["dark elf", "drow"]);

/** Creature words -> candidate SRD monster names (several spellings: the index decides which exist). */
export const CREATURES = {
  wolf: ["Wolf", "Dire Wolf"], bear: ["Brown Bear", "Black Bear", "Polar Bear"], boar: ["Boar"], ape: ["Ape"], spider: ["Giant Spider", "Phase Spider"],
  ogre: ["Ogre"], troll: ["Troll"], skeleton: ["Skeleton", "Warhorse Skeleton"], zombie: ["Zombie"], ghoul: ["Ghoul"], ghost: ["Ghost"], wight: ["Wight"],
  owlbear: ["Owlbear"], wyvern: ["Wyvern"], griffon: ["Griffon"], rat: ["Giant Rat", "Rat"], bat: ["Giant Bat", "Bat"], snake: ["Giant Constrictor Snake", "Venomous Snake"],
  crocodile: ["Crocodile"], lion: ["Lion"], tiger: ["Tiger"], panther: ["Panther"], eagle: ["Giant Eagle", "Eagle"], horse: ["Riding Horse", "Warhorse"],
  goblin: ["Goblin Warrior", "Goblin Boss", "Goblin Minion"], hobgoblin: ["Hobgoblin Warrior", "Hobgoblin Captain"], orc: ["Orc Warrior", "Orc War Chief"],
  kobold: ["Kobold Warrior"], giant: ["Hill Giant", "Frost Giant", "Fire Giant", "Stone Giant"], dragon: ["Young Red Dragon", "Young White Dragon", "Young Green Dragon"],
  gargoyle: ["Gargoyle"], imp: ["Imp"], harpy: ["Harpy"], mimic: ["Mimic"], minotaur: ["Minotaur of Baphomet"], centaur: ["Centaur Trooper"], bandit: ["Bandit"],
};
/** Flavour + creature pairs that have their own SRD base. */
const FLAVOUR_BASES = { "cold wolf": ["Winter Wolf"], "cold giant": ["Frost Giant"], "fire giant": ["Fire Giant"], "cold dragon": ["Young White Dragon"], "fire dragon": ["Young Red Dragon"], "poison dragon": ["Young Green Dragon"], "lightning dragon": ["Young Blue Dragon"], "necrotic bear": [] };

/** Flavour words -> damage type (what the creature adds to its attacks and resists). */
export const FLAVOUR = {
  frost: "cold", ice: "cold", icy: "cold", frozen: "cold", cold: "cold", winter: "cold", fire: "fire", flame: "fire", burning: "fire", ember: "fire", infernal: "fire",
  shadow: "necrotic", undead: "necrotic", grave: "necrotic", death: "necrotic", poison: "poison", venom: "poison", venomous: "poison", toxic: "poison",
  storm: "lightning", lightning: "lightning", thunder: "thunder", acid: "acid", radiant: "radiant", holy: "radiant", psychic: "psychic",
};
/** Words that move the target up or down the CR ladder. */
const SHIFT = { weak: -2, young: -1, minor: -1, junior: -1, nervous: 0, tough: 1, veteran: 1, elite: 2, strong: 1, mighty: 2, ancient: 3, boss: 2, alpha: 2, leader: 1, chief: 2, champion: 1 };
const LEADER = new Set(["leader", "boss", "alpha", "chief", "captain"]);
const GROUP_WORDS = new Set(["pack", "squad", "band", "group", "gang", "troop", "patrol", "mob", "party", "of", "and", "with", "a", "an", "the", "some", "few", "several", "named", "called", "who", "is", "are"]);
const NUMBERS = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, couple: 2, few: 3 };

const plural = (w) => (w.endsWith("ves") ? w.slice(0, -3) + "f" : w.endsWith("ies") ? w.slice(0, -3) + "y" : w.endsWith("es") && /(ch|sh|x|s)es$/.test(w) ? w.slice(0, -2) : w.endsWith("s") && !w.endsWith("ss") ? w.slice(0, -1) : w);
const lookup = (table, w) => (Object.hasOwn(table, w) ? w : Object.hasOwn(table, plural(w)) ? plural(w) : null);

// ---------------------------------------------------------------- parsing

/**
 * Read the GM's request. Returns what was understood:
 * { text, count, species, role, creature, flavour, level, cr, shift, leader, size, extra[] }
 * `extra` holds every word nothing claimed, kept as the NPC's description so nothing typed is lost.
 */
export function parseRequest(text) {
  const out = { text: String(text ?? ""), count: 1, species: null, role: null, creature: null, flavour: null, level: null, cr: null, shift: 0, leader: false, size: null, extra: [] };
  let s = fold(text).replace(/[,;.!]/g, " ");
  let m = s.match(/\b(?:level|lvl|lv)\s*(\d{1,2})\b|\bl(\d{1,2})\b/);
  if (m) { out.level = Number(m[1] ?? m[2]); s = s.replace(m[0], " "); }
  m = s.match(/\bcr\s*(\d+\/\d+|\d+(?:\.\d+)?)\b/);
  if (m) { out.cr = m[1].includes("/") ? Number(m[1].split("/")[0]) / Number(m[1].split("/")[1]) : Number(m[1]); s = s.replace(m[0], " "); }
  m = s.match(/\b(\d{1,2})\s+(?=[a-z])/) ?? null;
  if (m && !/^\d+\s*(?:th|st|nd|rd)\b/.test(m[0])) { out.count = Number(m[1]); s = s.replace(m[0], " "); }
  else {
    const w = s.match(/\b(?:pack|squad|band|group|gang|troop|patrol|mob)\s+of\s+(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve)\b|\b(one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|couple|few)\s+(?:of\s+)?(?=[a-z])/);
    if (w) { out.count = NUMBERS[w[1] ?? w[2]]; s = s.replace(w[0], " "); }
  }
  out.count = Math.max(1, Math.min(MAX_GROUP, out.count));
  const words = s.split(/\s+/).filter(Boolean);
  for (let i = 0; i < words.length; i++) {
    const w = words[i], two = i + 1 < words.length ? `${w} ${words[i + 1]}` : "";
    const sp = lookup(SPECIES, two) ? two : lookup(SPECIES, w);
    if (sp && !out.species) { out.species = lookup(SPECIES, sp); if (sp === two) i++; continue; }
    const role = lookup(ROLES, w);
    if (role && !out.role) { out.role = role; if (LEADER.has(role)) out.leader = true; continue; }
    // A caster role wins over a social or martial one ("fire cultist mage" is a Mage with fire flavour); the displaced word stays as description.
    if (role && CASTERS.has(role) && !CASTERS.has(out.role)) { out.extra.push(out.role); out.role = role; out.leader = LEADER.has(role); continue; }
    const cre = lookup(CREATURES, w);
    if (cre && !out.creature) { out.creature = cre; continue; }
    const fl = lookup(FLAVOUR, w);
    if (fl && !out.flavour) { out.flavour = FLAVOUR[fl]; out.flavourWord = fl; continue; }
    const sh = lookup(SHIFT, w);
    if (sh != null) { out.shift += SHIFT[sh]; if (LEADER.has(sh)) out.leader = true; continue; }
    if (!GROUP_WORDS.has(w)) out.extra.push(w);
  }
  // "goblin", "orc" and "kobold" are both species and creature: with no role they mean the monster.
  if (out.species && !out.role && !out.creature && CREATURES[out.species]) { out.creature = out.species; out.species = null; }
  out.size = out.species ? SPECIES[out.species].size ?? null : null;
  return out;
}

// ---------------------------------------------------------------- CR scaling

/** Proficiency bonus by CR (2 up to CR 4, 3 for 5 to 8, and so on). */
export const profFor = (cr) => 2 + Math.floor((Math.max(1, cr) - 1) / 4);
// Public statistical curves of the 2024 Monster Manual (our own reading, used as targets, not as book tables).
export const curve = {
  hp: (cr) => 16 + 16 * cr, ac: (cr) => 13 + cr / 3, attack: (cr) => 3.5 + cr / 2, dc: (cr) => 11.5 + cr / 2, damage: (cr) => 6 + 6 * cr,
};
/** The most a target may sit above or below its base before the Forge picks another base or stops there. */
export const MAX_SHIFT = 4;

/**
 * How far to move a base creature from its CR to the target CR. Pure maths, all differences between two points of the
 * curves, so the base's own quirks stay: hit points, armour class, attack bonus and save DC (both net of the proficiency
 * bonus, which dnd5e already raises with the CR), and flat damage per attack (spread over `attacks` per round).
 */
export function scaleDeltas(baseCr, targetCr, attacks = 1) {
  const cap = (v) => Math.max(baseCr - MAX_SHIFT, Math.min(baseCr + MAX_SHIFT, v));
  const t = Math.max(0, cap(targetCr)), prof = profFor(t) - profFor(baseCr);
  const d = (f) => f(t) - f(baseCr);
  return {
    cr: t, capped: t !== targetCr,
    hp: Math.round(d(curve.hp)) + 0, ac: Math.max(-3, Math.min(8, Math.round(d(curve.ac)))) + 0,
    attack: Math.max(-4, Math.min(10, Math.round(d(curve.attack) - prof))) + 0, dc: Math.max(-4, Math.min(10, Math.round(d(curve.dc) - prof))) + 0,
    damage: Math.round(d(curve.damage) / Math.max(1, attacks)) + 0,
  };
}

/** The target CR for a request, from an explicit CR, a level (a lone NPC of level N is about CR N/2), or the base's own CR, then the shift words. */
export function targetCr(parsed, baseCr) {
  const start = parsed.cr != null ? parsed.cr : parsed.level != null ? nearestCr(parsed.level / 2) : baseCr;
  return parsed.shift ? stepCr(start, parsed.shift) : nearestCr(start);
}

// ---------------------------------------------------------------- bases and tokens

/** The compendium index with the fields the Forge reads (cached). */
let indexCache;
export const resetForge = () => { indexCache = undefined; };
export async function loadIndex() {
  if (indexCache) return indexCache;
  const pack = game.packs.get(PACK);
  if (!pack) return (indexCache = []);
  const rows = await pack.getIndex({ fields: ["type", "system.details.cr", "system.details.type.value", "system.traits.size"] });
  return (indexCache = [...rows].filter((e) => e.type === "npc").map((e) => ({
    id: e._id, name: e.name, cr: Number(e.system?.details?.cr ?? 0), type: e.system?.details?.type?.value ?? "", size: e.system?.traits?.size ?? "med",
  })));
}

/**
 * The SRD base for a request. Candidate names come from the lexicon (a flavour + creature pair first); of the bases the
 * index really holds, the one whose CR is nearest the target wins. `wanted` is a typed base name that overrides all that.
 * Returns { base, candidates, target } or { base: null } when nothing fits (the window then asks the GM to pick one).
 */
export function chooseBase(parsed, index, wanted = "") {
  const byName = (n) => index.filter((e) => fold(e.name) === fold(n));
  let names;
  if (wanted) names = [wanted];
  else if (parsed.role) names = ROLES[parsed.role];
  else if (parsed.creature) names = (parsed.flavour && FLAVOUR_BASES[`${parsed.flavour} ${parsed.creature}`]) || CREATURES[parsed.creature];
  else if (parsed.species) names = ["Commoner"];
  else names = [];
  const found = names.flatMap(byName);
  if (!found.length) return { base: null, candidates: [], target: parsed.cr ?? null };
  const want = parsed.cr ?? (parsed.level != null ? parsed.level / 2 : null);
  const pick = (arr, tgt) => arr.reduce((b, e) => (Math.abs(e.cr - tgt) < Math.abs(b.cr - tgt) ? e : b), arr[0]);
  // With no CR typed, the first (plainest) candidate is the base and the shift words move from it.
  const base = want == null ? (parsed.shift > 0 && found.length > 1 ? pick(found, stepCr(found[0].cr, parsed.shift)) : found[0]) : pick(found, want);
  return { base, candidates: found, target: targetCr(parsed, base.cr) };
}

const STOP = new Set(["a", "an", "the", "of", "and", "with", "giant"]);
const words = (s) => fold(s).split(/[^a-z0-9]+/).filter((w) => w && !STOP.has(w));
const usable = (c) => !c.premium && c.type != null && c.type !== "vehicle";
/**
 * Rank the catalog's free tokens for a request. q: { exact: [names], words: [..], type, size, cr }. An exact name or
 * alias comes first; the rest score keyword overlap with the creature's names (+5 each), type (+4), size (+3) and
 * CR closeness (up to +2). Named characters (no type) and vehicles are never offered. `fallback` is true when the best
 * score is weak: the window says "closest" instead of pretending.
 */
export function rankTokens(list, q, max = 5) {
  const pool = list.filter(usable), index = nameIndex(pool), have = new Set(), out = [];
  for (const n of q.exact ?? []) {
    const c = matchCreature(pool, n, index);
    if (c && !have.has(c.slug)) { have.add(c.slug); out.push({ c, score: 100, exact: true }); }
  }
  const ask = new Set((q.words ?? []).flatMap(words));
  const rung = (v) => LADDER.indexOf(nearestCr(v));
  const scored = pool.filter((c) => !have.has(c.slug)).map((c) => {
    const mine = new Set([c.name, ...(c.also ?? [])].flatMap(words));
    let score = 0;
    for (const w of ask) if (mine.has(w)) score += 5;
    if (q.type && c.type === q.type) score += 4;
    if (q.size && c.size === q.size) score += 3;
    if (q.cr != null && c.cr != null) score += 2 / (1 + Math.abs(rung(c.cr) - rung(q.cr)) / 2);
    return { c, score, exact: false };
  }).filter((r) => r.score > 0).sort((a, b) => b.score - a.score || a.c.name.localeCompare(b.c.name));
  out.push(...scored);
  const top = out.slice(0, max);
  if (top.length && !top[0].exact) top.fallback = top[0].score < 9;
  else top.fallback = false;
  return top;
}

// ---------------------------------------------------------------- names and quirks (our own tables)

export const NAMES = {
  halfling: [["Tobin", "Marigold", "Wick", "Pip-Annet", "Dilly", "Ferdy", "Sorrel", "Nettle", "Hob", "Posy"], ["Thistledown", "Quickstep", "Brambleford", "Hollowtree", "Pennywhistle", "Lowmeadow", "Mossyhearth"]],
  dwarf: [["Brunna", "Dagrun", "Orsk", "Kelda", "Bardin", "Grimja", "Hargen", "Ysolda", "Borga", "Tolmund"], ["Stonehelm", "Ironvein", "Deepdelver", "Coalbeard", "Anvilborn", "Rockhammer", "Goldfold"]],
  elf: [["Aelwen", "Faelar", "Sylvar", "Ithren", "Naeris", "Corlan", "Vaelis", "Caelith", "Veyra", "Orrin"], ["Moonwhisper", "Dawnleaf", "Starweave", "Nightbloom", "Silverbranch", "Duskwalker", "Mistwood"]],
  gnome: [["Fizz", "Nimble", "Tilda", "Bodkin", "Quibb", "Pim", "Wimble", "Ottoline", "Gadget", "Dabble"], ["Cogsworth", "Whirligig", "Tinkerbell", "Sparkgrind", "Fiddlewick", "Copperpot", "Brassbottom"]],
  orc: [["Gorsh", "Mazka", "Dukar", "Ulgra", "Brakk", "Shaza", "Torgul", "Varka", "Hruk", "Narga"], ["Bonecleaver", "Ironjaw", "Redtusk", "Skullsplitter", "Stormhide", "Blackmaw", "Grimfist"]],
  goblin: [["Snik", "Grizzle", "Nok", "Zibb", "Mogwa", "Skritch", "Bleek", "Tazz", "Wrix", "Gobb"], ["Sharptooth", "Rustknife", "Mudfoot", "Quickfinger", "Sootnose", "Ragbag", "Stinkwick"]],
  tiefling: [["Ashira", "Cinder", "Lyra", "Vesper", "Kael", "Ravenna", "Zephyr", "Ember", "Solenne", "Dusk"], ["Hollow", "Brightbane", "Nightfall", "Ashgrove", "Emberlight", "Thornwood", "Wilder"]],
  dragonborn: [["Havrok", "Sarnath", "Ixtel", "Tazir", "Orzhan", "Nala", "Vyrel", "Skorra", "Dravik", "Kava"], ["Emberscale", "Ashwing", "Stormcrest", "Goldenhorn", "Ironclaw", "Brightfang", "Cindermaw"]],
  human: [["Edda", "Corwin", "Mara", "Gideon", "Tamsin", "Roderic", "Isolde", "Barnaby", "Lenora", "Piers", "Wynn", "Hale"], ["Ashby", "Marlowe", "Thorne", "Fenwick", "Calloway", "Blackwood", "Harrow", "Penhallow", "Redfern"]],
};
const BEAST_A = ["Grey", "Old", "Red", "Ash", "Quick", "Scar", "Torn", "Hollow", "Dusk", "Rime", "Black", "Pale"], BEAST_B = ["fang", "claw", "hide", "eye", "tail", "step", "mane", "back", "tooth", "snout"];
const QUIRKS = [
  "Hums a tune whenever they think nobody is listening.", "Never finishes a sentence without checking the nearest exit.", "Keeps a lucky coin and flips it before every decision.",
  "Speaks very quietly, so everyone leans in to hear.", "Is certain they have met the party before.", "Collects small, useless trinkets and shows them off.",
  "Has a firm rule against fighting before breakfast.", "Laughs at the wrong moments, then apologises at length.", "Answers every question with another question.",
  "Carries a battered diary and writes in it when anyone is rude.", "Is terrified of one specific, harmless animal.", "Pays every debt exactly, down to the last copper, and expects the same.",
  "Boasts about a famous relative who may not exist.", "Cannot resist correcting other people's grammar.", "Whittles while they talk, and the shavings never stop.",
  "Believes every omen, and sees one in everything.", "Is oddly polite to enemies and rude to friends.", "Hides a soft spot for stray cats.",
];
const BEAST_QUIRKS = [
  "Circles twice before it commits to an attack.", "Flinches at fire but never at steel.", "Watches the weakest-looking party member and ignores the rest.",
  "Goes very still when it is afraid, and strikes when it is cornered.", "Follows a scent trail and will not be drawn off it.", "Growls a warning before it bites, once.",
  "Guards a favourite spot and defends it fiercely.", "Takes food from anyone who drops it, and then follows them.",
];

/** A tiny seeded random generator (mulberry32), so Re-roll is a new seed and a saved seed repeats. */
export function rng(seed) {
  let a = seed >>> 0;
  return () => { a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ (t >>> 15), t | 1); t ^= t + Math.imul(t ^ (t >>> 7), t | 61); return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}
const pick = (r, a) => a[Math.floor(r() * a.length)];
/** A name and a quirk for one actor. Humanoids get a first and last name for their species; creatures get a nickname. */
export function makeIdentity(parsed, seed, base) {
  const r = rng(seed);
  const humanoid = parsed.role || parsed.species || (!parsed.creature && base?.type === "humanoid");
  if (humanoid) {
    const [first, last] = NAMES[SPECIES[parsed.species]?.names ?? "human"];
    return { name: `${pick(r, first)} ${pick(r, last)}`, quirk: pick(r, QUIRKS) };
  }
  return { name: `${pick(r, BEAST_A)}${pick(r, BEAST_B)}`, quirk: pick(r, BEAST_QUIRKS) };
}

// ---------------------------------------------------------------- the plan: everything shown before anything is made

/** Mix the typed overrides over what was parsed. over: { base, cr, count, flavour, size } (empty strings are ignored). */
export function applyOverrides(parsed, over = {}) {
  const p = { ...parsed, extra: [...parsed.extra] };
  if (over.cr !== "" && over.cr != null && Number.isFinite(Number(over.cr))) { p.cr = Number(over.cr); p.level = null; }
  if (over.count) p.count = Math.max(1, Math.min(MAX_GROUP, Math.round(Number(over.count)) || 1));
  if (over.flavour != null && over.flavour !== "") { p.flavour = over.flavour === "none" ? null : over.flavour; p.flavourWord = undefined; }
  if (over.size) p.size = over.size;
  return p;
}

/** The whole preview: what was understood, the base, the target CR, the identity of the first actor and the top tokens. */
export function makePlan(f, list, index) {
  const parsed = applyOverrides(parseRequest(f.text), f.over);
  const { base, candidates, target } = chooseBase(parsed, index, f.over?.base ?? "");
  if (!base) return { parsed, base: null, candidates, tokens: [], target: null, identity: null };
  const cr = target;
  const size = parsed.size ?? base.size;
  const name = (parsed.creature ? [parsed.flavourWord, parsed.creature] : [parsed.flavourWord, base.name]).filter(Boolean).join(" ");
  const tokens = rankTokens(list, {
    exact: [parsed.flavour && parsed.creature ? `${parsed.flavourWord} ${parsed.creature}` : "", base.name, parsed.creature ?? "", parsed.role ?? ""].filter(Boolean),
    words: [parsed.flavourWord, parsed.creature, parsed.role, parsed.species, base.name].filter(Boolean),
    type: base.type, size, cr,
  });
  return { parsed, base, candidates, cr, size, tokens, target, identity: f.identity ? { ...f.identity } : makeIdentity(parsed, f.seed, base), label: name };
}

// ---------------------------------------------------------------- building actors

const sign = (n) => (n >= 0 ? `+${n}` : `${n}`);
const addBonus = (old, n) => { if (!n) return old ?? ""; const o = String(old ?? "").trim(); return o ? `${o} ${n > 0 ? "+" : "-"} ${Math.abs(n)}` : String(n); };

/**
 * Apply the scaling to the copied actor's items in place (attack bonus, flat damage, save DC, an added damage type).
 * Written against dnd5e 6 activities; anything missing is skipped, never invented. Returns how many attacks were
 * changed (for the biography).
 */
export function scaleItems(data, d, flavour) {
  let attacks = 0, saves = 0;
  const flavourPart = () => ({ number: 1, denomination: 6, bonus: "", types: [flavour], custom: { enabled: false, formula: "" }, scaling: { number: 1 } });
  for (const item of data.items ?? []) {
    // A weapon's own damage lives on the item (system.damage.base) and an attack with includeBase rolls it; its
    // activity parts are only riders (a spy's poison). The flat bonus goes once per hit: on the base when it is
    // rolled, else on the first part. The item's base is moved once even if several attacks share it.
    const base = item.system?.damage?.base;
    let baseDone = false;
    for (const act of Object.values(item.system?.activities ?? {})) {
      if (act.type === "attack" && act.attack) {
        act.attack.bonus = addBonus(act.attack.bonus, d.attack);
        const parts = act.damage?.parts ?? [];
        const usesBase = !!act.damage?.includeBase && !!base && (base.number || base.custom?.enabled);
        if (usesBase) { if (!baseDone) { base.bonus = addBonus(base.bonus, d.damage); baseDone = true; } }
        else if (parts.length) parts[0].bonus = addBonus(parts[0].bonus, d.damage);
        if (flavour && (usesBase || parts.length)) (act.damage.parts ??= []).push(flavourPart());
        attacks++;
      } else if (act.type === "save" && act.save) {
        const dc = act.save.dc ?? (act.save.dc = {});
        // A DC worked out from an ability keeps working: its own value plus the shift. (save.dc.bonus exists in
        // dnd5e 6 but is not saved, so the shift goes into a formula.) "initial" means spellcasting on a spell.
        const calc = dc.calculation === "initial" ? (item.type === "spell" ? "spellcasting" : "") : dc.calculation;
        dc.formula = calc && calc !== "custom" ? `${calc === "spellcasting" ? "@attributes.spell.dc" : `@abilities.${calc}.dc`} ${d.dc >= 0 ? "+" : "-"} ${Math.abs(d.dc)}` : addBonus(dc.formula, d.dc);
        dc.calculation = "";
        const parts = act.damage?.parts ?? [];
        if (parts.length) parts[0].bonus = addBonus(parts[0].bonus, d.damage);
        saves++;
      }
    }
  }
  return { attacks, saves };
}

const multiattacks = (data) => (data.items ?? []).some((i) => /multiattack/i.test(i.name)) ? 2 : 1;

/** The biography text: a public line with the quirk, the request, and a GM-only note of every change plus the SRD attribution. */
export function biography(parsed, plan, notes) {
  const extra = parsed.extra.length ? `<p>${esc(shipText(parsed.extra.join(" ")))}</p>` : "";
  return `<p><em>${esc(plan.identity.quirk)}</em></p>${plan.identity.motive ? `<p>${esc(L("Decks.Motive", { motive: plan.identity.motive }))}</p>` : ""}${extra}<section class="secret"><h4>${esc(L("Forge.Notes"))}</h4><p>${esc(L("Forge.Request", { text: shipText(parsed.text) }))}</p><ul>${notes.map((n) => `<li>${esc(n)}</li>`).join("")}</ul><p><small>${esc(ATTRIBUTION)}</small></p></section>`;
}

/** The Vault Forge folder (created on first use). */
export async function forgeFolder() {
  return game.folders.find((x) => x.type === "Actor" && x.name === FOLDER) ?? Folder.create({ name: FOLDER, type: "Actor" });
}

/** The update that fixes an actor's AC: ac.override where the schema has it (dnd5e 6), else flat calculation (dnd5e 5.3). */
export function acUpdate(actor, ac) {
  const schema = actor.system?.schema;
  const hasOverride = schema?.getField ? !!schema.getField("attributes.ac.override") : Number.parseInt(game.system?.version) >= 6;
  return hasOverride ? { "system.attributes.ac.override": ac } : { "system.attributes.ac.calc": "flat", "system.attributes.ac.flat": ac };
}

const SQUARES = { lg: 2, huge: 3, grg: 4 };
/**
 * Make the actors for a plan: copy the SRD base, scale it, name it, write the biography, put the token on. Returns the
 * actors (one per group member). A token that cannot be fetched leaves the actor made, with its message in `warnings`.
 * Group requests with a leader word make the first member the leader (a step above the rest).
 */
export async function createActors(f, plan, list, { choose = null, track = null } = {}) {
  const pack = game.packs.get(PACK);
  const doc = await pack.getDocument(plan.base.id);
  const token = plan.tokens.find((r) => r.c.slug === choose)?.c ?? plan.tokens[0]?.c;
  const made = [], warnings = [];
  const folderId = (await forgeFolder()).id;
  for (let i = 0; i < plan.parsed.count; i++) {
    const leader = plan.parsed.count > 1 && plan.parsed.leader && i === 0;
    const parsed = plan.parsed.count > 1 && plan.parsed.leader ? { ...plan.parsed, shift: i === 0 ? plan.parsed.shift : 0 } : plan.parsed;
    const cr = parsed === plan.parsed ? plan.target : targetCr(parsed, plan.base.cr);
    const data = doc.toObject();
    delete data._id;
    const d = scaleDeltas(plan.base.cr, cr, multiattacks(data));
    const id = i === 0 && f.identity ? f.identity : makeIdentity(parsed, f.seed + i * 7919, plan.base);
    const counts = scaleItems(data, d, plan.parsed.flavour);
    const notes = [
      L("Forge.Base", { base: plan.base.name, from: crLabel(plan.base.cr), to: crLabel(d.cr) }),
      ...(d.capped ? [L("Forge.Capped", { max: MAX_SHIFT })] : []),
      L("Forge.Delta", { hp: sign(d.hp), ac: sign(d.ac), attack: sign(d.attack), dc: sign(d.dc), damage: sign(d.damage) }),
      ...(counts.attacks || counts.saves ? [L("Forge.Counts", counts)] : []),
      ...(plan.parsed.flavour ? [L("Forge.Flavour", { type: plan.parsed.flavour })] : []),
      ...(leader ? [L("Forge.Leader")] : []),
      ...(plan.size !== plan.base.size ? [L("Forge.Size", { size: plan.size })] : []),
    ];
    data.name = id.name;
    data.folder = folderId;
    foundry.utils.setProperty(data, "system.details.cr", d.cr);
    foundry.utils.setProperty(data, "system.details.biography.value", biography(plan.parsed, { identity: id }, notes));
    foundry.utils.setProperty(data, `flags.${ID}.forge`, { request: shipText(plan.parsed.text), base: plan.base.name, seed: f.seed + i * 7919, cr: d.cr });
    if (DARK_ELF.has(plan.parsed.species)) foundry.utils.setProperty(data, "system.details.type.subtype", "Elf (dark elf)");
    if (plan.parsed.flavour) {
      const dr = new Set(foundry.utils.getProperty(data, "system.traits.dr.value") ?? []);
      dr.add(plan.parsed.flavour);
      foundry.utils.setProperty(data, "system.traits.dr.value", [...dr]);
    }
    if (plan.size !== plan.base.size) {
      foundry.utils.setProperty(data, "system.traits.size", plan.size);
      const sq = SQUARES[plan.size] ?? 1;
      foundry.utils.setProperty(data, "prototypeToken.width", sq); foundry.utils.setProperty(data, "prototypeToken.height", sq);
    }
    const actor = await Actor.create(data);
    track?.push(actor.id);
    // Hit points and armour class are worked out by dnd5e from the copy, so they are moved after it exists. dnd5e 6 keeps a
    // fixed AC in ac.override; dnd5e 5.3 has no such field and uses ac.calc "flat" with ac.flat.
    const hp = Math.max(1, Math.round((actor.system?.attributes?.hp?.max ?? 1) + d.hp));
    const ac = Math.max(1, Math.round((actor.system?.attributes?.ac?.value ?? 10) + d.ac));
    await actor.update({ "system.attributes.hp.max": hp, "system.attributes.hp.value": hp, "system.attributes.hp.formula": "", ...acUpdate(actor, ac) });
    if (token) {
      try {
        if (!isDownloaded(token, await downloaded())) await download(token);
        await applyArt(token, actor, [], await downloaded());
      } catch (e) { warnings.push(e.message ?? String(e)); }
    }
    made.push(actor);
  }
  return { actors: made, warnings, token };
}

// ---------------------------------------------------------------- the tab

export const newForge = () => ({ text: "", over: {}, seed: Math.floor(Math.random() * 2 ** 31), pick: null, last: [], msg: "", shown: "", rnd: {}, npc: null, identity: null });

/** Everything the tab needs for one render (loads the compendium index). */
export async function prepareForge(f, list) {
  const index = await loadIndex();
  return { index, plan: f.text.trim() ? makePlan(f, list, index) : null };
}

const SIZES = ["tiny", "sm", "med", "lg", "huge", "grg"];
export function forgeTab(f, prep, busy) {
  const off = busy ? "disabled" : "", plan = prep.plan, p = plan?.parsed;
  const chips = plan ? `<fieldset class="ddt-forge-chips"><legend>${esc(L("Forge.Understood"))}</legend>
      <label>${esc(L("Forge.Chip.Base"))}<input type="text" list="ddt-forge-bases" data-forge="base" value="${esc(f.over.base ?? plan.base?.name ?? "")}" ${off}></label>
      <label>${esc(L("Forge.Chip.Cr"))}<input type="text" size="5" data-forge="cr" value="${esc(f.over.cr ?? (plan.target != null ? crLabel(plan.target) : ""))}" ${off}></label>
      <label>${esc(L("Forge.Chip.Count"))}<input type="number" min="1" max="${MAX_GROUP}" data-forge="count" value="${p.count}" ${off}></label>
      <label>${esc(L("Forge.Chip.Flavour"))}<select data-forge="flavour" ${off}><option value="none">${esc(L("Forge.None"))}</option>${[...new Set(Object.values(FLAVOUR))].sort().map((t) => `<option value="${t}" ${p.flavour === t ? "selected" : ""}>${esc(t)}</option>`).join("")}</select></label>
      <label>${esc(L("Forge.Chip.Size"))}<select data-forge="size" ${off}>${SIZES.map((s) => `<option value="${s}" ${(plan.size ?? "med") === s ? "selected" : ""}>${esc(s)}</option>`).join("")}</select></label>
      <datalist id="ddt-forge-bases">${prep.index.map((e) => `<option value="${esc(e.name)}"></option>`).join("")}</datalist>
      ${p.extra.length ? `<p class="ddt-forge-kept">${esc(L("Forge.Kept", { words: p.extra.join(" ") }))}</p>` : ""}
    </fieldset>` : "";
  const noBase = plan && !plan.base ? `<p class="ddt-forge-warn">${esc(L("Forge.NoBase"))}</p>` : "";
  const toks = plan?.base ? `<fieldset><legend>${esc(L("Forge.Tokens"))}</legend>
      <p>${esc(L("Forge.Preview", { name: plan.identity.name, base: plan.base.name, cr: crLabel(plan.target), size: plan.size }))}</p>
      ${plan.tokens.length ? `${plan.tokens.fallback ? `<p class="ddt-forge-warn">${esc(L("Forge.Closest", { name: plan.tokens[0].c.name }))}</p>` : ""}
      <div class="ddt-vault-grid ddt-forge-grid">${plan.tokens.map((r, i) => `<button type="button" class="ddt-forge-pick" data-forge-pick="${esc(r.c.slug)}" aria-pressed="${(f.pick ?? plan.tokens[0].c.slug) === r.c.slug}" ${off}><img class="ddt-vault-card-art" src="${esc(thumbOf(r.c))}" alt=""><span>${esc(r.c.name)}${i === 0 && r.exact ? ` · ${esc(L("Forge.Exact"))}` : ""}</span></button>`).join("")}</div>`
      : `<p class="ddt-forge-warn">${esc(L("Forge.NoToken"))}</p>`}</fieldset>` : "";
  return `<section class="ddt-forge"><p>${esc(L("Forge.Intro"))}</p>
    <div class="ddt-forge-ask"><input type="text" data-forge="text" aria-label="${esc(L("Forge.Tab"))}: ${esc(L("Forge.Placeholder"))}" value="${esc(f.text)}" placeholder="${esc(L("Forge.Placeholder"))}" ${off}>
      <button type="button" data-forge-act="preview" ${off}><i class="fa-solid fa-eye" inert></i> ${esc(L("Forge.PreviewButton"))}</button>
      <button type="button" data-forge-act="random" ${off}><i class="fa-solid fa-dice" inert></i> ${esc(L("Npc.Roll"))}</button></div>
    ${rollOptionsHtml(f, off)}${npcPreviewHtml(f, off)}${chips}${noBase}${toks}
    <div class="ddt-forge-actions ddt-vault-actrow">
      <button type="button" class="ddt-vault-primary" data-forge-act="create" ${plan?.base ? off : "disabled"}><i class="fa-solid fa-hammer" inert></i> ${esc(L("Forge.Create"))}</button>
      <button type="button" data-forge-act="reroll" ${plan?.base ? off : "disabled"}><i class="fa-solid fa-dice" inert></i> ${esc(L("Forge.Reroll"))}</button>
      <button type="button" data-forge-act="undo" ${f.last.length ? off : "disabled"}><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Forge.Undo", { count: f.last.length }))}</button>
    </div>
    ${f.msg ? `<p class="ddt-forge-msg" role="status">${esc(f.msg)}</p>` : ""}
    <p class="ddt-forge-later">${esc(L("Forge.Later"))}</p></section>`;
}

/** A typed change in the tab. Returns true when the window should re-render. */
export function forgeInput(f, el, type) {
  const key = el.dataset.forge;
  // Typing only stores the text (the window is not re-rendered on blur, which would swallow a click on a button);
  // Preview, Enter and Create read it from the state.
  if (key === "text") { if (type === "input" && el.value !== f.text) { f.text = el.value; f.over = {}; f.pick = null; clearNpc(f); } return false; }
  if (type !== "change") return false;
  if (key?.startsWith("rnd-")) return rollOption(f, key, el.value) && false;
  f.over[key] = key === "cr" ? parseCrText(el.value) : el.value;
  if (key === "base") f.pick = null;
  return true;
}
/** "1/2", "0.5" and "3" all read as CR numbers; anything else is ignored (kept as an empty override). */
export function parseCrText(s) {
  const m = String(s).trim().match(/^(\d+)\/(\d+)$/);
  const v = m ? Number(m[1]) / Number(m[2]) : Number(s);
  return Number.isFinite(v) && String(s).trim() !== "" && v >= 0 && v <= 30 ? v : "";
}

/** Delete the actors made last. */
export async function undo(f) {
  let n = 0;
  for (const id of f.last) { const a = game.actors.get(id); if (a) { await a.delete(); n++; } }
  f.last = [];
  return n;
}

/** A click in the tab (preview, pick a token, create, re-roll, undo). */
export async function forgeClick(f, b, list) {
  if (b.dataset.forgePick) { f.pick = b.dataset.forgePick; return; }
  const act = b.dataset.forgeAct;
  if (act === "preview") { f.msg = ""; return; }
  if (act === "random") { rollNpc(f); return; }
  if (act === "npc-copy") { if (f.npc) await copyCard(f); return; }
  if (act === "undo") { const n = await undo(f); f.msg = L("Forge.Undone", { count: n }); return; }
  const index = await loadIndex();
  if (act === "reroll" && !f.last.length) { if (f.npc) rollNpc(f); else f.seed = Math.floor(Math.random() * 2 ** 31); f.msg = ""; return; } // nothing made yet: a new seed only changes the preview name
  if (act === "create" || act === "reroll") {
    // The new set is made first and tracked as it goes; the old set is removed only once the new one is complete.
    const prev = act === "reroll" ? f.last : [], fresh = [];
    let done = false;
    try {
      if (act === "reroll") { if (f.npc) rollNpc(f); else f.seed = Math.floor(Math.random() * 2 ** 31); }
      const plan = makePlan(f, list, index);
      if (!plan.base) { f.msg = L("Forge.NoBase"); done = true; return; }
      const { actors, warnings, token } = await createActors(f, plan, list, { choose: f.pick, track: fresh });
      if (f.npc && actors[0]) await applyCard(actors[0], f.npc);
      if (prev.length) { f.last = prev; await undo(f); }
      f.last = fresh; done = true;
      // The next Create gets new names (the set just made keeps its seeds in its flags); Re-roll still replaces it.
      if (act === "create") f.seed = Math.floor(Math.random() * 2 ** 31);
      f.msg = [L("Forge.Made", { count: actors.length, names: actors.map((a) => a.name).join(", "), token: token?.name ?? "-" }), ...warnings].join(" ");
    } finally { if (!done) f.last = [...prev, ...fresh]; }
  }
}

export const FORGE_STYLE = `
.ddt-forge { display:flex; flex-direction:column; gap:12px; padding:14px; overflow:auto; height:100%; }
.ddt-forge-ask { display:flex; gap:8px; } .ddt-forge-ask input { flex:1; }
.ddt-forge-chips { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:end; }
.ddt-forge-chips label { display:flex; flex-direction:column; gap:2px; font-size:12px; }
.ddt-forge-kept, .ddt-forge-later { flex-basis:100%; margin:0; font-size:12px; opacity:.8; }
.ddt-forge-grid { display:flex; flex-wrap:wrap; gap:10px; }
/* .ddt-forge-grid in front: the Vault's ".ddt-vault-grid button" (width:100%) would otherwise win. */
.ddt-forge-grid .ddt-forge-pick { display:flex; flex-direction:column; align-items:center; gap:4px; width:120px; height:auto !important; padding:6px !important; }
.ddt-forge-grid .ddt-forge-pick[aria-pressed="true"] { border-color:#f0d08c !important; background:#2b2620 !important; }
.ddt-forge-grid .ddt-forge-pick img { width:96px; height:96px; object-fit:contain; }
.ddt-forge-actions { display:flex; gap:8px; }
.ddt-forge-npc ul { margin:0; }
.ddt-forge-warn { color:#e8b86a; margin:0; } .ddt-forge-msg { margin:0; }
`;

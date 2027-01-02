/**
 * Advanced > Toolkit > Name generator: lists of ten names for a people (human regions, dwarf, elf, halfling, gnome, orc, tiefling,
 * dragonborn) or a place (tavern, village, shop, ship), for any, feminine or masculine names. Click a name to copy it, pin favourites,
 * generate more, or start a blank NPC actor with a name (GM only).
 *
 * Every syllable and word below is our own, and names are built by a seeded random draw, so nothing is copied from a book, D&D Beyond
 * or another generator; the peoples are only SRD race names used as categories. A small blocklist keeps out real-world offensive
 * words and other people's trademarked names. Everything above the "Foundry side" line is pure.
 */
import { L, esc } from "./catalog.mjs";
import { rng } from "./forge.mjs";

export const PEOPLES = ["human-north", "human-coast", "human-south", "dwarf", "elf", "halfling", "gnome", "orc", "tiefling", "dragonborn"];
export const PLACES = ["tavern", "village", "shop", "ship"];
export const STYLES = [...PEOPLES, ...PLACES];
export const GENDERS = ["any", "feminine", "masculine"];
export const COUNT = 10;

/** Lowercase fragments that never appear in a generated name: real-world slurs and insults, and other people's characters and gods. */
export const BLOCKLIST = ["hitler", "nazi", "stalin", "satan", "fuck", "shit", "cunt", "whore", "nigg", "fagg", "retard", "rape", "slut", "paki", "chink", "spic", "kike", "gandalf", "frodo", "elrond", "legolas", "drizzt", "elminster", "strahd", "vecna", "tiamat", "bahamut", "harry potter", "pikachu"];
export const blocked = (name) => { const n = String(name).toLowerCase().replace(/[^a-z]/g, ""); return BLOCKLIST.some((b) => n.includes(b.replace(/[^a-z]/g, ""))); };

const cap = (s) => s.split(" ").map((w, i) => (i > 0 && (w === "of" || w === "the") ? w : w.charAt(0).toUpperCase() + w.slice(1))).join(" ");
const pickOf = (r, list) => list[Math.floor(r() * list.length)];
const join = (r, parts) => parts.map((p) => pickOf(r, p)).join("");

/** Person styles: given names by gender, and a family, clan or by-name pattern. Each pattern is a list of part lists, one picked from each. */
const PERSON = {
  "human-north": { f: [["Asg", "Bri", "Hel", "Ing", "Sig", "Thyr", "Vel", "Ydd"], ["a", "e", "i", "ri", "vi"], ["", "da", "la", "nn", "ld"]], m: [["Bjor", "Cal", "Dag", "Eir", "Hald", "Orm", "Rag", "Tor"], ["a", "e", "i", "o"], ["n", "r", "lf", "rd", "k"]], family: [["Frost", "Oak", "Grey", "Storm", "Wolf", "Hill", "Ash"], ["hale", "ward", "born", "gard", "mark", "wick"]] },
  "human-coast": { f: [["Mar", "Cor", "Sel", "Lor", "Mir", "Ner", "Tal", "Vay"], ["a", "e", "i", "io"], ["ssa", "na", "lie", "nta", "ra"]], m: [["Mar", "Cas", "Lor", "Pell", "Ren", "Tav", "Bas", "Ian"], ["i", "o", "e", "a"], ["n", "s", "rro", "th", "no"]], family: [["Salt", "Wave", "Harbor", "Tide", "Reef", "Gull", "Net"], ["wright", "haven", "mouth", "keep", "ford", "reach"]] },
  "human-south": { f: [["Zah", "Amr", "Sab", "Yas", "Nad", "Kal", "Ish", "Rah"], ["i", "a", "e", "u"], ["ra", "ya", "la", "mi", "neh"]], m: [["Tam", "Kas", "Jar", "Nad", "Haz", "Bah", "Idr", "Sar"], ["i", "a", "u", "e"], ["m", "d", "r", "dan", "zim"]], family: [["Sand", "Sun", "Dune", "Palm", "Amber", "Sage"], ["walker", "caller", "born", "weaver", "dancer", "singer"]] },
  dwarf: { f: [["Bar", "Dag", "Gun", "Hel", "Kri", "Rud", "Thor", "Vis"], ["a", "i", "ri", "ga", "dis"], ["", "h", "ra", "wyn", "dra"]], m: [["Bor", "Dur", "Gra", "Thor", "Krag", "Bal", "Dra", "Har"], ["in", "ak", "um", "dok", "ri", "gar"], ["", "n", "k", "dur"]], family: [["Stone", "Iron", "Deep", "Gold", "Anvil", "Ember", "Rock"], ["hand", "beard", "forge", "delver", "fist", "brow", "helm"]] },
  elf: { f: [["Ael", "Ili", "Lae", "Mir", "Nae", "Sil", "Tha", "Vae"], ["ra", "ni", "lu", "the", "li"], ["", "ith", "ael", "wyn", "ria"]], m: [["Aer", "Cal", "Eld", "Fae", "Lor", "Ryl", "Tar", "Val"], ["i", "a", "e", "o"], ["n", "thil", "ran", "dor", "len"]], family: [["Moon", "Star", "Dawn", "Leaf", "Silver", "Dusk", "Wind"], ["whisper", "song", "bloom", "glade", "shade", "dancer"]] },
  halfling: { f: [["Pip", "Rosi", "Tilly", "Bel", "Mara", "Cora", "Lil", "Wen"], ["a", "e", "i", "ie"], ["", "bell", "wyn", "na", "ry"]], m: [["Bo", "Fen", "Hob", "Merr", "Pod", "Tob", "Wil", "Cob"], ["o", "a", "i", "y"], ["", "n", "by", "ric", "ton"]], family: [["Green", "Brook", "Tea", "Under", "Bramble", "Honey", "Apple"], ["bottom", "foot", "hill", "barrel", "wick", "thistle"]] },
  gnome: { f: [["Nim", "Fizz", "Zan", "Bim", "Tin", "Pip", "Quill", "Wib"], ["a", "e", "i", "o"], ["ka", "ble", "zy", "ra", "bee"]], m: [["Gim", "Fon", "Zib", "Bor", "Nack", "Orr", "Tink", "Wim"], ["i", "o", "a", "u"], ["ble", "kin", "zle", "bit", "dy"]], family: [["Cog", "Spark", "Whistle", "Copper", "Gear", "Fuse", "Lens"], ["wick", "spinner", "snap", "weaver", "tinker", "pocket"]] },
  orc: { f: [["Gra", "Mor", "Sha", "Ug", "Yag", "Bru", "Zar", "Ork"], ["sh", "g", "k", "zh"], ["a", "ka", "ra", "ah", "ga"]], m: [["Gor", "Mok", "Shar", "Ugg", "Zug", "Krag", "Dur", "Thok"], ["a", "u", "o", "ar"], ["k", "g", "th", "gash", "zog"]], family: [["Bone", "Blood", "Skull", "Iron", "Black", "Red"], ["fang", "hide", "maw", "axe", "tusk", "breaker"]] },
  tiefling: { f: [["Ari", "Cal", "Ize", "Lil", "Mal", "Nyx", "Sera", "Vel"], ["a", "e", "i", "o"], ["ssa", "thra", "lia", "vet", "ris"]], m: [["Ash", "Dam", "Kor", "Lev", "Mor", "Rex", "Zar", "Vil"], ["e", "a", "i", "o"], ["ius", "mon", "thas", "rek", "dan"]], family: [["Ember", "Cinder", "Thorn", "Night", "Velvet", "Ash"], ["crest", "bane", "song", "mark", "veil", "brand"]] },
  dragonborn: { f: [["Ark", "Bal", "Dra", "Hes", "Kav", "Nal", "Sor", "Tha"], ["a", "i", "e", "ae"], ["ra", "sha", "na", "ith", "ix"]], m: [["Bah", "Dor", "Ghe", "Kri", "Med", "Rho", "Tor", "Var"], ["a", "o", "e", "i"], ["rn", "kan", "shk", "thar", "dax"]], family: [["Clan "], ["Vorn", "Sethra", "Khal", "Dras", "Ixel", "Torak", "Myrr"]] },
};

/** Place styles: each gives a few patterns; a pattern is a list of part lists, joined with spaces (a village pattern marked tight is one word). */
const PLACE = {
  tavern: [[["The"], ["Gilded", "Sleepy", "Crooked", "Laughing", "Rusty", "Merry", "Drowsy", "Copper", "Hollow", "Wandering", "Lucky", "Broken"], ["Goose", "Lantern", "Anvil", "Barrel", "Kettle", "Badger", "Crown", "Wheel", "Stag", "Spoon", "Acorn", "Heron"]], [["The"], ["Tipsy", "Jolly", "Grumbling", "Singing"], ["Mule", "Fiddle", "Oar", "Tankard", "Rooster"]], [["The"], ["Last", "First", "Half", "Third"], ["Hearth", "Cask", "Candle", "Mile", "Bell"]]],
  village: [Object.assign([["Ash", "Bram", "Cold", "Dun", "Elder", "Fen", "Green", "Hollow", "Mill", "Oak", "Red", "Stone", "Thorn", "Wil"], ["brook", "ford", "wick", "ton", "haven", "dale", "field", "mere", "stead", "bury", "combe", "ham"]], { tight: true }), [["Upper", "Lower", "Little", "Old", "North", "East"], ["Brook", "Marsh", "Hollow", "Crossing", "Meadow", "Barrow"]]],
  shop: [[["Mira's", "Tobin's", "Old Hob's", "Widow Penn's", "Grindle's", "Sabel's", "Brannock's", "Fenwick's", "Odd Nell's"], ["Curios", "Candles", "Provisions", "Ironmongery", "Remedies", "Tackle", "Threads", "Boots", "Oddments", "Saddlery"]], [["The"], ["Tin", "Silver", "Tidy", "Brass", "Whistling", "Patient"], ["Needle", "Kettle", "Hammer", "Basket", "Lamp", "Scale"]]],
  ship: [[["The"], ["Swift", "Proud", "Grey", "Restless", "Salt", "Merry", "Stubborn", "Silent", "Golden", "Bold"], ["Heron", "Gull", "Marten", "Lantern", "Tern", "Widow", "Compass", "Otter", "Anchor", "Comet"]], [["Lady", "Sea", "Storm", "Wind", "Tide"], ["of the"], ["Reach", "Shoals", "Morning", "Long Road", "Low Fog", "North"]]],
};

/** One name. r: the random source; gender: "any" picks a side at random. */
export function oneName(style, gender, r) {
  if (PLACE[style]) { const pat = pickOf(r, PLACE[style]); return cap(pat.map((p) => pickOf(r, p)).join(pat.tight ? "" : " ")); }
  const p = PERSON[style];
  if (!p) return "";
  const g = gender === "feminine" ? "f" : gender === "masculine" ? "m" : r() < 0.5 ? "f" : "m";
  const given = cap(join(r, p[g]));
  const fam = join(r, p.family);
  return style === "dragonborn" ? `${given} ${fam}` : `${given} ${cap(fam)}`;
}

/** n unique names for a style and gender, deterministic for a seed; none on the blocklist or in exclude. */
export function generateNames({ style = "human-north", gender = "any", count = COUNT, seed = 1, exclude = [] } = {}) {
  if (!STYLES.includes(style)) style = "human-north";
  const r = rng(Number(seed) >>> 0), seen = new Set(exclude.map((x) => x.toLowerCase())), out = [];
  for (let tries = 0; out.length < count && tries < count * 40; tries++) {
    const name = oneName(style, GENDERS.includes(gender) ? gender : "any", r);
    if (!name || blocked(name) || seen.has(name.toLowerCase())) continue;
    seen.add(name.toLowerCase()); out.push(name);
  }
  return out;
}

/* ---------------------------------------------------------------- the window */

export const newNames = () => ({ style: "human-north", gender: "any", seed: Math.floor(Math.random() * 2 ** 31), list: [], pinned: [], msg: "" });
/** Make or extend the list: "more" keeps the pinned names and draws ten fresh ones beside them. */
export function refill(s, more = true) {
  s.seed = (s.seed * 1664525 + 1013904223) >>> 0;
  s.list = generateNames({ style: s.style, gender: s.gender, seed: s.seed, exclude: s.pinned, count: COUNT });
  if (!more) s.pinned = [];
}

export function namesTab(s, { gm = true, busy = false } = {}) {
  if (!s.list.length) refill(s);
  const off = busy ? "disabled" : "", person = PEOPLES.includes(s.style);
  const row = (n, pinned) => `<li class="ddt-nm-row"><button type="button" class="ddt-nm-name" data-names-act="copy" data-name="${esc(n)}" title="${esc(L("Names.CopyHint"))}">${esc(n)}</button>
    <button type="button" data-names-act="pin" data-name="${esc(n)}" aria-pressed="${pinned}" aria-label="${esc(L(pinned ? "Names.UnpinAria" : "Names.PinAria", { name: n }))}"><i class="fa-solid fa-thumbtack" inert></i></button>
    ${gm && person ? `<button type="button" data-names-act="npc" data-name="${esc(n)}" ${off} aria-label="${esc(L("Names.NpcAria", { name: n }))}"><i class="fa-solid fa-user-plus" inert></i> ${esc(L("Names.Npc"))}</button>` : ""}</li>`;
  return `<section class="ddt-vault-names">
    <p>${esc(L("Names.Intro"))}</p>
    <div class="ddt-it-head"><label>${esc(L("Names.StyleLabel"))}<select data-names="style"><optgroup label="${esc(L("Names.Peoples"))}">${PEOPLES.map((k) => `<option value="${k}"${s.style === k ? " selected" : ""}>${esc(L(`Names.Style.${k}`))}</option>`).join("")}</optgroup><optgroup label="${esc(L("Names.Places"))}">${PLACES.map((k) => `<option value="${k}"${s.style === k ? " selected" : ""}>${esc(L(`Names.Style.${k}`))}</option>`).join("")}</optgroup></select></label>
      ${person ? `<label>${esc(L("Names.GenderLabel"))}<select data-names="gender">${GENDERS.map((k) => `<option value="${k}"${s.gender === k ? " selected" : ""}>${esc(L(`Names.Gender.${k}`))}</option>`).join("")}</select></label>` : ""}
      <button type="button" class="ddt-vault-primary" data-names-act="more" ${off}><i class="fa-solid fa-dice" inert></i> ${esc(L("Names.More"))}</button></div>
    ${s.pinned.length ? `<h3>${esc(L("Names.Pinned"))}</h3><ul class="ddt-nm-list">${s.pinned.map((n) => row(n, true)).join("")}</ul>` : ""}
    <h3>${esc(L("Names.Heading"))}</h3><ul class="ddt-nm-list">${s.list.map((n) => row(n, false)).join("")}</ul>
    <p class="hint" role="status" aria-live="polite">${esc(s.msg)}</p>
  </section>`;
}

export function namesInput(s, el) {
  const k = el.dataset.names;
  if (k === "style") { s.style = STYLES.includes(el.value) ? el.value : s.style; s.list = []; return true; }
  if (k === "gender") { s.gender = GENDERS.includes(el.value) ? el.value : "any"; s.list = []; return true; }
  return false;
}

export const NAMES_STYLE = `
.ddt-vault-names { display:flex; flex-direction:column; gap:10px; padding:14px; overflow:auto; min-height:0; }
.ddt-vault-names h3 { margin:0; border:0; font-size:17px; color:var(--brass); }
.ddt-nm-list { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fill, minmax(320px, 1fr)); gap:6px; }
.ddt-nm-row { display:flex; gap:6px; align-items:center; }
.ddt-vault-root .ddt-nm-row .ddt-nm-name { flex:1; text-align:left; font-size:15px; }
.ddt-vault-root .ddt-nm-row button[aria-pressed="true"] { border-color:var(--brass); color:var(--brass-hi); }
`;

/* ---------------------------------------------------------------- Foundry side */

/** A click in the tab. Returns true when the window should draw again. deps (tests): { copy, notify, Actor, user }. */
export async function namesClick(s, b, deps = {}) {
  const act = b.dataset.namesAct, name = b.dataset.name;
  if (act === "more") { refill(s); return true; }
  if (act === "pin") { s.pinned = s.pinned.includes(name) ? s.pinned.filter((n) => n !== name) : [...s.pinned, name]; return true; }
  if (act === "copy") {
    const ok = await (deps.copy ?? ((t) => game.clipboard.copyPlainText(t).then(() => true, () => false)))(name);
    s.msg = L(ok ? "Names.Copied" : "Names.CopyBlocked", { name });
    return true;
  }
  if (act === "npc") {
    if (!(deps.user ?? game.user).isGM) { s.msg = L("Names.GmOnly"); return true; }
    const actor = await (deps.Actor ?? getDocumentClass("Actor")).create({ name, type: "npc", flags: { "ddt-vault": { generatedName: true } } });
    s.msg = L("Names.Made", { name: actor?.name ?? name });
    return true;
  }
  return false;
}

/**
 * The Forge's "Roll a random NPC" button: a card for a person the party meets - name, role, appearance, personality, voice, what they
 * want, a GM-only secret and a rumour - from options (people, names, role, attitude, level). The roll fills the Forge's normal preview,
 * so Create, Re-roll and Undo work as they always do; the card goes into the biography with the secret in its GM-only part.
 *
 * Every word below is our own, drawn by a seeded random generator, so the same seed gives the same card. Names come from names.mjs.
 * The pure card logic comes first; the Forge wiring is below it.
 */
import { L, esc } from "./catalog.mjs";
import { rng } from "./forge.mjs";
import { PEOPLES, GENDERS, generateNames } from "./names.mjs";

export const ROLES = ["innkeeper", "merchant", "guard", "priest", "smuggler", "scout", "mage", "noble", "farmer", "sailor", "healer", "bandit"];
export const ATTITUDES = ["friendly", "neutral", "wary", "hostile"];
export const LINES = ["name", "role", "appearance", "personality", "voice", "motive", "secret", "rumour"];
/** The Forge's own words for a role, which choose the SRD base (Commoner, Guard, Noble, Priest Acolyte, Spy, Scout, Mage, Bandit Captain ...). */
export const FORGE_WORD = { innkeeper: "innkeeper", merchant: "merchant", guard: "guard", priest: "priest", smuggler: "smuggler", scout: "scout", mage: "mage", noble: "noble", farmer: "farmer", sailor: "commoner", healer: "healer", bandit: "bandit captain" };
export const LEVELS = [1, 20];
const clampLevel = (v) => Math.max(LEVELS[0], Math.min(LEVELS[1], Math.round(Number(v)) || 3));
const SPECIES = { "human-north": "human", "human-coast": "human", "human-south": "human", dwarf: "dwarf", elf: "elf", halfling: "halfling", gnome: "gnome", orc: "orc", tiefling: "tiefling", dragonborn: "dragonborn" };
export const speciesOf = (style) => SPECIES[style] ?? "human";

const pick = (r, a) => a[Math.floor(r() * a.length)];

const AGE = ["young", "middle-aged", "weathered", "grey-haired", "elderly", "barely grown"];
const BUILD = ["lean", "broad-shouldered", "short and stocky", "tall and stooped", "wiry", "round and cheerful", "slight", "heavy-set"];
const FEATURE = ["with a crooked nose", "with ink-stained fingers", "with a scar across one eyebrow", "with a streak of white in the hair", "who never quite meets your eye", "with a gap-toothed grin", "with calloused, cracked hands", "with mismatched boots", "with a braid threaded with little bells", "with a faded tattoo on one wrist", "with sharp, watchful eyes", "who is always brushing something off a sleeve"];
const DRESS = ["a patched travelling coat", "a spotless apron", "a borrowed-looking cloak", "a good coat worn thin at the cuffs", "layers of wool against the cold", "a bright scarf and dull everything else", "a leather vest over rolled sleeves", "robes hemmed with mud", "a fine hat that does not suit them", "a belt hung with keys"];

const PERSONALITY = {
  friendly: ["Talks to strangers as if they were old friends.", "Laughs easily and remembers every name.", "Offers food before asking anything.", "Cannot help giving advice nobody wanted.", "Warm, a little nosy, and proud of the town."],
  neutral: ["Polite, practical, and watching the clock.", "Answers exactly what is asked and not a word more.", "Weighs every favour before granting it.", "Calm in a crisis and bored otherwise.", "Has opinions, and keeps most of them."],
  wary: ["Keeps one hand near the door.", "Answers questions with questions.", "Lowers their voice whenever anyone walks past.", "Assumes everyone wants something.", "Polite in the way of someone keeping score."],
  hostile: ["Looks for an insult in every greeting.", "Speaks in short, flat sentences and means the threats.", "Blames outsiders first and asks later.", "Smiles only when something goes wrong for someone else.", "Has run out of patience and is not hiding it."],
};
const VOICE = ["Speaks very quietly, so you lean in.", "Hums under their breath between sentences.", "Talks fast, then repeats the important part slowly.", "Ends every sentence as if it were a question.", "Uses sailing words for everything.", "Counts things on their fingers while talking.", "Has a laugh that arrives a moment too late.", "Never uses your name, always a nickname.", "Speaks in a slow drawl and never hurries.", "Taps the table twice before saying anything important.", "Whispers the bad news and shouts the good.", "Says 'as it happens' before every lie."];

const ROLE = {
  innkeeper: { work: "keeps a tavern", motive: ["Wants the roof repaired before winter, and a reason to refuse the landlord.", "Wants a steady crowd and no more fights that break the furniture."], secret: ["Lets a hunted traveller sleep in the cellar and tells no one.", "Waters the good ale and knows it shows.", "Owes more to a lender than the tavern is worth."], rumour: ["They say the cellar has a door nobody opens.", "They say the last owner left in the night and took the till.", "They say the soup is better when they are angry."] },
  merchant: { work: "trades goods on the road", motive: ["Wants a safe escort for one very valuable crate.", "Wants to buy out a rival before the fair."], secret: ["Some of the stock was never paid for.", "Carries a sealed letter they have been told not to read.", "Is quietly selling information as well as goods."], rumour: ["They say every price depends on who is asking.", "They say a caravan of theirs vanished last spring.", "They say the lucky charm on their wagon is the real product."] },
  guard: { work: "stands watch for the town", motive: ["Wants to be promoted out of the night shift.", "Wants someone to take the unsolved theft off their hands."], secret: ["Looks away for a small fee, and has for years.", "Lost the keys to a cell and has been covering it up.", "Has been ordered to report on visitors and dislikes it."], rumour: ["They say the captain never leaves the barracks after dark.", "They say this one has never once drawn a sword.", "They say the gate sticks on purpose."] },
  priest: { work: "tends a small shrine", motive: ["Wants to finish the shrine's bell before the festival.", "Wants the village to forgive an old quarrel."], secret: ["Has started to doubt, and prays louder because of it.", "Hides a relic that is not supposed to leave its vault.", "Knows a confession that would ruin someone important."], rumour: ["They say the shrine's candles never quite go out.", "They say the last priest walked into the hills and did not return.", "They say blessings from this one arrive with a bill."] },
  smuggler: { work: "moves goods nobody admits to", motive: ["Wants one last run to pay off a debt.", "Wants a new route, now that the old one has been watched."], secret: ["The next shipment is not what the buyer expects.", "Works for the very person trying to catch them.", "Keeps a hiding place beneath a very ordinary floor."], rumour: ["They say the boats leave on moonless nights.", "They say a certain barrel has a false bottom.", "They say the toll-keeper is a cousin."] },
  scout: { work: "reads trails and weather", motive: ["Wants to find out what scared the deer out of the valley.", "Wants paying work that does not involve soldiers."], secret: ["Saw something in the hills and told no one what.", "Sells maps that are slightly wrong on purpose.", "Is being followed and has not decided by whom."], rumour: ["They say they can tell rain a day early by smell.", "They say they once walked out of a fog that killed the rest of a patrol.", "They say they talk to crows."] },
  mage: { work: "studies odd lore", motive: ["Wants a rare component that only one stall sells.", "Wants an apprentice who does not ask why."], secret: ["An experiment is still running in the back room.", "Borrowed a book and cannot return it.", "Is afraid of what they have been summoning in dreams."], rumour: ["They say the tower's lights change colour by the week.", "They say they turned an old rival into a garden ornament.", "They say their cat is not a cat."] },
  noble: { work: "holds land and a name", motive: ["Wants a favour that leaves no paper trail.", "Wants an heir who can be trusted with the estate."], secret: ["The family fortune is mostly borrowed.", "An heir is missing and nobody may say so.", "Has promised the same thing to two people."], rumour: ["They say the old manor has rooms that are not on any plan.", "They say the family name is newer than its coat of arms.", "They say every servant is paid to keep quiet."] },
  farmer: { work: "works the fields", motive: ["Wants the harvest in before the weather turns.", "Wants whatever has been taking the sheep to stop."], secret: ["Knows who really lit the barn fire.", "Has buried something in the north field, and it is not seed.", "Is behind on rent and hiding it from the family."], rumour: ["They say the scarecrow has moved, twice.", "They say the well water tastes of iron since spring.", "They say the dog knows more than the family admits."] },
  sailor: { work: "works the boats and docks", motive: ["Wants a berth on a ship that is not going to sink.", "Wants to settle a bet about a certain knot."], secret: ["Jumped ship owing money and is using a borrowed name.", "Knows where a wreck lies and has kept it to themselves.", "Has sworn never to go back to sea and is lying."], rumour: ["They say a ship in the harbour has no crew at night.", "They say they were the only one to come home from a certain voyage.", "They say the tide tells them things."] },
  healer: { work: "mends the sick", motive: ["Wants a steady supply of clean water and clean bandages.", "Wants to learn what is making people sick by the river."], secret: ["Once lost a patient and has never forgiven themselves.", "Brews something they should not sell.", "Has been treating someone who must not be found."], rumour: ["They say their tea cures more than the physician's pills.", "They say no one has died on their table, and nobody trusts that.", "They say they keep a skull by the window."] },
  bandit: { work: "leads a band on the roads", motive: ["Wants a steady toll and fewer soldiers on the road.", "Wants a way out before the band turns on them."], secret: ["Is the younger sibling of a local official.", "Has hidden more of the loot than the band knows.", "Would take a pardon in a heartbeat."], rumour: ["They say the band never robs the poor, or they say that.", "They say a reward is posted for their head and another for their hat.", "They say they used to be somebody respectable."] },
};
const SECRET_ANY = ["Is not who they say they are.", "Is being paid by someone to watch the party.", "Knows where something valuable is hidden.", "Would change sides for the right price."];
const RUMOUR_ANY = ["They say nobody has seen them eat.", "They say they arrived the week the bridge fell.", "They say they keep a ledger of who owes them."];

const lineSeed = (seed, key, n) => (Number(seed) * 2654435761 + LINES.indexOf(key) * 40503 + n * 9973) >>> 0;

/** The options made safe. */
export function cleanOpts(o = {}) {
  return { style: PEOPLES.includes(o.style) ? o.style : "human-north", gender: GENDERS.includes(o.gender) ? o.gender : "any", role: ROLES.includes(o.role) ? o.role : "any", attitude: ATTITUDES.includes(o.attitude) ? o.attitude : "any", level: clampLevel(o.level) };
}

/**
 * The card for options, a seed and each line's reroll count: { opts, seed, role, attitude, lines: { name, role, appearance, personality, voice, motive, secret, rumour } }.
 * A line's text depends only on the seed, its reroll count, and the role and attitude.
 */
export function buildCard(options, seed, rolls = {}) {
  const opts = cleanOpts(options), at = (k) => rng(lineSeed(seed, k, rolls[k] ?? 0));
  const role = opts.role !== "any" ? opts.role : pick(at("role"), ROLES);
  const attitude = opts.attitude !== "any" ? opts.attitude : pick(at("personality"), ATTITUDES);
  const species = speciesOf(opts.style), work = ROLE[role];
  const name = generateNames({ style: opts.style, gender: opts.gender, count: 1, seed: lineSeed(seed, "name", rolls.name ?? 0) })[0] ?? "";
  const ra = at("appearance");
  const appearance = `${pick(ra, AGE)} ${species}, ${pick(ra, BUILD)}, ${pick(ra, FEATURE)}, in ${pick(ra, DRESS)}.`;
  const cap = appearance.charAt(0).toUpperCase() + appearance.slice(1);
  const rs = at("secret"), rr = at("rumour"), rm = at("motive");
  return {
    opts, seed, role, attitude, species,
    lines: {
      name, role: L(`Npc.Role.${role}`), appearance: cap,
      personality: pick(at("personality"), PERSONALITY[attitude]), voice: pick(at("voice"), VOICE),
      motive: pick(rm, work.motive), secret: pick(rs, [...work.secret, ...(rs() < 0.25 ? SECRET_ANY : [])]), rumour: pick(rr, [...work.rumour, ...(rr() < 0.25 ? RUMOUR_ANY : [])]),
    },
  };
}

/** The card as plain text (for the clipboard). The secret is marked GM only. */
export function cardText(card) {
  const l = card.lines;
  return [`${l.name} (${l.role})`, l.appearance, `${L("Npc.Line.personality")}: ${l.personality}`, `${L("Npc.Line.voice")}: ${l.voice}`, `${L("Npc.Line.motive")}: ${l.motive}`, `${L("Npc.Line.rumour")}: ${l.rumour}`, `${L("Npc.Line.secret")} (${L("Npc.GmOnlyTag")}): ${l.secret}`].join("\n");
}
/** The biography: the public lines, then the secret in a GM-only section (more GM-only text, such as the Forge's notes, goes in `extra`). */
export function biographyHtml(card, extra = "") {
  const l = card.lines, p = (k, t) => `<p><strong>${esc(L(`Npc.Line.${k}`))}:</strong> ${esc(t)}</p>`;
  return `<p>${esc(l.appearance)}</p>${p("personality", l.personality)}${p("voice", l.voice)}${p("motive", l.motive)}${p("rumour", l.rumour)}<section class="secret"><h4>${esc(L("Npc.Line.secret"))}</h4><p>${esc(l.secret)}</p>${extra}</section>`;
}
/** The Forge's request for a card: the species word and the role word that pick the SRD base. */
export const forgeText = (card) => `${card.species} ${FORGE_WORD[card.role]} level ${card.opts.level}`;

/* ---------------------------------------------------------------- the Forge's "Roll a random NPC" button */

/** The options of the random button (kept on the Forge state), made safe. */
export const newRnd = () => cleanOpts({});

/**
 * Roll a random NPC into the Forge's own state: the request text (so the normal preview finds the SRD base, level and token), the
 * card, and the identity the Forge will use when it creates the actor. Create, Re-roll and Undo then work as they always do.
 * seed: for tests; otherwise random.
 */
export function rollNpc(f, seed = Math.floor(Math.random() * 2 ** 31)) {
  f.rnd = cleanOpts(f.rnd ?? {});
  const card = buildCard(f.rnd, seed);
  Object.assign(f, { npc: card, text: forgeText(card), over: {}, pick: null, seed, identity: { name: card.lines.name, quirk: card.lines.personality, motive: card.lines.motive }, msg: "" });
  return card;
}
/** Forget the card (the text was typed over). */
export function clearNpc(f) { f.npc = null; f.identity = null; }

const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;
/** The random button's options (people, names, role, attitude, level) as a closed details next to the text box. */
export function rollOptionsHtml(f, off = "") {
  const o = cleanOpts(f.rnd ?? {});
  return `<details class="ddt-forge-rnd"><summary>${esc(L("Npc.Options"))}</summary><div class="ddt-forge-chips">
    <label>${esc(L("Npc.People"))}<select data-forge="rnd-style" ${off}>${PEOPLES.map((k) => opt(k, o.style, L(`Names.Style.${k}`))).join("")}</select></label>
    <label>${esc(L("Npc.Names"))}<select data-forge="rnd-gender" ${off}>${GENDERS.map((k) => opt(k, o.gender, L(`Names.Gender.${k}`))).join("")}</select></label>
    <label>${esc(L("Npc.RoleLabel"))}<select data-forge="rnd-role" ${off}>${opt("any", o.role, L("Filter.Any"))}${ROLES.map((k) => opt(k, o.role, L(`Npc.Role.${k}`))).join("")}</select></label>
    <label>${esc(L("Npc.AttitudeLabel"))}<select data-forge="rnd-attitude" ${off}>${opt("any", o.attitude, L("Filter.Any"))}${ATTITUDES.map((k) => opt(k, o.attitude, L(`Npc.Attitude.${k}`))).join("")}</select></label>
    <label>${esc(L("Npc.LevelLabel"))}<input type="number" min="1" max="20" data-forge="rnd-level" value="${o.level}" ${off}></label></div></details>`;
}
/** A change in one of those options. */
export function rollOption(f, key, value) {
  const k = String(key).replace(/^rnd-/, "");
  if (!["style", "gender", "role", "attitude", "level"].includes(k)) return false;
  f.rnd = cleanOpts({ ...(f.rnd ?? {}), [k]: value });
  return true;
}

/** The card as it shows in the Forge preview: every line, the secret tagged GM only, and where the text goes. */
export function npcPreviewHtml(f, off = "") {
  const c = f.npc;
  if (!c) return "";
  const l = c.lines, row = (k) => `<li><span class="ddt-npg-key">${esc(L(`Npc.Line.${k}`))}${k === "secret" ? ` <em class="ddt-npg-gm">${esc(L("Npc.GmOnlyTag"))}</em>` : ""}</span> <span>${esc(l[k])}</span></li>`;
  return `<fieldset class="ddt-forge-npc"><legend>${esc(L("Npc.Title"))}: ${esc(l.name)}</legend>
    <ul class="ddt-npg-lines">${["role", "appearance", "personality", "voice", "motive", "rumour", "secret"].map(row).join("")}</ul>
    <p class="hint">${esc(L("Npc.BioNote"))}</p>
    <button type="button" data-forge-act="npc-copy" ${off}><i class="fa-solid fa-copy" inert></i> ${esc(L("Npc.Copy"))}</button></fieldset>`;
}

export const NPCGEN_STYLE = `
.ddt-npg-lines { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-npg-key { color:var(--brass); font-size:13px; margin-right:6px; }
.ddt-npg-gm { font-style:normal; font-size:11px; color:#e8b86a; border:1px solid #6b4f24; border-radius:9px; padding:0 6px; margin-left:4px; }
.ddt-forge-rnd { flex-basis:100%; }
`;

/* ---------------------------------------------------------------- Foundry side */

/** Copy the card as text. deps (tests): { copy }. Returns whether it worked. */
export async function copyCard(f, deps = {}) {
  const ok = await (deps.copy ?? ((t) => game.clipboard.copyPlainText(t).then(() => true, () => false)))(cardText(f.npc));
  f.msg = L(ok ? "Npc.Copied" : "Npc.CopyBlocked");
  return ok;
}
/**
 * After the Forge made the actor: the card replaces the public part of the biography, and its secret goes in the GM-only section
 * beside the Forge's notes and the SRD attribution, which stay.
 */
export async function applyCard(actor, card) {
  const old = actor.system?.details?.biography?.value ?? "";
  const extra = (/<section class="secret">([\s\S]*)<\/section>/.exec(old)?.[1] ?? "").replace(/^<h4>[\s\S]*?<\/h4>/, "");
  await actor.update({ "system.details.biography.value": biographyHtml(card, extra), "flags.ddt-vault.npcGen": { role: card.role, seed: card.seed } });
}

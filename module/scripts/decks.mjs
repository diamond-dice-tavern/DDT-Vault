/**
 * The Decks: an Encounter deck (draw a themed, budgeted group of SRD creatures for a setting and a party, drop their
 * tokens on the scene, add them to combat) and an NPC deck (draw named NPCs with a quirk and a motive, make one through
 * the Forge). GM only. All tables are our own (decks-data.mjs); statistics are copied at run time from the GM's own
 * dnd5e compendium by the existing SRD import path, exactly like the Forge does. Nothing here runs on a hook: it all
 * happens when the GM presses a button.
 */
import { ID, L, esc, fold, matchCreature, nameIndex, facets, filterCreatures, thumbOf, importSrd, applyArt, download, downloaded, isDownloaded, linkOf } from "./catalog.mjs";
import { MIN_POOL, loadSourceData, composeSources, poolFor, readOff, saveOff, readArtMap, saveArtMap, keyOf, wearsDefaultArt, defaultArt } from "./decks-sources.mjs";
import { PACK, NAMES, SPECIES, rng, loadIndex, makePlan, createActors, rankTokens } from "./forge.mjs";
import { genPanel, savedPanel, newGen, resetParty, readCards, saveCards } from "./encounter-gen.mjs";
import { MAX_TABLES, tablePanel, copySetting, removeCreature, addCreature, renameSetting, readCustoms, saveCustoms, isCustom } from "./decks-custom.mjs";
import { minePanel, addMember, suggestCreatures } from "./decks-mine.mjs";
import { XP_BY_CR, BUDGET, BUDGET_SOURCE, DIFFICULTIES, SETTINGS, NPC_SPECIES, NPC_ROLES, NPC_QUIRKS, NPC_MOTIVES } from "./decks-data.mjs";

export const SETTING_IDS = Object.keys(SETTINGS);
export const MAX_GROUP = 12, MAX_SAME = 8, MAX_NPCS = 6;
/** A pool wider than this is a "wide" pool: a group draws from only a few kinds of it, so it reads as one band. */
const WIDE = 12, MAX_KINDS = 3;
export const FOLDER = "Vault Encounters";
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));
const requireGM = () => { if (!game.user?.isGM) throw new Error(L("Decks.GmOnly")); };

export const xpOf = (cr) => XP_BY_CR[cr] ?? 0;

// ---------------------------------------------------------------- budget (2024 rules, SRD 5.2)

/** The XP budget for a party. Out-of-range input is clamped (level 1 to 20, size 1 to 8), an unknown difficulty reads as medium. */
export function budgetFor(level, size, difficulty) {
  const d = DIFFICULTIES[difficulty] ?? DIFFICULTIES.medium;
  return Math.round(BUDGET[clamp(level, 1, 20)][d.col] * clamp(size, 1, 8) * d.mult);
}

// ---------------------------------------------------------------- drawing an encounter

/** The themes of a setting, with their pools cut to the creatures the world's compendium holds (`have`: a Set of folded names, or null for no filter). */
export function themesFor(setting, have = null, def = null) {
  return ((def ?? SETTINGS[setting])?.themes ?? []).map((t) => ({ ...t, pool: have ? t.pool.filter(([n]) => have.has(fold(n))) : t.pool })).filter((t) => t.pool.length);
}

const weighted = (r, items, w = (x) => x.w) => {
  const total = items.reduce((s, x) => s + w(x), 0);
  let at = r() * total;
  for (const x of items) { at -= w(x); if (at < 0) return x; }
  return items.at(-1);
};

/** Fill one theme up to the budget: a real threat first, then more of the same kind, never over budget. */
export function fillTheme(theme, budget, r) {
  const pool = theme.pool.map(([name, cr, w, extra]) => ({ name, cr, xp: xpOf(cr), w, extra }));
  const wide = pool.length > WIDE;
  const counts = new Map();
  let left = budget, n = 0;
  const add = (p) => { counts.set(p.name, (counts.get(p.name) ?? 0) + 1); left -= p.xp; n++; };
  const affordable = pool.filter((p) => p.xp <= left);
  if (!affordable.length) return null;
  const strong = affordable.filter((p) => p.xp >= budget * 0.1);
  add(weighted(r, strong.length ? strong : affordable));
  while (n < MAX_GROUP && budget - left < budget * 0.9) {
    let cands = pool.filter((p) => p.xp <= left && (counts.get(p.name) ?? 0) < MAX_SAME);
    if (wide && counts.size >= MAX_KINDS) { const kept = cands.filter((p) => counts.has(p.name)); if (kept.length) cands = kept; }
    if (!cands.length) break;
    // Prefer creatures big enough to use up what is left within the group cap, so a high budget is not spent on twelve rats.
    const fit = cands.filter((p) => p.xp * (MAX_GROUP - n) >= left * 0.5);
    add(weighted(r, fit.length ? fit : cands, (p) => p.w * Math.sqrt(p.xp + 1)));
  }
  const members = pool.filter((p) => counts.has(p.name)).map((p) => ({ name: p.name, cr: p.cr, xp: p.xp, count: counts.get(p.name), ...p.extra })).sort((a, b) => b.xp - a.xp || a.name.localeCompare(b.name));
  return { members, xp: budget - left };
}

/**
 * Draw one card. Deterministic for a seed. Returns null when nothing fits (no theme has a creature inside the budget, or the
 * compendium holds none of them). Card: { setting, theme, hook, tip, budget, xp, fill, members:[{name, cr, xp, count}] }.
 */
export function drawEncounter({ setting, level, size, difficulty, seed, have = null, sources = null, onlyTokens = false, def = null, budget: given = null }) {
  const budget = given ?? budgetFor(level, size, difficulty), S = def ?? SETTINGS[setting];
  const base = (Number(seed) || 0) >>> 0;
  const attempt = (themes) => {
    const tries = themes.map((t, i) => ({ t, fill: fillTheme(t, budget, rng(base * 31 + i * 977 + 1)) })).filter((x) => x.fill);
    if (!tries.length) return null;
    const best = Math.max(...tries.map((x) => x.fill.xp));
    const ok = tries.filter((x) => x.fill.xp >= best * 0.6);
    const r = rng(base);
    const pick = weighted(r, ok, (x) => x.t.w * (x.fill.xp / budget) ** 2);
    const tips = S.tips;
    return {
      setting, theme: pick.t.id, hook: pick.t.hook, tip: tips[Math.floor(r() * tips.length)], budget,
      xp: pick.fill.xp, fill: pick.fill.xp / budget, members: pick.fill.members,
    };
  };
  if (sources?.creatures?.length && S) {
    const from = (only) => (S.themes).map((t) => ({ ...t, pool: poolFor(t, sources, { onlyTokens: only }) })).filter((t) => t.pool.length >= MIN_POOL);
    if (onlyTokens) { const c = attempt(from(true)); if (c && c.fill >= 0.5) return { ...c, source: "sources", onlyTokens: true }; }
    const c = attempt(from(false));
    if (c) return { ...c, source: "sources", onlyTokens: false, ...(onlyTokens ? { note: "NoTokens" } : {}) };
  }
  const c = attempt(themesFor(setting, have, def));
  return c && { ...c, source: "srd" };
}

// ---------------------------------------------------------------- placing tokens

/**
 * A loose cluster: cell positions (offsets from the clicked cell) for tokens of the given sizes in squares, each
 * with its own cells, the biggest nearest the middle. Returns spots in input order as { col, row } (top-left cell).
 */
export function clusterLayout(sizes, seed) {
  if (!sizes.length) return [];
  const r = rng(seed), R = 8, cells = [];
  for (let x = -R; x <= R; x++) for (let y = -R; y <= R; y++) cells.push({ x, y, k: x * x + y * y + r() * 1.5 });
  cells.sort((a, b) => a.k - b.k);
  const taken = new Set(), spots = new Array(sizes.length);
  const order = sizes.map((s, i) => i).sort((a, b) => sizes[b].w * sizes[b].h - sizes[a].w * sizes[a].h || a - b);
  for (const i of order) {
    const { w, h } = sizes[i];
    const free = (c, rw) => { for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) if (taken.has(`${c + x},${rw + y}`)) return false; return true; };
    const at = cells.find((s) => free(s.x - Math.floor(w / 2), s.y - Math.floor(h / 2)));
    const col = at.x - Math.floor(w / 2), row = at.y - Math.floor(h / 2);
    for (let x = 0; x < w; x++) for (let y = 0; y < h; y++) taken.add(`${col + x},${row + y}`);
    spots[i] = { col, row };
  }
  return spots;
}

/** Cell offsets to scene pixels around a snapped origin. */
export const placePoints = (spots, origin, grid) => spots.map((s) => ({ x: origin.x + s.col * grid, y: origin.y + s.row * grid }));

// ---------------------------------------------------------------- the NPC deck

/** N cards (1 to MAX_NPCS), each: species, role, name, quirk, motive. Names are never repeated within a draw. */
export function drawNpcs({ count, seed }) {
  const r = rng((Number(seed) || 0) >>> 0), n = clamp(count, 1, MAX_NPCS), out = [], names = new Set();
  const pick = (a) => a[Math.floor(r() * a.length)];
  while (out.length < n) {
    const species = pick(NPC_SPECIES), [first, last] = NAMES[SPECIES[species]?.names ?? "human"];
    const name = `${pick(first)} ${pick(last)}`;
    if (names.has(name)) continue;
    names.add(name);
    out.push({ species, role: pick(NPC_ROLES), name, quirk: pick(NPC_QUIRKS), motive: pick(NPC_MOTIVES) });
  }
  return out;
}

/** The Forge's request state for one card: the card's own name, quirk and motive are kept. */
export const npcForgeState = (card, level, seed) => ({
  text: `${card.species} ${card.role}, level ${clamp(level, 1, 20)}`, over: {}, seed, pick: null, last: [], msg: "", shown: "",
  identity: { name: card.name, quirk: card.quirk, motive: card.motive },
});

/** Make one NPC card into an actor with a token through the Forge. Returns the actor and any warnings. */
export async function makeNpc(s, index, list) {
  requireGM();
  const card = s.npcs[index];
  if (!card) throw new Error(L("Decks.NoCard"));
  const f = npcForgeState(card, s.npcLevel, Math.floor(Math.random() * 2 ** 31));
  const plan = makePlan(f, list, await loadIndex());
  if (!plan.base) throw new Error(L("Forge.NoBase"));
  const { actors, warnings } = await createActors(f, plan, list);
  return { actor: actors[0], warnings };
}

// ---------------------------------------------------------------- the scene (Foundry only)

/** Wait for the GM to click the scene. Resolves with a point in scene pixels, or null on Escape or when the canvas is torn down (a scene change). Only the primary button picks. Listeners are removed either way. */
export function pickPoint() {
  return new Promise((resolve) => {
    const stage = canvas.stage;
    const done = (v) => { stage.off("pointerdown", onDown); window.removeEventListener("keydown", onKey, true); Hooks.off("canvasTearDown", hook); resolve(v); };
    const onDown = (ev) => {
      const e = ev.data ?? ev;
      if ((e.button ?? e.originalEvent?.button ?? 0) !== 0) return;
      done(e.getLocalPosition ? e.getLocalPosition(stage) : { x: e.global.x, y: e.global.y });
    };
    const onKey = (e) => { if (e.key === "Escape") { e.stopPropagation(); done(null); } };
    const hook = Hooks.on("canvasTearDown", () => done(null));
    stage.on("pointerdown", onDown);
    window.addEventListener("keydown", onKey, true);
  });
}

export const snap = (p) => {
  const g = canvas.grid;
  try { const q = g.getSnappedPoint(p, { mode: CONST.GRID_SNAPPING_MODES.TOP_LEFT_CORNER ?? CONST.GRID_SNAPPING_MODES.VERTEX }); if (q) return q; } catch { /* fall through */ }
  return { x: Math.round(p.x / g.size) * g.size, y: Math.round(p.y / g.size) * g.size };
};

async function encounterFolder() {
  return game.folders.find((x) => x.type === "Actor" && x.name === FOLDER) ?? Folder.create({ name: FOLDER, type: "Actor" });
}

/** The world actor for one SRD creature in the Vault Encounters folder (made once, with our art, then reused). */
export async function ensureActor(name, list) {
  const folder = await encounterFolder();
  const have = game.actors.find((a) => a.folder?.id === folder.id && a.flags?.[ID]?.deck === name);
  if (have) return have;
  const token = matchCreature(list.filter((c) => !c.premium), name, nameIndex(list.filter((c) => !c.premium)));
  if (!token) throw new Error(L("Error.NoSrd", { name, pack: PACK }));
  const actor = await importSrd({ ...token, srd: { pack: PACK, name } }, FOLDER);
  await actor.setFlag(ID, "deck", name);
  return actor;
}

/** A token's art override for a creature of ours: the animated token, its scale and rotation lock (the actor itself is left alone). */
async function tokenOverride(c, deps = {}) {
  const have = deps.downloaded ?? downloaded;
  if (!(deps.isDownloaded ?? isDownloaded)(c, await have())) await (deps.download ?? download)(c);
  return { texture: { src: linkOf(c, await have(), "webm"), scaleX: c.scale, scaleY: c.scale }, lockRotation: c.lock, ring: { enabled: false } };
}

/**
 * Whether a drawn creature gets our art, and which: { slug, use, chosen, wears }. A creature already wearing our art keeps it
 * (drop leaves it alone). Otherwise: used when it matched by name or by the GM's remembered pick, unless the box is unticked.
 */
export function artFor(s, m) {
  if (m.wears) return { slug: m.slug ?? null, use: false, chosen: false, wears: true };
  const a = s.art?.[m.name];
  const slug = a?.slug ?? m.slug ?? null;
  return { slug, use: !!slug && (a?.use ?? true), chosen: !!a?.slug || !!m.chosen, wears: false };
}

/**
 * The actor for one drawn creature, and what to override on its placed token. A world actor is used directly (only a token
 * override when it still wears Foundry's default art). A compendium entry is read once and imported as a copy into Vault
 * Encounters, wearing our art when we have it (the previous art is kept in the flag, as elsewhere); the pack is never written to,
 * which is also what keeps D&D Beyond content read-only. A card from the fixed SRD pool goes through the SRD import.
 * Returns { actor, over }. `deps`: stand-ins for tests.
 */
export async function resolveMember(m, list, deps = {}) {
  const shop = list.filter((x) => !x.premium);
  const c = m.slug ? shop.find((x) => x.slug === m.slug) : null;
  const src = m.src;
  if (!src && !m.slug && m.noArt) return resolveMember({ ...m, src: { kind: "pack", pack: PACK, id: (await game.packs.get(PACK)?.getIndex())?.find((e) => e.name === m.name)?._id } }, list, deps);
  if (!src) return { actor: await ensureActor(m.name, list), over: null };
  const gone = () => new Error(L("Decks.NoActor", { name: m.name }));
  if (src.kind === "world") {
    const actor = game.actors.get(src.id);
    if (!actor) throw gone();
    return { actor, over: c && (m.chosen || wearsDefaultArt(actor)) ? await tokenOverride(c, deps) : null };
  }
  const folder = await (deps.folder ?? encounterFolder)();
  const deck = c ? m.name : `${m.name} (own art)`;
  const have = game.actors.find?.((a) => a.folder?.id === folder.id && a.flags?.[ID]?.deck === deck);
  if (have) return { actor: have, over: null };
  const pack = game.packs.get(src.pack);
  const doc = await pack?.getDocument(src.id);
  if (!doc) throw gone();
  const data = doc.toObject();
  delete data._id;
  data.folder = folder.id;
  data.flags = { ...data.flags, [ID]: { ...data.flags?.[ID], deck } };
  // No art at all would show Foundry's mystery man: use its own image as the token, else our best matching catalog token, else refuse.
  let use = c;
  if (!c && defaultArt(data.prototypeToken?.texture?.src) && defaultArt(data.img)) {
    const size = data.system?.traits?.size, cr = Number(data.system?.details?.cr);
    use = rankTokens(shop, { words: [m.name], type: data.system?.details?.type?.value, size, cr: Number.isFinite(cr) ? cr : undefined })[0]?.c;
    if (!use) throw Object.assign(new Error(L("Decks.NoArt", { name: m.name })), { code: "noArt" });
  } else if (!c && defaultArt(data.prototypeToken?.texture?.src)) data.prototypeToken = { ...data.prototypeToken, texture: { ...data.prototypeToken?.texture, src: data.img } };
  const actor = await (deps.create ?? ((d) => Actor.create(d)))(data);
  if (use) {
    const got = deps.isDownloaded ?? isDownloaded, dl = deps.download ?? download, hv = deps.downloaded ?? downloaded;
    if (!got(use, await hv())) await dl(use);
    await (deps.applyArt ?? applyArt)(use, actor, [], await hv());
  }
  return { actor, over: null };
}

/**
 * Drop the card's creatures on the current scene: the GM clicks a point, the tokens go around it in a loose cluster.
 * Records the token ids in s.dropped. Returns how many tokens were placed (0 when the GM cancelled).
 */
export async function dropEncounter(s, list, ctx = {}) {
  requireGM();
  const scene = canvas?.scene;
  if (!scene) throw new Error(L("Decks.NoScene"));
  if (!s.card?.members?.length) throw new Error(L("Decks.NoCard"));
  const point = await (ctx.pick ?? pickPoint)();
  if (!point) return 0;
  if (canvas?.scene?.id !== scene.id) return 0; // the GM changed scene while picking: place nothing
  const origin = snap(point), grid = canvas.grid.size;
  const actors = new Map(), used = new Map();
  for (const m of s.card.members) {
    const e = artFor(s, m);
    used.set(m.name, e.wears ? e.slug : e.use ? e.slug : null);
    actors.set(m.name, await resolveMember({ ...m, slug: e.use ? e.slug : null, chosen: e.chosen, noArt: !e.use }, list, ctx.deps));
  }
  const flat = s.card.members.flatMap((m) => Array.from({ length: m.count }, () => actors.get(m.name)));
  const sizes = flat.map(({ actor: a }) => ({ w: Math.max(1, Math.round(a.prototypeToken?.width ?? 1)), h: Math.max(1, Math.round(a.prototypeToken?.height ?? 1)) }));
  const pts = placePoints(clusterLayout(sizes, s.seed), origin, grid);
  const docs = [];
  for (const [i, { actor: a, over }] of flat.entries()) docs.push((await a.getTokenDocument({ ...over, x: pts[i].x, y: pts[i].y, hidden: !!s.hidden })).toObject());
  const made = await scene.createEmbeddedDocuments("Token", docs);
  s.dropped = made.map((t) => t.id);
  s.droppedScene = scene.id;
  const rows = new Map();
  for (const [i] of made.entries()) {
    const a = flat[i].actor;
    const row = rows.get(a.id) ?? { name: s.card.members.find((m) => actors.get(m.name).actor === a).name, actorId: a.id, count: 0, slug: null };
    row.count++; row.slug = used.get(row.name) ?? null;
    rows.set(a.id, row);
  }
  s.placed = [...rows.values()];
  s.dropUsed = { world: s.card.members.filter((m) => m.src?.kind === "world").length, copies: s.card.members.filter((m) => m.src?.kind !== "world").length };
  return made.length;
}

/** The message after a drop: tokens placed, world actors used directly, copies made in the Vault Encounters folder. */
export function dropMessage(count, used = { world: 0, copies: 0 }) {
  return L("Decks.Dropped", { count, world: used.world, copies: used.copies });
}

/** Put one of our tokens on a creature that was just placed (its actor and the tokens on this scene); the previous art is kept, as elsewhere. Remembers the choice for the name. */
export async function applyPlaced(s, name, slug, list, deps = {}) {
  requireGM();
  const row = (s.placed ?? []).find((p) => p.name === name);
  const c = list.filter((x) => !x.premium).find((x) => x.slug === slug);
  const actor = row && game.actors.get(row.actorId);
  if (!row || !c || !actor) throw new Error(L("Decks.NoActor", { name }));
  const have = deps.downloaded ?? downloaded;
  if (!(deps.isDownloaded ?? isDownloaded)(c, await have())) await (deps.download ?? download)(c);
  await (deps.applyArt ?? applyArt)(c, actor, canvas?.scene ? [canvas.scene] : [], await have());
  row.slug = slug;
  remember(s, name, slug);
  return actor;
}

/** Remember a hand-picked token for a creature name (a world setting), so the next draw matches it. */
function remember(s, name, slug) {
  s.map = { ...(s.map ?? readArtMap()), [keyOf(name)]: slug };
  saveArtMap(s.map);
  s.stale = true;
}

/** Candidate tokens for the picker: the Browse tab's creature suggestions when given (`suggest`), else a plain name filter. */
export function pickChoices(list, text, suggest) {
  const shop = list.filter((x) => !x.premium), bySlug = new Map(shop.map((c) => [c.slug, c]));
  if (!fold(text)) return [];
  if (suggest) return (suggest(shop, facets(shop), text).find((g) => g.kind === "Creatures")?.items ?? []).map((i) => bySlug.get(i.slug)).filter(Boolean);
  return filterCreatures(shop, { text }).slice(0, 8);
}

/** Put the tokens last dropped into the scene's combat (made if there is none). Returns how many joined. */
export async function addToCombat(s) {
  requireGM();
  const scene = canvas?.scene;
  const ids = (s.droppedScene === scene?.id ? s.dropped : []).filter((id) => scene.tokens.get(id));
  if (!ids.length) throw new Error(L("Decks.NothingDropped"));
  const combat = game.combats.find((c) => c.scene?.id === scene.id) ?? await getDocumentClass("Combat").create({ scene: scene.id, active: true });
  const joined = new Set(combat.combatants.map((c) => c.tokenId));
  const rows = ids.filter((id) => !joined.has(id)).map((id) => ({ tokenId: id, sceneId: scene.id, actorId: scene.tokens.get(id).actorId, hidden: scene.tokens.get(id).hidden }));
  if (rows.length) await combat.createEmbeddedDocuments("Combatant", rows);
  return rows.length;
}

// ---------------------------------------------------------------- the tab

export const newDecks = () => ({
  kind: "encounter", setting: "forest", level: 3, size: 4, difficulty: "medium", seed: Math.floor(Math.random() * 2 ** 31), card: null,
  hidden: false, dropped: [], droppedScene: null, msg: "", npcCount: 3, npcLevel: 3, npcs: [], made: {},
  mine: false, mineText: "", mineSort: "cr", mineType: "", mineSug: false, mineSugIndex: 0, mineOpen: false, rows: [],
  customs: readCustoms(), tableOpen: false, gen: newGen(), saved: readCards(),
  onlyTokens: true, raw: null, sources: null, stale: false, off: readOff(), map: readArtMap(), art: {}, pick: null, placed: [],
});

const opt = (v, label, sel) => `<option value="${esc(v)}" ${sel === v ? "selected" : ""}>${esc(label)}</option>`;

function encounterPanel(s, ctx, off) {
  const c = s.card, list = ctx.list ?? [], dis = off;
  const shop = list.filter((x) => !x.premium);
  if (s.stale && s.raw) { s.sources = composeSources(s.raw, shop, s.off, s.map); s.stale = false; }
  // Our thumbnail only where the row will really get our art (matched, remembered or picked); otherwise a neutral placeholder.
  const art = (m) => { const e = artFor(s, m), t = e.slug ? shop.find((x) => x.slug === e.slug) : null; return t ? `<img class="ddt-deck-art" src="${esc(thumbOf(t))}" alt="">` : `<span class="ddt-deck-art ddt-deck-noart" aria-hidden="true"></span>`; };
  const artControl = (m) => {
    const e = artFor(s, m);
    if (e.wears) return ` <span class="ddt-deck-badge" title="${esc(L("Decks.OursTip"))}"><i class="fa-solid fa-film" inert></i> ${esc(L("Scan.Status.ours"))}</span>`;
    if (e.slug) return ` <label class="ddt-deck-artuse"><input type="checkbox" data-deck-art="${esc(m.name)}" ${e.use ? "checked" : ""} aria-label="${esc(L("Decks.UseArtNamed", { name: m.name }))}" ${dis}> ${esc(L("Decks.UseArt"))}</label>`;
    return ` <button type="button" class="ddt-deck-artpick" data-deck-act="pick-open" data-name="${esc(m.name)}" data-target="card" aria-label="${esc(L("Decks.ChooseArtNamed", { name: m.name }))}" ${dis}>${esc(L("Decks.ChooseArt"))}</button>`;
  };
  const picker = !s.pick ? "" : `<fieldset class="ddt-deck-picker"><legend>${esc(L("Decks.PickFor", { name: s.pick.name }))}</legend>
      <label>${esc(L("Decks.PickSearch"))}<input type="search" data-deck="pickText" value="${esc(s.pick.text)}" ${dis}></label>
      <div class="ddt-deck-picks">${pickChoices(shop, s.pick.text, ctx.suggest).map((c) => `<button type="button" data-deck-act="pick-choose" data-slug="${esc(c.slug)}" ${dis}><img class="ddt-deck-art" src="${esc(thumbOf(c))}" alt=""> ${esc(c.name)}</button>`).join("")}</div>
      <button type="button" data-deck-act="pick-close" ${dis}>${esc(L("Decks.PickClose"))}</button></fieldset>`;
  const placed = (s.placed ?? []).length ? `<div class="ddt-deck-placed"><h4>${esc(L("Decks.PlacedTitle"))}</h4><ul>${s.placed.map((p) => `<li>${esc(p.count > 1 ? `${p.count} × ${p.name}` : p.name)} ${p.slug
    ? `<span class="ddt-deck-badge"><i class="fa-solid fa-film" inert></i> ${esc(L("Scan.Status.ours"))}</span>`
    : `<button type="button" data-deck-act="pick-open" data-name="${esc(p.name)}" data-target="placed" aria-label="${esc(L("Decks.ApplyNamed", { name: p.name }))}" ${dis}>${esc(L("Decks.ApplyArt"))}</button>`}</li>`).join("")}</ul></div>` : "";
  const st = s.sources?.stats, offSet = new Set(s.off ?? []);
  const sourcesBox = `<div class="ddt-deck-check"><label><input type="checkbox" data-deck="onlyTokens" ${s.onlyTokens ? "checked" : ""} ${dis}> ${esc(L("Decks.OnlyTokens"))}</label></div>
    <div class="ddt-deck-sources">
      <span class="ddt-deck-sourceline" role="status">${esc(st ? L("Decks.SourcesLine", { world: st.world, compendiums: st.compendiums }) : L("Decks.SourcesNone"))}</span>
      <button type="button" data-deck-act="rescan" ${dis}><i class="fa-solid fa-rotate" inert></i> ${esc(L("Decks.Rescan"))}</button>
      ${st ? `<details data-deck-open="sources" ${s.srcOpen ? "open" : ""}><summary>${esc(L("Decks.SourcesPick"))}</summary>
        <div class="ddt-deck-check"><label><input type="checkbox" data-deck-src="world" ${offSet.has("world") ? "" : "checked"} ${dis}> ${esc(L("Decks.SourceWorld"))}</label></div>
        ${st.packs.filter((p) => p.count > 0).map((p) => `<div class="ddt-deck-check"><label><input type="checkbox" data-deck-src="${esc(p.id)}" ${offSet.has(p.id) ? "" : "checked"} ${dis}> ${esc(p.title)} (${p.count})${p.ddb ? ` ${esc(L("Decks.CopyOnly"))}` : ""}</label></div>`).join("")}
      </details>` : ""}
    </div>`;
  const controls = `<div class="ddt-deck-controls">
      <label>${esc(L("Decks.SettingLabel"))}<select data-deck="setting" ${off}>${SETTING_IDS.map((id) => opt(id, L(`Decks.Setting.${id}`), s.setting)).join("")}${Object.entries(s.customs ?? {}).map(([id, d]) => opt(id, L("Dup.MyPrefix", { name: d.name }), s.setting)).join("")}</select></label>
      <label>${esc(L("Decks.Level"))}<input type="number" min="1" max="20" data-deck="level" value="${clamp(s.level, 1, 20)}" ${off}></label>
      <label>${esc(L("Decks.Size"))}<input type="number" min="1" max="8" data-deck="size" value="${clamp(s.size, 1, 8)}" ${off}></label>
      <label>${esc(L("Decks.DifficultyLabel"))}<select data-deck="difficulty" ${off}>${Object.keys(DIFFICULTIES).map((d) => opt(d, L(`Decks.Difficulty.${d}`), s.difficulty)).join("")}</select></label>
    </div>
    <p class="ddt-deck-budget">${esc(L("Decks.Budget", { xp: budgetFor(s.level, s.size, s.difficulty), source: BUDGET_SOURCE }))}</p>`;
  const card = c ? `<article class="ddt-deck-card" aria-labelledby="ddt-deck-title">
      <h3 id="ddt-deck-title">${esc(c.settingName ?? L(`Decks.Setting.${c.setting}`))}: ${esc(L("Decks.Spent", { xp: c.xp, budget: c.budget }))}</h3>
      <p class="ddt-deck-hook"><em>${esc(c.hook)}</em></p>
      <ul class="ddt-deck-members">${c.members.map((m) => `<li>${art(m)}<span>${esc(m.count > 1 ? `${m.count} × ${m.name}` : m.name)}${artControl(m)}<small> ${esc(L("Decks.CrXp", { cr: m.cr === 0.125 ? "1/8" : m.cr === 0.25 ? "1/4" : m.cr === 0.5 ? "1/2" : m.cr, xp: m.xp }))}</small></span></li>`).join("")}</ul>
      ${c.tip ? `<p class="ddt-deck-tip"><i class="fa-solid fa-mountain" inert></i> ${esc(c.tip)}</p>` : ""}
      ${c.fill < 0.6 && c.theme !== "custom" ? `<p class="ddt-deck-warn">${esc(L("Decks.Light"))}</p>` : ""}
      ${c.note === "NoTokens" ? `<p class="ddt-deck-warn">${esc(L("Decks.NoTokens"))}</p>` : ""}
    </article>
    <div class="ddt-deck-actions">
      <button type="button" class="ddt-vault-primary" data-deck-act="drop" ${off}><i class="fa-solid fa-location-crosshairs" inert></i> ${esc(L("Decks.Drop"))}</button>
      <label class="ddt-deck-check"><input type="checkbox" data-deck="hidden" ${s.hidden ? "checked" : ""} ${off}> ${esc(L("Decks.Hidden"))}</label>
      <button type="button" data-deck-act="combat" ${s.dropped.length ? off : "disabled"}><i class="fa-solid fa-swords" inert></i> ${esc(L("Decks.Combat"))}</button>
    </div>${picker}${placed}` : "";
  return `${controls}${tablePanel(s, off)}${sourcesBox}${minePanel(s, ctx, off)}
    <div class="ddt-deck-actions">
      <button type="button" class="${c ? "" : "ddt-vault-primary"}" data-deck-act="draw" ${off}><i class="fa-solid fa-clone" inert></i> ${esc(L("Decks.Draw"))}</button>
      <button type="button" data-deck-act="redraw" ${c ? off : "disabled"}><i class="fa-solid fa-dice" inert></i> ${esc(L("Decks.Redraw"))}</button>
    </div>${card}`;
}

function npcPanel(s, off) {
  return `<div class="ddt-deck-controls">
      <label>${esc(L("Decks.NpcCount"))}<input type="number" min="1" max="${MAX_NPCS}" data-deck="npcCount" value="${clamp(s.npcCount, 1, MAX_NPCS)}" ${off}></label>
      <label>${esc(L("Decks.NpcLevel"))}<input type="number" min="1" max="20" data-deck="npcLevel" value="${clamp(s.npcLevel, 1, 20)}" ${off}></label>
    </div>
    <div class="ddt-deck-actions"><button type="button" class="ddt-vault-primary" data-deck-act="npc-draw" ${off}><i class="fa-solid fa-clone" inert></i> ${esc(L("Decks.NpcDraw"))}</button></div>
    <div class="ddt-deck-npcs">${s.npcs.map((n, i) => `<article class="ddt-deck-card" aria-labelledby="ddt-npc-${i}">
      <h3 id="ddt-npc-${i}">${esc(n.name)}</h3>
      <p><strong>${esc(n.species)} ${esc(n.role)}</strong></p>
      <p><em>${esc(n.quirk)}</em></p>
      <p>${esc(L("Decks.Motive", { motive: n.motive }))}</p>
      <button type="button" data-deck-act="npc-make" data-index="${i}" aria-label="${esc(L("Decks.NpcMakeNamed", { name: n.name }))}" ${s.made[n.name] ? "disabled" : off}><i class="fa-solid fa-hammer" inert></i> ${esc(s.made[n.name] ? L("Decks.NpcMade") : L("Decks.NpcMake"))}</button>
    </article>`).join("")}</div>`;
}

export function decksTab(s, ctx = {}) {
  const off = ctx.busy ? "disabled" : "";
  const kinds = [["encounter", "fa-swords", "Decks.Encounter"], ["random", "fa-dice-d20", "Enc.Tab"], ["npc", "fa-user-group", "Decks.Npc"]];
  return `<section class="ddt-deck"><p>${esc(L("Decks.Intro"))}</p>
    <div role="group" aria-label="${esc(L("Decks.Kind"))}" class="ddt-deck-kinds">${kinds.map(([k, icon, label]) => `<button type="button" data-deck-kind="${k}" aria-pressed="${s.kind === k}" ${off}><i class="fa-solid ${icon}" inert></i> ${esc(L(label))}</button>`).join("")}</div>
    ${s.kind === "npc" ? npcPanel(s, off) : s.kind === "random" ? genPanel(s.gen, { ...ctx, customs: s.customs, gm: game.user?.isGM }, off) : encounterPanel(s, ctx, off)}${s.kind === "random" ? "" : savedPanel(s, off)}
    <p class="ddt-deck-msg" role="status" aria-live="polite">${esc(s.msg)}</p>
    <p class="ddt-deck-later">${esc(L("Decks.Note"))}</p></section>`;
}

/** A change in a control. Returns true when the window should re-render. */
export function decksInput(s, el, type) {
  // Typing in the picker's search: keep the text and ask for a re-render after a pause ("soon"), not on every key.
  if (type === "input") {
    if (el.dataset.deck === "pickText" && s.pick) { s.pick.text = String(el.value ?? ""); return "soon"; }
    if (el.dataset.deck === "mineText") { s.mineText = String(el.value ?? ""); s.mineSug = true; s.mineSugIndex = 0; return "soon"; }
    return false;
  }
  // The sources list was opened or closed: remember it, no re-render needed.
  if (type === "toggle") { if (el.dataset.deckOpen === "table") s.tableOpen = !!el.open; if (el.dataset.deckOpen === "sources") s.srcOpen = !!el.open; if (el.dataset.deckOpen === "mine") s.mineOpen = !!el.open; return false; }
  if (type !== "change") return false;
  if (el.dataset.deckArt != null) { s.art ??= {}; s.art[el.dataset.deckArt] = { ...s.art[el.dataset.deckArt], use: el.checked }; return true; }
  if (el.dataset.deck === "pickText" && s.pick) { s.pick.text = String(el.value ?? ""); return true; }
  if (el.dataset.deckSrc) {
    const id = el.dataset.deckSrc, off = new Set(s.off ?? []);
    if (el.checked) off.delete(id); else off.add(id);
    s.off = [...off]; s.stale = true;
    saveOff(s.off);
    return true;
  }
  const key = el.dataset.deck;
  if (key === "hidden") s.hidden = el.checked;
  else if (key === "mine") s.mine = el.checked;
  else if (key === "mineSort") s.mineSort = ["cr", "type", "name"].includes(el.value) ? el.value : "cr";
  else if (key === "mineType") s.mineType = String(el.value ?? "");
  else if (key === "onlyTokens") s.onlyTokens = el.checked;
  else if (key === "setting") s.setting = SETTINGS[el.value] || s.customs?.[el.value] ? el.value : s.setting;
  else if (key === "tableName" && isCustom(s.setting) && s.customs?.[s.setting]) { renameSetting(s.customs[s.setting], el.value); saveCustoms(s.customs); }
  else if (key === "difficulty") s.difficulty = DIFFICULTIES[el.value] ? el.value : s.difficulty;
  else if (key === "level" || key === "npcLevel") s[key] = clamp(el.value, 1, 20);
  else if (key === "size") s.size = clamp(el.value, 1, 8);
  else if (key === "npcCount") s.npcCount = clamp(el.value, 1, MAX_NPCS);
  else return false;
  return true;
}

/** The sources for this window: read once (index only), composed again whenever a source is switched on or off. */
async function sourcesFor(s, list) {
  s.raw ??= await loadSourceData({ actors: game.actors, packs: game.packs });
  s.sources = composeSources(s.raw, list.filter((x) => !x.premium), s.off ?? [], s.map ?? {});
  s.stale = false;
  return s.sources;
}

/** Add the creature of an index row (by uuid) to the card, and say what happened. */
export function addFromUuid(s, uuid, ctx = {}) {
  const row = (s.rows ?? []).find((r) => r.uuid === uuid);
  if (!row) { s.msg = L("DeckMine.NoMatch"); return "gone"; }
  const r = addMember(s, row, ctx.list ?? [], budgetFor(s.level, s.size, s.difficulty));
  s.msg = r === "added" ? L("DeckMine.Added", { name: row.name }) : L(r === "full" ? "DeckMine.Full" : "DeckMine.NoXp", { name: row.name, max: MAX_GROUP });
  return r;
}

/** A click in the tab. `ctx`: { list, app } (app is minimised while the GM picks a point on the scene). */
export async function decksClick(s, b, ctx) {
  if (b.dataset.deckSuggest != null) {
    const it = suggestCreatures(s.rows ?? [], s.mineText)[0]?.items[Number(b.dataset.deckSuggest)];
    s.mineSug = false;
    return it ? addFromUuid(s, it.uuid, ctx) : undefined;
  }
  if (b.dataset.deckKind) { s.kind = ["npc", "random"].includes(b.dataset.deckKind) ? b.dataset.deckKind : "encounter"; s.msg = ""; resetParty(s.gen); return; }
  const act = b.dataset.deckAct;
  if (act === "draw" || act === "redraw") {
    requireGM();
    s.seed = Math.floor(Math.random() * 2 ** 31);
    const sources = await sourcesFor(s, ctx.list ?? []);
    const have = new Set((await loadIndex()).map((e) => fold(e.name)));
    if (!have.size && !sources.creatures.length) { s.msg = L("Decks.NoPack", { pack: PACK }); return; }
    const def = isCustom(s.setting) ? s.customs?.[s.setting] : null;
    s.card = drawEncounter({ setting: s.setting, level: s.level, size: s.size, difficulty: s.difficulty, seed: s.seed, have, sources, onlyTokens: s.onlyTokens, def });
    if (s.card && def) s.card.settingName = def.name;
    s.dropped = []; s.droppedScene = null; s.placed = []; s.art = {}; s.pick = null;
    if (s.card?.source === "srd") { const shop = (ctx.list ?? []).filter((x) => !x.premium), idx = nameIndex(shop); for (const m of s.card.members) m.slug = matchCreature(shop, m.name, idx)?.slug ?? null; }
    s.msg = s.card ? "" : L("Decks.NothingFits");
  } else if (act === "card-load") {
    const saved = s.saved?.[Number(b.dataset.index)];
    if (saved) { s.card = structuredClone(saved.card); s.dropped = []; s.droppedScene = null; s.placed = []; s.art = {}; s.pick = null; s.msg = ""; }
  } else if (act === "card-delete") {
    requireGM();
    s.saved = (s.saved ?? []).filter((_, i) => i !== Number(b.dataset.index));
    saveCards(s.saved);
  } else if (act === "table-duplicate") {
    requireGM();
    const made = copySetting(s.setting, s.customs ?? {});
    if (!made) { s.msg = L("Dup.TooMany", { max: MAX_TABLES }); return; }
    s.customs = { ...s.customs, [made.id]: made.def };
    saveCustoms(s.customs);
    s.setting = made.id; s.tableOpen = true; s.card = null;
    s.msg = L("Dup.Made", { name: made.def.name });
  } else if (act === "table-remove") {
    requireGM();
    const def = s.customs?.[s.setting];
    if (def && removeCreature(def, b.dataset.theme, b.dataset.name)) saveCustoms(s.customs);
  } else if (act === "table-delete") {
    requireGM();
    const { [s.setting]: gone, ...rest } = s.customs ?? {};
    s.customs = rest; saveCustoms(rest);
    s.setting = gone?.base && SETTINGS[gone.base] ? gone.base : SETTING_IDS[0]; s.card = null;
    s.msg = L("Dup.Deleted");
  } else if (act === "table-add") {
    requireGM();
    const def = s.customs?.[s.setting], row = (s.rows ?? []).find((r) => r.uuid === b.dataset.uuid);
    if (!def || !row) return;
    const r = addCreature(def, row);
    if (r === "added") saveCustoms(s.customs);
    s.msg = L(`Dup.Add.${r}`, { name: row.name, table: def.name });
  } else if (act === "mine-add") {
    requireGM();
    addFromUuid(s, b.dataset.uuid, ctx);
  } else if (act === "pick-open") {
    s.pick = { name: b.dataset.name, target: b.dataset.target === "placed" ? "placed" : "card", text: b.dataset.name };
  } else if (act === "pick-close") {
    s.pick = null;
  } else if (act === "pick-choose") {
    requireGM();
    const { name, target } = s.pick ?? {};
    if (!name) return;
    if (target === "placed") { await applyPlaced(s, name, b.dataset.slug, ctx.list ?? []); s.msg = L("Decks.Applied", { name }); }
    else { s.art ??= {}; s.art[name] = { slug: b.dataset.slug, use: true }; remember(s, name, b.dataset.slug); }
    s.pick = null;
  } else if (act === "rescan") {
    requireGM();
    s.raw = null;
    const src = await sourcesFor(s, ctx.list ?? []);
    s.msg = L("Decks.Scanned", { count: src.creatures.length });
  } else if (act === "drop") {
    await ctx.app?.minimize?.();
    ui.notifications.info(L("Decks.PickPoint"));
    try { const n = await dropEncounter(s, ctx.list); s.msg = n ? dropMessage(n, s.dropUsed) : L("Decks.Cancelled"); }
    finally { await ctx.app?.maximize?.(); }
  } else if (act === "combat") {
    s.msg = L("Decks.Joined", { count: await addToCombat(s) });
  } else if (act === "npc-draw") {
    requireGM();
    s.npcs = drawNpcs({ count: s.npcCount, seed: Math.floor(Math.random() * 2 ** 31) }); s.made = {}; s.msg = "";
  } else if (act === "npc-make") {
    const i = Number(b.dataset.index), card = s.npcs[i];
    const { actor, warnings } = await makeNpc(s, i, ctx.list);
    s.made[card.name] = actor.id;
    s.msg = [L("Decks.NpcDone", { name: actor.name }), ...warnings].join(" ");
  }
}

export const DECKS_STYLE = `
.ddt-deck { display:flex; flex-direction:column; gap:12px; padding:14px; overflow:auto; height:100%; }
.ddt-deck p { margin:0; }
.ddt-deck-kinds, .ddt-deck-actions { display:flex; gap:8px; align-items:center; flex-wrap:wrap; }
.ddt-deck-kinds button[aria-pressed="true"] { border-color:#f0d08c; background:#2b2620; }
.ddt-deck-controls { display:flex; flex-wrap:wrap; gap:10px 16px; align-items:end; }
.ddt-deck-controls label { display:flex; flex-direction:column; gap:2px; font-size:12px; }
.ddt-deck-budget, .ddt-deck-later { font-size:12px; opacity:.8; }
.ddt-deck-card { border:1px solid var(--line); border-radius:4px; padding:10px 14px 14px; background:#1a171d; display:flex; flex-direction:column; gap:8px; }
.ddt-deck-card h3 { margin:0; border:0; font-size:18px; color:#f0e2c2; }
.ddt-deck-members { list-style:none; display:flex; flex-wrap:wrap; gap:10px 18px; margin:0; padding:0; }
.ddt-deck-members li { display:flex; align-items:center; gap:8px; }
.ddt-deck-art { width:48px; height:48px; object-fit:contain; }
.ddt-deck-noart { display:inline-block; border:1px dashed var(--line); border-radius:4px; opacity:.5; }
.ddt-deck-tip i { color:var(--brass); }
.ddt-deck-warn { color:#e8b86a; }
.ddt-deck-npcs { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:12px; }
.ddt-deck-npcs button { margin-top:auto; }
.ddt-deck-check { display:flex; align-items:center; gap:6px; }
.ddt-deck-check label { display:flex; flex-direction:row; align-items:center; gap:6px; font-size:13px; }
.ddt-deck-sources { display:flex; flex-wrap:wrap; align-items:center; gap:6px 12px; font-size:12px; }
.ddt-deck-sources details { flex-basis:100%; }
.ddt-deck-sources summary { cursor:pointer; }
.ddt-deck-artuse { display:inline-flex; align-items:center; gap:4px; margin-left:6px; font-size:12px; }
.ddt-deck-artpick { margin-left:6px; padding:0 8px; font-size:12px; }
.ddt-deck-picker { display:flex; flex-direction:column; gap:6px; }
.ddt-deck-picks { display:flex; flex-wrap:wrap; gap:6px; }
.ddt-deck-picks button { display:inline-flex; align-items:center; gap:6px; }
.ddt-deck-placed ul { margin:4px 0 0; padding-left:18px; }
.ddt-deck-badge { display:inline-block; margin-left:6px; padding:0 6px; border:1px solid var(--brass); border-radius:9px; font-size:11px; color:#f0d08c; }
`;

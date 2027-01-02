/**
 * Who is playing: the heroes the Vault plans for (encounter size, level and strength, loot level and Give-to) and a tool to put them
 * on the scene. A drop-in table has members who come and go, so "every player character in the world" is the last resort:
 * 1. the dnd5e Primary Party (setting dnd5e.primaryParty, read as game.actors.party), when it has character members;
 * 2. else the assigned characters (user.character) of the non-GM users signed in now;
 * 3. else the player characters with a token on the scene being viewed;
 * 4. else every player character.
 * Everything above the "Foundry side" line is pure: the Foundry objects come in through `env`.
 */
import { L } from "./catalog.mjs";
import { partyFrom, readPc } from "./encounter-gen.mjs";

const isPc = (a) => !!a && a.type === "character" && (a.hasPlayerOwner ?? true);
const uniq = (list) => { const seen = new Set(); return list.filter((a) => a && !seen.has(a.id) && seen.add(a.id)); };

/** env: { actors, primary (the primary party actor or null), users, sceneActors }. Returns { actors, source }. */
export function whoIsPlaying(env) {
  const members = uniq([...(env.primary?.system?.playerCharacters ?? [])].filter((a) => a?.type === "character"));
  if (members.length) return { actors: members, source: "primary" };
  const assigned = uniq([...(env.users ?? [])].filter((u) => !u.isGM && u.active && u.character?.type === "character").map((u) => u.character));
  if (assigned.length) return { actors: assigned, source: "users" };
  const onScene = uniq([...(env.sceneActors ?? [])].filter(isPc));
  if (onScene.length) return { actors: onScene, source: "scene" };
  return { actors: uniq([...(env.actors ?? [])].filter(isPc)), source: "all" };
}

/**
 * The party the panels use: the resolved heroes, with the GM's hand changes (gen.off: ids ticked off; gen.extra: ids added).
 * Returns partyFrom()'s { size, level, pcs } plus { source, roster: [{ id, name, level, on }], others: [{ id, name }], actors (the ticked ones) }.
 */
export function resolveParty(gen, env) {
  const base = whoIsPlaying(env), off = new Set(gen?.off ?? []), extra = new Set(gen?.extra ?? []);
  const all = uniq([...env.actors ?? []].filter(isPc));
  const listed = uniq([...base.actors, ...all.filter((a) => extra.has(a.id))]);
  const roster = listed.map((a) => ({ id: a.id, name: a.name, level: readPc(a).level, on: !off.has(a.id) }));
  const actors = listed.filter((a) => !off.has(a.id));
  const ids = new Set(listed.map((a) => a.id));
  return { ...partyFrom(actors), source: base.source, roster, actors, others: all.filter((a) => !ids.has(a.id)).map((a) => ({ id: a.id, name: a.name })) };
}

/* ---------------------------------------------------------------- the formation */

/**
 * Cells for heroes around a point, nearest first. tokens: [{ id, w, h }] in grid squares; origin: { i, j } the cell of the clicked point.
 * free(i, j) says whether a single cell may be stood on (a wall between it and the point, or another token, says no).
 * Returns Map id -> { i, j } (top-left cell), or an id is missing when no room was found within `reach` squares.
 */
export function formation(tokens, origin, free, reach = 8) {
  const used = new Set(), out = new Map();
  const cands = [];
  for (let di = -reach; di <= reach; di++) for (let dj = -reach; dj <= reach; dj++) cands.push({ di, dj, d: di * di + dj * dj, a: Math.atan2(dj, di) });
  cands.sort((p, q) => p.d - q.d || p.a - q.a);
  for (const t of [...tokens].sort((p, q) => q.w * q.h - p.w * p.h)) {
    for (const c of cands) {
      const cells = [];
      for (let x = 0; x < t.w; x++) for (let y = 0; y < t.h; y++) cells.push([origin.i + c.di + x, origin.j + c.dj + y]);
      if (cells.some(([i, j]) => used.has(`${i},${j}`) || !free(i, j))) continue;
      cells.forEach(([i, j]) => used.add(`${i},${j}`));
      out.set(t.id, { i: origin.i + c.di, j: origin.j + c.dj });
      break;
    }
  }
  return out;
}

/**
 * Put heroes on a scene around a point (pixels). Heroes who already have a token there move (moveExisting, default) or stay put.
 * deps: { scene, grid (pixel size), blocked(from, to) -> bool (wall test between two points) }. Returns { created, moved, skipped } and
 * remembers them for undoPlace(). Tokens use each actor's prototype token (its size, link and disposition) and are visible.
 */
let last = null;
export const canUndoPlace = () => !!last;
export async function placeParty(actors, point, { moveExisting = true, ...deps } = {}) {
  const scene = deps.scene, grid = deps.grid, blocked = deps.blocked ?? (() => false);
  const here = [...scene.tokens].map((t) => ({ id: t.id, actorId: t.actorId, x: t.x, y: t.y, w: Math.max(1, Math.round(t.width ?? 1)), h: Math.max(1, Math.round(t.height ?? 1)) }));
  const mine = new Map(), skipped = [];
  for (const a of actors) {
    const t = here.find((x) => x.actorId === a.id);
    if (t && moveExisting) mine.set(a.id, t); else if (t) skipped.push(a.name);
  }
  const moving = new Set([...mine.values()].map((t) => t.id)), occ = new Set();
  for (const t of here) if (!moving.has(t.id)) for (let x = 0; x < t.w; x++) for (let y = 0; y < t.h; y++) occ.add(`${Math.floor(t.x / grid) + x},${Math.floor(t.y / grid) + y}`);
  const origin = { i: Math.floor(point.x / grid), j: Math.floor(point.y / grid) }, centre = (i, j) => ({ x: (i + 0.5) * grid, y: (j + 0.5) * grid });
  const free = (i, j) => !occ.has(`${i},${j}`) && !blocked(centre(origin.i, origin.j), centre(i, j));
  const todo = actors.filter((a) => !skipped.includes(a.name)).map((a) => {
    const t = mine.get(a.id), p = a.prototypeToken ?? {};
    return { id: a.id, a, w: t?.w ?? Math.max(1, Math.round(p.width ?? 1)), h: t?.h ?? Math.max(1, Math.round(p.height ?? 1)) };
  });
  const cells = formation(todo, origin, free);
  const moves = [], docs = [], fit = [];
  for (const t of todo) {
    const c = cells.get(t.id);
    if (!c) { skipped.push(t.a.name); continue; }
    const ex = mine.get(t.id), xy = { x: c.i * grid, y: c.j * grid };
    if (ex) moves.push({ _id: ex.id, ...xy, from: { x: ex.x, y: ex.y } });
    else docs.push({ ...(await t.a.getTokenDocument({ ...xy, hidden: false })).toObject() });
    fit.push(t.a.name);
  }
  const made = docs.length ? await scene.createEmbeddedDocuments("Token", docs) : [];
  if (moves.length) await teleportTokens(scene, moves.map(({ _id, x, y }) => ({ _id, x, y })));
  last = { scene, created: made.map((t) => t.id), moved: moves.map((m) => ({ _id: m._id, x: m.from.x, y: m.from.y })) };
  return { created: made.length, moved: moves.length, skipped, placed: fit };
}

/**
 * Move tokens to exact spots, the v14 way: a "displace" waypoint that ignores walls and terrain, so a hero is never stopped
 * short at a wall or left where the path was cut (the old `teleport` update option is deprecated). moves: [{_id, x, y}].
 */
export async function teleportTokens(scene, moves) {
  const movement = {};
  for (const m of moves) movement[m._id] = { waypoints: [{ x: m.x, y: m.y, action: "displace", snapped: false, explicit: true, checkpoint: true }], method: "api", autoRotate: false, showRuler: false, constrainOptions: { ignoreWalls: true, ignoreCost: true } };
  return scene.updateEmbeddedDocuments("Token", moves.map(({ _id, x, y }) => ({ _id, x, y })), { animate: false, movement });
}

/** Take back the last placement: delete the tokens it made, move the moved ones home. Returns false when there is nothing to undo. */
export async function undoPlace() {
  if (!last) return false;
  const { scene, created, moved } = last; last = null;
  const live = created.filter((id) => scene.tokens.get?.(id) ?? [...scene.tokens].find((t) => t.id === id));
  if (live.length) await scene.deleteEmbeddedDocuments("Token", live);
  const there = moved.filter((m) => scene.tokens.get?.(m._id) ?? [...scene.tokens].find((t) => t.id === m._id));
  if (there.length) await teleportTokens(scene, there);
  return true;
}
export const forgetPlace = () => { last = null; };

/* ---------------------------------------------------------------- Foundry side */

/** The live objects the resolver reads. */
export function liveEnv() {
  const scene = globalThis.canvas?.scene ?? game.scenes?.viewed;
  return { actors: game.actors.contents ?? [...game.actors], primary: game.actors.party ?? null, users: game.users.contents ?? [...game.users], sceneActors: [...(scene?.tokens ?? [])].map((t) => t.actor).filter(Boolean) };
}
export const resolveNow = (gen) => resolveParty(gen, liveEnv());

/** Wait for a click on the canvas (Escape cancels): the point in scene pixels, or null. */
export function pickPoint() {
  return new Promise((resolve) => {
    ui.notifications.info(L("Party.Click"));
    const done = (p) => { canvas.stage.off("pointerdown", onClick); document.removeEventListener("keydown", onKey); resolve(p); };
    const onClick = (e) => done(e.getLocalPosition(canvas.stage));
    const onKey = (e) => { if (e.key === "Escape") done(null); };
    canvas.stage.on("pointerdown", onClick);
    document.addEventListener("keydown", onKey);
  });
}

/**
 * Place the ticked heroes where the GM clicks. GM only. deps (tests): { user, scene, actors, confirm() -> { moveExisting } | null, pick(), grid, blocked, notify }.
 * Returns the placeParty() result or null when cancelled.
 */
export async function placePartyFlow(gen, deps = {}) {
  if (!(deps.user ?? game.user).isGM) throw new Error(L("Decks.GmOnly"));
  const scene = deps.scene ?? canvas?.scene;
  if (!scene) throw new Error(L("Decks.NoScene"));
  const actors = deps.actors ?? resolveNow(gen).actors;
  if (!actors.length) throw new Error(L("Party.None"));
  const ask = deps.confirm ?? (() => foundry.applications.api.DialogV2.prompt({
    window: { title: L("Party.Place") },
    content: `<p>${L("Party.ConfirmText", { count: actors.length })}</p><label><input type="checkbox" name="move" checked> ${L("Party.MoveHere")}</label>`,
    ok: { label: L("Party.Place"), callback: (_e, b) => ({ moveExisting: !!b.form.elements.move.checked }) }, rejectClose: false,
  }));
  const choice = await ask();
  if (!choice) return null;
  const point = await (deps.pick ?? pickPoint)();
  if (!point) return null;
  const blocked = deps.blocked ?? ((a, b) => !!CONFIG.Canvas.polygonBackends.move.testCollision(a, b, { type: "move", mode: "any" }));
  return placeParty(actors, point, { moveExisting: choice.moveExisting !== false, scene, grid: deps.grid ?? canvas.grid.size, blocked });
}

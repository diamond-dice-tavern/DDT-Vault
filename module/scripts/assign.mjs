/**
 * Assign players: hand ready-made characters (the pregenerated ones of an imported pack, else any player characters
 * the GM picks) to the world's players. Applying gives that player OWNER on the actor and makes it their character;
 * everyone else's permission on the actor stays as it was. Everything it changes is recorded, so Undo puts it back.
 * The plan, apply and undo are plain functions over documents; the dialog at the bottom only asks and reports.
 */
import { ID, L, esc } from "./catalog.mjs";
import { allRecordedPregens } from "./guide-data.mjs";

const OWNER = 3;
const levelOf = (actor, userId) => actor.ownership?.[userId];
/** Foundry's replace operator (v14), so an update swaps the whole object instead of merging into it. */
const replaceOp = (v) => globalThis.foundry?.data?.operators?.ForcedReplacement?.create?.(v) ?? v;

/**
 * Actors to offer: the pregens a pack import recorded (ids in the GM-only packs setting), else every player-character
 * actor for the GM to pick from. The pregen flag on an actor is never trusted on its own: an owner can set it.
 */
export function pregenActors(actors, recorded = allRecordedPregens()) {
  const ids = new Set(recorded ?? []), made = actors.filter((a) => ids.has(a.id));
  return made.length ? made : actors.filter((a) => a.type === "character");
}

/** The players to assign: every user that is not a GM. */
export const playersOf = (users) => users.filter((u) => !u.isGM);

/** A starting pick for each player: the character they already have if it is on offer, then the next free actor. */
export function suggest(users, actors) {
  const picks = {}, used = new Set();
  for (const u of users) if (u.character && actors.some((a) => a.id === u.character.id)) { picks[u.id] = u.character.id; used.add(u.character.id); }
  const free = actors.filter((a) => !used.has(a.id));
  for (const u of users) if (!picks[u.id]) { const a = free.shift(); if (a) picks[u.id] = a.id; }
  return picks;
}

/**
 * The plan for the GM's choices. picks: { userId: actorId } (empty = leave that player alone). Returns
 * { changes, problems }; one actor for two players, or an unknown user or actor, is a problem and nothing is applied.
 * Each change records what it will replace, which is what Undo restores.
 */
export function buildPlan(users, actors, picks, { link = false } = {}) {
  const changes = [], problems = [], taken = new Map();
  for (const [userId, actorId] of Object.entries(picks)) {
    if (!actorId) continue;
    const user = users.find((u) => u.id === userId), actor = actors.find((a) => a.id === actorId);
    if (!user || user.isGM || !actor) { problems.push({ userId, actorId, why: "unknown" }); continue; }
    if (taken.has(actorId)) { problems.push({ userId, actorId, why: "twice", with: taken.get(actorId) }); continue; }
    taken.set(actorId, user.id);
    changes.push({ userId, userName: user.name, actorId, actorName: actor.name, link: !!link && actor.prototypeToken?.actorLink !== true,
      before: { level: levelOf(actor, userId) ?? null, character: user.character?.id ?? null, link: actor.prototypeToken?.actorLink ?? false },
      alreadyOwner: levelOf(actor, userId) === OWNER && user.character?.id === actorId && (!link || actor.prototypeToken?.actorLink === true) });
  }
  return { changes: changes.filter((c) => !c.alreadyOwner), problems, unchanged: changes.filter((c) => c.alreadyOwner).length };
}

/** Write the plan. get: { user(id), actor(id) }. Returns the plan's changes, ready for undo(). */
export async function applyPlan(plan, get) {
  const done = [];
  for (const c of plan.changes) {
    const actor = get.actor(c.actorId), user = get.user(c.userId);
    if (!actor || !user) continue;
    await actor.update({ [`ownership.${c.userId}`]: OWNER, ...(c.link ? { "prototypeToken.actorLink": true } : {}) });
    await user.update({ character: c.actorId });
    done.push(c);
  }
  return done;
}

/** Put back what applyPlan replaced: the player's old character, the old permission (or none), the old token link. */
export async function undoPlan(done, get) {
  for (const c of done) {
    const actor = get.actor(c.actorId), user = get.user(c.userId);
    if (actor) {
      // v14 refuses an "ownership.-=id" key (the ownership field validates every key as a user id), so the whole map is
      // replaced, the way core's own ownership window does it.
      const ownership = { ...actor.ownership };
      if (c.before.level == null) delete ownership[c.userId]; else ownership[c.userId] = c.before.level;
      await actor.update({ ownership: replaceOp(ownership), ...(c.link ? { "prototypeToken.actorLink": c.before.link } : {}) });
    }
    if (user) await user.update({ character: c.before.character });
  }
  return done.length;
}

/** The choice form: one select per player. */
export function assignForm(users, actors, picks, link) {
  const opt = (a, sel) => `<option value="${esc(a.id)}"${sel ? " selected" : ""}>${esc(a.name)}</option>`;
  return `<div class="ddt-assign">
    <p>${esc(L("Assign.Intro"))}</p>
    ${users.length ? `<div class="ddt-assign-rows">${users.map((u) => `<label class="ddt-assign-row"><span>${esc(u.name)}</span>
      <select name="u-${esc(u.id)}"><option value="">${esc(L("Assign.Leave"))}</option>${actors.map((a) => opt(a, picks[u.id] === a.id)).join("")}</select></label>`).join("")}</div>`
      : `<p class="hint">${esc(L("Assign.NoPlayers"))}</p>`}
    <label class="ddt-assign-link"><input type="checkbox" name="link"${link ? " checked" : ""}> ${esc(L("Assign.Link"))}</label></div>`;
}

/** The lines shown before and after writing. */
export function planLines(plan) {
  const lines = plan.changes.map((c) => `<li>${esc(L("Assign.Line", { player: c.userName, actor: c.actorName }))}</li>`);
  for (const p of plan.problems) lines.push(`<li class="bad">${esc(L(p.why === "twice" ? "Assign.Twice" : "Assign.Unknown"))}</li>`);
  return `<div class="ddt-assign"><ul class="ddt-assign-rows">${lines.join("")}</ul>${plan.unchanged ? `<p class="hint">${esc(L("Assign.Unchanged", { count: plan.unchanged }))}</p>` : ""}</div>`;
}

/**
 * The whole flow: choose, confirm, apply, report with Undo. actorIds limits the offer (the actors a pack just made).
 * Returns the applied changes ([] when cancelled or nothing to do).
 */
export async function openAssign({ actorIds } = {}) {
  const D = foundry.applications.api.DialogV2;
  addAssignStyle();
  const users = playersOf(game.users.contents);
  let actors = pregenActors(game.actors.contents);
  if (actorIds?.length) actors = game.actors.contents.filter((a) => actorIds.includes(a.id));
  if (!actors.length) { ui.notifications.warn(L("Assign.NoActors")); return []; }
  const mode = await D.wait({ window: { title: L("Assign.Title") }, content: `<p>${esc(L("Assign.Mode"))}</p>`, rejectClose: false,
    buttons: [{ action: "gm", label: L("Assign.ModeGM"), default: true }, { action: "players", label: L("Assign.ModePlayers") }] }).catch(() => null);
  if (!mode) return [];
  const { postWelcome, postClaimCard } = await import("./welcome.mjs");
  if (mode === "players") { await postClaimCard(actors); ui.notifications.info(L("Assign.Posted")); return []; }
  const asked = await D.prompt({ window: { title: L("Assign.Title") }, content: assignForm(users, actors, suggest(users, actors), true),
    ok: { label: L("Assign.Review"), callback: (_e, button) => { const f = button.form.elements; return { picks: Object.fromEntries(users.map((u) => [u.id, f[`u-${u.id}`]?.value ?? ""])), link: !!f.link?.checked }; } }, rejectClose: false }).catch(() => null);
  if (!asked) return [];
  const plan = buildPlan(users, actors, asked.picks, { link: asked.link });
  if (plan.problems.length) { await D.prompt({ window: { title: L("Assign.Title") }, content: planLines({ ...plan, changes: [] }), ok: { label: L("Assign.Close") }, rejectClose: false }).catch(() => null); return []; }
  if (!plan.changes.length) { ui.notifications.info(L("Assign.Nothing")); return []; }
  if (!(await D.confirm({ window: { title: L("Assign.Confirm") }, content: planLines(plan), rejectClose: false }).catch(() => false))) return [];
  const get = { user: (id) => game.users.get(id), actor: (id) => game.actors.get(id) };
  const done = await applyPlan(plan, get);
  for (const c of done) await postWelcome(get.user(c.userId), get.actor(c.actorId)).catch((e) => console.warn(`${ID} | welcome card failed`, e));
  const undo = await D.wait({ window: { title: L("Assign.Done") }, content: planLines({ changes: done, problems: [], unchanged: 0 }), rejectClose: false,
    buttons: [{ action: "close", label: L("Assign.Close"), default: true }, { action: "undo", label: L("Assign.Undo") }] }).catch(() => "close");
  if (undo === "undo") { await undoPlan(done, get); ui.notifications.info(L("Assign.Undone", { count: done.length })); return []; }
  return done;
}

/**
 * v14's DialogV2 cleans its content and drops any <style> in it, so the dialogs' look goes into the page head once.
 */
export function addAssignStyle(doc = globalThis.document) {
  if (!doc || doc.getElementById(ASSIGN_STYLE_ID)) return false;
  const el = doc.createElement("style"); el.id = ASSIGN_STYLE_ID; el.textContent = ASSIGN_STYLE; doc.head.append(el);
  return true;
}
const ASSIGN_STYLE_ID = `${ID}-assign-style`;
export const ASSIGN_STYLE = `
.ddt-assign { --brass:#c9a35a; --line:#3a3022; color:#e9dfc8; display:flex; flex-direction:column; gap:8px; font-family:var(--font-body, Signika, sans-serif); }
.ddt-assign p { margin:0; } .ddt-assign .hint { color:#a89a80; font-size:12px; }
/* Foundry dialogs grow to fit and never scroll, so the list scrolls itself: the title, intro, link box and buttons stay on screen. */
.ddt-assign-rows { display:flex; flex-direction:column; gap:8px; max-height:calc(100vh - 260px); min-height:60px; overflow-y:auto; padding-right:2px; }
.ddt-assign-row { display:grid; grid-template-columns:140px 1fr; align-items:center; gap:10px; padding:6px 10px; border:1px solid var(--line); border-radius:4px; background:#1a171d; }
.ddt-assign-row span { font-family:var(--font-h1, "Modesto Condensed", serif); letter-spacing:.04em; color:#f0e2c2; }
.ddt-assign-link { display:flex; gap:8px; align-items:center; font-size:13px; }
.ddt-assign ul { display:block; margin:0; padding-left:18px; } .ddt-assign li.bad { color:#e08a7a; }
`;

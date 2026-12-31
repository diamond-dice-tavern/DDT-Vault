/**
 * Telling players who they are playing. After Assign players, each player gets a welcome card (whispered to them and the
 * GM) with their hero's portrait, a line of facts and an "Open my sheet" button. In "Let players choose" mode the GM posts
 * one claim card; a player's Claim click is only a request over the module socket, and the active GM's client checks it
 * and does the writing (players cannot set ownership). First claim wins. Every hook here returns at once unless the chat
 * card is ours, and non-GM clients never write anything.
 *
 * Trust: a chat message's flags are written by its author, so a player can post a card that looks like ours. Nothing is
 * read from a card's flags. A card counts only when a GM is its author AND the GM's client wrote its entry in the
 * GM-only world setting `claims` ({ [messageId]: { ids, claims: { [actorId]: { userId, userName, change } } } }). The
 * heroes on offer, who claimed what and the Undo data all come from that entry, and each hero must still be a pack's
 * pregen (one the GM's import recorded, never just an actor flag) or a player character when it is given. The claimer
 * is the user the server says sent the socket message.
 */
import { ID, L, esc } from "./catalog.mjs";
import { buildPlan, applyPlan, undoPlan } from "./assign.mjs";
import { isRecordedPregen } from "./guide-data.mjs";

const CHANNEL = `module.${ID}`;
const OWNER = 3;
const gmIds = () => game.users.contents.filter((u) => u.isGM).map((u) => u.id);
const plainText = (html) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&nbsp;/g, " ").replace(/\s+/g, " ").trim();
const getFlag = (doc) => doc?.flags?.[ID];
const CLAIMS_KEY = "claims", KEEP_CARDS = 20;
/**
 * Only these can be handed out from a claim card: a pack's pregen, or a player-character actor. Never a plain NPC. A pregen
 * is one whose id the GM's import recorded in the GM-only packs setting; the actor's own pregen flag is not trusted (an
 * owner can set it).
 */
export const claimable = (actor) => !!actor && (actor.type === "character" || isRecordedPregen(actor));
/** True when a GM posted this message (only then can it be a claim card). */
const byGM = (message) => message?.author?.isGM === true;
const readClaims = () => { try { const v = game.settings.get(ID, CLAIMS_KEY); return v && typeof v === "object" ? v : {}; } catch { return {}; } };
/** The GM-only entry of a claim card, or null when the card is not a GM's claim card. */
export function claimEntry(message) {
  if (!byGM(message) || !getFlag(message)?.claim || typeof message.id !== "string") return null;
  const e = readClaims()[message.id];
  return e && Array.isArray(e.ids) ? { ids: e.ids.filter((x) => typeof x === "string"), claims: e.claims && typeof e.claims === "object" ? e.claims : {} } : null;
}
/**
 * GM: write one card's entry, re-reading the setting first; the oldest cards are dropped so the setting stays small. entry
 * may be a function of the card's entry as it is at write time (read right before the write, nothing awaited between), so
 * a change another write made meanwhile is kept. Returns the entry written.
 */
async function saveEntry(messageId, entry) {
  const all = { ...readClaims() };
  if (typeof entry === "function") {
    const cur = all[messageId], claims = cur?.claims && typeof cur.claims === "object" ? cur.claims : {};
    entry = cur && Array.isArray(cur.ids) ? entry({ ids: cur.ids, claims }) : null;
  }
  if (entry) { delete all[messageId]; all[messageId] = entry; } else delete all[messageId];
  const keys = Object.keys(all);
  for (const k of keys.slice(0, Math.max(0, keys.length - KEEP_CARDS))) delete all[k];
  await game.settings.set(ID, CLAIMS_KEY, all);
  return entry;
}
/** Active GM only: drop the entry of a claim card that was deleted, so the setting does not keep dead entries. */
export async function pruneDeleted(message) {
  if (!game.user?.isGM || game.users.activeGM?.id !== game.user.id || !message?.id || !getFlag(message)?.claim) return false;
  if (!(message.id in readClaims())) return false;
  await saveEntry(message.id, null);
  return true;
}
/** Register the GM-only setting (world scope: only a GM can write it). */
export function registerClaimSetting() {
  game.settings.register(ID, CLAIMS_KEY, { scope: "world", config: false, type: Object, default: {}, restricted: true });
}

/** Species, class and level as one line, and the first lines of the biography as plain text. Missing parts are left out, never invented. */
export function heroInfo(actor) {
  const items = [...(actor.items ?? [])];
  const first = (type) => items.find((i) => i.type === type)?.name;
  const level = actor.system?.details?.level;
  const line = [first("race"), first("class"), level].filter(Boolean).join(" ");
  const text = plainText(actor.system?.details?.biography?.value);
  const blurb = text.length > 220 ? `${text.slice(0, 217).replace(/\s+\S*$/, "")}...` : text;
  return { line: line.trim() && (first("race") || first("class")) ? line : "", blurb };
}

/** True when this user owns the actor, which is the only case "Open my sheet" does anything. */
export const canOpen = (actor, user) => !!actor && !!user && !!actor.testUserPermission?.(user, "OWNER");

/** Whisper the welcome card to the player and the GM. */
export async function postWelcome(user, actor) {
  const { line, blurb } = heroInfo(actor);
  const content = `<div class="ddt-welcome">
    <img src="${esc(actor.img)}" alt="">
    <div><h3>${esc(L("Assign.WelcomeTitle", { player: user.name, actor: actor.name }))}</h3>
    ${line ? `<p class="line">${esc(line)}</p>` : ""}${blurb ? `<p>${esc(blurb)}</p>` : ""}
    <button type="button" data-ddt-open="${esc(actor.id)}"><i class="fa-solid fa-scroll" inert></i> ${esc(L("Assign.OpenSheet"))}</button></div></div>`;
  return ChatMessage.create({ whisper: [...new Set([user.id, ...gmIds()])], content, flags: { [ID]: { welcome: { actorId: actor.id, userId: user.id } } } });
}

/** The claim card's body: the heroes still free with a Claim button each, and who has taken the others. */
export function claimCardHtml(actors, claims = {}) {
  const row = (a) => { const c = claims[a.id], { line } = heroInfo(a);
    return `<li><img src="${esc(a.img)}" alt=""><span><strong>${esc(a.name)}</strong>${line ? `<br><em>${esc(line)}</em>` : ""}</span> ${c
      ? `<span class="taken">${esc(L("Assign.ClaimedBy", { player: c.userName }))}</span>`
      : `<button type="button" data-ddt-claim="${esc(a.id)}" aria-label="${esc(L("Assign.ClaimHero", { actor: a.name }))}">${esc(L("Assign.Claim"))}</button>`}</li>`; };
  return `<div class="ddt-welcome ddt-claim"><h3>${esc(L("Assign.ClaimTitle"))}</h3><p>${esc(L("Assign.ClaimIntro"))}</p><ul>${actors.map(row).join("")}</ul></div>`;
}

/** GM: post the claim card for these heroes (only pregens and player characters), and record it in the GM-only setting. */
export async function postClaimCard(actors) {
  if (!game.user?.isGM) return null;
  const offer = actors.filter(claimable), ids = offer.map((a) => a.id);
  const message = await ChatMessage.create({ content: claimCardHtml(offer), flags: { [ID]: { claim: { ids } } } });
  if (message?.id) await saveEntry(message.id, { ids, claims: {} });
  return message;
}

const tell = (user, key, data) => ChatMessage.create({ whisper: [user.id], content: `<p class="ddt-welcome-note">${esc(L(key, data))}</p>` });
const get = { user: (id) => game.users.get(id), actor: (id) => game.actors.get(id) };
const playerOwns = (actor) => game.users.contents.some((u) => !u.isGM && actor.ownership?.[u.id] === OWNER);
const redraw = (message, entry) => message.update({ content: claimCardHtml(entry.ids.map((id) => game.actors.get(id)).filter(claimable), entry.claims) });

let queue = Promise.resolve();
/**
 * Run on the active GM's client. req: { actorId, messageId }. sender: the user the socket says sent it. Returns "ok" or why
 * not ("gm", "unknown", "taken", "hasHero"). Requests run one after another, so the first to arrive wins.
 */
export function handleClaim(req, sender, { message } = {}) {
  return inTurn(() => claimNow(req, sender, message ?? game.messages?.get(req?.messageId)));
}
/** Claims and releases run one after another on the GM's client, so neither works from an entry the other is changing. */
function inTurn(fn) {
  const run = queue.then(fn);
  queue = run.catch(() => {});
  return run;
}
async function claimNow(req, sender, message) {
  if (sender?.isGM) return "gm";
  const entry = claimEntry(message), actor = get.actor(req?.actorId);
  if (!sender || !entry || !actor || !entry.ids.includes(actor.id) || !claimable(actor)) return "unknown";
  if (entry.claims[actor.id] || playerOwns(actor)) { await tell(sender, "Assign.Taken", { actor: actor.name }); return "taken"; }
  if (sender.character) { await tell(sender, "Assign.HasHero", { actor: sender.character.name }); return "hasHero"; }
  // The plan is for the socket's sender only: nothing in the request names a user.
  const plan = buildPlan(game.users.contents, [actor], { [sender.id]: actor.id }, { link: false });
  const done = await applyPlan(plan, get);
  if (!done.length) return "unknown";
  const claim = { userId: sender.id, userName: sender.name, change: done[0] };
  const next = await saveEntry(message.id, (cur) => ({ ids: cur.ids, claims: { ...cur.claims, [actor.id]: claim } }));
  if (next) await redraw(message, next);
  await postWelcome(sender, actor);
  return "ok";
}

/**
 * GM: take a claim back (Undo for a claim): the old ownership and character return, and the hero is free again. The Undo
 * data is the GM-only setting's, recorded by the GM's client at claim time; the card's flags are never read.
 */
export function releaseClaim(message, actorId) {
  if (!game.user?.isGM) return Promise.resolve(false);
  return inTurn(() => releaseNow(message, actorId));
}
async function releaseNow(message, actorId) {
  const entry = claimEntry(message), c = entry?.claims?.[actorId];
  if (!c?.change || c.change.actorId !== actorId || c.change.userId !== c.userId) return false;
  await undoPlan([c.change], get);
  const next = await saveEntry(message.id, (cur) => { const claims = { ...cur.claims }; delete claims[actorId]; return { ids: cur.ids, claims }; });
  if (next) await redraw(message, next);
  return true;
}

/** A player's click: ask the active GM. The GM's own click needs no request. */
export function requestClaim(actorId, messageId) {
  if (!game.users.activeGM) return false;
  game.socket.emit(CHANNEL, { action: "claim", args: [actorId, messageId] });
  return true;
}

/** The socket listener: only the active GM acts, and only on "claim". */
export async function onSocket(msg, senderId) {
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return false;
  if (!msg || msg.action !== "claim" || !Array.isArray(msg.args)) return false;
  const [actorId, messageId] = msg.args;
  if (typeof actorId !== "string" || typeof messageId !== "string") return false;
  return handleClaim({ actorId, messageId }, game.users.get(senderId));
}

/**
 * Chat content is cleaned on the server and a <style> tag is not among the tags it keeps, so the cards' look lives in the
 * page head, added once on every client.
 */
export function addWelcomeStyle(doc = globalThis.document) {
  if (!doc || doc.getElementById(STYLE_ID)) return false;
  const el = doc.createElement("style"); el.id = STYLE_ID; el.textContent = WELCOME_STYLE; doc.head.append(el);
  return true;
}
const STYLE_ID = `${ID}-welcome-style`;

/** Wire the card buttons. Cheap test first: a message that is not ours is ignored. */
export function registerWelcome() {
  Hooks.once("init", () => addWelcomeStyle());
  Hooks.once("setup", () => { game.socket.on(CHANNEL, (msg, senderId) => onSocket(msg, senderId)); });
  Hooks.on("deleteChatMessage", (message) => { pruneDeleted(message).catch((err) => console.warn("ddt-vault | could not prune a claim entry", err)); });
  Hooks.on("renderChatMessageHTML", (message, html) => {
    const f = getFlag(message);
    if (!f?.welcome && !f?.claim) return;
    html.querySelectorAll("[data-ddt-open]").forEach((b) => b.addEventListener("click", () => {
      const actor = game.actors.get(b.dataset.ddtOpen);
      if (canOpen(actor, game.user)) actor.sheet.render(true); else ui.notifications.warn(L("Assign.NotYou"));
    }));
    // A card a player posted is not ours, however it looks: its buttons stay dead.
    if (f.claim && !byGM(message)) return;
    html.querySelectorAll("[data-ddt-claim]").forEach((b) => b.addEventListener("click", () => {
      if (game.user.isGM) return ui.notifications.info(L("Assign.GMNoClaim"));
      if (!requestClaim(b.dataset.ddtClaim, message.id)) ui.notifications.warn(L("Assign.NoGM"));
      else b.disabled = true;
    }));
    if (f.claim && game.user.isGM) for (const [id, c] of Object.entries(claimEntry(message)?.claims ?? {})) {
      const b = document.createElement("button");
      b.type = "button"; b.textContent = `${L("Assign.Release")}: ${c.userName}`;
      b.addEventListener("click", async () => { if (await releaseClaim(message, id)) ui.notifications.info(L("Assign.Released")); });
      html.querySelector(".ddt-claim")?.append(b);
    }
  });
}

export const WELCOME_STYLE = `
.ddt-welcome { --brass:#c9a35a; display:flex; gap:10px; padding:8px; background:#1a171d; border:1px solid #3a3022; border-radius:4px; color:#e9dfc8; }
.ddt-welcome.ddt-claim { flex-direction:column; } .ddt-welcome img { width:64px; height:64px; object-fit:cover; border:1px solid var(--brass); border-radius:4px; }
.ddt-welcome h3 { margin:0 0 4px; font-family:var(--font-h1, "Modesto Condensed", serif); color:#f0e2c2; letter-spacing:.04em; border:0; }
.ddt-welcome p { margin:2px 0; } .ddt-welcome .line, .ddt-welcome em { color:var(--brass); font-size:12px; display:block; }
.ddt-welcome ul { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:6px; }
.ddt-welcome li { display:flex; align-items:center; gap:8px; } .ddt-welcome li > span:first-of-type { flex:1; } .ddt-welcome .taken { color:#a89a80; font-size:12px; }
.ddt-welcome button { margin-top:4px; }
`;

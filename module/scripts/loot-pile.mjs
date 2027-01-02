/**
 * The "Loot pile" actor sheet: what a loot pile made by the Loot generator shows instead of the NPC stat block. Only the pile's
 * name, picture, items and coins. Each item has a Take button and there is a Take coins button: taking is a move (the pile loses what
 * the taker gains), which dragging onto a sheet cannot be made to do, so the rows are not draggable.
 * It is registered for NPC actors but never as their default; the Vault picks it per pile with flags.core.sheetClass
 * ("ddt-vault.LootPileSheet", the id Foundry builds from the scope and the class name).
 */
import { ID, L, esc } from "./catalog.mjs";

export const SHEET_ID = `${ID}.LootPileSheet`;
const n = (v) => Number(v) || 0;
export const COINS = ["pp", "gp", "ep", "sp", "cp"];

/** The pile as plain markup. actor: { name, img, system.currency, items (a list or a Collection) }. */
export function pileHtml(actor) {
  const cur = actor.system?.currency ?? {};
  const items = [...(actor.items?.contents ?? actor.items ?? [])];
  const rows = items.map((i) => {
    const q = n(i.system?.quantity);
    return `<li class="ddt-pile-row" data-item-id="${esc(i.id)}"><img src="${esc(i.img)}" alt="" width="32" height="32"><span>${esc(q > 1 ? `${q} \u00d7 ${i.name}` : i.name)}</span><button type="button" data-action="takeItem" data-item-id="${esc(i.id)}" aria-label="${esc(L("Loot.TakeAria", { name: i.name }))}">${esc(L("Loot.TakeItem"))}</button></li>`;
  }).join("");
  const coins = COINS.filter((k) => n(cur[k])).map((k) => `${n(cur[k])} ${k}`).join(", ");
  return `<section class="ddt-pile">
    <header><img src="${esc(actor.img)}" alt="" width="64" height="64"><h2>${esc(actor.name)}</h2></header>
    ${items.length ? `<h3>${esc(L("Loot.PileItems"))}</h3><p class="hint">${esc(L("Loot.PileTakeHint"))}</p><ul>${rows}</ul>` : ""}
    ${coins ? `<h3>${esc(L("Loot.PileCoins"))}</h3><p class="ddt-pile-coins">${esc(coins)} <button type="button" data-action="takeCoins">${esc(L("Loot.TakeCoins"))}</button></p>` : ""}
    ${!items.length && !coins ? `<p class="hint">${esc(L("Loot.PileEmpty"))}</p>` : ""}
  </section>`;
}

/** Items made on a D&D Beyond-linked character must be marked, or the next D&D Beyond import deletes them. Changes data in place. */
export function markDdb(actor, data) {
  if (actor?.flags?.ddbimporter) {
    data.flags = { ...data.flags, ddbimporter: { ...data.flags?.ddbimporter, ignoreItemImport: true, ignoreItemUpdate: true } };
  }
  return data;
}

/** Takes in flight, so two at once on the same item or the same coins cannot both succeed. */
const inflight = new Set();
const keyOf = (pile, what) => `${pile.uuid ?? pile.id}|${what}`;
const findItem = (pile, id) => pile.items?.get?.(id) ?? [...(pile.items?.contents ?? pile.items ?? [])].find((i) => i.id === id);

/** Move all of the pile's coins (pp, gp, ep, sp, cp) onto the taker. The pile is emptied first, then the taker credited; if the credit
 *  fails the pile gets its coins back. False when there is nothing to take; else the amounts taken. */
export async function takeCoins(pile, taker) {
  const key = keyOf(pile, "coins");
  if (inflight.has(key)) return false;
  inflight.add(key);
  try {
    const cur = pile.system?.currency ?? {}, took = Object.fromEntries(COINS.map((k) => [k, n(cur[k])]));
    const paid = COINS.filter((k) => took[k]);
    if (!paid.length) return false;
    await pile.update(Object.fromEntries(paid.map((k) => [`system.currency.${k}`, 0])));
    try {
      const have = taker.system?.currency ?? {};
      await taker.update(Object.fromEntries(paid.map((k) => [`system.currency.${k}`, n(have[k]) + took[k]])));
    } catch (e) {
      await pile.update(Object.fromEntries(paid.map((k) => [`system.currency.${k}`, took[k]])));
      throw e;
    }
    return { ...took, text: paid.map((k) => `${took[k]} ${k}`).join(", ") };
  } finally { inflight.delete(key); }
}

/** Move one item (the whole stack) from the pile to the taker: removed from the pile first, then made on the taker; if making it fails
 *  the pile gets it back. False when the item is gone (someone else took it first). */
export async function takeItem(pile, taker, itemId) {
  const key = keyOf(pile, itemId);
  if (inflight.has(key)) return false;
  inflight.add(key);
  try {
    const item = findItem(pile, itemId);
    if (!item) return false;
    // Things inside a container carry its id; taking only the container would strand them on an id that no longer exists.
    if ([...(pile.items?.contents ?? pile.items ?? [])].some((i) => i.system?.container === itemId)) return { reason: "container" };
    const orig = item.toObject(), data = foundryClone(orig);
    delete data._id;
    if (data.system) delete data.system.container;
    markDdb(taker, data);
    await pile.deleteEmbeddedDocuments("Item", [itemId]);
    try { await taker.createEmbeddedDocuments("Item", [data]); } catch (e) {
      await pile.createEmbeddedDocuments("Item", [orig], { keepId: true });
      throw e;
    }
    return { name: item.name };
  } finally { inflight.delete(key); }
}
const foundryClone = (o) => JSON.parse(JSON.stringify(o));

/* ---------------------------------------------------------------- taking over the module socket: the GM's client does the move */

export const CHANNEL = `module.${ID}`;
const TAKE = "lootTake", TAKEN = "lootTaken";
const WAIT_MS = 8000;
const pending = new Map();
/** Requests that gave up waiting: a reply that still arrives is shown as the real result. id -> { who, kind, until }. */
const timedOut = new Map();
const LATE_MS = 60000;
let seq = 0;

/** The active GM's side: check the request, then run the move. req: { kind: "item"|"coins", pile, actor, itemId }. Returns { ok, ... } or { ok: false, reason }. */
export async function handleTake(req, sender, deps = {}) {
  const look = deps.fromUuid ?? ((u) => fromUuid(u));
  try {
    if (!sender || !req || !["item", "coins"].includes(req.kind) || typeof req.pile !== "string" || typeof req.actor !== "string") return { ok: false, reason: "invalid" };
    const [found, taker] = [await look(req.pile), await look(req.actor)];
    const pile = found?.isToken && found.baseActor ? found.baseActor : found; // a token's own copy of the pile is never the one moved
    if (!pile || !taker) return { ok: false, reason: "gone" };
    const vault = pile.getFlag?.(ID, "lootPile") ?? pile.flags?.[ID]?.lootPile;
    if (!vault) return { ok: false, reason: "invalid" };
    if (!(sender.isGM || (taker.testUserPermission?.(sender, "OWNER") && pile.testUserPermission?.(sender, "OBSERVER")))) return { ok: false, reason: "denied" };
    const r = req.kind === "coins" ? await takeCoins(pile, taker) : await takeItem(pile, taker, String(req.itemId ?? ""));
    if (r?.reason) return { ok: false, reason: r.reason };
    return r ? { ok: true, ...r } : { ok: false, reason: "gone" };
  } catch (e) { console.warn(`${ID} | loot take failed`, e); return { ok: false, reason: "failed" }; }
}

/** A player's client asks for a take; the GM's client answers. GM clicks run here at once. Resolves { ok, ... } or { ok: false, reason }. */
export function requestTake(kind, pile, taker, itemId, deps = {}) {
  const g = deps.game ?? globalThis.game;
  const active = g.users?.activeGM;
  if (g.user.isGM && (!active || active.id === g.user.id)) return handleTake({ kind, pile: pile.uuid, actor: taker.uuid, itemId }, g.user, deps);
  if (!g.users?.activeGM) return Promise.resolve({ ok: false, reason: "nogm" });
  const id = `${g.user.id}-${++seq}`;
  return new Promise((resolve) => {
    const t = setTimeout(() => {
      pending.delete(id);
      const now = Date.now();
      for (const [k, v] of timedOut) if (v.until < now) timedOut.delete(k);
      timedOut.set(id, { who: taker.name, kind, until: now + LATE_MS });
      resolve({ ok: false, reason: "nogm" });
    }, deps.waitMs ?? WAIT_MS);
    pending.set(id, (r) => { clearTimeout(t); resolve(r); });
    (deps.socket ?? g.socket).emit(CHANNEL, { action: TAKE, args: [{ kind, pile: pile.uuid, actor: taker.uuid, itemId, id }] });
  });
}

/** The note for a reply that came after the wait ran out. */
function lateNotice(r, rec) {
  if (r?.ok) ui.notifications.info(rec.kind === "coins" ? L("Loot.CoinsTaken", { text: r.text }) : L("Loot.ItemTaken", { name: r.name, who: rec.who }));
  else ui.notifications.warn(L(failKey(r?.reason, rec.kind === "coins" ? "Loot.CoinsGone" : "Loot.ItemGone")));
}

/** The socket listener. Only the active GM acts on a request; only the asking player reads the answer. */
export async function onSocket(msg, senderId, deps = {}) {
  const g = deps.game ?? globalThis.game;
  if (!msg || !Array.isArray(msg.args)) return false;
  if (msg.action === TAKEN) {
    const a = msg.args[0];
    if (!a || a.to !== g.user.id) return false;
    if (!g.users?.get?.(senderId)?.isGM) return false; // only a GM's client answers
    const done = pending.get(a.id); pending.delete(a.id);
    if (done) { done(a.result); return true; }
    const rec = timedOut.get(a.id);
    if (!rec || rec.until < Date.now()) return false;
    timedOut.delete(a.id);
    (deps.onLate ?? lateNotice)(a.result, rec);
    return true;
  }
  if (msg.action !== TAKE) return false;
  if (!g.user.isGM || g.users.activeGM?.id !== g.user.id) return false;
  const req = msg.args[0], sender = g.users.get?.(senderId);
  const result = await handleTake(req, sender, deps);
  (deps.socket ?? g.socket).emit(CHANNEL, { action: TAKEN, args: [{ id: req?.id, to: senderId, result }] });
  return true;
}

export const PILE_STYLE = `
.ddt-pile { padding:12px; display:flex; flex-direction:column; gap:6px; }
.ddt-pile header { display:flex; align-items:center; gap:12px; }
.ddt-pile h2, .ddt-pile h3 { margin:0; border:0; }
.ddt-pile ul { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-pile-row span { flex:1; }
.ddt-pile-row { display:flex; align-items:center; gap:8px; padding:2px 6px; border:1px solid var(--color-border-light-tertiary, #888); border-radius:3px; }
`;

/** Who takes: the user's own character, else (for a GM) the selected token's actor. */
const takerOf = () => game.user.character ?? (game.user.isGM ? globalThis.canvas?.tokens?.controlled?.[0]?.actor : null) ?? null;

/** The message for a refused take. */
export const failKey = (reason, gone) => ({ nogm: "Loot.NoGm", denied: "Loot.Denied", failed: "Loot.TakeFailed", container: "Loot.PileContainer" })[reason] ?? gone;

/** The sheet class, built on Foundry's ActorSheetV2 (passed in so it can be tested without Foundry). */
export function makePileSheet(Base) {
  return class LootPileSheet extends Base {
    static DEFAULT_OPTIONS = {
      classes: ["ddt-vault", "ddt-loot-pile"],
      position: { width: 380, height: "auto" },
      window: { resizable: true, controls: [] },
      actions: {
        takeCoins: async function takeCoinsAction() {
          const who = takerOf();
          if (!who) return ui.notifications.warn(L("Loot.NoCharacter"));
          const r = await requestTake("coins", this.document, who);
          if (r.ok) ui.notifications.info(L("Loot.CoinsTaken", { text: r.text }));
          else ui.notifications.warn(L(failKey(r.reason, "Loot.CoinsGone")));
        },
        takeItem: async function takeItemAction(_event, target) {
          const who = takerOf();
          if (!who) return ui.notifications.warn(L("Loot.NoCharacter"));
          const r = await requestTake("item", this.document, who, target.dataset.itemId);
          if (r.ok) ui.notifications.info(L("Loot.ItemTaken", { name: r.name, who: who.name }));
          else ui.notifications.warn(L(failKey(r.reason, "Loot.ItemGone")));
        },
      },
    };

    /** Just the pile's name: not "Non-Player Character: name". */
    get title() { return this.document.name; }

    async _prepareContext(options) {
      const ctx = await super._prepareContext?.(options);
      return { ...ctx, html: pileHtml(this.document) };
    }

    /** An observer's sheet is not editable, so Foundry disables every form control. The Take buttons are not edits (the GM's client moves
     *  the loot and checks the asker), so they stay usable for anyone who can see the pile; nothing else on the sheet is a field. */
    _toggleDisabled(disabled) {
      super._toggleDisabled?.(disabled);
      if (!disabled || !this.document.testUserPermission?.(game.user, "OBSERVER")) return;
      for (const b of this.element?.querySelectorAll?.("button[data-action='takeItem'], button[data-action='takeCoins']") ?? []) b.disabled = false;
    }

    async _renderHTML(context) { const t = document.createElement("template"); t.innerHTML = `<style>${PILE_STYLE}</style>${context.html}`; return t.content; }

    _replaceHTML(result, content) { content.replaceChildren(result); }
  };
}

/** Register the sheet for NPC actors: chosen per actor, never the default. deps lets a test pass fakes. */
export function registerPileSheet(deps = {}) {
  const Base = deps.Base ?? foundry.applications.sheets.ActorSheetV2;
  (deps.DocumentSheetConfig ?? foundry.applications.apps.DocumentSheetConfig).registerSheet(deps.Actor ?? CONFIG.Actor.documentClass, ID, makePileSheet(Base), {
    types: ["npc"], makeDefault: false, canBeDefault: false, label: () => L("Loot.SheetLabel"),
  });
}

export function registerLootPile() {
  Hooks.once("init", () => registerPileSheet());
  Hooks.once("setup", () => { game.socket?.on?.(CHANNEL, (msg, senderId) => { onSocket(msg, senderId).catch((e) => console.warn(`${ID} | loot socket`, e)); }); });
}

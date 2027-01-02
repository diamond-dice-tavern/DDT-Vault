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

/** Move all of the pile's coins (pp, gp, ep, sp, cp) onto the taker. False when there is nothing to take; else the amounts taken. */
export async function takeCoins(pile, taker) {
  const cur = pile.system?.currency ?? {}, have = taker.system?.currency ?? {}, took = Object.fromEntries(COINS.map((k) => [k, n(cur[k])]));
  if (!COINS.some((k) => took[k])) return false;
  await taker.update(Object.fromEntries(COINS.filter((k) => took[k]).map((k) => [`system.currency.${k}`, n(have[k]) + took[k]])));
  await pile.update(Object.fromEntries(COINS.filter((k) => took[k]).map((k) => [`system.currency.${k}`, 0])));
  return { ...took, text: COINS.filter((k) => took[k]).map((k) => `${took[k]} ${k}`).join(", ") };
}

/** Move one item (the whole stack) from the pile to the taker: made on the taker first, then removed from the pile, so it is never lost
 *  and never kept in both. False when the item is gone (someone else took it first). */
export async function takeItem(pile, taker, itemId) {
  const item = pile.items?.get?.(itemId) ?? [...(pile.items?.contents ?? pile.items ?? [])].find((i) => i.id === itemId);
  if (!item) return false;
  const data = item.toObject();
  delete data._id;
  await taker.createEmbeddedDocuments("Item", [data]);
  await pile.deleteEmbeddedDocuments("Item", [itemId]);
  return { name: item.name };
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
          const r = await takeCoins(this.document, who);
          if (r) ui.notifications.info(L("Loot.CoinsTaken", { text: r.text }));
        },
        takeItem: async function takeItemAction(_event, target) {
          const who = takerOf();
          if (!who) return ui.notifications.warn(L("Loot.NoCharacter"));
          const r = await takeItem(this.document, who, target.dataset.itemId);
          ui.notifications[r ? "info" : "warn"](r ? L("Loot.ItemTaken", { name: r.name, who: who.name }) : L("Loot.ItemGone"));
        },
      },
    };

    /** Just the pile's name: not "Non-Player Character: name". */
    get title() { return this.document.name; }

    async _prepareContext(options) {
      const ctx = await super._prepareContext?.(options);
      return { ...ctx, html: pileHtml(this.document) };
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

export function registerLootPile() { Hooks.once("init", () => registerPileSheet()); }

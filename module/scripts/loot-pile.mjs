/**
 * The "Loot pile" actor sheet: what a loot pile made by the Loot generator shows instead of the NPC stat block. Only the pile's
 * name, picture, items (drag one onto a character sheet, with the item's normal drag data) and coins, plus a Take coins button.
 * It is registered for NPC actors but never as their default; the Vault picks it per pile with flags.core.sheetClass
 * ("ddt-vault.LootPileSheet", the id Foundry builds from the scope and the class name).
 */
import { ID, L, esc } from "./catalog.mjs";

export const SHEET_ID = `${ID}.LootPileSheet`;
const n = (v) => Number(v) || 0;

/** The pile as plain markup. actor: { name, img, system.currency, items (a list or a Collection) }. */
export function pileHtml(actor) {
  const cur = actor.system?.currency ?? {}, gp = n(cur.gp), sp = n(cur.sp);
  const items = [...(actor.items?.contents ?? actor.items ?? [])];
  const rows = items.map((i) => {
    const q = n(i.system?.quantity);
    return `<li class="draggable ddt-pile-row" draggable="true" data-item-id="${esc(i.id)}"><img src="${esc(i.img)}" alt="" width="32" height="32"><span>${esc(q > 1 ? `${q} \u00d7 ${i.name}` : i.name)}</span></li>`;
  }).join("");
  const coins = [gp ? `${gp} gp` : "", sp ? `${sp} sp` : ""].filter(Boolean).join(", ");
  return `<section class="ddt-pile">
    <header><img src="${esc(actor.img)}" alt="" width="64" height="64"><h2>${esc(actor.name)}</h2></header>
    ${items.length ? `<h3>${esc(L("Loot.PileItems"))}</h3><p class="hint">${esc(L("Loot.PileDragHint"))}</p><ul>${rows}</ul>` : ""}
    ${coins ? `<h3>${esc(L("Loot.PileCoins"))}</h3><p class="ddt-pile-coins">${esc(coins)} <button type="button" data-action="takeCoins">${esc(L("Loot.TakeCoins"))}</button></p>` : ""}
    ${!items.length && !coins ? `<p class="hint">${esc(L("Loot.PileEmpty"))}</p>` : ""}
  </section>`;
}

/** Move the pile's gold and silver onto the taker. False when there is nothing to take. */
export async function takeCoins(pile, taker) {
  const cur = pile.system?.currency ?? {}, gp = n(cur.gp), sp = n(cur.sp);
  if (!gp && !sp) return false;
  const have = taker.system?.currency ?? {};
  await taker.update({ "system.currency.gp": n(have.gp) + gp, "system.currency.sp": n(have.sp) + sp });
  await pile.update({ "system.currency.gp": 0, "system.currency.sp": 0 });
  return { gp, sp };
}

export const PILE_STYLE = `
.ddt-pile { padding:12px; display:flex; flex-direction:column; gap:6px; }
.ddt-pile header { display:flex; align-items:center; gap:12px; }
.ddt-pile h2, .ddt-pile h3 { margin:0; border:0; }
.ddt-pile ul { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-pile-row { display:flex; align-items:center; gap:8px; padding:2px 6px; border:1px solid var(--color-border-light-tertiary, #888); border-radius:3px; cursor:grab; }
`;

/** The sheet class, built on Foundry's ActorSheetV2 (passed in so it can be tested without Foundry). */
export function makePileSheet(Base) {
  return class LootPileSheet extends Base {
    static DEFAULT_OPTIONS = {
      classes: ["ddt-vault", "ddt-loot-pile"],
      position: { width: 380, height: "auto" },
      window: { resizable: true, controls: [] },
      actions: {
        takeCoins: async function takeCoinsAction() {
          const who = game.user.character;
          if (!who) return ui.notifications.warn(L("Loot.NoCharacter"));
          const r = await takeCoins(this.document, who);
          if (r) ui.notifications.info(L("Loot.CoinsTaken", r));
        },
      },
    };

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

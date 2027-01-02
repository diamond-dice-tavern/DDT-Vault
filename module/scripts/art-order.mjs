/**
 * The Toolkit's "SRD monster art" card. Core's Compendium Art lets the top package of the world's art order win
 * (core setting "compendiumArtConfiguration": { <package id>: { portraits, tokens, items, priority } }, lowest priority
 * first, see CompendiumArt#getPackages). dnd5e ships its own mapping for nearly every SRD id we map and sorts first by
 * default, so ours only shows once the Vault is above dnd5e. The card says which is first and, after a confirm, moves the
 * Vault just above dnd5e; the previous value is kept in a GM-only world setting so Undo puts it back exactly.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { L, esc } from "./catalog.mjs";

export const ID = "ddt-vault";
export const CORE_KEY = "compendiumArtConfiguration";
export const BACKUP_KEY = "artOrderBackup";
const STEP = 100000; // CONST.SORT_INTEGER_DENSITY, the spacing core itself uses

/**
 * configs: core's getPackages() result (sorted, each with packageId, title, priority, portraits, tokens).
 * state: "first" (ours above the system, or the system has no mapping), "behind", or "missing" (our mapping is not
 * registered, e.g. the module flag was removed). off: our portraits and tokens are both unticked in core's window.
 */
export function artStatus(configs = [], id = ID, system = "dnd5e") {
  const ours = configs.findIndex((c) => c.packageId === id), sys = configs.findIndex((c) => c.packageId === system);
  if (ours < 0) return { state: "missing", off: false };
  const c = configs[ours];
  return { state: sys < 0 || ours < sys ? "first" : "behind", off: c.portraits === false && c.tokens === false };
}

/** The package order with ours moved to just above the system; the rest keep their places. */
export function reorder(configs = [], id = ID, system = "dnd5e") {
  const ids = configs.map((c) => c.packageId);
  if (!ids.includes(id) || !ids.includes(system)) return ids;
  const rest = ids.filter((x) => x !== id);
  rest.splice(rest.indexOf(system), 0, id);
  return rest;
}

/**
 * The new core setting value: every package gets its place in the new order as an evenly spaced priority (as core's own
 * window saves it), keeping its portraits, tokens and items ticks and any other stored keys. Never mutates its inputs.
 */
export function oursFirst(configs = [], stored = {}, id = ID, system = "dnd5e") {
  const byId = new Map(configs.map((c) => [c.packageId, c]));
  const out = {};
  reorder(configs, id, system).forEach((pkg, i) => {
    const c = byId.get(pkg);
    out[pkg] = { ...(stored?.[pkg] ?? {}), portraits: c.portraits !== false, tokens: c.tokens !== false, items: c.items !== false, priority: (i + 1) * STEP };
  });
  return out;
}

/** The titles in order, before and after, for the confirm dialog. */
export function orderTitles(configs = [], order = configs.map((c) => c.packageId)) {
  const t = new Map(configs.map((c) => [c.packageId, c.title ?? c.packageId]));
  return order.map((p) => t.get(p) ?? p);
}

/** The backup kept for Undo: a copy of the previous core value (null when it was never set). */
export const makeBackup = (prev, at) => ({ prev: prev == null ? null : structuredClone(prev), at });
export const hasBackup = (b) => !!b && typeof b === "object" && "prev" in b && !!b.at;

/** The card (GM only; the caller decides who sees it). status: artStatus(); canUndo: a backup is saved. */
export function srdArtCard({ status, canUndo = false } = {}) {
  const st = status?.state ?? "missing";
  const icon = st === "first" ? "fa-circle-check" : st === "behind" ? "fa-circle-exclamation" : "fa-circle-info";
  return `<article class="ddt-vault-tk-card ddt-vault-tk-srdart" aria-labelledby="ddt-tk-srdart" data-art="${esc(st)}">
    <h3 id="ddt-tk-srdart"><i class="fa-solid fa-dragon" inert></i> ${esc(L("Toolkit.SrdArt.Title"))}</h3>
    <p class="ddt-vault-tk-gate" role="status" data-gate="${st === "first" ? "Ready" : st}"><i class="fa-solid ${icon}" inert></i> ${esc(L(`Toolkit.SrdArt.State.${st}`))}</p>
    ${status?.off ? `<p class="ddt-vault-tk-gate">${esc(L("Toolkit.SrdArt.Off"))}</p>` : ""}
    <p>${esc(L("Toolkit.SrdArt.Text"))}</p>
    <div class="ddt-vault-tk-row ddt-vault-actrow">
      ${st === "behind" ? `<button type="button" data-action="tk-art-first">${esc(L("Toolkit.SrdArt.Button"))}</button>` : ""}
      ${canUndo ? `<button type="button" data-action="tk-art-undo"><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Toolkit.SrdArt.Undo"))}</button>` : ""}
      <button type="button" data-action="tk-art-config">${esc(L("Toolkit.SrdArt.Open"))}</button>
    </div>
  </article>`;
}

/* -------------------- Foundry side -------------------- */

export function registerArtOrderSetting() {
  // The core art order before the GM pressed "Use our art first", for Undo. World scope, GM writes only.
  game.settings.register(ID, BACKUP_KEY, { scope: "world", config: false, type: Object, default: {}, restricted: true });
}

const packages = () => game.compendiumArt?.getPackages?.() ?? [];
export const currentStatus = () => artStatus(packages(), ID, game.system?.id);
export const canUndo = () => hasBackup(game.settings.get(ID, BACKUP_KEY));
const list = (titles) => `<ol>${titles.map((t) => `<li>${esc(t)}</li>`).join("")}</ol>`;
const reload = () => foundry.applications.settings.SettingsConfig.reloadConfirm({ world: true });

/** Ask, then move the Vault above the system in the art order. Nothing changes without the confirm. */
export async function useOursFirst() {
  if (!game.user.isGM) return;
  const configs = packages(), system = game.system.id;
  const status = artStatus(configs, ID, system);
  if (status.state !== "behind") return ui.notifications.info(L(`Toolkit.SrdArt.State.${status.state}`));
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: L("Toolkit.SrdArt.ConfirmTitle") },
    content: `<p>${esc(L("Toolkit.SrdArt.ConfirmBody"))}</p><p><strong>${esc(L("Toolkit.SrdArt.Before"))}</strong></p>${list(orderTitles(configs))}<p><strong>${esc(L("Toolkit.SrdArt.After"))}</strong></p>${list(orderTitles(configs, reorder(configs, ID, system)))}<p>${esc(L("Toolkit.SrdArt.ConfirmUndo"))}</p>`,
    rejectClose: false,
  }).catch(() => false);
  if (!ok) return;
  const stored = game.settings.get("core", CORE_KEY);
  await game.settings.set(ID, BACKUP_KEY, makeBackup(stored, new Date().toISOString()));
  await game.settings.set("core", CORE_KEY, oursFirst(configs, stored, ID, system));
  ui.notifications.info(L("Toolkit.SrdArt.Done"));
  return reload();
}

/** Ask, then put back the art order saved before "Use our art first". */
export async function undoArtOrder() {
  if (!game.user.isGM) return;
  const saved = game.settings.get(ID, BACKUP_KEY);
  if (!hasBackup(saved)) return ui.notifications.warn(L("Toolkit.SrdArt.NothingToUndo"));
  const ok = await foundry.applications.api.DialogV2.confirm({
    window: { title: L("Toolkit.SrdArt.UndoTitle") },
    content: `<p>${esc(L("Toolkit.SrdArt.UndoBody"))}</p>`,
    rejectClose: false,
  }).catch(() => false);
  if (!ok) return;
  await game.settings.set("core", CORE_KEY, saved.prev ?? {});
  await game.settings.set(ID, BACKUP_KEY, {});
  ui.notifications.info(L("Toolkit.SrdArt.Undone"));
  return reload();
}

export function openArtConfig() {
  return new foundry.applications.apps.CompendiumArtConfig().render({ force: true });
}

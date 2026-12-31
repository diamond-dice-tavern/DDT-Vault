/**
 * Animated item icons: our items carry an animated WebP as their img and flags["ddt-vault"].icon = { animated, still }.
 * A per-client setting swaps the rendered <img> elements to the still on this computer only; no document is written.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID } from "./catalog.mjs";

export const MODES = ["animated", "still"];

/** The mode a client starts with: still when the browser asks for reduced motion. */
export const defaultMode = (reduced) => (reduced ? "still" : "animated");

/** A path as comparable text: no query or fragment, no leading slash, percent-escapes decoded (a bad escape stays as written). */
export function normalise(src) {
  if (typeof src !== "string" || !src) return null;
  let p = src.split(/[?#]/)[0].replace(/^\/+/, "");
  try { p = decodeURIComponent(p); } catch { /* keep as written */ }
  return p || null;
}

/** Normalised animated path -> still path from item data (documents or plain objects). Malformed or identical pairs are skipped. */
export function iconPairs(items) {
  const map = new Map();
  for (const it of items ?? []) {
    const i = it?.flags?.[ID]?.icon;
    const from = normalise(i?.animated), to = typeof i?.still === "string" && i.still ? i.still.replace(/^\/+/, "") : null;
    if (from && to && from !== normalise(to)) map.set(from, to);
  }
  return map;
}

/** Does an update's change touch the image or our flag scope (nested, dotted or deleted)? */
export function touchesIcons(changes) {
  if (!changes || typeof changes !== "object") return false;
  if ("img" in changes) return true;
  if (Object.keys(changes).some((k) => k === `flags.${ID}` || k.startsWith(`flags.${ID}.`) || k.startsWith(`flags.-=${ID}`))) return true;
  const f = changes.flags;
  return !!f && typeof f === "object" && (ID in f || `-=${ID}` in f);
}
/** Does this document carry our animated-icon flag? */
export const hasIcon = (doc) => !!doc?.flags?.[ID]?.icon;
/** Does this actor own an item with the icon flag? */
export const actorHasIcons = (actor) => [...(actor?.items ?? [])].some(hasIcon);

/**
 * The map to use for one rendered window: the world map plus the icons of the document the window shows (an unlinked token's
 * actor, a compendium item). Returns the world map itself when the document adds nothing.
 */
export function pairsFor(app, base) {
  const doc = app?.document ?? app?.item ?? app?.actor;
  if (!doc) return base;
  const own = iconPairs([doc, ...(doc.items ?? [])]);
  return own.size ? new Map([...base, ...own]) : base;
}

/**
 * Bring the images under `root` in line with the mode; returns how many were changed. Still: known animated sources become
 * their still (the original attribute is kept in data-ddt-animated). Animated: only images we swapped go back.
 */
export function swapIn(root, map, mode) {
  if (!root?.querySelectorAll) return 0;
  let n = 0;
  if (mode === "still") {
    if (!map?.size) return 0;
    for (const el of root.querySelectorAll("img")) {
      if (el.dataset.ddtAnimated !== undefined) continue;
      const src = el.getAttribute("src"), to = map.get(normalise(src));
      if (!to) continue;
      el.dataset.ddtAnimated = src;
      el.setAttribute("src", to);
      n++;
    }
  } else {
    for (const el of root.querySelectorAll("img[data-ddt-animated]")) {
      el.setAttribute("src", el.dataset.ddtAnimated);
      delete el.dataset.ddtAnimated;
      n++;
    }
  }
  return n;
}

/* ---------- Foundry side ---------- */

let mode = "animated"; // cached: read at init and on every change, never per render
let map = new Map(), dirty = true;

// Foundry Collections are iterable but have no array methods: spread first, then flatMap.
export const worldIconItems = () => [...(game.items ?? []), ...[...(game.actors ?? [])].flatMap((a) => [...(a.items ?? [])])];
const pairs = () => { if (dirty) { map = iconPairs(worldIconItems()); dirty = false; } return map; };
const render = (el, app) => { if (mode === "still") swapIn(el, pairsFor(app, pairs()), mode); };

export function registerIcons() {
  Hooks.once("init", () => {
    const reduced = !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    game.settings.register(ID, "itemIcons", {
      name: "DDTVAULT.Settings.Icons.Name", hint: "DDTVAULT.Settings.Icons.Hint", scope: "client", config: true, type: String, default: defaultMode(reduced),
      choices: { animated: game.i18n.localize("DDTVAULT.Settings.Icons.Animated"), still: game.i18n.localize("DDTVAULT.Settings.Icons.Still") },
      onChange: (v) => { mode = v; swapIn(document.body, pairs(), mode); },
    });
    try { mode = game.settings.get(ID, "itemIcons"); } catch { mode = "animated"; }
  });
  // Cheap: the map is rebuilt lazily, only when the mode is Still and an icon-bearing document changed. Every render handler returns at once in Animated.
  // Only changes that can alter the map count: an item's image or our flag, or an item or actor that carries the icon flag.
  for (const h of ["createItem", "deleteItem"]) Hooks.on(h, (it) => { if (hasIcon(it)) dirty = true; });
  Hooks.on("updateItem", (_it, changes) => { if (touchesIcons(changes)) dirty = true; });
  for (const h of ["createActor", "deleteActor"]) Hooks.on(h, (a) => { if (actorHasIcons(a)) dirty = true; });
  Hooks.on("renderApplicationV2", (app, el) => render(el, app));
  Hooks.on("renderChatMessageHTML", (_msg, el) => render(el));
}

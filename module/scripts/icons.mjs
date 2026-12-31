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

const items = () => [...(game.items ?? []), ...(game.actors ?? []).flatMap((a) => [...(a.items ?? [])])];
const pairs = () => { if (dirty) { map = iconPairs(items()); dirty = false; } return map; };
const render = (el) => { if (mode === "still") swapIn(el, pairs(), mode); };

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
  // Cheap: the map is rebuilt lazily, only when the mode is Still and something changed. Every render handler returns at once in Animated.
  for (const h of ["createItem", "updateItem", "deleteItem", "createActor", "deleteActor"]) Hooks.on(h, () => { dirty = true; });
  Hooks.on("renderApplicationV2", (_app, el) => render(el));
  Hooks.on("renderChatMessageHTML", (_msg, el) => render(el));
}

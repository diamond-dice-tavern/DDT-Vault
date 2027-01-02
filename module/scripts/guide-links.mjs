/**
 * Links from each Vault panel to its chapter of the GM guide on the site. The anchor ids are shared with the page
 * (the workshop's vault/guide.astro, later the interactive guide), so they must not change.
 * Pure: it only builds HTML; the links open in a new browser tab.
 */
import { L, esc } from "./catalog.mjs";

export const GUIDE_BASE = "https://tavern.woodlandwilds.com/workshop/vault/guide/";
export const GUIDE_ANCHORS = ["start", "tokens", "adventures", "map-packs", "premium", "macros", "macro-editor", "effects", "item-tables", "forge", "names", "encounters", "loot", "scan", "modules", "settings"];
/** The chapter for each Vault tab or view (every first-row tab, every Advanced entry and the views inside the Toolkit). */
export const TAB_ANCHOR = {
  browse: "tokens", adventures: "adventures", maps: "map-packs", patron: "premium",
  toolkit: "start", fx: "effects", macros: "macros", scan: "scan", modules: "modules",
  forge: "forge", decks: "encounters", itemtables: "item-tables", names: "names", loot: "loot",
};
/** The chapter for a tab; the macro editor has its own while it is open. */
export const anchorFor = (tab, { editor = false } = {}) => (tab === "macros" && editor ? "macro-editor" : TAB_ANCHOR[tab] ?? "start");
export const guideUrl = (id) => `${GUIDE_BASE}#${id}`;

const link = (id, cls, icon, text) => `<a class="${cls}" href="${esc(guideUrl(id))}" target="_blank" rel="noopener"><i class="fa-solid ${icon}" inert></i> ${esc(L(text))}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a>`;
/** The small "Guide" link in a panel's header. */
export const guideLinkHtml = (tab, opts) => link(anchorFor(tab, opts), "ddt-vault-guidelink ddt-vault-guidebtn", "fa-book", "GmGuide.Link");
/** "How to use the Vault", in the footer. */
export const startLinkHtml = () => link("start", "ddt-vault-guidelink", "fa-circle-question", "GmGuide.Start");

export const GUIDE_LINK_STYLE = `
.ddt-vault-root a.ddt-vault-guidelink { font-size:13px; color:var(--brass); text-decoration:underline; text-underline-offset:3px; white-space:nowrap; }
.ddt-vault-root a.ddt-vault-guidelink:hover, .ddt-vault-root a.ddt-vault-guidelink:focus-visible { color:#f0e2c2; }
.ddt-vault-root a.ddt-vault-guidebtn { display:inline-flex; align-items:center; gap:6px; box-sizing:border-box; height:34px; padding:0 12px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); font-size:13px; line-height:1; text-decoration:none; }
.ddt-vault-root a.ddt-vault-guidebtn:hover, .ddt-vault-root a.ddt-vault-guidebtn:focus-visible { border-color:var(--brass-hi); color:var(--ink); }
.ddt-vault-foot { display:flex; justify-content:space-between; align-items:center; gap:12px; }
`;

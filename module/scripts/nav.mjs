/**
 * The Vault window's navigation (layout "3A"): four content tabs on the first row, and an Advanced menu for the GM's tools.
 * Pure: it only decides which tabs a user may see and builds the tab row; the window does the switching and remembers the
 * last tab and last Advanced item per client.
 *
 * Tab ids are kept from earlier versions where a tab kept its job: "browse" is the Tokens tab, "patron" is Premium.
 * Forge, Decks and Item tables are views inside the Toolkit, so they belong to its Advanced entry.
 */
import { L, esc } from "./catalog.mjs";

/** The first row. */
export const MAIN_TABS = [
  { id: "browse", icon: "fa-images", label: "Tab.Tokens", gm: false },
  { id: "adventures", icon: "fa-map-location-dot", label: "Tab.Adventures", gm: true },
  { id: "maps", icon: "fa-map", label: "Tab.Maps", gm: true },
  { id: "patron", icon: "fa-crown", label: "Tab.Premium", gm: false },
];
/** The Advanced menu. */
export const ADVANCED = [
  { id: "toolkit", icon: "fa-toolbox", label: "Tab.Toolkit", text: "Nav.Toolkit", gm: false },
  { id: "fx", icon: "fa-wand-sparkles", label: "Tab.Effects", text: "Nav.Effects", gm: true },
  { id: "macros", icon: "fa-keyboard", label: "Tab.Macros", text: "Nav.Macros", gm: true },
  { id: "scan", icon: "fa-magnifying-glass", label: "Tab.Scan", text: "Nav.Scan", gm: false },
  { id: "modules", icon: "fa-puzzle-piece", label: "Tab.Modules", text: "Nav.Modules", gm: false },
];
/** Views that sit inside one Advanced entry (not a tab or menu entry of their own). */
export const SUBVIEWS = { forge: "toolkit", decks: "toolkit", itemtables: "toolkit", names: "toolkit", loot: "toolkit" };

const visible = (list, gm) => list.filter((t) => gm || !t.gm);
export const mainTabs = (gm) => visible(MAIN_TABS, gm);
export const advancedTabs = (gm) => visible(ADVANCED, gm);

/** The Advanced entry a tab belongs to, or null for a first-row tab (or anything unknown). */
export function advancedOf(tab) {
  if (SUBVIEWS[tab]) return SUBVIEWS[tab];
  return ADVANCED.some((a) => a.id === tab) ? tab : null;
}
/** Can this user open this tab? */
export const allowed = (tab, gm) => mainTabs(gm).some((t) => t.id === tab) || (!!advancedOf(tab) && advancedTabs(gm).some((a) => a.id === advancedOf(tab)) && (gm || !(tab in SUBVIEWS)));

/** A saved or typed "where I was last", made safe. */
export function cleanNav(v, gm = true) {
  const tab = typeof v?.tab === "string" && allowed(v.tab, gm) ? v.tab : "browse";
  const adv = typeof v?.adv === "string" && advancedTabs(gm).some((a) => a.id === v.adv) ? v.adv : "toolkit";
  return { tab, adv };
}
/** The "last place" after moving to a tab: the tab itself, and the last Advanced entry used. */
export function remember(prev, tab, gm = true) {
  const p = cleanNav(prev, gm), a = advancedOf(tab);
  return allowed(tab, gm) ? { tab, adv: a ?? p.adv } : p;
}

/**
 * The tab row. open: the Advanced menu is showing. Each first-row tab is a tab button; Advanced is a menu button whose
 * entries carry the same data-tab, so one handler switches both.
 */
export function navHtml({ tab, gm, open = false, last = "toolkit" }) {
  const cur = advancedOf(tab);
  const main = mainTabs(gm).map((t) => `<button type="button" role="tab" data-tab="${t.id}" aria-selected="${tab === t.id}"><i class="fa-solid ${t.icon}" inert></i> ${esc(L(t.label))}</button>`).join("");
  const items = advancedTabs(gm).map((a) => `<li role="none"><button type="button" role="menuitemradio" data-tab="${a.id}" aria-checked="${cur === a.id}"${a.id === last && cur !== a.id ? ' data-last="1"' : ""}><i class="fa-solid ${a.icon}" inert></i><span><b>${esc(L(a.label))}</b><small>${esc(L(a.text))}</small></span></button></li>`).join("");
  return `<nav class="ddt-vault-tabs" aria-label="${esc(L("Nav.Label"))}"><div class="ddt-vault-tablist" role="tablist">${main}</div>
    <div class="ddt-vault-advwrap"><button type="button" class="ddt-vault-advbtn" data-action="nav-adv" aria-haspopup="menu" aria-expanded="${open}" aria-controls="ddt-vault-advmenu" data-current="${cur ? "1" : "0"}"><i class="fa-solid fa-sliders" inert></i> ${esc(L("Nav.Advanced"))} <i class="fa-solid fa-caret-down" inert></i></button>
    ${open ? `<ul id="ddt-vault-advmenu" class="ddt-vault-advmenu" role="menu" aria-label="${esc(L("Nav.Advanced"))}">${items}</ul>` : ""}</div></nav>`;
}

export const NAV_STYLE = `
.ddt-vault-tabs { align-items:flex-end; }
.ddt-vault-tablist { display:flex; gap:2px; flex:1 1 auto; }
.ddt-vault-advwrap { position:relative; margin-left:auto; padding-bottom:3px; }
.ddt-vault-root .ddt-vault-tabs .ddt-vault-advbtn { height:30px; padding:0 12px; margin:0; border:1px solid var(--brass-lo); border-radius:4px; background:#231f27; color:#d8ccb2; font-size:14px; }
.ddt-vault-root .ddt-vault-tabs .ddt-vault-advbtn[data-current="1"] { border-color:var(--brass); color:#f0e2c2; }
.ddt-vault-advmenu { position:absolute; right:0; top:calc(100% + 2px); z-index:20; list-style:none; margin:0; padding:6px; min-width:300px; background:var(--panel); border:1px solid var(--brass); border-radius:4px; box-shadow:0 10px 24px rgba(0,0,0,.55); }
.ddt-vault-root .ddt-vault-advmenu button { display:flex; align-items:flex-start; gap:10px; width:100%; height:auto; padding:7px 10px; background:transparent; border:0; border-radius:3px; text-align:left; font-size:14px; color:var(--ink); }
.ddt-vault-advmenu button i { width:18px; margin-top:3px; color:var(--brass); text-align:center; }
.ddt-vault-advmenu button span { display:flex; flex-direction:column; }
.ddt-vault-advmenu button small { color:var(--dim); font-size:12px; line-height:1.3; }
.ddt-vault-advmenu button[aria-checked="true"] { background:#2b2430; }
.ddt-vault-advmenu button:hover, .ddt-vault-advmenu button:focus-visible { background:#2b2430; }
.ddt-vault-advmenu button[data-last] b::after { content:" *"; color:var(--brass); }
.ddt-vault-actrow { display:flex; flex-wrap:wrap; align-items:center; gap:8px; }
.ddt-vault-root .ddt-vault-actrow > button { flex:0 1 auto; width:auto; max-width:100%; height:34px !important; margin-top:0; padding:0 14px !important; }
.ddt-vault-headbtns { display:flex; gap:6px; margin-right:auto; }
.ddt-vault-root .ddt-vault-headbtns button { height:28px; font-size:13px; }
`;

/**
 * The search box with an autocomplete list, as the Tokens tab uses it: a combobox input, grouped suggestions picked by mouse,
 * Up and Down, Enter and Escape. Pure: it builds the markup (and decides what a key does); the window owns the state and re-renders.
 * Used by the Tokens search and the Item tables search, so both look and behave the same.
 */
import { L, esc } from "./catalog.mjs";

/**
 * groups: [{ kind, items: [{ kind, label, count?, hint? }] }]. Suggestion buttons carry data-suggest="<flat index>" (or suggestAttr).
 * data: the data attribute pair that routes the input, e.g. { key: "data-filter", value: "text" }.
 */
export function searchBoxHtml({ id, listId = `${id}-sugg`, value = "", placeholder, label, data, focus, groups = [], active = -1, listLabel, keysHint, suggestAttr = "data-suggest", groupLabel = (k) => k, kindLabel = (k) => k }) {
  const flat = groups.flatMap((g) => g.items);
  let n = -1;
  return `<div class="ddt-vault-search">
          <label for="${id}" class="ddt-vault-legend">${esc(label)}</label>
          <div class="ddt-vault-searchbox"><i class="fa-solid fa-magnifying-glass" inert></i>
            <input id="${id}" type="search" role="combobox" aria-autocomplete="list" aria-expanded="${flat.length > 0}" aria-controls="${listId}"${active >= 0 ? ` aria-activedescendant="${listId}-${active}"` : ""} autocomplete="off" spellcheck="false" ${data.key}="${data.value}" data-focus="${focus}" value="${esc(value)}" placeholder="${esc(placeholder)}"></div>
          ${flat.length ? `<ul id="${listId}" class="ddt-vault-sugg" role="listbox" aria-label="${esc(listLabel)}">${groups.map((g) => `<li class="ddt-vault-sugg-group" role="presentation">${esc(groupLabel(g.kind))}</li>${g.items.map((it) => { n++; return `<li role="option" id="${listId}-${n}" aria-selected="${n === active}"><button type="button" tabindex="-1" ${suggestAttr}="${n}"><span class="ddt-vault-sugg-kind">${esc(kindLabel(it.kind))}</span><span class="ddt-vault-sugg-label">${esc(it.label)}</span>${it.count ? `<span class="ddt-vault-sugg-count">${it.count}</span>` : it.hint ? `<span class="ddt-vault-sugg-count">${esc(it.hint)}</span>` : ""}</button></li>`; }).join("")}`).join("")}<li class="ddt-vault-sugg-hint" role="presentation">${esc(keysHint ?? L("Suggest.Keys"))}</li></ul>` : ""}
        </div>`;
}

/**
 * What a key does in the box. s: { sugOpen, sugIndex }; n: the suggestions shown. Returns null (not ours), "render" (state changed,
 * draw again), { pick: index } (Enter on a suggestion) or "close". Arrow keys open the list first.
 */
export function sugKey(s, key, n) {
  if (key === "ArrowDown" || key === "ArrowUp") {
    if (!s.sugOpen) { s.sugOpen = true; s.sugIndex = 0; return "render"; }
    if (!n) return "handled";
    s.sugIndex = ((s.sugIndex ?? 0) + (key === "ArrowDown" ? 1 : n - 1)) % n;
    return "render";
  }
  if (key === "Enter" && s.sugOpen && n) return { pick: Math.min(s.sugIndex ?? 0, n - 1) };
  if (key === "Escape" && s.sugOpen) { s.sugOpen = false; return "close"; }
  return null;
}

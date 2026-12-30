/**
 * The Toolkit tab: one place for the GM's tools (Forge, Decks, pack import, Starter adventure, Assign players, Wards, Automation check, compendium scan) and the GM starter guide.
 * Pure: it only builds HTML and says where each button goes; the Vault window does the opening, so every gate
 * (Patreon, GM-only) stays where it already is.
 */
import { ID, L, esc } from "./catalog.mjs";

const SITE = "https://tavern.woodlandwilds.com";
export const GUIDE_LINKS = [
  { url: `${SITE}/workshop/guides/hosting/`, label: "Toolkit.Guide.Hosting", icon: "fa-server" },
  { url: `${SITE}/workshop/guides/players/`, label: "Toolkit.Guide.Players", icon: "fa-users" },
  { url: `${SITE}/workshop/vault/guide/`, label: "Toolkit.Guide.Vault", icon: "fa-book-open" },
];
export const TIPS = ["Toolkit.Tip.One", "Toolkit.Tip.Two", "Toolkit.Tip.Three"];

/** gm: only the GM sees it; gate: its Patreon gate state is shown on the card. */
export const CARDS = [
  { id: "forge", action: "tk-forge", icon: "fa-hammer", title: "Toolkit.Forge.Title", text: "Toolkit.Forge.Text", button: "Toolkit.Forge.Button", gm: true },
  { id: "decks", action: "tk-decks", icon: "fa-clone", title: "Toolkit.Decks.Title", text: "Toolkit.Decks.Text", button: "Toolkit.Decks.Button", gm: true },
  { id: "import", action: "tk-import", icon: "fa-box-open", title: "Toolkit.Import.Title", text: "Toolkit.Import.Text", button: "Toolkit.Import.Button", gate: true },
  { id: "starter", action: "tk-starter", icon: "fa-map-location-dot", title: "Toolkit.Starter.Title", text: "Toolkit.Starter.Text", button: "Toolkit.Starter.Soon", gm: true, starter: true },
  { id: "assign", action: "tk-assign", icon: "fa-user-group", title: "Toolkit.Assign.Title", text: "Toolkit.Assign.Text", button: "Toolkit.Assign.Button", gm: true },
  { id: "wards", action: "tk-wards", icon: "fa-book-sparkles", title: "Toolkit.Wards.Title", text: "Toolkit.Wards.Text", button: "Toolkit.Wards.Button" },
  { id: "automation", action: "tk-automation", icon: "fa-gears", title: "Toolkit.Automation.Title", text: "Toolkit.Automation.Text", button: "Toolkit.Automation.Button", gm: true },
  { id: "scan", action: "tk-scan", icon: "fa-magnifying-glass", title: "Toolkit.Scan.Title", text: "Toolkit.Scan.Text", button: "Toolkit.Scan.Button", gm: true },
];

/** Where a card's button goes: a Vault tab (with the Scan source), the Ward window, or the Automation check. Null for anything else. */
export function target(action) {
  switch (action) {
    case "tk-forge": return { tab: "forge" };
    case "tk-decks": return { tab: "decks" };
    case "tk-import": return { tab: "patron" };
    case "tk-scan": return { tab: "scan", source: "packs" };
    case "tk-wards": return { wards: true };
    case "tk-automation": return { automation: true };
    case "tk-assign": return { assign: true };
    case "tk-starter": return { starter: true };
    default: return null;
  }
}

/** The pack-import gate, by the patron status (see patron.mjs status()). The real check stays in the Patron tab. */
export function importGate(st) {
  if (!st?.linked) return "NotLinked";
  if (st.level < 0) return "NotMember";
  if (st.level < 1) return "FreeMember";
  if (st.expired) return "Expired";
  return "Ready";
}

/** The actor whose Book of Wards to open: a selected token first, then the player's own character. */
export function wardActor(controlled, character) {
  const has = (a) => a?.items?.some?.((i) => i.system?.identifier === "book-of-wards");
  return controlled.map((t) => t.actor).find(has) ?? (has(character) ? character : null);
}

/**
 * The starter adventure card's state from the free index: no pack yet is "soon"; a pack never imported is "import";
 * one whose installed revision (kept on its root folders) differs is "update"; the same revision is "again".
 * busy: the progress text while it imports.
 */
export function starterState(pack, folders = [], busy = "") {
  if (!pack) return { mode: "soon", label: "Toolkit.Starter.Soon", disabled: true };
  if (busy) return { mode: "busy", label: null, text: busy, disabled: true };
  const mine = folders.filter((f) => f.flags?.[ID]?.pack === pack.slug);
  if (!mine.length) return { mode: "import", label: "Toolkit.Starter.Import" };
  return mine.some((f) => f.flags?.[ID]?.rev !== pack.rev) ? { mode: "update", label: "Toolkit.Starter.Update" } : { mode: "again", label: "Toolkit.Starter.Again" };
}

export function toolkitTab({ gm, patron, starter }) {
  const cards = CARDS.filter((c) => gm || !c.gm).map((c) => {
    const gate = c.gate ? importGate(patron) : null;
    const st = c.starter ? starterState(starter?.pack, starter?.folders, starter?.busy) : null;
    const label = st ? (st.text ?? L(st.label)) : L(c.button);
    return `<article class="ddt-vault-tk-card" aria-labelledby="ddt-tk-${c.id}">
      <h3 id="ddt-tk-${c.id}"><i class="fa-solid ${c.icon}" inert></i> ${esc(L(c.title))}</h3>
      <p>${esc(L(c.text))}</p>
      ${gate ? `<p class="ddt-vault-tk-gate" data-gate="${gate}"><i class="fa-solid ${gate === "Ready" ? "fa-circle-check" : "fa-lock"}" inert></i> ${esc(L(`Toolkit.Gate.${gate}`))}</p>` : ""}
      ${st?.mode === "soon" ? `<p class="ddt-vault-tk-gate">${esc(L("Toolkit.Starter.SoonText"))}</p>` : ""}
      <button type="button" data-action="${c.action}" aria-describedby="ddt-tk-${c.id}"${st?.disabled ? " disabled" : ""}>${esc(label)}</button>
    </article>`;
  }).join("");
  return `<section class="ddt-vault-tk">
    <p>${esc(L("Toolkit.Intro"))}</p>
    <div class="ddt-vault-tk-cards">${cards}</div>
    <aside class="ddt-vault-tk-guide" aria-labelledby="ddt-tk-guide">
      <h3 id="ddt-tk-guide"><i class="fa-solid fa-compass" inert></i> ${esc(L("Toolkit.Guide.Title"))}</h3>
      <p>${esc(L("Toolkit.Guide.Intro"))}</p>
      <ul class="ddt-vault-tk-links">${GUIDE_LINKS.map((g) => `<li><a href="${esc(g.url)}" target="_blank" rel="noopener"><i class="fa-solid ${g.icon}" inert></i> ${esc(L(g.label))}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a></li>`).join("")}</ul>
      <ul class="ddt-vault-tk-tips">${TIPS.map((t) => `<li>${esc(L(t))}</li>`).join("")}</ul>
    </aside>
  </section>`;
}

export const TOOLKIT_STYLE = `
.ddt-vault-tk { display:flex; flex-direction:column; gap:14px; padding:14px; overflow:auto; min-height:0; }
.ddt-vault-tk-cards { display:grid; grid-template-columns:repeat(auto-fit, minmax(240px, 1fr)); gap:12px; }
.ddt-vault-tk-card, .ddt-vault-tk-guide { border:1px solid var(--line); border-radius:4px; padding:10px 14px 14px; background:#1a171d; }
.ddt-vault-tk-card { display:flex; flex-direction:column; gap:8px; }
.ddt-vault-tk h3 { margin:0; border:0; font-size:18px; color:#f0e2c2; }
.ddt-vault-tk h3 i { color:var(--brass); }
.ddt-vault-tk-card p, .ddt-vault-tk-guide p { margin:0; }
.ddt-vault-tk-card button { margin-top:auto; }
.ddt-vault-tk-gate { font-size:12px; color:#b3a78f; }
.ddt-vault-tk-gate[data-gate="Ready"] i { color:#8fbf8f; }
.ddt-vault-tk-links { list-style:none; display:flex; flex-wrap:wrap; gap:6px 18px; margin:8px 0; padding:0; }
.ddt-vault-tk-links a { color:#d9b46a; }
.ddt-vault-tk-tips { margin:6px 0 0; padding-left:18px; font-size:13px; color:#b3a78f; }
.ddt-vault-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
`;

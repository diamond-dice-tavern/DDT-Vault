/**
 * The first-steps checklist for a new GM: eight ticks kept per world, each with a button that jumps to that tool or page.
 * Some ticks come on their own when the action is easy to detect (Dawnkeeper imported); the rest tick when the GM
 * uses the step's button, or by hand. Dismissable. Pure above the "Foundry side" line.
 */
import { ID, L, esc } from "./catalog.mjs";

const SITE = "https://tavern.woodlandwilds.com";
/** action: a Toolkit target (see toolkit.mjs target()); url: a page; pack: the pack the import button needs. */
export const STEPS = [
  { id: "install", url: `${SITE}/workshop/vault/guide/`, icon: "fa-download" },
  { id: "scan", action: "tk-scan", icon: "fa-magnifying-glass" },
  { id: "forge", action: "tk-forge", icon: "fa-hammer" },
  { id: "encounter", action: "tk-decks", icon: "fa-clone" },
  { id: "automation", action: "tk-automation", icon: "fa-gears" },
  { id: "dawnkeeper", action: "tk-adv-import", pack: "dawnkeeper", icon: "fa-box-open" },
  { id: "party", action: "tk-assign", icon: "fa-user-group" },
  { id: "joinkit", url: `${SITE}/workshop/guides/players/`, icon: "fa-users" },
];

/** Steps we can see are done: the Vault is installed if this runs, and Dawnkeeper is done once its pack record exists. */
export function detect({ records = {} } = {}) {
  const out = { install: true };
  if (records.dawnkeeper) out.dawnkeeper = true;
  return out;
}

export function progress(ticks = {}, auto = {}) {
  const done = STEPS.filter((s) => ticks[s.id] || auto[s.id]).length;
  return { done, total: STEPS.length, complete: done === STEPS.length };
}

export function firstStepsCard({ ticks = {}, auto = {}, dismissed = false } = {}) {
  if (dismissed) return "";
  const p = progress(ticks, auto);
  const rows = STEPS.map((s) => {
    const on = !!(ticks[s.id] || auto[s.id]);
    const label = L(`FirstSteps.Step.${s.id}`);
    return `<li data-step="${s.id}" data-done="${on}">
      <button type="button" class="ddt-vault-tk-tick" data-action="tk-step-tick" data-step="${s.id}" role="checkbox" aria-checked="${on}" aria-label="${esc(label)}"${auto[s.id] ? " disabled" : ""}><i class="fa-solid ${on ? "fa-square-check" : "fa-square"}" inert></i></button>
      <span>${esc(label)}</span>
      <button type="button" data-action="tk-step-go" data-step="${s.id}" aria-label="${esc(L("FirstSteps.GoAria", { step: label }))}"><i class="fa-solid ${s.icon}" inert></i> ${esc(L("FirstSteps.Go"))}</button>
    </li>`;
  }).join("");
  return `<article class="ddt-vault-tk-card ddt-vault-tk-firststeps" id="ddt-tk-firststeps" aria-labelledby="ddt-tk-fs-h">
    <h3 id="ddt-tk-fs-h"><i class="fa-solid fa-list-check" inert></i> ${esc(L("FirstSteps.Title"))}</h3>
    <p>${esc(L("FirstSteps.Text"))} <strong>${esc(L("FirstSteps.Progress", { done: p.done, total: p.total }))}</strong></p>
    ${p.complete ? `<p class="ddt-vault-tk-gate"><i class="fa-solid fa-circle-check" inert></i> ${esc(L("FirstSteps.Complete"))}</p>` : ""}
    <ul class="ddt-vault-tk-steps">${rows}</ul>
    <button type="button" class="ddt-vault-tk-reset" data-action="tk-steps-dismiss">${esc(L("FirstSteps.Dismiss"))}</button>
  </article>`;
}

export const STEPS_STYLE = `
.ddt-vault-tk-firststeps { grid-column:1 / -1; }
.ddt-vault-tk-steps { list-style:none; margin:0; padding:0; display:grid; grid-template-columns:repeat(auto-fit, minmax(300px, 1fr)); gap:6px 14px; }
.ddt-vault-tk-steps li { display:flex; align-items:center; gap:8px; }
.ddt-vault-tk-steps li span { flex:1 1 auto; }
.ddt-vault-tk-steps li[data-done="true"] span { color:#8fbf8f; text-decoration:line-through; }
.ddt-vault-tk-steps button { margin:0; }
.ddt-vault-tk-tick { background:none; border:0; color:var(--brass); font-size:18px; padding:0 2px; }
`;

/* ---------- Foundry side ---------- */

const read = () => game.settings.get(ID, "firstSteps") ?? {};
export const stepsState = (records) => { const s = read(); return { ticks: s.ticks ?? {}, dismissed: !!s.dismissed, auto: detect({ records }) }; };
export const tick = (id, on = true) => { const s = read(); return game.settings.set(ID, "firstSteps", { ...s, ticks: { ...(s.ticks ?? {}), [id]: on } }); };
export const dismiss = () => game.settings.set(ID, "firstSteps", { ...read(), dismissed: true });
export function registerFirstSteps() {
  Hooks.once("init", () => game.settings.register(ID, "firstSteps", { scope: "world", config: false, type: Object, default: {}, restricted: true }));
}

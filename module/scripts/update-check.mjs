/**
 * Update check: the world's Foundry, system and key module versions against the stacks we have tested
 * (data/tested.json, hand-edited, bundled). Read only: it never changes a world. Everything here is pure except
 * collect() and the once-per-version notice, so the comparison is tested without Foundry. No network request is made.
 */
import { L, esc } from "./catalog.mjs";

export const ID = "ddt-vault";
export const NOTICE_KEY = "updateNoticeSeen";
export const FIND_CULPRIT = "https://foundryvtt.com/packages/find-the-culprit";
export const UPDATE_GUARD = "https://foundryvtt.com/packages/sephrals-update-guard";
export const UPDATING_ARTICLE = "https://foundryvtt.com/article/updating/";
/** Language keys of the before-you-update steps, in order. */
export const CHECKLIST = ["Toolkit.Updates.Step.Session", "Toolkit.Updates.Step.Backup", "Toolkit.Updates.Step.TestWorld", "Toolkit.Updates.Step.OneAtATime", "Toolkit.Updates.Step.After"];

const parts = (v) => String(v ?? "").replace(/^v/i, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
/** Part by part, so 14.10 is after 14.9. Returns -1, 0 or 1. */
export function cmp(a, b) {
  const pa = parts(a), pb = parts(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) {
    const d = (pa[i] ?? 0) - (pb[i] ?? 0);
    if (d) return d < 0 ? -1 : 1;
  }
  return 0;
}

/** Below the range: -1, inside: 0, above: 1. A short "to" such as 14 covers every 14.x; no "to" is open ended. */
export function position(v, range) {
  if (range?.from && cmp(v, range.from) < 0) return -1;
  if (range?.to) {
    const n = parts(range.to).length;
    if (cmp(parts(v).slice(0, n).join("."), range.to) > 0) return 1;
  }
  return 0;
}
export function inRange(v, range) {
  if (v == null || v === "" || !range) return false;
  return position(v, range) === 0;
}

/** A tiny constraint such as ">=14.7.0" or "<6"; anything else never matches. */
export function meets(v, constraint) {
  const m = /^\s*(>=|<=|>|<)\s*([\w.-]+)\s*$/.exec(String(constraint ?? ""));
  if (!m || v == null || v === "") return false;
  const c = cmp(v, m[2]);
  return { ">=": c >= 0, "<=": c <= 0, ">": c > 0, "<": c < 0 }[m[1]];
}

/** One version against one or more allowed ranges: ok, newer (above all), older (below all) or untested (between or none). */
function classify(v, ranges) {
  if (!ranges.length) return "untested";
  const pos = ranges.map((r) => position(v, r));
  if (pos.includes(0)) return "ok";
  if (pos.every((p) => p > 0)) return "newer";
  if (pos.every((p) => p < 0)) return "older";
  return "untested";
}

const NOTES = { core: (v) => `https://foundryvtt.com/releases/${encodeURIComponent(v)}`, dnd5e: (v) => `https://github.com/foundryvtt/dnd5e/releases/tag/release-${encodeURIComponent(v)}` };
const pkgUrl = (id) => `https://foundryvtt.com/packages/${encodeURIComponent(id)}`;

/**
 * installed: { core, system: { id, version }, modules: Map-like of id to { version, active } }.
 * Returns { stack, rows, verdict } where verdict is bad, nostack, warn, partial or ok (worst first).
 */
export function assess(installed, tested) {
  const stacks = Array.isArray(tested?.stacks) ? tested.stacks : [];
  const sys = installed.system ?? {};
  const stack = stacks.find((s) => inRange(installed.core, s.core) && inRange(sys.version, s.system?.[sys.id])) ?? null;
  const pool = stack ? [stack] : stacks;
  const rows = [{
    id: "core", label: "Foundry", version: installed.core, url: NOTES.core(installed.core),
    state: classify(installed.core, pool.map((s) => s.core).filter(Boolean)),
  }];
  rows.push({
    id: sys.id ?? "system", label: sys.id === "dnd5e" ? "D&D Fifth Edition" : String(sys.id ?? ""), version: sys.version, url: sys.id === "dnd5e" ? NOTES.dnd5e(sys.version) : null,
    state: classify(sys.version, pool.map((s) => s.system?.[sys.id]).filter(Boolean)),
  });
  const bad = Array.isArray(tested?.knownBad) ? tested.knownBad : [];
  for (const w of Array.isArray(tested?.watch) ? tested.watch : []) {
    const mod = installed.modules?.get?.(w.id);
    if (!mod?.active) continue;
    const row = { id: w.id, label: w.label ?? w.id, version: mod.version, url: pkgUrl(w.id) };
    const hit = bad.find((b) => b.id === w.id && meets(mod.version, b.versions) && (!b.with || Object.entries(b.with).every(([k, c]) => (k === sys.id || k === "system") && meets(sys.version, c))));
    if (hit) rows.push({ ...row, state: "bad", why: hit.why ?? "" });
    else rows.push({ ...row, state: classify(mod.version, stack?.modules?.[w.id] ? [stack.modules[w.id]] : []) });
  }
  const states = rows.map((r) => r.state);
  const verdict = states.includes("bad") ? "bad" : !stack ? "nostack" : states.some((s) => s !== "ok") ? "warn" : stack.status && stack.status !== "tested" ? "partial" : "ok";
  return { stack, rows, verdict, installed: { core: installed.core, system: sys.version } };
}

/** A key for the once-per-version notice: null when there is nothing to say, else it changes with the problem. */
export function noticeKey(result) {
  if (result.verdict === "ok" || result.verdict === "partial") return null;
  return [result.stack?.id ?? "nostack", ...result.rows.filter((r) => r.state !== "ok").map((r) => `${r.id}@${r.version}:${r.state}`)].join("|");
}

/** The world's versions, from the running game. Reads only. */
export function collect(g = game, tested = null) {
  const ids = (tested?.watch ?? []).map((w) => w.id);
  const modules = new Map(ids.map((id) => [id, g.modules.get(id)]).filter(([, m]) => m).map(([id, m]) => [id, { version: m.version, active: !!m.active }]));
  return { core: g.release?.version ?? g.version, system: { id: g.system?.id, version: g.system?.version }, modules };
}

const CHIP = { ok: "ok", partial: "ok", newer: "warn", older: "warn", untested: "warn", bad: "bad", nostack: "warn", warn: "warn" };
const chip = (state) => `<span class="ddt-vault-auto-chip" data-tone="${CHIP[state]}">${esc(L(`Toolkit.Updates.State.${state}`))}</span>`;

/** The Toolkit card (GM only; the caller decides who sees it). */
export function updateCheckHtml(result) {
  const { stack, rows, verdict, installed } = result;
  const world = L("Toolkit.Updates.World", { core: installed.core ?? "?", system: installed.system ?? "?" });
  const summary = stack
    ? L("Toolkit.Updates.Matches", { world, stack: stack.label, status: L(`Toolkit.Updates.Status.${stack.status}`), date: stack.testedOn ?? "-" })
    : L("Toolkit.Updates.NoStack", { world });
  const body = rows.map((r) => `<tr>
    <td>${r.url ? `<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.label)}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a>` : esc(r.label)}${r.why ? `<div class="why">${esc(r.why)}</div>` : ""}</td>
    <td>${esc(r.version ?? "-")}</td><td>${chip(r.state)}</td></tr>`).join("");
  const head = ["Module", "Version", "Status"].map((k) => `<th scope="col">${esc(L(`Toolkit.Updates.Head.${k}`))}</th>`).join("");
  const link = (url, key) => `<li><a href="${esc(url)}" target="_blank" rel="noopener">${esc(L(key))}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a></li>`;
  return `<article class="ddt-vault-tk-card ddt-vault-tk-updates" aria-labelledby="ddt-tk-updates" data-verdict="${esc(verdict)}">
    <h3 id="ddt-tk-updates"><i class="fa-solid fa-shield-halved" inert></i> ${esc(L("Toolkit.Updates.Title"))}</h3>
    <p>${esc(L("Toolkit.Updates.Text"))}</p>
    <p class="ddt-vault-tk-gate" role="status">${chip(verdict)} ${esc(summary)}</p>
    <table class="ddt-vault-upd"><caption class="ddt-vault-sr">${esc(L("Toolkit.Updates.Caption"))}</caption><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>
    <h4>${esc(L("Toolkit.Updates.Before"))}</h4>
    <ol class="ddt-vault-upd-steps">${CHECKLIST.map((k) => `<li class="ddt-vault-upd-step">${esc(L(k))}</li>`).join("")}</ol>
    <ul class="ddt-vault-tk-links">${link(UPDATING_ARTICLE, "Toolkit.Updates.Link.Foundry")}${link(UPDATE_GUARD, "Toolkit.Updates.Link.Guard")}${link(FIND_CULPRIT, "Toolkit.Updates.Link.Culprit")}</ul>
  </article>`;
}

export const UPDATE_STYLE = `
.ddt-vault-tk-updates { grid-column:1 / -1; }
.ddt-vault-tk-updates h4 { margin:6px 0 0; color:#f0e2c2; font-size:14px; }
.ddt-vault-upd { width:100%; border-collapse:collapse; }
.ddt-vault-upd th { text-align:left; padding:3px 6px; color:var(--brass); font-weight:400; border-bottom:1px solid var(--line); }
.ddt-vault-upd td { padding:4px 6px; border-bottom:1px solid #26212b; vertical-align:top; }
.ddt-vault-upd a, .ddt-vault-upd-steps a { color:#d9b46a; }
.ddt-vault-upd .why { color:#a89a80; font-size:12px; }
.ddt-vault-upd-steps { margin:4px 0 0; padding-left:20px; font-size:13px; color:#c8bca4; }
.ddt-vault-tk-updates .ddt-vault-auto-chip { display:inline-block; padding:1px 8px; border-radius:10px; border:1px solid var(--line); font-size:12px; white-space:nowrap; }
.ddt-vault-tk-updates [data-tone="ok"] { color:#8fbf8f; border-color:#4f7a4f; }
.ddt-vault-tk-updates [data-tone="warn"] { color:#e0bf7a; border-color:#8a6d34; }
.ddt-vault-tk-updates [data-tone="bad"] { color:#e8918a; border-color:#8a4a44; }
`;

let testedCache = null;
/** The bundled matrix. A missing or unreadable file gives null and the card says nothing is known. */
export async function loadTested() {
  try { testedCache ??= await (await fetch(foundry.utils.getRoute(`modules/${ID}/data/tested.json`))).json(); } catch { return null; }
  return testedCache;
}

/** On ready: GM only, setting on (off by default), at most one notice per problem, nothing sent anywhere. */
export async function maybeNotice(g = game, ui_ = ui) {
  if (!g.user?.isGM || !g.settings.get(ID, "updateNotice")) return;
  const tested = await loadTested();
  if (!tested) return; // no matrix, nothing known: never announce a problem we cannot name
  const key = noticeKey(assess(collect(g, tested), tested));
  if (!key || g.settings.get(ID, NOTICE_KEY) === key) return;
  await g.settings.set(ID, NOTICE_KEY, key);
  ui_.notifications.info(L("Toolkit.Updates.Notice"));
}

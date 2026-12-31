/**
 * Report a problem (Toolkit card, GM only). Gathers versions, the active modules and the last few errors from our own
 * modules, strips anything that could identify the server, and shows it to the GM in editable boxes. Nothing leaves
 * the browser until the GM presses a button: either a prefilled GitHub issue form, or text to paste into our Discord.
 * Everything here is pure or takes its Foundry access as an argument, so it is tested without Foundry. No telemetry.
 */
import { ID, L, esc } from "./catalog.mjs";
import { atLeast } from "./automation.mjs";

export const REPO = "https://github.com/diamond-dice-tavern/DDT-Vault";
export const TEMPLATE = "bug_report.yml";
/** Field ids of .github/ISSUE_TEMPLATE/bug_report.yml. The prefill URL uses them as keys. */
export const FIELDS = { what: "what", versions: "versions", errors: "errors" };
export const KNOWN_URL = "https://vault.woodlandwilds.com/known-issues.json";
export const MAX_ERRORS = 10;
export const MAX_URL = 7500;
export const DISCORD_MAX = 1900;

const OURS = /modules\/ddt-[a-z0-9-]+\//;
const TLDS = "com|net|org|io|dev|app|xyz|me|gg|co|uk|de|fr|nl|ca|au|tv|info|cloud|online|site|link|local|lan|home|internal|lol|us|eu|ru|se|no|fi|es|it|pl|br|games|tech|club|biz|cc|ch|dk|nz|jp|vip|icu";

/**
 * Remove what could identify a person or a server: URLs (our own module paths stay, as modules/<id>/...), hostnames, IP
 * addresses, JWT-like and long key-like strings, key= / token= values, and file paths with user names.
 */
export function sanitise(text, { ip4 = true } = {}) {
  let t = String(text ?? "");
  t = t.replace(/\beyJ[\w-]{5,}\.[\w-]{5,}\.[\w-]{3,}/g, "[token]");
  t = t.replace(/\b(Bearer|Basic)\s+[\w.~+/=-]{8,}/gi, "$1 [token]");
  // URLs: keep our own module path, drop the rest.
  t = t.replace(/\b[a-z][a-z0-9+.-]*:\/\/[^\s"'<>)\]]+/gi, (u) => {
    const m = u.match(/modules\/ddt-[a-z0-9-]+\/[^\s?#]*/);
    return m ? m[0] : "[url]";
  });
  // E-mail addresses (before the host rule, which would leave the user name).
  t = t.replace(/[\w.+-]+@(?:[\w-]+\.)+[a-z]{2,}\b/gi, "[email]");
  t = t.replace(/([?&;\s"'])((?:api[-_]?)?(?:key|token|secret|password|passwd|pass|pwd|auth|authorization|session|sid|code|pass_?id)=)[^\s&"')]*/gi, "$1$2[removed]");
  // IPv6: the compressed form (with ::) or the full eight groups. Times and file:line:col never match.
  t = t.replace(/\[?(?:(?:[0-9a-f]{1,4}:){1,7}:(?:[0-9a-f]{1,4}(?::[0-9a-f]{1,4}){0,6})?|(?:[0-9a-f]{1,4}:){7}[0-9a-f]{1,4})\]?/gi, "[ip]");
  // The versions box keeps four-part versions (1.2.3.4): there only an address with a port is cut.
  t = t.replace(ip4 ? /\b\d{1,3}(?:\.\d{1,3}){3}(?::\d+)?\b/g : /\b\d{1,3}(?:\.\d{1,3}){3}:\d+\b/g, "[ip]");
  t = t.replace(/\b[A-Za-z]:[\\/][^"'<>)\]\r\n]*/g, "[path]");
  t = t.replace(/\\\\[^\\\s"'<>]+\\[^"'<>)\]\r\n]*/g, "[path]");
  t = t.replace(/(^|[\s("'=])(\/(?:home|Users|root|var|opt|srv|mnt|tmp|data|foundry)(?:\/[^\s"'<>)\]]*)?)/g, "$1[path]");
  t = t.replace(new RegExp(`\\b(?:[a-z0-9-]+\\.)+(?:${TLDS})\\b(?::\\d+)?`, "gi"), "[host]");
  t = t.replace(/\b[A-Za-z0-9+/_-]{40,}={0,2}/g, (s) => (/[A-Za-z]/.test(s) && /\d/.test(s) ? "[token]" : s));
  return t;
}

/** One error as a short block: sanitised message and only our own stack frames. */
export function errorEntry(error) {
  const msg = sanitise(String(error?.message ?? error ?? "")).split("\n")[0].slice(0, 300);
  const frames = String(error?.stack ?? "").split("\n").map((l) => l.trim()).filter((l) => OURS.test(l)).slice(0, 4)
    .map((l) => sanitise(l.replace(/^at\s+/, "")).replace(/^.*?(modules\/ddt-)/, "$1").slice(0, 160));
  return [`${error?.name && error.name !== "Error" ? `${sanitise(error.name)}: ` : ""}${msg}`, ...frames.map((f) => `  at ${f}`)].join("\n");
}

/** Does this look like it came from one of our modules? */
export function isOurs(...parts) {
  return parts.some((p) => {
    const s = typeof p === "string" ? p : (p?.stack ?? p?.message ?? "");
    return typeof s === "string" && (OURS.test(s) || s.startsWith(`${ID} |`) || s.startsWith(`${ID} `));
  });
}

/** A memory-only ring of the last few errors. Never saved, never sent anywhere by itself. */
export function createBuffer(max = MAX_ERRORS) {
  const items = [];
  return {
    push(entry) { if (!entry) return; items.push(entry); while (items.length > max) items.shift(); },
    list: () => [...items],
    clear: () => { items.length = 0; },
  };
}
export const errorBuffer = createBuffer();

let installed = false;
/**
 * Listen for our own errors: Hooks "error" (Foundry reports caught errors there), the page's error and unhandled
 * rejection events (only those whose stack names one of our modules), and a thin console.error wrapper that
 * returns at once for anything that is not ours. Installed once, GM only.
 */
export function installCapture(env = globalThis) {
  if (installed) return;
  installed = true;
  const add = (e, at) => { if (isOurs(e)) errorBuffer.push({ at: at ?? Date.now(), text: errorEntry(e) }); };
  env.Hooks?.on?.("error", (_loc, error) => add(error));
  env.addEventListener?.("error", (ev) => add(ev.error ?? ev.message));
  env.addEventListener?.("unhandledrejection", (ev) => add(ev.reason));
  const con = env.console;
  if (con?.error) {
    const orig = con.error;
    con.error = function (...args) {
      try { if (typeof args[0] === "string" ? isOurs(args[0], ...args.slice(1)) : isOurs(...args)) { const err = args.find((a) => a instanceof Error); const msg = args.map((a) => (typeof a === "string" ? a : a?.message ?? "")).filter(Boolean).join(" "); errorBuffer.push({ at: Date.now(), text: errorEntry(err ? Object.assign(new Error(msg), { stack: err.stack }) : msg) }); } } catch { /* never break logging */ }
      return orig.apply(this, args);
    };
  }
}

/**
 * The report's parts, from what Foundry says. io: { foundry, build, system: {id, version}, modules: iterable of
 * {id, version, active}, patron: {linked, level}, locale, browser, errors: [string] }.
 */
export function gatherReport(io) {
  const mods = [...(io.modules ?? [])].filter((m) => m.active).map((m) => ({ id: String(m.id), version: String(m.version ?? "?") })).sort((a, b) => a.id.localeCompare(b.id));
  const mine = mods.find((m) => m.id === ID);
  const lines = [
    `Foundry: ${io.foundry}${io.build ? ` (build ${io.build})` : ""}`,
    `System: ${io.system?.id ?? "?"} ${io.system?.version ?? "?"}`,
    `${ID}: ${mine?.version ?? "?"}`,
    `Patreon linked: ${io.patron?.linked ? `yes, level ${io.patron.level}` : "no"}`,
    `Browser: ${io.browser ?? "?"}`,
    `Language: ${io.locale ?? "?"}`,
    `Active modules (${mods.length}): ${mods.map((m) => `${m.id} ${m.version}`).join(", ")}`,
  ];
  const errors = (io.errors ?? []).slice(-MAX_ERRORS);
  return { versions: sanitise(lines.join("\n"), { ip4: false }), errors: errors.length ? sanitise(errors.join("\n\n")) : "(none recorded)", moduleVersion: mine?.version ?? "?" };
}

/** The issue title: [ddt-vault 0.9.0] first 60 characters of the description. */
export function issueTitle(version, what) {
  const first = String(what ?? "").replace(/\s+/g, " ").trim().slice(0, 60);
  return `[${ID} ${version}] ${first}`.trim();
}

/**
 * Prefilled GitHub issue form URL. The field ids are the keys. Over `max` characters it drops the errors, then the
 * versions, and says which in `truncated`, so the window can tell the GM to paste them from the clipboard.
 */
export function issueUrl({ title, what, versions, errors }, max = MAX_URL) {
  const build = (parts) => {
    const q = new URLSearchParams({ template: TEMPLATE, title });
    for (const [k, v] of Object.entries(parts)) if (v) q.set(k, v);
    return `${REPO}/issues/new?${q.toString().replaceAll("+", "%20")}`;
  };
  const full = { [FIELDS.what]: what, [FIELDS.versions]: versions, [FIELDS.errors]: errors };
  const steps = [[], [FIELDS.errors], [FIELDS.errors, FIELDS.versions]];
  for (const drop of steps) {
    const parts = { ...full };
    for (const k of drop) parts[k] = `(too long for the link, pasted separately: ${k})`;
    const url = build(parts);
    if (url.length <= max) return { url, truncated: drop };
  }
  let w = String(what ?? "");
  while (w.length > 0) {
    w = w.slice(0, Math.floor(w.length * 0.8));
    const url = build({ [FIELDS.what]: `${w}\u2026`, [FIELDS.versions]: `(pasted separately: ${FIELDS.versions})`, [FIELDS.errors]: `(pasted separately: ${FIELDS.errors})` });
    if (url.length <= max) return { url, truncated: [FIELDS.errors, FIELDS.versions, FIELDS.what] };
  }
  return { url: build({}), truncated: [FIELDS.errors, FIELDS.versions, FIELDS.what] };
}

/** Text to paste in the Discord #support forum. Errors are cut to fit Discord's message size, with a note. */
export function discordText({ title, what, versions, errors }, max = DISCORD_MAX) {
  const block = (s) => `\`\`\`\n${String(s).replaceAll("```", "'''")}\n\`\`\``;
  const head = `**${title}**\n${String(what ?? "").trim()}\n`;
  const fixed = `${head}${block(versions)}\n`;
  const room = max - fixed.length - 40;
  let err = String(errors ?? "");
  let note = "";
  if (err.length > room) { err = err.slice(0, Math.max(0, room)); note = "\n(errors cut to fit Discord)"; }
  let out = `${fixed}${err ? block(err) : ""}${note}`;
  if (out.length > max) { out = `${head}${block(String(versions).slice(0, Math.max(0, max - head.length - 60)))}\n(cut to fit Discord)`.slice(0, max); }
  return out;
}

/**
 * Known issues that matter here: the entry must name an installed module, not be fixed in the installed version (or
 * older), and not start after it. Entries are checked field by field because the file comes from the network.
 */
export function knownIssuesFor(list, installed) {
  if (!Array.isArray(list)) return [];
  const have = installed instanceof Map ? installed : new Map(Object.entries(installed ?? {}));
  return list.filter((i) => i && typeof i.title === "string" && i.title && typeof i.module === "string" && have.has(i.module)
    && (i.url == null || (typeof i.url === "string" && i.url.startsWith("https://github.com/diamond-dice-tavern/")))
    && (i.workaround == null || typeof i.workaround === "string")
    && (i.fixedIn == null || (typeof i.fixedIn === "string" && !atLeast(have.get(i.module), i.fixedIn)))
    && (i.since == null || (typeof i.since === "string" && atLeast(have.get(i.module), i.since))));
}

let knownCache;
/** The public list, read once per session. Missing, slow or malformed means nothing is shown. */
export async function loadKnownIssues(fetcher = globalThis.fetch) {
  if (knownCache) return knownCache;
  try {
    const res = await fetcher(KNOWN_URL, { cache: "no-cache", signal: AbortSignal.timeout(4000) });
    const j = res.ok ? await res.json() : null;
    knownCache = Array.isArray(j) ? j : Array.isArray(j?.issues) ? j.issues : [];
  } catch { knownCache = []; }
  return knownCache;
}
export const resetKnownIssues = () => { knownCache = undefined; };

/** The Known issues card for the Toolkit tab. Empty string when there is nothing to show. */
export function knownIssuesCard(issues) {
  if (!issues?.length) return "";
  const rows = issues.slice(0, 8).map((i) => `<li><strong>${esc(i.title)}</strong>${i.workaround ? ` <span>${esc(L("Report.Workaround"))} ${esc(i.workaround)}</span>` : ""}${i.url ? ` <a href="${esc(i.url)}" target="_blank" rel="noopener">${esc(L("Report.Details"))}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a>` : ""}</li>`).join("");
  return `<article class="ddt-vault-tk-card ddt-vault-tk-known" aria-labelledby="ddt-tk-known">
    <h3 id="ddt-tk-known"><i class="fa-solid fa-triangle-exclamation" inert></i> ${esc(L("Report.KnownTitle"))}</h3>
    <p>${esc(L("Report.KnownText"))}</p>
    <ul>${rows}</ul>
  </article>`;
}

/** The window body. */
export function reportHtml({ report, state = {} }) {
  return `<div class="ddt-vault-root ddt-vault-rep">
    <p class="ddt-vault-lead">${esc(L("Report.Consent"))}</p>
    <label for="ddt-rep-what">${esc(L("Report.What"))}</label>
    <textarea id="ddt-rep-what" data-field="what" rows="4" placeholder="${esc(L("Report.WhatHint"))}">${esc(state.what ?? "")}</textarea>
    <label for="ddt-rep-versions">${esc(L("Report.Versions"))}</label>
    <textarea id="ddt-rep-versions" data-field="versions" rows="8" spellcheck="false">${esc(state.versions ?? report.versions)}</textarea>
    <label for="ddt-rep-errors">${esc(L("Report.Errors"))}</label>
    <textarea id="ddt-rep-errors" data-field="errors" rows="6" spellcheck="false">${esc(state.errors ?? report.errors)}</textarea>
    <div class="ddt-vault-row" role="group" aria-label="${esc(L("Report.Actions"))}">
      <button type="button" class="ddt-vault-primary" data-action="github">${esc(L("Report.Github"))}</button>
      <button type="button" data-action="discord">${esc(L("Report.Discord"))}</button>
    </div>
    <p class="hint" aria-live="polite" data-report></p></div>`;
}

export const REPORT_STYLE = `
.ddt-vault-rep-win .window-content { padding:0; background:#17151a; color:#e9dfc8; overflow:auto; }
.ddt-vault-rep { --brass:#c9a35a; --brass-hi:#e0bf7a; --brass-lo:#6b5636; --line:#3a3022; --ink:#e9dfc8; --dim:#a89a80; padding:12px 14px; font-family:var(--font-primary); display:flex; flex-direction:column; gap:6px; }
.ddt-vault-rep p { margin:0 0 6px; }
.ddt-vault-rep label { color:var(--brass); margin-top:6px; }
.ddt-vault-rep textarea { width:100%; background:#100e12; border:1px solid #4a3f30; border-radius:4px; color:var(--ink); font-family:monospace; font-size:12px; padding:6px; resize:vertical; box-sizing:border-box; }
.ddt-vault-rep .hint { color:var(--dim); font-size:12px; }
.ddt-vault-rep .ddt-vault-row { display:flex; gap:8px; margin-top:10px; }
.ddt-vault-rep button { height:32px; padding:0 12px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); }
.ddt-vault-rep button:hover { border-color:var(--brass-hi); }
.ddt-vault-rep .ddt-vault-primary { background:linear-gradient(#c9a35a,#a8864a); color:#17151a; font-weight:600; }
.ddt-vault-tk-known ul { margin:0; padding-left:18px; font-size:13px; }
.ddt-vault-tk-known a { color:#d9b46a; }
`;

const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};

/** What Foundry says right now, for gatherReport. */
export function foundryEnv(patron) {
  return {
    foundry: game.version, build: game.release?.build, system: { id: game.system.id, version: game.system.version },
    modules: game.modules, patron, locale: game.i18n.lang,
    browser: (globalThis.navigator?.userAgent?.match(/(Firefox|Edg|Chrome|Safari)\/(\d+)/) ?? []).slice(1, 3).join(" "),
    errors: errorBuffer.list().map((e) => e.text),
  };
}

export class ReportWindow extends Base {
  static DEFAULT_OPTIONS = {
    id: `${ID}-report`, classes: ["ddt-vault-rep-win"],
    window: { title: "DDTVAULT.Report.Title", icon: "fa-solid fa-bug", resizable: true }, position: { width: 640, height: 720 },
    actions: { github: ReportWindow.#github, discord: ReportWindow.#discord },
  };
  static #patron = () => ({ linked: false, level: -1 });
  static show(patron) {
    if (!game.user.isGM) return;
    if (patron) ReportWindow.#patron = patron;
    (foundry.applications.instances.get(`${ID}-report`) ?? new ReportWindow()).render({ force: true });
  }
  #report = null;
  async _renderHTML() {
    this.#report ??= gatherReport(foundryEnv(ReportWindow.#patron()));
    return `<style>${REPORT_STYLE}</style>${reportHtml({ report: this.#report })}`;
  }
  _replaceHTML(html, content) { content.innerHTML = html; }
  #say(text) { const el = this.element.querySelector("[data-report]"); if (el) el.textContent = text; }
  #read() {
    const v = (f) => this.element.querySelector(`[data-field="${f}"]`)?.value ?? "";
    // The GM may have edited the boxes: clean them again so a pasted hostname never goes out.
    const what = sanitise(v("what")), versions = sanitise(v("versions"), { ip4: false }), errors = sanitise(v("errors"));
    return { title: issueTitle(this.#report?.moduleVersion ?? "?", what), what, versions, errors };
  }
  async #copy(text) {
    try { await game.clipboard.copyPlainText(text); return true; } catch { /* fall through */ }
    try { await navigator.clipboard.writeText(text); return true; } catch { /* fall through */ }
    const box = this.element.querySelector("[data-field='versions']");
    try { const ta = document.createElement("textarea"); ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0"; document.body.append(ta); ta.select(); const ok = document.execCommand("copy"); ta.remove(); if (ok) return true; } catch { /* fall through */ }
    box?.focus(); return false;
  }
  static async #github() {
    const r = this.#read();
    const { url, truncated } = issueUrl(r);
    if (truncated.length) {
      const ok = await this.#copy(discordText(r, 60_000));
      this.#say(L(ok ? "Report.Truncated" : "Report.CopyFailed", { parts: truncated.join(", ") }));
    }
    window.open(url, "_blank", "noopener");
  }
  static async #discord() {
    const ok = await this.#copy(discordText(this.#read()));
    this.#say(L(ok ? "Report.Copied" : "Report.CopyFailed", { parts: "" }));
  }
}

/**
 * Advanced > Macros > Macro editor and My Macros.
 *
 * The editor is a plain text area with line numbers. "Check" reads the script without ever running it (a syntax check with new Function,
 * then a look at the strings in it) and marks each problem with its line and why, against THIS world: a Sequencer database path that
 * does not exist, a Vault effect family that is not downloaded, a module that is missing or off, an actor, scene or item name that is not
 * in the world, and JavaScript syntax errors. Warnings never block: "Save anyway" saves the macro as it is. "Test" runs it only on an
 * explicit click. While typing, suggestions come from the Sequencer database (dot-path completion), our Vault effect keys, common
 * Foundry and Sequencer calls, and the names in this world.
 *
 * A saved macro is an ordinary Foundry Macro owned by the user, tagged flags["ddt-vault"].myMacro, so it also works outside the Vault.
 * Everything above the "Foundry side" line is pure.
 */
import { ID, L, esc, fold } from "./catalog.mjs";
import { MACROS, commandOf, nameOf } from "./macros.mjs";

const AsyncFunction = Object.getPrototypeOf(async function f() {}).constructor;
export const MAX_SRC = 20000;
const FILE_EXT = new Set(["webm", "mp4", "png", "webp", "jpg", "jpeg", "ogg", "mp3", "wav", "svg", "json", "js", "mjs", "css", "html"]);
const JB2A = ["JB2A_DnD5e", "jb2a_patreon"];
const COLLECTIONS = ["actors", "scenes", "items", "tables", "journal", "folders", "macros"];

/* ---------------------------------------------------------------- the world snapshot the checks read */

/** What a check needs to know about this world. paths: Sequencer.Database entries; families: Vault effect keys ("family.colour") we publish; modules: { id: true (active) | false (installed, off) }; names: { actors: [...], ... }. */
export const emptyWorld = () => ({ sequencer: false, paths: [], families: [], modules: {}, names: {} });

/** Every dot-delimited parent of every entry: a path is known when it is an entry or one of these (never a partial segment). */
export function pathSet(paths) {
  const set = new Set();
  for (const e of paths) { const p = String(e).split("."); for (let i = 1; i <= p.length; i++) set.add(p.slice(0, i).join(".")); }
  return set;
}
/** The children of a known path (or the roots for ""), sorted. */
export function childrenOf(paths, parent = "") {
  const out = new Set(), pre = parent ? `${parent}.` : "";
  for (const e of paths) { const s = String(e); if (s.startsWith(pre)) out.add(s.slice(pre.length).split(".")[0]); }
  return [...out].sort();
}
/** The longest known ancestor of an unknown path. */
function knownAncestor(set, path) {
  const p = path.split(".");
  for (let i = p.length - 1; i > 0; i--) { const a = p.slice(0, i).join("."); if (set.has(a)) return a; }
  return "";
}

/* ---------------------------------------------------------------- syntax */

/** How many brackets the text leaves open, skipping strings, template text and comments (enough to tell an unfinished block from a stray closer). */
export function openDepth(text) {
  let depth = 0, i = 0, q = null;
  while (i < text.length) {
    const c = text[i], n = text[i + 1];
    if (q) { if (c === "\\") i++; else if (c === q) q = null; }
    else if (c === "/" && n === "/") { while (i < text.length && text[i] !== "\n") i++; continue; }
    else if (c === "/" && n === "*") { i = text.indexOf("*/", i + 2); if (i < 0) return depth; i += 2; continue; }
    else if (c === '"' || c === "'" || c === "`") q = c;
    else if ("({[".includes(c)) depth++;
    else if (")}]".includes(c)) depth--;
    i++;
  }
  return depth;
}

/** Compile without running. Returns null, or { line, message } (line is the first line the parser chokes on, found by growing the script). */
export function syntaxProblem(src) {
  const compile = (body) => new AsyncFunction("game", "canvas", "ui", "foundry", "CONST", "ChatMessage", "Hooks", body);
  try { compile(src); return null; } catch (e) {
    const message = String(e.message ?? e), lines = src.split("\n");
    // A block still open only errors at the end of the text; any other error belongs to the first line that breaks the parse.
    const unfinished = /end of input|Unterminated template|missing \) after argument list|Unexpected token '[})\]]'/;
    for (let k = 1; k <= lines.length; k++) {
      const head = lines.slice(0, k).join("\n");
      try { compile(head); } catch (err) { if (!unfinished.test(String(err.message)) || openDepth(head) <= 0 || k === lines.length) return { line: k, message }; }
    }
    return { line: lines.length, message };
  }
}

/* ---------------------------------------------------------------- the check */

const has = (w, id) => Object.prototype.hasOwnProperty.call(w.modules ?? {}, id);
const mod = (w, id) => (has(w, id) ? (w.modules[id] ? "on" : "off") : "missing");

/**
 * Check a script against the world, never running it. Returns [{ line, severity: "error"|"warning", code, message }] sorted by line.
 * Errors: a syntax error, a Sequencer path that does not exist. Warnings: everything the world may simply not have yet.
 */
export function checkScript(src, world = emptyWorld()) {
  const out = [], add = (line, severity, code, message) => out.push({ line, severity, code, message });
  const text = String(src ?? "");
  if (text.length > MAX_SRC) add(1, "error", "size", L("MacroEd.TooLong", { max: MAX_SRC }));
  const syn = syntaxProblem(text.slice(0, MAX_SRC));
  if (syn) add(syn.line, "error", "syntax", L("MacroEd.Syntax", { message: syn.message }));
  const lines = text.split("\n");
  const set = pathSet(world.paths ?? []), roots = new Set([...childrenOf(world.paths ?? []), "ddt-vault", "jb2a"]);
  const fams = new Set((world.families ?? []).map((f) => (f.startsWith("ddt-vault.") ? f : `ddt-vault.${f}`)));
  const warnedMod = new Set();
  const needMod = (line, id, label) => { if (warnedMod.has(id)) return; warnedMod.add(id); add(line, "warning", `module-${id}`, L(`MacroEd.Module.${mod(world, id) === "off" ? "Off" : "Missing"}`, { module: label })); };

  // modules the script uses
  lines.forEach((ln, i) => {
    const n = i + 1;
    if (/\bSequenc(?:er|e)\b/.test(ln) && mod(world, "sequencer") !== "on") needMod(n, "sequencer", "Sequencer");
    if (/\bAutomatedAnimations\b|\bautoanimations\b/.test(ln) && mod(world, "autoanimations") !== "on") needMod(n, "autoanimations", "Automated Animations");
    for (const m of ln.matchAll(/game\.modules\.get\(\s*(["'`])([\w-]+)\1\s*\)/g)) if (!has(world, m[2])) add(n, "warning", "module-unknown", L("MacroEd.Module.Unknown", { module: m[2] }));
  });

  // Sequencer database paths
  const seen = new Set();
  const isPath = (s, forced) => /^[A-Za-z0-9_-]+(?:\.[A-Za-z0-9_-]+){1,}$/.test(s) && !FILE_EXT.has(s.split(".").pop().toLowerCase()) && (forced || roots.has(s.split(".")[0]));
  lines.forEach((ln, i) => {
    const n = i + 1, forced = new Set([...ln.matchAll(/\.(?:file|entryExists|getEntry|getPathsUnder)\(\s*(["'`])([^"'`]+)\1/g)].map((m) => m[2]));
    for (const m of ln.matchAll(/(["'`])([A-Za-z0-9_.-]+)\1/g)) {
      const p = m[2];
      if (!isPath(p, forced.has(p)) || seen.has(`${n}:${p}`)) continue;
      seen.add(`${n}:${p}`);
      const root = p.split(".")[0];
      if (root === "jb2a" && !JB2A.some((id) => mod(world, id) === "on")) needMod(n, "jb2a", "JB2A");
      if (!world.sequencer) continue; // the missing Sequencer is already a warning; a path cannot be checked without its database
      if (set.has(p)) continue;
      const family = p.split(".").slice(0, 3).join(".");
      if (root === "ddt-vault" && fams.has(family)) { add(n, "warning", "fx-not-downloaded", L("MacroEd.NotDownloaded", { path: p })); continue; }
      const near = knownAncestor(set, p), kids = childrenOf(world.paths, near).slice(0, 8);
      add(n, "error", "sequencer-path", L("MacroEd.NoPath", { path: p }) + (near ? " " + L("MacroEd.Has", { parent: near, list: kids.join(", ") }) : ""));
    }
  });

  // names of things in the world
  lines.forEach((ln, i) => {
    const n = i + 1;
    const re = new RegExp(`game\\.(${COLLECTIONS.join("|")})\\.(?:getName\\(\\s*|(?:find|filter)\\(.*?\\bname\\s*===?\\s*)(["'\`])(.+?)\\2`, "g");
    for (const m of ln.matchAll(re)) {
      const list = world.names?.[m[1]];
      if (!Array.isArray(list)) continue;
      if (!list.includes(m[3])) add(n, "warning", "name", L("MacroEd.NoName", { kind: L(`MacroEd.Kind.${m[1]}`), name: m[3] }));
    }
  });
  return out.sort((a, b) => a.line - b.line || (a.severity === "error" ? -1 : 1));
}
export const summary = (problems) => ({ errors: problems.filter((p) => p.severity === "error").length, warnings: problems.filter((p) => p.severity === "warning").length });

/* ---------------------------------------------------------------- completion */

/** Common Foundry and Sequencer calls worth suggesting. label is what is shown, insert what is typed. */
export const API_SNIPPETS = [
  ["new Sequence()", "new Sequence()"], [".effect()", ".effect()"], [".file(\"\")", ".file(\""], [".atLocation(token)", ".atLocation("], [".attachTo(token)", ".attachTo("], [".scaleToObject(2)", ".scaleToObject("], [".stretchTo(target)", ".stretchTo("],
  [".sound()", ".sound()"], [".wait(500)", ".wait("], [".fadeIn(300)", ".fadeIn("], [".fadeOut(500)", ".fadeOut("], [".belowTokens()", ".belowTokens()"], [".persist()", ".persist()"], [".name(\"\")", ".name(\""], [".play()", ".play()"],
  ["canvas.tokens.controlled", "canvas.tokens.controlled"], ["canvas.tokens.placeables", "canvas.tokens.placeables"], ["canvas.scene", "canvas.scene"], ["canvas.mousePosition", "canvas.mousePosition"], ["canvas.grid.size", "canvas.grid.size"],
  ["game.user.isGM", "game.user.isGM"], ["game.user.targets", "game.user.targets"], ["game.actors.getName(\"\")", "game.actors.getName(\""], ["game.scenes.getName(\"\")", "game.scenes.getName(\""], ["game.items.getName(\"\")", "game.items.getName(\""], ["game.tables.getName(\"\")", "game.tables.getName(\""],
  ["token.document.update({})", "token.document.update({"], ["ui.notifications.info(\"\")", "ui.notifications.info(\""], ["ui.notifications.warn(\"\")", "ui.notifications.warn(\""], ["ChatMessage.create({ content: \"\" })", "ChatMessage.create({ content: \""],
  ["foundry.applications.api.DialogV2.prompt({})", "foundry.applications.api.DialogV2.prompt({"], ["Sequencer.Database.entryExists(\"\")", "Sequencer.Database.entryExists(\""], ["globalThis.Sequencer", "globalThis.Sequencer"],
];

const WORD = /(?:new )?[A-Za-z0-9_.$]*$/;
/**
 * Suggestions at the cursor. Returns { from, to, items: [{ label, insert, kind, hint? }] } where inserting replaces src[from..to].
 * Inside a string after game.<collection>.getName(" it offers world names; inside any string that starts like a Sequencer path it offers the
 * next path segments (our ddt-vault keys, JB2A and any other database); otherwise Foundry and Sequencer calls by the word being typed.
 */
export function completions(src, cursor, world = emptyWorld(), max = 10) {
  const before = src.slice(0, cursor), lineStart = before.lastIndexOf("\n") + 1, line = before.slice(lineStart);
  const quote = /(["'`])([^"'`]*)$/.exec(line);
  if (quote) {
    const typed = quote[2], from = cursor - typed.length;
    const nameCall = new RegExp(`game\\.(${COLLECTIONS.join("|")})\\.getName\\(\\s*$`).exec(line.slice(0, line.length - typed.length - 1));
    if (nameCall) {
      const list = (world.names?.[nameCall[1]] ?? []).filter((n) => fold(n).includes(fold(typed)));
      return { from, to: cursor, items: list.sort().slice(0, max).map((n) => ({ label: n, insert: n, kind: "name" })) };
    }
    const forced = /\.(?:file|entryExists|getEntry|getPathsUnder)\(\s*$/.test(line.slice(0, line.length - typed.length - 1));
    if (/^[A-Za-z0-9_-]*(?:\.[A-Za-z0-9_-]*)*$/.test(typed) && (forced || typed.includes(".") || (world.paths ?? []).some((p) => String(p).startsWith(typed) && typed.length > 1))) {
      const cut = typed.lastIndexOf("."), parent = cut < 0 ? "" : typed.slice(0, cut), frag = typed.slice(cut + 1);
      const kids = childrenOf(world.paths ?? [], parent).filter((k) => fold(k).startsWith(fold(frag)));
      const set = pathSet(world.paths ?? []);
      return { from: from + (cut < 0 ? 0 : cut + 1), to: cursor, items: kids.slice(0, max).map((k) => { const full = parent ? `${parent}.${k}` : k; return { label: k, insert: k, kind: "path", hint: [...set].some((p) => p.startsWith(`${full}.`)) ? "..." : "" }; }) };
    }
    return { from: cursor, to: cursor, items: [] };
  }
  const word = WORD.exec(line)[0];
  if (word.length < 2) return { from: cursor, to: cursor, items: [] };
  const w = fold(word), from = cursor - word.length;
  const plain = API_SNIPPETS.filter(([label]) => !label.startsWith(".") && fold(label).startsWith(w)).slice(0, max).map(([label, insert]) => ({ label, insert, kind: "api" }));
  if (plain.length) return { from, to: cursor, items: plain };
  // a chained call being typed after a dot: "seq.ef" offers ".effect()", replacing the dot and what follows it
  const dot = word.lastIndexOf("."), frag = fold(word.slice(dot + 1));
  if (dot < 0 || !frag) return { from: cursor, to: cursor, items: [] };
  const dotted = API_SNIPPETS.filter(([label]) => label.startsWith(".") && fold(label).slice(1).startsWith(frag)).slice(0, max).map(([label, insert]) => ({ label, insert, kind: "api" }));
  return { from: cursor - frag.length - 1, to: cursor, items: dotted };
}
/** Apply one suggestion: returns the new text and where the cursor goes. */
export function applyCompletion(src, cursor, comp, index) {
  const it = comp.items[index];
  if (!it) return { src, cursor };
  return { src: src.slice(0, comp.from) + it.insert + src.slice(comp.to), cursor: comp.from + it.insert.length };
}

/* ---------------------------------------------------------------- My Macros: the listing split */

/** The user's own macros (tagged by this tool and owned by them), by name, apart from the included library. */
export function splitMacros(all, user = game.user) {
  const mine = [...all].filter((m) => m.flags?.[ID]?.myMacro === true && (m.isOwner ?? true) && (user?.isGM || !m.author || m.author.id === user.id || m.author === user.id))
    .sort((a, b) => a.name.localeCompare(b.name)).map((m) => ({ id: m.id, name: m.name, command: m.command ?? "" }));
  return { mine, included: MACROS };
}

/* ---------------------------------------------------------------- the window */

export const newEditor = () => ({ id: null, name: "", src: "", problems: null, comp: { from: 0, to: 0, items: [] }, compIndex: 0, msg: "", copyOf: null });
/** The line-number gutter: one number per line, marked when a check found a problem there. */
export function gutterHtml(src, problems) {
  const by = new Map();
  for (const p of problems ?? []) if (!by.has(p.line) || p.severity === "error") by.set(p.line, p.severity);
  return String(src).split("\n").map((_l, i) => { const s = by.get(i + 1); return `<span${s ? ` class="ddt-me-${s}" title="${esc(L(`MacroEd.Sev.${s}`))}"` : ""}>${i + 1}${s ? ` <i class="fa-solid ${s === "error" ? "fa-circle-xmark" : "fa-triangle-exclamation"}" inert></i>` : ""}</span>`; }).join("");
}
export function problemsHtml(problems) {
  if (!problems) return `<p class="hint">${esc(L("MacroEd.NotChecked"))}</p>`;
  const { errors, warnings } = summary(problems);
  if (!problems.length) return `<p class="ddt-me-ok" role="status"><i class="fa-solid fa-circle-check" inert></i> ${esc(L("MacroEd.AllGood"))}</p>`;
  return `<p role="status"><b>${esc(L("MacroEd.Counts", { errors, warnings }))}</b></p><ul class="ddt-me-problems">${problems.map((p) => `<li class="ddt-me-${p.severity}"><i class="fa-solid ${p.severity === "error" ? "fa-circle-xmark" : "fa-triangle-exclamation"}" inert></i> <b>${esc(L(`MacroEd.Sev.${p.severity}`))}</b> ${esc(L("MacroEd.Line", { line: p.line }))}: ${esc(p.message)}</li>`).join("")}</ul>`;
}
export function compHtml(comp, index = 0) {
  if (!comp?.items?.length) return "";
  return `<ul class="ddt-vault-sugg ddt-me-comp" role="listbox" aria-label="${esc(L("MacroEd.Suggest"))}">${comp.items.map((it, i) => `<li role="option" id="ddt-me-comp-${i}" aria-selected="${i === index}"><button type="button" tabindex="-1" data-me-pick="${i}"><span class="ddt-vault-sugg-kind">${esc(L(`MacroEd.Kind.${it.kind}`))}</span><span class="ddt-vault-sugg-label">${esc(it.label)}</span>${it.hint ? `<span class="ddt-vault-sugg-count">${esc(it.hint)}</span>` : ""}</button></li>`).join("")}<li class="ddt-vault-sugg-hint" role="presentation">${esc(L("MacroEd.Keys"))}</li></ul>`;
}
/** The editor panel. gm: may Test. */
export function editorHtml(e, { gm = true } = {}) {
  const { errors } = summary(e.problems ?? []);
  return `<section class="ddt-me" aria-label="${esc(L("MacroEd.Title"))}">
    <h3><i class="fa-solid fa-code" inert></i> ${esc(L(e.id ? "MacroEd.Edit" : "MacroEd.New"))}</h3>
    <p class="hint">${esc(L("MacroEd.Intro"))}</p>
    <label>${esc(L("MacroEd.Name"))}<input type="text" data-me="name" maxlength="80" value="${esc(e.name)}"></label>
    <div class="ddt-me-box"><div class="ddt-me-gutter" aria-hidden="true">${gutterHtml(e.src, e.problems)}</div>
      <textarea data-me="src" data-focus="me-src" spellcheck="false" autocomplete="off" aria-label="${esc(L("MacroEd.Script"))}" aria-describedby="ddt-me-problems" rows="14" wrap="off">${esc(e.src)}</textarea>
      <div class="ddt-me-compwrap">${compHtml(e.comp, e.compIndex)}</div></div>
    <div id="ddt-me-problems" class="ddt-me-report">${problemsHtml(e.problems)}</div>
    <div class="ddt-vault-actions">
      <button type="button" data-action="me-check"><i class="fa-solid fa-magnifying-glass-chart" inert></i> ${esc(L("MacroEd.Check"))}</button>
      <button type="button" class="ddt-vault-primary" data-action="me-save"><i class="fa-solid fa-floppy-disk" inert></i> ${esc(L(errors || (e.problems ?? []).length ? "MacroEd.SaveAnyway" : "MacroEd.Save"))}</button>
      <button type="button" data-action="me-test" ${gm ? "" : "disabled"}><i class="fa-solid fa-play" inert></i> ${esc(L("MacroEd.Test"))}</button>
      <button type="button" data-action="me-hotbar" ${e.id ? "" : "disabled"}><i class="fa-solid fa-plus" inert></i> ${esc(L("Macros.Hotbar"))}</button>
      <button type="button" class="ddt-vault-quiet" data-action="me-close">${esc(L("MacroEd.Close"))}</button></div>
    <p class="hint" role="status" aria-live="polite">${esc(e.msg)}</p></section>`;
}
/** The My Macros list and the button that starts a new one. */
export function myMacrosHtml(mine, { gm = true } = {}) {
  return `<section class="ddt-mm"><h3><i class="fa-solid fa-user-pen" inert></i> ${esc(L("MacroEd.Mine"))}</h3>
    <div class="ddt-vault-actions"><button type="button" data-action="me-new" ${gm ? "" : "disabled"}><i class="fa-solid fa-plus" inert></i> ${esc(L("MacroEd.New"))}</button></div>
    ${mine.length ? `<ul class="ddt-vault-macro-grid">${mine.map((m) => `<li class="ddt-vault-macro"><h3><i class="fa-solid fa-scroll" inert></i> ${esc(m.name)}</h3>
      <div class="ddt-vault-actions">
        <button type="button" data-action="me-edit" data-mid="${esc(m.id)}" aria-label="${esc(L("MacroEd.EditAria", { name: m.name }))}"><i class="fa-solid fa-pen" inert></i> ${esc(L("MacroEd.EditShort"))}</button>
        <button type="button" data-action="me-run" data-mid="${esc(m.id)}" aria-label="${esc(L("MacroEd.RunAria", { name: m.name }))}"><i class="fa-solid fa-play" inert></i> ${esc(L("MacroEd.Run"))}</button>
        <button type="button" data-action="me-hotbar" data-mid="${esc(m.id)}" aria-label="${esc(L("Macros.HotbarAria", { name: m.name }))}"><i class="fa-solid fa-plus" inert></i> ${esc(L("Macros.Hotbar"))}</button>
        <button type="button" data-action="me-copy" data-mid="${esc(m.id)}" aria-label="${esc(L("Macros.CopyAria", { name: m.name }))}"><i class="fa-solid fa-copy" inert></i> ${esc(L("Macros.Copy"))}</button>
        <button type="button" class="ddt-vault-quiet" data-action="me-delete" data-mid="${esc(m.id)}" aria-label="${esc(L("MacroEd.DeleteAria", { name: m.name }))}"><i class="fa-solid fa-trash" inert></i> ${esc(L("MacroEd.Delete"))}</button></div></li>`).join("")}</ul>` : `<p class="hint">${esc(L("MacroEd.NoneYet"))}</p>`}</section>`;
}

export const EDITOR_STYLE = `
.ddt-me, .ddt-mm { display:flex; flex-direction:column; gap:8px; border:1px solid var(--line); border-radius:4px; background:#1a171d; padding:10px 14px 12px; }
.ddt-me h3, .ddt-mm h3 { margin:0; border:0; font-size:18px; color:#f0e2c2; }
.ddt-me label { display:flex; flex-direction:column; gap:2px; font-size:12px; color:var(--dim); }
.ddt-me-box { position:relative; display:flex; border:1px solid #4a3f30; border-radius:4px; background:var(--well); min-height:200px; }
.ddt-me-gutter { flex:none; display:flex; flex-direction:column; padding:6px 6px; text-align:right; font:12px/1.5 monospace; color:var(--dim); background:#15121a; border-right:1px solid var(--line); user-select:none; overflow:hidden; }
.ddt-me-gutter .ddt-me-error { color:#e59a82; } .ddt-me-gutter .ddt-me-warning { color:#e0bf7a; }
.ddt-me-box textarea { flex:1; min-width:0; padding:6px 8px; font:12px/1.5 monospace; background:transparent; color:var(--ink); border:0; resize:vertical; white-space:pre; overflow:auto; }
.ddt-me-compwrap { position:absolute; left:48px; bottom:4px; right:8px; }
.ddt-me-comp { position:static; max-height:170px; }
.ddt-me-problems { list-style:none; margin:4px 0 0; padding:0; display:flex; flex-direction:column; gap:3px; font-size:13px; }
.ddt-me-problems .ddt-me-error i { color:#e59a82; } .ddt-me-problems .ddt-me-warning i { color:#e0bf7a; }
.ddt-me-ok i { color:#8fbf8f; }
`;

/* ---------------------------------------------------------------- Foundry side */

/** A snapshot of this world for the checks and the suggestions. families: the effect manifest's "family.colour" keys. */
export function worldSnapshot(families = [], g = game, S = globalThis.Sequencer) {
  const modules = {};
  for (const [id, m] of g.modules.entries()) modules[id] = !!m.active;
  const names = {};
  for (const c of COLLECTIONS) names[c] = (g[c]?.contents ?? []).map((d) => d.name).filter(Boolean);
  const db = S?.Database;
  return { sequencer: !!db, paths: Array.isArray(db?.flattenedEntries) ? db.flattenedEntries.filter((e) => typeof e === "string") : [], families: families.map((f) => `ddt-vault.${f}`), modules, names };
}

const canScript = (user) => user?.isGM || user?.hasPermission?.("MACRO_SCRIPT");
/**
 * Save the editor's macro as a normal script Macro tagged myMacro (made new, or updated when it already is one of ours and the user owns it).
 * Saves whatever the check found: warnings and errors never block. deps (tests): { user, Macro, macros }.
 */
export async function saveMine(e, deps = {}) {
  const user = deps.user ?? game.user;
  if (!canScript(user)) throw new Error(L("MacroEd.NoPermission"));
  const name = String(e.name ?? "").replace(/\s+/g, " ").trim().slice(0, 80) || L("MacroEd.Untitled");
  const command = String(e.src ?? "").slice(0, MAX_SRC);
  const list = deps.macros ?? game.macros;
  const have = e.id ? list.get?.(e.id) ?? list.find((m) => m.id === e.id) : null;
  if (have) {
    if (have.flags?.[ID]?.myMacro !== true || !(have.isOwner ?? true)) throw new Error(L("MacroEd.NotYours"));
    await have.update({ name, command });
    return have;
  }
  const Macro = deps.Macro ?? getDocumentClass("Macro");
  return Macro.create({ name, type: "script", img: "icons/svg/d20-grey.svg", scope: "global", command, flags: { [ID]: { myMacro: true } } });
}
/** Delete one of the user's own macros (the caller confirmed). Only ones tagged myMacro that the user owns. */
export async function deleteMine(id, deps = {}) {
  const have = (deps.macros ?? game.macros).get(id);
  if (!have || have.flags?.[ID]?.myMacro !== true || !(have.isOwner ?? true)) throw new Error(L("MacroEd.NotYours"));
  await have.delete();
  return true;
}
/** Start an editor on a macro: one of the user's own (edit), or an included macro copied to customise (a new one, named "My ..."). */
export function editorFor({ mine, included }) {
  const e = newEditor();
  if (mine) Object.assign(e, { id: mine.id, name: mine.name, src: mine.command });
  else if (included) Object.assign(e, { name: `My ${nameOf(included).replace(/^DDT: /, "")}`, src: commandOf(included), copyOf: included.id });
  return e;
}
/** Run a script on an explicit click (never on Check). A script Macro made in memory, so nothing is saved. Only a user who may run scripts. */
export async function testScript(src, name, deps = {}) {
  const user = deps.user ?? game.user;
  if (!canScript(user)) throw new Error(L("MacroEd.NoPermission"));
  const Macro = deps.Macro ?? getDocumentClass("Macro");
  const m = new Macro({ name: name || L("MacroEd.Untitled"), type: "script", command: String(src).slice(0, MAX_SRC), author: user.id });
  return m.execute();
}

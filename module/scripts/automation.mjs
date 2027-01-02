/**
 * Automation check: compares a few named module settings with a tested setup (data/automation-preset.json) and,
 * after a confirm, applies them. Everything here is pure or takes its Foundry access as an argument (`io`), so it is
 * tested without Foundry. It only ever reads or writes the settings the preset names.
 */
import { L, esc } from "./catalog.mjs";

export const ID = "ddt-vault";
export const BACKUP_KEY = "automationBackup";

/** Dotted versions, leading "v" allowed; true when a >= b. */
export function atLeast(a, b) {
  const part = (v) => String(v ?? "").replace(/^v/i, "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  const pa = part(a), pb = part(b);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return true;
}

const clone = (v) => (v === undefined ? undefined : JSON.parse(JSON.stringify(v)));
export function same(a, b) { return JSON.stringify(a) === JSON.stringify(b); }
const getPath = (o, p) => p.split(".").reduce((v, k) => (v == null ? undefined : v[k]), o);
function setPath(o, p, value) {
  const ks = p.split(".");
  let t = o;
  for (const k of ks.slice(0, -1)) { if (typeof t[k] !== "object" || t[k] === null) t[k] = {}; t = t[k]; }
  t[ks.at(-1)] = value;
}

/** The module rows. State: ok, inactive, missing, old; for role "avoid": ok when off, "avoid" when on. */
export function compareModules(preset, modules) {
  return preset.modules.map((m) => {
    const found = [m.id].flat().map((id) => modules.get(id)).filter(Boolean);
    const mod = found.find((x) => x.active) ?? found[0];
    const active = !!mod?.active, version = mod?.version ?? null;
    let state;
    if (m.role === "avoid") state = active ? "avoid" : "ok";
    else if (!mod) state = "missing";
    else if (!active) state = "inactive";
    else if (m.min && !atLeast(version, m.min)) state = "old";
    else state = "ok";
    return { ...m, installed: !!mod, active, version, state };
  });
}

/**
 * io.read(module, key) gives the stored value; io.scope(module, key) gives "world", "client" or undefined (not registered).
 * Row state: match, differs, off (module not active), unavailable (not registered here), client (not a world setting).
 */
export function compareSettings(preset, modules, io) {
  return preset.settings.map((s) => {
    if (!modules.get(s.module)?.active) return { ...s, state: "off", current: undefined };
    const scope = io.scope(s.module, s.key);
    if (!scope) return { ...s, state: "unavailable", current: undefined };
    const raw = io.read(s.module, s.key);
    const current = s.path ? getPath(raw, s.path) : raw;
    if (scope !== "world") return { ...s, state: "client", current };
    return { ...s, state: same(current, s.value) ? "match" : "differs", current };
  });
}

/** What Apply would change: only rows that differ. Everything that cannot be changed is listed with its reason. */
export function buildApplyList(rows) {
  const changes = rows.filter((r) => r.state === "differs").map((r) => ({ id: r.id, module: r.module, key: r.key, path: r.path, label: r.label, from: clone(r.current), to: clone(r.value) }));
  const skipped = rows.filter((r) => ["off", "unavailable", "client"].includes(r.state)).map((r) => ({ id: r.id, label: r.label, reason: r.state }));
  return { changes, skipped };
}

/** A plain JSON backup of the named values, for the export file. */
export function buildBackup(rows, meta = {}) {
  return { schema: 1, kind: "ddt-vault-automation", ...meta, values: rows.filter((r) => r.state !== "off" && r.state !== "unavailable").map((r) => ({ id: r.id, module: r.module, key: r.key, path: r.path, value: clone(r.current) })) };
}

/** Group by stored setting (Midi keeps many values in one object) and write each setting once. */
async function write(entries, io, valueOf) {
  const groups = new Map();
  for (const e of entries) {
    const k = `${e.module}.${e.key}`;
    if (!groups.has(k)) groups.set(k, { module: e.module, key: e.key, items: [] });
    groups.get(k).items.push(e);
  }
  const done = [], failed = [];
  for (const g of groups.values()) {
    try {
      if (io.scope(g.module, g.key) !== "world") throw new Error("not a world setting");
      let next;
      if (g.items.some((i) => i.path)) {
        next = clone(io.read(g.module, g.key)) ?? {};
        for (const i of g.items) setPath(next, i.path, clone(valueOf(i)));
      } else next = clone(valueOf(g.items[0]));
      await io.write(g.module, g.key, next);
      done.push(...g.items);
    } catch (err) { failed.push(...g.items.map((i) => ({ ...i, error: err?.message ?? String(err) }))); }
  }
  return { done, failed };
}

/** Apply the changes; returns what was applied (with the old value, for undo) and what failed. */
export async function applyChanges(changes, io) {
  const { done, failed } = await write(changes, io, (c) => c.to);
  return {
    applied: done.map((c) => ({ id: c.id, module: c.module, key: c.key, path: c.path, label: c.label, from: c.from, to: c.to })),
    failed: failed.map((c) => ({ id: c.id, label: c.label, error: c.error })),
  };
}

/** What undo would restore: only values still equal to what we wrote (a later hand edit is left alone). */
export function buildUndoList(saved, io) {
  const restore = [], skipped = [];
  for (const a of saved?.applied ?? []) {
    const raw = io.read(a.module, a.key);
    const cur = a.path ? getPath(raw, a.path) : raw;
    if (same(cur, a.to)) restore.push({ ...a, from: a.to, to: a.from });
    else skipped.push({ id: a.id, label: a.label, reason: "edited" });
  }
  return { restore, skipped };
}

export const undoChanges = applyChanges;

/** The saved list after an apply: earlier entries stay, a repeated id keeps its FIRST old value (and takes the newest new value). Null when nothing was applied, so the caller writes nothing. */
export function mergeBackup(saved, applied, at) {
  if (!applied?.length) return null;
  const byId = new Map((saved?.applied ?? []).map((e) => [e.id, { ...e }]));
  for (const e of applied) byId.set(e.id, byId.has(e.id) ? { ...e, from: byId.get(e.id).from } : { ...e });
  return { at, applied: [...byId.values()] };
}

/** The saved list after an undo: only entries that restored successfully are cleared; failures stay so undo can be tried again. */
export function afterUndo(saved, res) {
  const done = new Set((res?.applied ?? []).map((e) => e.id));
  const left = (saved?.applied ?? []).filter((e) => !done.has(e.id));
  return left.length ? { ...saved, applied: left } : {};
}

export const CHIP = { ok: "ok", match: "ok", differs: "warn", old: "warn", inactive: "warn", missing: "bad", avoid: "bad", off: "dim", unavailable: "dim", client: "dim" };

const show = (v) => (v === undefined ? "-" : typeof v === "boolean" ? L(v ? "Automation.On" : "Automation.Off") : String(v));
const chip = (state) => `<span class="ddt-vault-auto-chip" data-tone="${CHIP[state]}">${esc(L(`Automation.State.${state}`))}</span>`;

/** The window body. `canUndo`: a saved apply exists. */
export function automationHtml(preset, modRows, setRows, canUndo) {
  const mods = modRows.map((m) => `<tr>
    <td><a href="${esc(m.url)}" target="_blank" rel="noopener">${esc(m.label)}<span class="ddt-vault-sr"> ${esc(L("Toolkit.NewTab"))}</span></a><div class="why">${esc(m.why)}</div></td>
    <td>${esc(L(`Automation.Role.${m.role}`))}</td>
    <td>${esc(m.version ?? "-")}${m.min ? ` <span class="why">(${esc(L("Automation.Min", { min: m.min }))})</span>` : ""}</td>
    <td>${chip(m.state)}</td></tr>`).join("");
  const sets = setRows.map((r) => `<tr>
    <td>${esc(r.label)}<div class="why">${esc(r.why)}</div></td>
    <td>${esc(show(r.current))}</td><td>${esc(show(r.value))}</td><td>${chip(r.state)}</td></tr>`).join("");
  const n = setRows.filter((r) => r.state === "differs").length;
  const head = (...keys) => `<tr>${keys.map((k) => `<th scope="col">${esc(L(`Automation.${k}`))}</th>`).join("")}</tr>`;
  return `<div class="ddt-vault-root ddt-vault-auto">
    <p class="ddt-vault-lead">${esc(L("Automation.Lead"))}</p>
    <p class="hint">${esc(L("Automation.Checked", { foundry: preset.checkedOn.foundry, dnd5e: preset.checkedOn.dnd5e }))} ${esc(preset.note)}</p>
    <h3>${esc(L("Automation.Modules"))}</h3>
    <table><caption class="ddt-vault-sr">${esc(L("Automation.Modules"))}</caption><thead>${head("Module", "RoleHead", "Version", "Status")}</thead><tbody>${mods}</tbody></table>
    <h3>${esc(L("Automation.Settings"))}</h3>
    <table><caption class="ddt-vault-sr">${esc(L("Automation.Settings"))}</caption><thead>${head("Setting", "Yours", "Recommended", "Status")}</thead><tbody>${sets}</tbody></table>
    <div class="ddt-vault-row ddt-vault-actrow" role="group" aria-label="${esc(L("Automation.Actions"))}">
      <button type="button" data-action="export">${esc(L("Automation.Export"))}</button>
      <button type="button" class="ddt-vault-primary" data-action="apply" ${n ? "" : "disabled"}>${esc(L("Automation.Apply", { count: n }))}</button>
      <button type="button" data-action="undo" ${canUndo ? "" : "disabled"}>${esc(L("Automation.Undo"))}</button>
    </div>
    <p class="hint" aria-live="polite" data-report></p></div>`;
}

export const AUTOMATION_STYLE = `
.ddt-vault-auto-win .window-content { padding:0; background:#17151a; color:#e9dfc8; overflow:auto; }
.ddt-vault-auto { --brass:#c9a35a; --brass-hi:#e0bf7a; --brass-lo:#6b5636; --line:#3a3022; --ink:#e9dfc8; --dim:#a89a80; padding:12px 14px; font-family:var(--font-primary); }
.ddt-vault-auto p { margin:0 0 6px; }
.ddt-vault-auto h3 { margin:12px 0 4px; border:0; color:#f0e2c2; font-size:16px; }
.ddt-vault-auto table { width:100%; border-collapse:collapse; }
.ddt-vault-auto th { text-align:left; padding:3px 6px; color:var(--brass); font-weight:400; border-bottom:1px solid var(--line); }
.ddt-vault-auto td { padding:4px 6px; border-bottom:1px solid #26212b; vertical-align:top; }
.ddt-vault-auto a { color:#d9b46a; }
.ddt-vault-auto .why, .ddt-vault-auto .hint { color:var(--dim); font-size:12px; }
.ddt-vault-auto .ddt-vault-row { display:flex; gap:8px; margin-top:12px; }
.ddt-vault-auto button { height:32px; padding:0 12px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); }
.ddt-vault-auto button:not(:disabled):hover { border-color:var(--brass-hi); }
.ddt-vault-auto button:disabled { opacity:.45; }
.ddt-vault-auto .ddt-vault-primary { background:linear-gradient(#c9a35a,#a8864a); color:#17151a; font-weight:600; }
.ddt-vault-auto-chip { display:inline-block; padding:1px 8px; border-radius:10px; border:1px solid var(--line); font-size:12px; white-space:nowrap; }
.ddt-vault-auto-chip[data-tone="ok"] { color:#8fbf8f; border-color:#4f7a4f; }
.ddt-vault-auto-chip[data-tone="warn"] { color:#e0bf7a; border-color:#8a6d34; }
.ddt-vault-auto-chip[data-tone="bad"] { color:#e8918a; border-color:#8a4a44; }
.ddt-vault-auto-chip[data-tone="dim"] { color:var(--dim); }
.ddt-vault-sr { position:absolute; width:1px; height:1px; overflow:hidden; clip-path:inset(50%); white-space:nowrap; }
`;

let presetCache = null;
export async function loadPreset() {
  presetCache ??= await (await fetch(foundry.utils.getRoute(`modules/${ID}/data/automation-preset.json`))).json();
  return presetCache;
}

/** Foundry access. Callers pass only keys named in the preset. */
export function foundryIo() {
  const reg = (m, k) => game.settings.settings.get(`${m}.${k}`);
  return {
    scope: (m, k) => reg(m, k)?.scope,
    read: (m, k) => (reg(m, k) ? game.settings.get(m, k) : undefined),
    write: (m, k, v) => game.settings.set(m, k, v),
  };
}

const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};
export class AutomationWindow extends Base {
  static DEFAULT_OPTIONS = {
    id: `${ID}-automation`, classes: ["ddt-vault-auto-win"],
    window: { title: "DDTVAULT.Automation.Title", icon: "fa-solid fa-gears", resizable: true }, position: { width: 820, height: 640 },
    actions: { export: AutomationWindow.#export, apply: AutomationWindow.#apply, undo: AutomationWindow.#undo },
  };
  static show() {
    if (!game.user.isGM) return;
    (foundry.applications.instances.get(`${ID}-automation`) ?? new AutomationWindow()).render({ force: true });
  }

  async #rows() {
    const preset = await loadPreset(), io = foundryIo();
    return { preset, io, modRows: compareModules(preset, game.modules), setRows: compareSettings(preset, game.modules, io) };
  }
  async _renderHTML() {
    const { preset, modRows, setRows } = await this.#rows();
    return `<style>${AUTOMATION_STYLE}</style>${automationHtml(preset, modRows, setRows, !!game.settings.get(ID, BACKUP_KEY)?.applied?.length)}`;
  }
  _replaceHTML(html, content) { content.innerHTML = html; }
  #say(text) { const el = this.element.querySelector("[data-report]"); if (el) el.textContent = text; }

  static async #export() {
    const { setRows } = await this.#rows();
    const data = buildBackup(setRows, { createdAt: new Date().toISOString(), foundry: game.version, dnd5e: game.system.version });
    foundry.utils.saveDataToFile(JSON.stringify(data, null, 2), "application/json", `ddt-automation-backup-${data.createdAt.slice(0, 10)}.json`);
  }
  static async #apply() {
    const { setRows, io } = await this.#rows();
    const { changes, skipped } = buildApplyList(setRows);
    if (!changes.length) return this.#say(L("Automation.NothingToApply"));
    const list = changes.map((c) => `<li><strong>${esc(c.label)}</strong>: ${esc(show(c.from))} &rarr; ${esc(show(c.to))}</li>`).join("");
    const left = skipped.length ? `<p>${esc(L("Automation.Skipped", { count: skipped.length }))}</p>` : "";
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: L("Automation.ConfirmTitle") },
      content: `<p>${esc(L("Automation.ConfirmBody", { count: changes.length }))}</p><ul>${list}</ul>${left}<p>${esc(L("Automation.ConfirmBackup"))}</p>`,
      rejectClose: false,
    });
    if (!ok) return;
    const res = await applyChanges(changes, io);
    const merged = mergeBackup(game.settings.get(ID, BACKUP_KEY), res.applied, new Date().toISOString());
    if (merged) await game.settings.set(ID, BACKUP_KEY, merged);
    const report = L("Automation.Done", { done: res.applied.length, failed: res.failed.length });
    ui.notifications[res.failed.length ? "warn" : "info"](report);
    await this.render();
    this.#say(`${report} ${L("Automation.Reload")}`);
  }
  static async #undo() {
    const io = foundryIo(), saved = game.settings.get(ID, BACKUP_KEY);
    const { restore, skipped } = buildUndoList(saved, io);
    if (!restore.length) return this.#say(L("Automation.NothingToUndo"));
    const list = restore.map((c) => `<li><strong>${esc(c.label)}</strong>: ${esc(show(c.from))} &rarr; ${esc(show(c.to))}</li>`).join("");
    const left = skipped.length ? `<p>${esc(L("Automation.UndoSkipped", { count: skipped.length }))}</p>` : "";
    const ok = await foundry.applications.api.DialogV2.confirm({
      window: { title: L("Automation.UndoTitle") },
      content: `<p>${esc(L("Automation.UndoBody", { count: restore.length }))}</p><ul>${list}</ul>${left}`,
      rejectClose: false,
    });
    if (!ok) return;
    const res = await undoChanges(restore, io);
    await game.settings.set(ID, BACKUP_KEY, afterUndo(saved, res));
    const report = L("Automation.Done", { done: res.applied.length, failed: res.failed.length });
    ui.notifications[res.failed.length ? "warn" : "info"](report);
    await this.render();
    this.#say(`${report} ${L("Automation.Reload")}`);
  }
}

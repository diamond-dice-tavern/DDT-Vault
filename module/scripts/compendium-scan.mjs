/**
 * Scan tab, Compendiums source: list the GM's Actor compendiums, match each entry to our catalog the same way the world
 * scan does, and put our art (portrait and prototype token) on the ticked ones. World compendiums are changed in place
 * (unlocked for the change and locked again after). Module and system compendiums are read-only: for those we import a
 * copy into a world folder and put our art on the copy.
 */
import { ID, L, esc, nameIndex, matchCreature, outdated, downloaded, isDownloaded, download, applyArt, restoreArt, vaultFolder, rideableFlags } from "./catalog.mjs";

/** Index fields that tell us what art an entry wears. */
export const INDEX_FIELDS = ["img", "prototypeToken.texture.src", "flags.ddbimporter", `flags.${ID}.art`, `flags.${ID}.rev`, `flags.${ID}.previous`];

/** D&D Beyond content belongs to DDB Muncher: a compendium named ddb... (any scope) is never edited in place. */
export const isDdbPack = (p) => /^(?:[\w-]+\.)?ddb/i.test(String(p?.collection ?? p?.id ?? ""));
const canEdit = (pack) => pack.metadata?.packageType === "world" && !isDdbPack(pack);

/** The Actor compendiums, world ones first: [{ id, title, editable, locked, size }]. */
export function listActorPacks(packs) {
  return [...packs].filter((p) => p.metadata?.type === "Actor")
    .map((p) => ({ id: p.collection, title: p.title ?? p.metadata?.label ?? p.collection, editable: canEdit(p), locked: !!p.locked, size: p.index?.size ?? 0 }))
    .sort((a, b) => (b.editable - a.editable) || a.title.localeCompare(b.title));
}

/**
 * Match index entries of one pack against the catalog. One row per match, sorted by creature then name:
 * { id, entry, c, status: "new" | "newer" | "ours" | "pack", editable, pack }.
 */
export function scanEntries(list, entries, pack) {
  const index = nameIndex(list), packEditable = canEdit(pack), rows = [];
  for (const entry of entries) {
    const c = matchCreature(list, entry.name, index);
    if (!c) continue;
    const editable = packEditable && !entry.flags?.ddbimporter;
    const flags = { [ID]: { art: entry.flags?.[ID]?.art, rev: entry.flags?.[ID]?.rev } };
    const mine = flags[ID].art === c.slug;
    const fromPack = [entry.img, entry.prototypeToken?.texture?.src].some((p) => typeof p === "string" && p.startsWith("modules/ddt-lmop/"));
    const status = mine && outdated(c, { flags }) ? "newer" : mine ? "ours" : fromPack ? "pack" : "new";
    rows.push({ id: entry.uuid ?? `Compendium.${pack.collection}.Actor.${entry._id}`, entry, c, status, editable, pack, restorable: !!entry.flags?.[ID]?.previous });
  }
  return rows.sort((a, b) => a.c.name.localeCompare(b.c.name) || a.entry.name.localeCompare(b.entry.name));
}

/** Rows that start ticked: everything not already wearing our current art. */
export const defaultTicks = (rows) => new Set(rows.filter((r) => !["ours", "pack", "imported"].includes(r.status)).map((r) => r.id));
const live = (r) => r.status !== "ours" && r.status !== "imported";

/** Run fn with a world compendium unlocked, and lock it again afterwards even when fn fails. */
export async function withUnlocked(pack, fn) {
  const wasLocked = !!pack.locked;
  if (wasLocked) await pack.configure({ locked: false });
  try { return await fn(); } finally { if (wasLocked) await pack.configure({ locked: true }); }
}

const step = async (rows, onProgress, one) => {
  const out = { done: 0, failed: [] };
  let i = 0;
  for (const r of rows) {
    onProgress?.(++i, rows.length);
    try { await one(r); out.done++; } catch (error) { out.failed.push({ row: r, error }); }
  }
  return out;
};

/** Put our art on entries of a world compendium, in place. Returns { done, failed: [{ row, error }] }. */
export async function applyInPlace(rows, pack, { onProgress, ...deps } = {}) {
  const dl = deps.download ?? download, have = deps.downloaded ?? downloaded, put = deps.applyArt ?? applyArt, got = deps.isDownloaded ?? isDownloaded;
  return withUnlocked(pack, () => step(rows, onProgress, async ({ entry, c }) => {
    if (!got(c, await have())) await dl(c);
    const doc = await pack.getDocument(entry._id);
    if (!doc) throw new Error(entry.name);
    await put(c, doc, [], await have());
  }));
}

/** Put the old art back on entries of a world compendium. */
export async function restoreInPlace(rows, pack, { onProgress, ...deps } = {}) {
  const undo = deps.restoreArt ?? restoreArt;
  return withUnlocked(pack, () => step(rows, onProgress, async ({ entry }) => { await undo(await pack.getDocument(entry._id), []); }));
}

/** Copy entries of a read-only compendium into the world's Vault folder, wearing our art. */
export async function importCopies(rows, pack, { onProgress, ...deps } = {}) {
  const dl = deps.download ?? download, have = deps.downloaded ?? downloaded, put = deps.applyArt ?? applyArt, got = deps.isDownloaded ?? isDownloaded;
  const folder = await (deps.folder ?? vaultFolder)(), create = deps.create ?? ((d) => Actor.create(d));
  const created = [];
  const out = await step(rows, onProgress, async (row) => {
    const { entry, c } = row;
    if (!got(c, await have())) await dl(c);
    const doc = await pack.getDocument(entry._id);
    const data = doc.toObject();
    delete data._id;
    data.folder = folder.id;
    // A row is copied once per scan: scan-import marks the rows it made as imported.
    if (doc.type === "vehicle" && game.modules.get("Rideable")?.active) foundry.utils.setProperty(data, "prototypeToken.flags.Rideable", rideableFlags(doc));
    const actor = await create(data);
    created.push(row.id); // the copy exists even if the art step fails below: it must not be made again
    await put(c, actor, [], await have());
  });
  out.created = created;
  return out;
}

const sourceSwitch = (s) => `<div class="ddt-vault-seg ddt-vault-seg-inline" role="group" aria-label="${esc(L("CompScan.SourceLabel"))}">${["world", "packs"].map((k) => `<button type="button" data-action="scan-source" data-source="${k}" aria-pressed="${(s.source ?? "world") === k}">${esc(L(`CompScan.Source.${k}`))}</button>`).join("")}</div>`;
export { sourceSwitch };

/** The Compendiums view of the Scan tab. `packs` is listActorPacks(game.packs); st is the window state's `comp` block. */
export function compScanHtml(s, packs) {
  const st = s.comp ??= { packId: "", rows: null, ticked: new Set() };
  const off = s.busy ? "disabled" : "", rows = st.rows ?? [];
  const pack = packs.find((p) => p.id === st.packId);
  const ticked = rows.filter((r) => st.ticked.has(r.id) && live(r));
  const applyN = ticked.filter((r) => r.editable).length, importN = ticked.filter((r) => !r.editable).length;
  const restoreN = rows.filter((r) => st.ticked.has(r.id) && r.restorable && r.editable).length;
  const anyEditable = rows.some((r) => r.editable), anyReadOnly = rows.some((r) => !r.editable);
  const head = ["Tick", "Current", "Ours", "Actor", "Creature", "Status"].map((k) => `<th scope="col">${esc(L(`Scan.Head.${k}`))}</th>`).join("");
  return `<section class="ddt-vault-scan">
    <p>${esc(L("CompScan.Intro"))}</p>
    <fieldset><legend>${esc(L("CompScan.Pick"))}</legend>
      <select data-comp-pack ${off} aria-label="${esc(L("CompScan.Pick"))}"><option value="">${esc(L("CompScan.Choose"))}</option>
      ${packs.map((p) => `<option value="${esc(p.id)}" ${p.id === st.packId ? "selected" : ""}>${esc(p.title)}${p.editable ? "" : ` (${esc(L("CompScan.ReadOnly"))})`}</option>`).join("")}</select>
    </fieldset>
    <div class="ddt-vault-actions">
      <button type="button" data-action="scan-comp" ${st.packId ? off : "disabled"}><i class="fa-solid fa-magnifying-glass" inert></i> ${esc(L("CompScan.Button"))}</button>
      ${rows.length ? `<button type="button" data-action="scan-all" ${off}>${esc(L("Scan.SelectAll"))}</button>
      <button type="button" data-action="scan-none" ${off}>${esc(L("Scan.UnselectAll"))}</button>
      ${anyEditable ? `<button type="button" data-action="scan-apply" ${applyN ? off : "disabled"}><i class="fa-solid fa-wand-magic-sparkles" inert></i> ${esc(L("Scan.Apply", { count: applyN }))}</button>
      <button type="button" data-action="scan-restore" ${restoreN ? off : "disabled"}><i class="fa-solid fa-rotate-left" inert></i> ${esc(L("Scan.Restore", { count: restoreN }))}</button>` : ""}
      ${anyReadOnly ? `<button type="button" data-action="scan-import" ${importN ? off : "disabled"}><i class="fa-solid fa-file-import" inert></i> ${esc(L("CompScan.Import", { count: importN }))}</button>` : ""}` : ""}
    </div>
    <p class="hint" aria-live="polite">${esc(s.progress || (st.rows ? L("CompScan.Found", { count: rows.length }) : ""))}</p>
    ${st.rows && !rows.length ? `<p class="hint">${esc(L("CompScan.None"))}</p>` : ""}
    ${rows.length ? `<div class="ddt-vault-scan-table"><table><thead><tr>${head}</tr></thead><tbody>${rows.map((r) => `<tr class="ddt-vault-scan-${r.status}">
      <td><input type="checkbox" data-scan-tick="${esc(r.id)}" ${st.ticked.has(r.id) ? "checked" : ""} ${off} aria-label="${esc(L("Scan.TickNamed", { actor: r.entry.name }))}"></td>
      <td><img src="${esc(r.entry.img || "icons/svg/mystery-man.svg")}" alt="" width="40" height="40" loading="lazy"></td>
      <td><img src="${esc(r.thumb ?? "")}" alt="" width="40" height="40" loading="lazy"></td>
      <td>${esc(r.entry.name)}</td><td>${esc(r.c.name)}</td>
      <td>${esc(L(`Scan.Status.${r.status}`))}</td></tr>`).join("")}</tbody></table></div>` : ""}
    <p class="hint">${esc(L("CompScan.Hint"))}</p>
  </section>`;
}

/** Read one pack's index and build its rows (statuses follow the pack after every change). */
export async function scanPack(list, pack, thumb) {
  const index = await pack.getIndex({ fields: INDEX_FIELDS });
  return scanEntries(list, index.contents ?? [...index], pack).map((r) => ({ ...r, thumb: thumb?.(r.c) }));
}

/**
 * Handle a Compendiums button. ctx: { list, busy(fn), render(), notify: { info, warn }, thumb }. Returns a promise.
 */
export async function compScanAction(s, action, ctx) {
  const st = s.comp ??= { packId: "", rows: null, ticked: new Set() };
  const pack = game.packs.get(st.packId), rows = st.rows ?? [];
  const progress = (n, total) => { s.progress = L("Scan.Progress", { n, total }); ctx.render(); };
  const report = (out, noun) => { s.progress = ""; if (out.failed.length) { for (const f of out.failed) console.error(`${ID} |`, f.row.entry.name, f.error); ctx.notify.warn(L("Scan.Failed", { count: out.failed.length, names: out.failed.map((f) => f.row.entry.name).join(", ") })); } return noun; };
  if (!pack && action !== "scan-all" && action !== "scan-none") return undefined;
  st.imported ??= new Set();
  const refresh = async () => { st.rows = (await scanPack(ctx.list, pack, ctx.thumb)).map((r) => (st.imported.has(r.id) ? { ...r, status: "imported" } : r)); };
  if (action === "scan-comp") return ctx.busy(async () => { await refresh(); st.ticked = defaultTicks(st.rows); s.progress = ""; });
  if (action === "scan-all") { st.ticked = defaultTicks(rows); return ctx.render(); }
  if (action === "scan-none") { st.ticked = new Set(); return ctx.render(); }
  const picked = rows.filter((r) => st.ticked.has(r.id));
  if (action === "scan-apply") return ctx.busy(async () => {
    const out = await applyInPlace(picked.filter((r) => live(r) && r.editable), pack, { onProgress: progress, ...ctx.deps });
    report(out); if (out.done) ctx.notify.info(L("CompScan.Done", { count: out.done }));
    await refresh(); st.ticked = new Set(out.failed.map((f) => f.row.id));
  });
  if (action === "scan-restore") return ctx.busy(async () => {
    const out = await restoreInPlace(picked.filter((r) => r.restorable && r.editable), pack, { onProgress: progress, ...ctx.deps });
    report(out); if (out.done) ctx.notify.info(L("CompScan.Restored", { count: out.done }));
    await refresh(); st.ticked = new Set(out.failed.map((f) => f.row.id));
  });
  if (action === "scan-import") return ctx.busy(async () => {
    const out = await importCopies(picked.filter((r) => live(r) && !r.editable), pack, { onProgress: progress, ...ctx.deps });
    report(out); if (out.done) ctx.notify.info(L("CompScan.Imported", { count: out.done }));
    for (const id of out.created) st.imported.add(id);
    await refresh(); st.ticked = new Set(out.failed.map((f) => f.row.id).filter((id) => !st.imported.has(id)));
  });
  return undefined;
}

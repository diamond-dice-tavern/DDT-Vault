/**
 * Advanced > Toolkit > Loot generator, built on the Item tables: pick a container (bag, crate, chest, wagon) and how rich it is
 * (poor, moderate, rich, loaded) and get coins, gear, trade goods and potions drawn from our ready-made free-SRD tables, from the
 * GM's own saved tables and, when ticked, from their own Item compendiums. Rich and loaded containers also hold SRD magic items of
 * a rarity that suits the party's level. Reroll everything or one line, see the total value, give it to a character, drop it as a
 * loot pile on the scene (GM), or copy it as text.
 *
 * The ready-made tables are read only (Duplicate to customise makes your own, in Item tables). The coin amounts, counts and rough
 * values are our own rules of thumb, not the official treasure tables. Everything above the "Foundry side" line is pure.
 */
import { ID, L, esc } from "./catalog.mjs";
import { rng } from "./forge.mjs";
import { markDdb } from "./loot-pile.mjs";
import { infoButtonHtml, syncBarHtml, includeMineHtml } from "./compendium-index.mjs";

/**
 * The constants in one place. coin: how much gold a container holds against a moderate chest's 1 (times the richness and the party's level).
 * Boss hoard: the richness choice scales it too, with its coin, and the price cap for gems and art, at BOSS_FACTOR
 * (about twice) a chest of that richness; it holds one signature item a tier above the rarity usual for the party's level (free SRD items only).
 */
export const BOSS_FACTOR = 2;
export const CONTAINERS = {
  bag: { draws: [2, 3], coin: 0.5, magic: 0, icon: "fa-bag-shopping" }, crate: { draws: [3, 5], coin: 1, magic: 0, icon: "fa-box" },
  chest: { draws: [4, 6], coin: 2, magic: 0, icon: "fa-box-archive" }, wagon: { draws: [8, 12], coin: 5, magic: 1, icon: "fa-truck-moving" },
  boss: { draws: [6, 8], coin: 2 * BOSS_FACTOR, magic: 0, icon: "fa-crown", boss: true },
};
/** Our painted pile tokens, one per container (the wagon and the Boss hoard share the double chest): a still for the actor and a looping glint video for the token. */
export const PILE_ART = { bag: "pile", crate: "crate", chest: "chest", wagon: "double", boss: "double" };
export const pileArt = (container) => {
  const base = `modules/${ID}/assets/loot/${PILE_ART[container] ?? PILE_ART.chest}`;
  return { img: `${base}.webp`, token: `${base}.webm` };
};
export const RICHNESS = { poor: { coin: 0.3, cap: 25, magic: 0 }, moderate: { coin: 1, cap: 120, magic: 0 }, rich: { coin: 3, cap: 600, magic: 1 }, loaded: { coin: 8, cap: 3000, magic: 2 } };
export const OUR_TABLES = ["loot-gear", "loot-trade", "loot-potions", "trinkets"];
/** Rarities that suit a party's level (dnd5e keys). */
export const RARITY_BY_LEVEL = [[4, ["common", "uncommon"]], [10, ["uncommon", "rare"]], [16, ["rare", "veryRare"]], [20, ["veryRare", "legendary"]]];
/** A rough value in gold for a magic item whose sheet gives no price (our own midpoints). */
export const ROUGH = { common: 75, uncommon: 300, rare: 2500, veryRare: 15000, legendary: 75000, artifact: 0 };
const MUNDANE_TYPES = ["weapon", "equipment", "consumable", "tool", "loot", "container"];
const MAGIC_TYPES = ["weapon", "equipment", "consumable", "tool", "loot"];
const clamp = (v, lo, hi) => Math.max(lo, Math.min(hi, Math.round(Number(v)) || lo));
const round2 = (n) => Math.round(n * 100) / 100;
const ORDER = ["common", "uncommon", "rare", "veryRare", "legendary"];
/** The signature rarity of a boss hoard: one tier above the top of what suits the level, at most legendary. */
export const signatureRarity = (level) => ORDER[Math.min(ORDER.length - 1, ORDER.indexOf(raritiesFor(level).at(-1)) + 1)];
export const raritiesFor = (level) => RARITY_BY_LEVEL.find(([max]) => clamp(level, 1, 20) <= max)[1];
export const valueOf = (row) => (row.price > 0 ? row.price : ROUGH[row.rarity] ?? 0);
const lineSeed = (seed, key, n) => { let h = (Number(seed) >>> 0) ^ (n * 9973); for (const ch of key) h = Math.imul(h ^ ch.charCodeAt(0), 16777619) >>> 0; return h >>> 0; };

/** The coins of a container: gold scales with the party's level, the richness and the container; a little is paid in silver. */
export function coinsFor(level, container, richness, r) {
  const base = (8 + 6 * clamp(level, 1, 20)) * RICHNESS[richness].coin * CONTAINERS[container].coin * (0.7 + r() * 0.6);
  const total = Math.floor(base * 10 + r() * 20), gp = Math.floor(total / 10), sp = total % 10;
  return { gp, sp, value: round2(gp + sp / 10) };
}
const pickWeighted = (r, rows) => { const total = rows.reduce((n, x) => n + x.weight, 0); let at = r() * total; for (const x of rows) { at -= x.weight; if (at < 0) return x; } return rows.at(-1); };
const qtyOf = (row, r) => (["weapon", "equipment", "container"].includes(row.type) ? 1 : row.price > 0 && row.price < 1 ? 2 + Math.floor(r() * 10) : row.price > 0 && row.price <= 5 ? 1 + Math.floor(r() * 4) : 1);

/**
 * Build the loot. Each line has its own key and reroll count, so one line can change alone.
 * tables: [{ id, name, rows: [{ uuid, name, img, type, price, weight }] }]; mine: index rows of the GM's own items (only when ticked);
 * magic: index rows of SRD magic items (plus the GM's own when ticked). Returns { lines, total } with lines
 * { key, kind: "coins"|"item"|"text"|"magic", name, qty, unit, value, uuid, img, table }.
 */
export function generateLoot({ container = "chest", richness = "moderate", level = 3, tables = [], mine = [], magic = [], seed = 1, rolls = {} } = {}) {
  const c = CONTAINERS[container] ?? CONTAINERS.chest, lv = clamp(level, 1, 20);
  const rich = { ...(RICHNESS[richness] ?? RICHNESS.moderate) };
  if (c.boss) rich.cap *= BOSS_FACTOR;
  const cid = CONTAINERS[container] ? container : "chest", rid = RICHNESS[richness] ? richness : "moderate";
  const lines = [], at = (key) => rng(lineSeed(seed, key, rolls[key] ?? 0));
  const coin = coinsFor(lv, cid, rid, at("coins"));
  lines.push({ key: "coins", kind: "coins", name: L("Loot.Coins"), qty: 1, unit: coin.value, value: coin.value, text: `${coin.gp} gp${coin.sp ? `, ${coin.sp} sp` : ""}`, gp: coin.gp, sp: coin.sp });
  const mundane = [...tables.map((t) => ({ id: t.id, name: t.name, rows: t.rows.filter((r) => r.price <= rich.cap && (r.weight ?? 1) > 0) })), { id: "mine", name: L("Loot.MineTable"), rows: mine.filter((r) => r.price > 0 && r.price <= rich.cap && MUNDANE_TYPES.includes(r.type) && (!r.rarity || r.rarity === "common")).map((r) => ({ ...r, weight: 1 })) }].filter((t) => t.rows.length);
  const n = c.draws[0] + Math.floor(at("count")() * (c.draws[1] - c.draws[0] + 1));
  for (let i = 0; i < n && mundane.length; i++) {
    const key = `m${i}`, r = at(key), t = mundane[Math.floor(r() * mundane.length)], row = pickWeighted(r, t.rows.map((x) => ({ ...x, weight: Math.max(1, x.weight ?? 1) })));
    const qty = row.type === "text" ? 1 : qtyOf(row, r);
    lines.push({ key, kind: row.type === "text" ? "text" : "item", name: row.name, qty, unit: row.price || 0, value: round2((row.price || 0) * qty), uuid: row.uuid ?? null, img: row.img ?? "", table: t.name });
  }
  if (c.boss) {
    const top = signatureRarity(lv), sig = magic.filter((r) => r.rarity === top && MAGIC_TYPES.includes(r.type)), r = at("sig");
    const row = sig.length ? sig[Math.floor(r() * sig.length)] : null;
    if (row) lines.push({ key: "sig", kind: "magic", signature: true, name: row.name, qty: 1, unit: valueOf(row), value: valueOf(row), uuid: row.uuid ?? null, img: row.img ?? "", table: L("Loot.MagicTable"), rarity: row.rarity, rough: !(row.price > 0) });
    return { lines, total: round2(lines.reduce((n2, x) => n2 + x.value, 0)), level: lv };
  }
  const wanted = rich.magic + c.magic, pool = magic.filter((r) => raritiesFor(lv).includes(r.rarity) && MAGIC_TYPES.includes(r.type));
  for (let j = 0; j < wanted && pool.length; j++) {
    const key = `g${j}`, r = at(key), row = pool[Math.floor(r() * pool.length)];
    lines.push({ key, kind: "magic", name: row.name, qty: 1, unit: valueOf(row), value: valueOf(row), uuid: row.uuid ?? null, img: row.img ?? "", table: L("Loot.MagicTable"), rarity: row.rarity, rough: !(row.price > 0) });
  }
  return { lines, total: round2(lines.reduce((n2, x) => n2 + x.value, 0)), level: lv };
}

/** The header names the level the roll used (loot.level), so it always matches the Party level field. */
const headOf = (s, loot) => (CONTAINERS[s.container]?.boss ? L("Loot.BossHead", { level: clamp(loot?.level ?? s.level ?? 3, 1, 20) }) : `${L(`Loot.Container.${s.container}`)}, ${L(`Loot.Richness.${s.richness}`).toLowerCase()}`);
/** The loot as plain text for the clipboard. */
export function lootText(loot, s) {
  const head = headOf(s, loot);
  const body = loot.lines.map((x) => (x.kind === "coins" ? x.text : `${x.qty > 1 ? `${x.qty} x ` : ""}${x.name}`)).join("\n");
  return `${head}\n${body}\n${L("Loot.Total", { value: new Intl.NumberFormat("en-US").format(loot.total) })}`;
}

/* ---------------------------------------------------------------- tables: ours (read only) and the GM's */

/** Our tables as loot rows (the starter drafts, resolved against the SRD item list). items: the index rows; starter: draftFromStarter. */
export function ourTables(items, starter) {
  return OUR_TABLES.map((id) => { const d = starter(id, items); return d && { id, name: d.name, ours: true, rows: d.rows.filter((r) => !(r.type === "text" && /piece|pouch/i.test(r.name))).map((r) => ({ ...r, weight: r.weight ?? 1 })) }; }).filter(Boolean);
}
/** The tables the GM ticked: ours unless switched off, the GM's own saved ones only when ticked. saved: [{ id, name, draft }]. */
export function chosenTables(s, ours, saved) {
  return [...ours.filter((t) => s.tables[t.id] !== false), ...saved.filter((t) => s.tables[t.id] === true && t.draft).map((t) => ({ id: t.id, name: t.name, rows: t.draft.rows }))];
}

/* ---------------------------------------------------------------- the window */

export const newLoot = () => ({ container: "chest", richness: "moderate", level: null, seed: Math.floor(Math.random() * 2 ** 31), rolls: {}, tables: {}, mine: false, giveTo: "selected", msg: "", made: false });
const opt = (v, cur, label) => `<option value="${esc(v)}"${v === cur ? " selected" : ""}>${esc(label)}</option>`;
const n0 = (n) => new Intl.NumberFormat("en-US").format(n);

/** ctx: { loot (the result), ours, saved, characters: [{ id, name }], party: { level }, ix, now, gm, busy }. */
export function lootTab(s, ctx = {}) {
  const off = ctx.busy ? "disabled" : "", loot = ctx.loot, ixOn = ctx.ix?.enabled !== false, lv = clamp(s.level ?? ctx.party?.level ?? 3, 1, 20);
  const ours = (ctx.ours ?? []).map((t) => `<li><label class="ddt-vault-check"><input type="checkbox" data-loot-table="${esc(t.id)}" ${s.tables[t.id] !== false ? "checked" : ""}> ${esc(t.name)}</label></li>`).join("");
  const dupId = (ctx.ours ?? []).some((t) => t.id === s.dupPick) ? s.dupPick : ctx.ours?.[0]?.id;
  const dup = dupId ? `<div class="ddt-loot-dup"><label>${esc(L("Loot.DupPick"))}<select data-loot="dupPick">${(ctx.ours ?? []).map((t) => opt(t.id, dupId, t.name)).join("")}</select></label>
      <button type="button" class="ddt-ix-link" data-loot-act="duplicate" data-id="${esc(dupId)}" ${off}><i class="fa-solid fa-copy" inert></i> ${esc(L("Dup.Button"))}</button></div>` : "";
  const mine = (ctx.saved ?? []).map((t) => `<li><label class="ddt-vault-check"><input type="checkbox" data-loot-table="${esc(t.id)}" ${s.tables[t.id] === true ? "checked" : ""}> ${esc(t.name)}</label></li>`).join("");
  const rows = loot ? loot.lines.map((x) => `<li class="ddt-loot-row" data-kind="${x.kind}"><span class="ddt-loot-name">${esc(x.kind === "coins" ? x.text : `${x.qty > 1 ? `${x.qty} \u00d7 ` : ""}${x.name}`)}<small>${esc(x.kind === "coins" ? x.name : x.kind === "magic" ? `${x.signature ? L("Loot.Signature") : L("Loot.Magic")}${x.rarity ? ` \u00b7 ${x.rarity}` : ""}` : x.table)}</small></span>
      <span class="ddt-it-price">${esc(`${x.rough ? "~" : ""}${n0(x.value)} gp`)}</span>${x.uuid ? infoButtonHtml(x.uuid, x.name) : ""}
      <button type="button" data-loot-act="line" data-key="${esc(x.key)}" ${off} aria-label="${esc(L("Loot.RerollAria", { name: x.kind === "coins" ? x.name : x.name }))}"><i class="fa-solid fa-dice" inert></i></button></li>`).join("") : "";
  return `<section class="ddt-vault-loot">
    <p>${esc(L("Loot.Intro"))}</p>
    <div class="ddt-it-head"><label>${esc(L("Loot.ContainerLabel"))}<select data-loot="container">${Object.keys(CONTAINERS).map((k) => opt(k, s.container, L(`Loot.Container.${k}`))).join("")}</select></label>
      <label>${esc(L("Loot.RichnessLabel"))}<select data-loot="richness" >${Object.keys(RICHNESS).map((k) => opt(k, s.richness, L(`Loot.Richness.${k}`))).join("")}</select></label>
      <label>${esc(L("Decks.Level"))}<input type="number" min="1" max="20" data-loot="level" value="${lv}"></label>
      <button type="button" class="ddt-vault-primary" data-loot-act="all" ${off}><i class="fa-solid fa-dice" inert></i> ${esc(L(loot ? "Loot.Again" : "Loot.Make"))}</button></div>
    <fieldset class="ddt-loot-tables"><legend>${esc(L("Loot.Tables"))}</legend><ul>${ours}${mine}</ul>${dup}
      ${includeMineHtml({ checked: s.mine, enabled: ixOn, attr: 'data-loot="mine"', label: L("Items.Mine") })}${ctx.ix ? syncBarHtml(ctx.ix, ctx.now) : ""}
      <p class="hint">${esc(L("Loot.ReadOnly"))}. ${esc(L("Dup.Hint"))}</p></fieldset>
    ${loot ? `<article class="ddt-loot-card" aria-label="${esc(L("Loot.Result"))}"><h3><i class="fa-solid ${CONTAINERS[s.container].icon}" inert></i> ${esc(headOf(s, loot))}</h3>
      <ul class="ddt-loot-rows">${rows}</ul><p class="ddt-loot-total" role="status"><strong>${esc(L("Loot.Total", { value: n0(loot.total) }))}</strong></p>
      <div class="ddt-vault-actions"><button type="button" data-loot-act="copy" ${off}><i class="fa-solid fa-copy" inert></i> ${esc(L("Loot.Copy"))}</button>
        ${ctx.gm === false ? "" : `<label>${esc(L("Loot.GiveTo"))}<select data-loot="giveTo">${opt("selected", s.giveTo, L("Loot.Selected"))}${(ctx.characters ?? []).map((a) => opt(a.id, s.giveTo, a.name)).join("")}</select></label>
        <button type="button" data-loot-act="give" ${off}><i class="fa-solid fa-hand-holding-hand" inert></i> ${esc(L("Loot.Give"))}</button>
        <button type="button" class="ddt-vault-primary" data-loot-act="pile" ${off}><i class="fa-solid fa-box-open" inert></i> ${esc(L("Loot.Pile"))}</button>`}</div></article>` : ""}
    <p class="hint" role="status" aria-live="polite">${esc(s.msg)}</p></section>`;
}

export function lootInput(s, el) {
  const k = el.dataset.loot;
  if (el.dataset.lootTable) { s.tables[el.dataset.lootTable] = !!el.checked; s.rolls = {}; return true; }
  if (k === "container") { s.container = CONTAINERS[el.value] ? el.value : "chest"; s.rolls = {}; return true; }
  if (k === "richness") { s.richness = RICHNESS[el.value] ? el.value : "moderate"; s.rolls = {}; return true; }
  if (k === "level") { s.level = clamp(el.value, 1, 20); s.rolls = {}; return true; }
  if (k === "mine") { s.mine = !!el.checked; s.rolls = {}; return true; }
  if (k === "dupPick") { s.dupPick = String(el.value); return true; }
  if (k === "giveTo") { s.giveTo = String(el.value); return true; }
  return false;
}
export function rerollLootLine(s, key) { s.rolls[key] = (s.rolls[key] ?? 0) + 1; return true; }
export function rerollLootAll(s) { s.seed = (s.seed * 1664525 + 1013904223) >>> 0; s.rolls = {}; s.made = true; }

export const LOOT_STYLE = `
.ddt-vault-loot { display:flex; flex-direction:column; gap:10px; padding:14px; overflow:auto; min-height:0; }
.ddt-loot-tables { border:1px solid var(--line); border-radius:4px; }
.ddt-loot-dup label { display:flex; flex-direction:column; font-size:11px; color:var(--dim); gap:2px; }
.ddt-loot-dup { display:flex; align-items:center; gap:10px; flex-wrap:wrap; margin-top:6px; }
.ddt-loot-tables ul { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-loot-card { border:1px solid var(--line); border-radius:4px; padding:10px 14px 14px; background:#1a171d; display:flex; flex-direction:column; gap:8px; }
.ddt-loot-card h3 { margin:0; border:0; font-size:19px; color:#f0e2c2; }
.ddt-loot-rows { list-style:none; margin:0; padding:0; display:flex; flex-direction:column; gap:4px; }
.ddt-loot-row { display:flex; align-items:center; gap:8px; padding:3px 6px; border:1px solid var(--line); border-radius:3px; }
.ddt-loot-row[data-kind="magic"] { border-color:var(--brass); }
.ddt-loot-name { flex:1; min-width:0; display:flex; flex-direction:column; }
.ddt-loot-name small { color:var(--dim); font-size:11px; }
.ddt-vault-root .ddt-loot-row > button { height:26px; padding:0 8px; }
`;

/* ---------------------------------------------------------------- Foundry side */

const requireGM = (deps) => { if (!(deps?.user ?? game.user)?.isGM) throw new Error(L("Loot.GmOnly")); };

/** Coins and items of the loot, as actor updates: the item documents come from the compendium entries, with the quantity set. Text lines are skipped. */
export async function lootDocs(loot, deps = {}) {
  const docs = [];
  for (const x of loot.lines.filter((l) => l.uuid)) {
    const doc = await (deps.fromUuid ?? ((u) => fromUuid(u)))(x.uuid);
    if (!doc) continue;
    const data = doc.toObject();
    delete data._id;
    data.system = { ...data.system, quantity: x.qty };
    docs.push(data);
  }
  const coins = loot.lines.find((l) => l.kind === "coins");
  return { docs, gp: coins?.gp ?? 0, sp: coins?.sp ?? 0 };
}

/** Give the loot to an actor: its coins added, its items made on the sheet. GM only. Returns { items, gp, sp }. */
export async function giveTo(loot, actor, deps = {}) {
  requireGM(deps);
  if (!actor) throw new Error(L("Loot.NoActor"));
  const { docs, gp, sp } = await lootDocs(loot, deps);
  const cur = actor.system?.currency ?? {};
  if (gp || sp) await actor.update({ "system.currency.gp": (Number(cur.gp) || 0) + gp, "system.currency.sp": (Number(cur.sp) || 0) + sp });
  if (docs.length) await actor.createEmbeddedDocuments("Item", docs.map((d) => markDdb(actor, d)));
  return { items: docs.length, gp, sp };
}

/**
 * Drop the loot as a pile on the current scene. GM only. With the Item Piles module active the pile is made by its API (it looks after
 * who may take what); otherwise (or if that call fails) it is an actor every player can see (observer), and the pile token is linked to the one world actor, so the token and the Actors directory show the same pile; Take on the sheet asks the GM client to move items and coins,
 * set to CR 0 / 0 XP with a name and biography that say it is a loot pile, with a token near the centre of the view.
 */
export async function dropPile(loot, s, deps = {}) {
  requireGM(deps);
  const scene = deps.scene ?? canvas?.scene;
  if (!scene) throw new Error(L("Decks.NoScene"));
  const { docs, gp, sp } = await lootDocs(loot, deps);
  const name = L("Loot.PileName", { container: L(`Loot.Container.${s.container}`) });
  const center = deps.center ?? { x: canvas.stage.pivot.x, y: canvas.stage.pivot.y };
  const position = { x: Math.round(center.x), y: Math.round(center.y) };
  const art = pileArt(s.container);
  const piles = "itemPiles" in deps ? deps.itemPiles : globalThis.game?.modules?.get?.("item-piles")?.active ? globalThis.game.itempiles?.API : null;
  if (piles?.createItemPile) {
    try {
      const made = await piles.createItemPile({ position, sceneId: scene.id, items: docs, pileActorName: name, actorOverrides: { img: art.img, system: { currency: { gp, sp } }, flags: { [ID]: { lootPile: true } } }, tokenOverrides: { texture: { src: art.token } } });
      const actor = (await (deps.fromUuid ?? ((u) => fromUuid(u)))(made?.actorUuid)) ?? { name };
      return { actor, token: made?.tokenUuid ? { uuid: made.tokenUuid } : null, itemPiles: true };
    } catch (e) { console.warn(`${ID} | Item Piles could not make the pile; making a plain one`, e); }
  }
  const OBSERVER = globalThis.CONST?.DOCUMENT_OWNERSHIP_LEVELS?.OBSERVER ?? 2;
  const actor = await (deps.Actor ?? getDocumentClass("Actor")).create({
    name, type: "npc", img: art.img, ownership: { default: OBSERVER },
    system: { currency: { gp, sp }, details: { cr: 0, biography: { value: `<p>${esc(L("Loot.PileBio"))}</p>` } } },
    items: docs, flags: { [ID]: { lootPile: true }, core: { sheetClass: `${ID}.LootPileSheet` } }, prototypeToken: { name, actorLink: true, disposition: 0, width: 1, height: 1, texture: { src: art.token } },
  });
  const doc = (await actor.getTokenDocument(position)).toObject();
  const made = await scene.createEmbeddedDocuments("Token", [doc]);
  return { actor, token: made[0] };
}

/** A click in the tab. ctx: { loot (the current result), giveActor, user, copy }. Returns true when the window should draw again. */
export async function lootClick(s, b, ctx = {}) {
  const act = b.dataset.lootAct;
  if (act === "all") { rerollLootAll(s); s.msg = ""; return true; }
  if (act === "line") { rerollLootLine(s, b.dataset.key); return true; }
  if (act === "copy") {
    const ok = await (ctx.copy ?? ((t) => game.clipboard.copyPlainText(t).then(() => true, () => false)))(lootText(ctx.loot, s));
    s.msg = L(ok ? "Loot.Copied" : "Loot.CopyBlocked");
    return true;
  }
  if (act === "give") {
    requireGM(ctx);
    const r = await giveTo(ctx.loot, ctx.giveActor, ctx);
    s.msg = L("Loot.Given", { name: ctx.giveActor.name, items: r.items, gp: r.gp });
    return true;
  }
  if (act === "pile") {
    requireGM(ctx);
    const r = await dropPile(ctx.loot, s, ctx);
    s.msg = L("Loot.Dropped", { name: r.actor.name });
    return true;
  }
  return false;
}

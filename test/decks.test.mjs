import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

const read = (p) => JSON.parse(fs.readFileSync(new URL(`../${p}`, import.meta.url), "utf8"));
const lang = read("module/lang/en.json");
const { creatures } = read("module/data/catalog.json");
const get = (o, k) => k.split(".").reduce((v, p) => v?.[p], o);
const fmt = (k, d = {}) => Object.entries(d).reduce((t, [a, b]) => t.replaceAll(`{${a}}`, b), get(lang, k) ?? k);
globalThis.Hooks = { on() {}, once() {} };
globalThis.foundry = { utils: { getRoute: (p) => `/${p}`, setProperty() {}, getProperty() {} }, data: { operators: { ForcedDeletion: class {} } }, applications: { instances: new Map(), api: { ApplicationV2: class {} } } };
globalThis.game = { user: { isGM: true }, i18n: { localize: (k) => fmt(k), format: fmt }, settings: { get: () => "ddt-vault/tokens" }, modules: new Map(), packs: new Map() };
const D = await import("../module/scripts/decks.mjs");
const data = await import("../module/scripts/decks-data.mjs");
const forge = await import("../module/scripts/forge.mjs");

const byName = new Map(creatures.map((c) => [c.name, c]));
const all = new Set(creatures.map((c) => c.name));

test("budget: 2024 table, party size multiplies, difficulty maps to Low/Moderate/High, deadly is High x1.25", () => {
  assert.equal(D.budgetFor(1, 4, "easy"), 200);
  assert.equal(D.budgetFor(5, 4, "medium"), 3000);
  assert.equal(D.budgetFor(5, 4, "hard"), 4400);
  assert.equal(D.budgetFor(20, 1, "hard"), 22000);
  assert.equal(D.budgetFor(10, 4, "deadly"), Math.round(3100 * 4 * 1.25));
  assert.equal(Object.keys(data.BUDGET).length, 20);
  assert.match(data.BUDGET_SOURCE, /2024 rules, SRD 5\.2/);
});

test("budget: inputs are clamped, not trusted", () => {
  assert.equal(D.budgetFor(0, 0, "nope"), D.budgetFor(1, 1, "medium"));
  assert.equal(D.budgetFor(99, 99, "easy"), D.budgetFor(20, 8, "easy"));
  assert.equal(D.budgetFor("7", "3", "hard"), D.budgetFor(7, 3, "hard"));
});

test("budget table rises with level in every column; xp by CR rises with CR", () => {
  for (let l = 2; l <= 20; l++) for (let c = 0; c < 3; c++) assert.ok(data.BUDGET[l][c] > data.BUDGET[l - 1][c], `level ${l} col ${c}`);
  const crs = Object.keys(data.XP_BY_CR).map(Number).sort((a, b) => a - b);
  for (let i = 1; i < crs.length; i++) assert.ok(data.XP_BY_CR[crs[i]] > data.XP_BY_CR[crs[i - 1]]);
  assert.equal(D.xpOf(0.25), 50);
  assert.equal(D.xpOf(5), 1800);
});

test("settings: ten, plain names, never the old D&D word, each with tips and themes", () => {
  assert.equal(D.SETTING_IDS.length, 10);
  for (const id of D.SETTING_IDS) assert.ok(get(lang, `DDTVAULT.Decks.Setting.${id}`), id);
  assert.doesNotMatch(JSON.stringify(lang.DDTVAULT.Decks) + JSON.stringify(data.SETTINGS, (k, v) => (k === "match" ? undefined : v)), /underdark/i, "the match rules carry the system's own habitat id, nothing player-facing does");
  for (const [id, s] of Object.entries(data.SETTINGS)) {
    assert.ok(s.tips.length >= 3, id);
    assert.ok(s.themes.length >= 4, id);
    for (const t of s.themes) { assert.ok(t.hook.length > 20 && t.w > 0, `${id}/${t.id}`); assert.ok(t.pool.length >= 4, `${id}/${t.id}`); }
  }
});

test("pools: every creature is one of our catalog tokens with the same CR, no repeats, no spoiler names", () => {
  for (const [id, s] of Object.entries(data.SETTINGS)) for (const t of s.themes) {
    const seen = new Set();
    for (const [name, cr, w] of t.pool) {
      assert.ok(all.has(name), `${id}/${t.id}: ${name} is not in the catalog`);
      assert.equal(byName.get(name).cr, cr, `${id}/${t.id}: ${name} CR`);
      assert.ok(!byName.get(name).premium && byName.get(name).type, name);
      assert.ok(w > 0 && data.XP_BY_CR[cr] != null);
      assert.ok(!seen.has(name), `${id}/${t.id}: ${name} twice`); seen.add(name);
    }
  }
  assert.doesNotMatch(JSON.stringify(data.SETTINGS), /Ankalagon|Cryovain|changeling/i);
});

test("pool filtering: only creatures the world's compendium holds survive, empty themes go", () => {
  const have = new Set(["wolf", "worg", "dire wolf"]);
  const themes = D.themesFor("forest", have);
  assert.deepEqual(themes.map((t) => t.id), ["wolves", "goblins"]);
  assert.deepEqual(themes[0].pool.map((p) => p[0]), ["Wolf", "Worg", "Dire Wolf"]);
  assert.deepEqual(themes[1].pool.map((p) => p[0]), ["Worg"], "a theme keeps only the creatures that exist");
  assert.deepEqual(D.themesFor("forest", new Set()), []);
  assert.deepEqual(D.themesFor("nowhere", have), []);
  assert.equal(D.themesFor("forest", null).length, data.SETTINGS.forest.themes.length, "no filter given: everything");
});

test("draw: same seed, same card; a new seed can change it", () => {
  const a = D.drawEncounter({ setting: "forest", level: 3, size: 4, difficulty: "medium", seed: 42 });
  const b = D.drawEncounter({ setting: "forest", level: 3, size: 4, difficulty: "medium", seed: 42 });
  assert.deepEqual(a, b);
  const seeds = new Set(Array.from({ length: 30 }, (_, i) => JSON.stringify(D.drawEncounter({ setting: "forest", level: 3, size: 4, difficulty: "medium", seed: i }).members)));
  assert.ok(seeds.size > 5, "seeds give variety");
});

test("draw: never exceeds the budget, never more than the group cap, totals add up", () => {
  for (const setting of D.SETTING_IDS) for (const level of [1, 3, 5, 8, 11, 15, 20]) for (const size of [1, 4, 8]) for (const difficulty of Object.keys(data.DIFFICULTIES)) for (const seed of [1, 7]) {
    const card = D.drawEncounter({ setting, level, size, difficulty, seed });
    if (!card) continue;
    assert.ok(card.xp <= card.budget, `${setting} L${level} x${size} ${difficulty}: ${card.xp} > ${card.budget}`);
    assert.equal(card.xp, card.members.reduce((s, m) => s + m.xp * m.count, 0));
    assert.ok(card.members.reduce((s, m) => s + m.count, 0) <= D.MAX_GROUP);
    assert.ok(card.members.every((m) => m.count >= 1 && m.count <= D.MAX_SAME));
    assert.equal(card.fill, card.xp / card.budget);
    assert.ok(card.hook && card.tip && card.setting === setting);
  }
});

test("draw: every setting gives a well-filled card for an ordinary table (party of 4, levels 1 to 20, medium)", () => {
  for (const setting of D.SETTING_IDS) for (let level = 1; level <= 20; level++) {
    const card = D.drawEncounter({ setting, level, size: 4, difficulty: "medium", seed: level * 31 });
    assert.ok(card, `${setting} L${level}`);
    assert.ok(card.fill >= 0.5, `${setting} L${level} fill ${card.fill.toFixed(2)}`);
  }
});

test("draw: honours the compendium filter and says so when nothing fits", () => {
  const have = new Set(["skeleton", "zombie"]);
  const card = D.drawEncounter({ setting: "crypt", level: 2, size: 4, difficulty: "medium", seed: 5, have });
  assert.ok(card.members.every((m) => ["Skeleton", "Zombie"].includes(m.name)));
  assert.equal(D.drawEncounter({ setting: "forest", level: 2, size: 4, difficulty: "medium", seed: 5, have }), null);
  assert.equal(D.drawEncounter({ setting: "crypt", level: 1, size: 1, difficulty: "easy", seed: 5, have: new Set(["lich"]) }), null, "a creature far beyond the budget is never drawn");
});

test("draw: the lead is a real threat, not only filler", () => {
  for (let seed = 0; seed < 20; seed++) {
    const card = D.drawEncounter({ setting: "road", level: 10, size: 4, difficulty: "hard", seed });
    assert.ok(Math.max(...card.members.map((m) => m.xp)) >= card.budget * 0.1, `seed ${seed}`);
  }
});

test("cluster layout: every token gets its own cells, big ones first, centred on the click", () => {
  const spots = D.clusterLayout([{ w: 1, h: 1 }, { w: 2, h: 2 }, { w: 1, h: 1 }, { w: 1, h: 1 }, { w: 3, h: 3 }], 7);
  assert.equal(spots.length, 5);
  const cells = new Set();
  const sizes = [{ w: 1, h: 1 }, { w: 2, h: 2 }, { w: 1, h: 1 }, { w: 1, h: 1 }, { w: 3, h: 3 }];
  spots.forEach((s, i) => {
    for (let x = 0; x < sizes[i].w; x++) for (let y = 0; y < sizes[i].h; y++) {
      const k = `${s.col + x},${s.row + y}`;
      assert.ok(!cells.has(k), `cell ${k} used twice`); cells.add(k);
    }
  });
  const biggest = spots[4];
  assert.ok(Math.abs(biggest.col + 1.5) <= 2 && Math.abs(biggest.row + 1.5) <= 2, "the largest sits at the middle");
  assert.deepEqual(D.clusterLayout(sizes, 7), spots, "seeded: same spots");
  assert.deepEqual(D.clusterLayout([], 1), []);
});

test("cluster layout: twelve tokens stay close to the click", () => {
  const spots = D.clusterLayout(Array.from({ length: 12 }, () => ({ w: 1, h: 1 })), 3);
  assert.ok(spots.every((s) => Math.abs(s.col) <= 4 && Math.abs(s.row) <= 4));
});

test("token placement turns cells into pixel points on the grid", () => {
  const pts = D.placePoints([{ col: 0, row: 0 }, { col: -2, row: 1 }], { x: 1000, y: 500 }, 100);
  assert.deepEqual(pts, [{ x: 1000, y: 500 }, { x: 800, y: 600 }]);
});

test("npc deck: N cards, deterministic, each with role, name, quirk and motive from our tables", () => {
  const a = D.drawNpcs({ count: 4, seed: 9 }), b = D.drawNpcs({ count: 4, seed: 9 });
  assert.deepEqual(a, b);
  assert.equal(a.length, 4);
  for (const c of a) {
    assert.ok(data.NPC_ROLES.includes(c.role) && data.NPC_QUIRKS.includes(c.quirk) && data.NPC_MOTIVES.includes(c.motive));
    assert.match(c.name, /^\S+ \S+/);
  }
  assert.equal(new Set(a.map((c) => c.name)).size, 4, "no two cards share a name");
  assert.equal(D.drawNpcs({ count: 0, seed: 1 }).length, 1);
  assert.equal(D.drawNpcs({ count: 99, seed: 1 }).length, D.MAX_NPCS);
});

test("npc tables: every role is one the Forge knows, quirks and motives are many and distinct", () => {
  for (const r of data.NPC_ROLES) assert.ok(forge.ROLES[r], `Forge does not know ${r}`);
  for (const s of data.NPC_SPECIES) assert.ok(forge.SPECIES[s], `Forge does not know ${s}`);
  assert.ok(data.NPC_QUIRKS.length >= 30 && new Set(data.NPC_QUIRKS).size === data.NPC_QUIRKS.length);
  assert.ok(data.NPC_MOTIVES.length >= 30 && new Set(data.NPC_MOTIVES).size === data.NPC_MOTIVES.length);
});

test("npc card to Forge request: species, role and level, and the card's own identity", () => {
  const [card] = D.drawNpcs({ count: 1, seed: 3 });
  const f = D.npcForgeState(card, 4, 11);
  assert.equal(f.text, `${card.species} ${card.role}, level 4`);
  assert.equal(f.seed, 11);
  assert.deepEqual(f.identity, { name: card.name, quirk: card.quirk, motive: card.motive });
  const parsed = forge.parseRequest(f.text);
  assert.equal(parsed.role, card.role);
  assert.equal(parsed.level, 4);
});

test("forge honours a given identity (name, quirk, motive in the biography)", () => {
  const plan = { identity: { name: "Edda Ashby", quirk: "Hums.", motive: "Wants out." } };
  const html = forge.biography({ extra: [], text: "human guard", cr: null }, plan, ["note"]);
  assert.match(html, /Hums\./);
  assert.match(html, /Wants out\./);
});

test("the deck tab: GM only controls, labels on every input, a status line, no script", () => {
  const html = D.decksTab(D.newDecks(), { have: null, busy: false });
  for (const k of ["setting", "level", "size", "difficulty"]) assert.match(html, new RegExp(`data-deck="${k}"`));
  assert.match(html, /role="tablist"|role="group"/);
  for (const act of ["draw", "redraw"]) assert.match(html, new RegExp(`data-deck-act="${act}"`));
  assert.doesNotMatch(html, /<script|onclick=/i);
  const fields = [...html.matchAll(/<(input|select)\b/g)].length;
  assert.ok(fields >= 4);
  assert.ok([...html.matchAll(/<label\b/g)].length >= fields, "every field sits in a label");
});

test("the deck tab shows a drawn card with the budget source, a hook, a tip and the action buttons", () => {
  const s = D.newDecks(); s.seed = 4;
  s.card = D.drawEncounter({ setting: s.setting, level: s.level, size: s.size, difficulty: s.difficulty, seed: s.seed });
  const html = D.decksTab(s, { have: null, busy: false });
  assert.match(html, /2024 rules, SRD 5\.2/);
  assert.match(html, new RegExp(s.card.hook.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
  for (const act of ["drop", "combat"]) assert.match(html, new RegExp(`data-deck-act="${act}"`));
  assert.match(html, /aria-live="polite"/);
});

test("the deck tab escapes names and never trusts state", () => {
  const s = D.newDecks(); s.msg = '<img src=x onerror=alert(1)>';
  const html = D.decksTab(s, { have: null, busy: false });
  assert.doesNotMatch(html, /<img src=x/);
});

test("every deck string used by the tab exists in en.json", () => {
  const keys = [...fs.readFileSync(new URL("../module/scripts/decks.mjs", import.meta.url), "utf8").matchAll(/\bL\("(Decks\.[A-Za-z.]+)"/g)].map((m) => m[1]);
  assert.ok(keys.length > 20);
  for (const k of keys) assert.ok(get(lang, `DDTVAULT.${k}`), k);
});

test("drop and combat are refused for anyone but the GM", async () => {
  game.user.isGM = false;
  try {
    await assert.rejects(() => D.dropEncounter({ card: { members: [{ name: "Wolf", count: 1 }] } }, [], []), /GM/);
    await assert.rejects(() => D.addToCombat({ dropped: [] }), /GM/);
    await assert.rejects(() => D.makeNpc({ npcs: [] }, 0, []), /GM/);
  } finally { game.user.isGM = true; }
});

const actors24 = new Set(read("test/fixtures/actors24-names.json").names);

test("pools and hooks use only SRD 5.2 creatures (actors24 snapshot) that also have a catalog token", () => {
  assert.ok(actors24.size > 300 && actors24.has("Wolf"));
  const bad = [];
  for (const [id, s] of Object.entries(data.SETTINGS)) for (const t of s.themes) for (const [name] of t.pool) {
    if (!actors24.has(name)) bad.push(`${id}/${t.id}: ${name} is not in SRD 5.2 actors24`);
    if (!all.has(name)) bad.push(`${id}/${t.id}: ${name} has no catalog token`);
  }
  assert.deepEqual(bad, []);
  const text = JSON.stringify(data.SETTINGS) + JSON.stringify(lang.DDTVAULT.Decks);
  assert.doesNotMatch(text, /mind flayer|illithid|beholder|elder brain|kuo-toa|githyanki|umber hulk|displacer|owlbear cub|drow\b/i, "no other publisher's creatures named in hooks");
});

test("every theme fills a medium budget for a party of 4 at the levels it is meant for", () => {
  for (const [id, s] of Object.entries(data.SETTINGS)) for (const t of s.themes) {
    const top = Math.max(...t.pool.map((p) => D.xpOf(p[1])));
    const low = Math.min(...t.pool.map((p) => D.xpOf(p[1])));
    const levels = [];
    for (let l = 1; l <= 20; l++) { const b = D.budgetFor(l, 4, "medium"); if (low <= b * 0.5 && top >= b * 0.1 && b <= top * D.MAX_GROUP * 0.6) levels.push(l); }
    assert.ok(levels.length >= 3, `${id}/${t.id}: meant for only ${levels.length} levels`);
    for (const l of levels) for (const seed of [1, 2, 3, 4, 5]) {
      const b = D.budgetFor(l, 4, "medium");
      const r = D.fillTheme(t, b, forge.rng(seed * 101 + l));
      assert.ok(r && r.xp / b >= 0.5, `${id}/${t.id} L${l} seed ${seed}: filled ${r ? (r.xp / b).toFixed(2) : "nothing"}`);
    }
  }
});

function fakeCanvas() {
  const handlers = new Map(), keys = [];
  const stage = { on: (n, f) => handlers.set(n, f), off: (n) => handlers.delete(n) };
  globalThis.canvas = { stage, scene: { id: "s1", createEmbeddedDocuments: async () => { throw new Error("must not place"); } }, grid: { size: 100 } };
  globalThis.window = { addEventListener: (n, f) => keys.push(f), removeEventListener: (n, f) => keys.splice(keys.indexOf(f), 1) };
  const hooks = new Map();
  globalThis.Hooks = { on: (n, f) => (hooks.set(n, f), n), once() {}, off: (n) => hooks.delete(n) };
  return { handlers, keys, hooks };
}
const click = (button, x = 5, y = 6) => ({ button, getLocalPosition: () => ({ x, y }) });

test("picking a point: only the primary button counts, listeners are removed, scene teardown cancels", async () => {
  const f = fakeCanvas();
  const p = D.pickPoint();
  f.handlers.get("pointerdown")(click(2));
  f.handlers.get("pointerdown")(click(1));
  assert.ok(f.handlers.has("pointerdown"), "right and middle clicks leave the pick open");
  f.handlers.get("pointerdown")(click(0, 40, 50));
  assert.deepEqual(await p, { x: 40, y: 50 });
  assert.equal(f.handlers.size, 0); assert.equal(f.keys.length, 0); assert.equal(f.hooks.size, 0);
  const q = D.pickPoint();
  f.hooks.get("canvasTearDown")();
  assert.equal(await q, null, "leaving the scene cancels, so the window is not left busy");
  assert.equal(f.handlers.size, 0); assert.equal(f.keys.length, 0); assert.equal(f.hooks.size, 0);
});

test("drop: a scene change while picking cancels, nothing is placed", async () => {
  fakeCanvas();
  const s = { card: { members: [{ name: "Wolf", count: 1 }] }, seed: 1 };
  const n = await D.dropEncounter(s, [], { pick: async () => { globalThis.canvas = { ...globalThis.canvas, scene: { id: "s2" } }; return { x: 1, y: 1 }; } });
  assert.equal(n, 0);
  assert.equal(s.dropped, undefined);
});

test("NPC card: the Make button names the NPC for screen readers", () => {
  const s = D.newDecks(); s.kind = "npc"; s.npcs = [{ name: "Brannoch Vale", species: "Dwarf", role: "Smith", quirk: "q", motive: "m" }];
  assert.match(D.decksTab(s, {}), /data-deck-act="npc-make"[^>]*aria-label="Make actor: Brannoch Vale"/);
});

test("per-row art controls name the creature for screen readers", () => {
  const s = D.newDecks();
  const m1 = { name: "Wolf", count: 1, slug: "wolf" }, m2 = { name: "Zorg", count: 1 };
  s.card = { members: [m1, m2], source: "srd", budget: 100, spent: 50, hook: "h", difficulty: "medium" };
  s.art = { Wolf: { slug: "wolf", use: false } };
  const html = D.decksTab(s, { list: creatures });
  assert.match(html, /data-deck-art="Wolf"[^>]*aria-label="[^"]*Wolf/);
  assert.match(html, /data-deck-act="pick-open"[^>]*aria-label="[^"]*Zorg/);
});

test("a custom table's name is saved when the field is committed (change), never on each keystroke (input)", () => {
  const writes = [];
  const realSet = game.settings.set;
  game.settings.set = async (...a) => { writes.push(a); };
  try {
    const s = D.newDecks();
    s.setting = "custom:a"; s.customs = { "custom:a": { name: "Old", themes: [] } };
    const el = (v) => ({ dataset: { deck: "tableName" }, value: v });
    for (const v of ["N", "Ne", "New", "New n"]) assert.equal(D.decksInput(s, el(v), "input"), false);
    assert.equal(writes.length, 0, "typing writes nothing");
    assert.equal(D.decksInput(s, el("New name"), "change"), true);
    assert.equal(writes.length, 1);
    assert.equal(s.customs["custom:a"].name, "New name");
  } finally { game.settings.set = realSet; }
});

test("the too-many-tables message uses the real limit", async () => {
  const s = D.newDecks();
  s.setting = "forest"; s.customs = Object.fromEntries(Array.from({ length: 20 }, (_, i) => [`custom:${i}`, { name: `t${i}`, base: "forest", tips: [], themes: [] }]));
  await D.decksClick(s, { dataset: { deckAct: "table-duplicate" } }, { list: [] });
  assert.match(s.msg, /at most 20 tables/);
});

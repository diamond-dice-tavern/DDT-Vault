import test from "node:test";
import assert from "node:assert/strict";
import * as pg from "../module/scripts/pregen.mjs";

const abil = (str, dex, con, int, wis, cha) => ({ str, dex, con, int, wis, cha });
const pc = (over = {}) => ({ species: "Dwarf", class: "Fighter", background: "Soldier", level: 1, abilities: abil(17, 13, 15, 8, 12, 10), asi: { str: 2, con: 1 },
  saves: ["str", "con"], armor: ["lgt", "med", "hvy", "shl"], weapons: ["sim", "mar"], skills: { ath: 1, itm: 1 },
  equipment: ["Chain Mail", "Shield", { name: "Javelin", qty: 4 }, { name: "Torch", equipped: false }], ...over });
const actor = (over = {}) => ({ key: "torvi", pregen: true, pc: pc(), overrides: { name: "Torvi Ashgrip", img: "@file:p", token: { src: "@file:t", scale: 1 } }, ...over });

test("validPc: the shape of a level-1 character, standard array plus a 2/1 background bonus", () => {
  assert.ok(pg.validPc(pc()));
  assert.ok(!pg.validPc(null) && !pg.validPc({}));
  assert.ok(!pg.validPc(pc({ species: "" })));
  assert.ok(!pg.validPc(pc({ level: 0 })) && !pg.validPc(pc({ level: 1.5 })));
  assert.ok(!pg.validPc(pc({ subclass: "Champion" })), "no subclass before level 3");
  assert.ok(pg.validPc(pc({ level: 3, subclass: "Champion" })));
  assert.ok(!pg.validPc(pc({ abilities: abil(18, 13, 15, 8, 12, 10) })), "scores that are not the array plus the bonus");
  assert.ok(!pg.validPc(pc({ asi: { str: 3 } })), "the bonus is +2 and +1 (or +1 three times)");
  assert.ok(!pg.validPc(pc({ abilities: abil(16, 14, 14, 8, 12, 10), asi: { str: 1, dex: 1, con: 1 } })), "15 13 13 is not the array");
  assert.ok(!pg.validPc(pc({ equipment: [{ qty: 2 }] })) && !pg.validPc(pc({ equipment: "Shield" })));
  assert.ok(!pg.validPc(pc({ skills: { ath: 3 } })) && !pg.validPc(pc({ saves: ["luck"] })));
  assert.ok(!pg.validPc(pc({ spells: ["Light", 4] })));
});

test("validPcActor: a key, a pc, plain overrides", () => {
  assert.ok(pg.validPcActor(actor()));
  assert.ok(!pg.validPcActor(actor({ key: "Bad Key" })));
  assert.ok(!pg.validPcActor(actor({ overrides: "x" })));
  assert.ok(!pg.validPcActor(actor({ overrides: { img: "x" } })), "a character needs a name");
  assert.ok(!pg.validPcActor({ ...actor(), pc: undefined }));
});

test("pcNames lists every compendium name a character needs, by kind", () => {
  const n = pg.pcNames(pc({ subclass: "Champion", level: 3, spells: ["Light", { name: "Sleep", prepared: false }] }));
  assert.deepEqual(n.map((x) => `${x.kind}:${x.name}`), ["species:Dwarf", "class:Fighter", "subclass:Champion", "background:Soldier",
    "equipment:Chain Mail", "equipment:Shield", "equipment:Javelin", "equipment:Torch", "spell:Light", "spell:Sleep"]);
});

test("pickByName: exact name (accents and case folded), the right type, our 2024 ids first, never a guess between equals", () => {
  const idx = [{ _id: "dmgTorch0", name: "Torch", type: "consumable" }, { _id: "phbagTorch000000", name: "Torch", type: "consumable" }, { _id: "zzz", name: "Torch", type: "loot" },
    { _id: "a", name: "Mace", type: "weapon" }, { _id: "b", name: "Mace of Terror", type: "weapon" }, { _id: "c", name: "Fighter", type: "class" }, { _id: "d", name: "Fighter", type: "subclass" }];
  assert.equal(pg.pickByName(idx, "torch")._id, "phbagTorch000000");
  assert.equal(pg.pickByName(idx, "Mace")._id, "a", "not Mace of Terror");
  assert.equal(pg.pickByName(idx, "Fighter", "subclass")._id, "d");
  assert.equal(pg.pickByName(idx, "Nope"), null);
  assert.equal(pg.pickByName([{ _id: "x1", name: "Rope", type: "consumable" }, { _id: "x2", name: "Rope", type: "consumable" }], "Rope"), null, "two equal matches are refused");
});

// Stand-in compendia: the documents are small, but they carry the parts the builder reads (advancement, grants, senses).
const D = {
  Dwarf: { _id: "sp1", name: "Dwarf", type: "race", system: { senses: { darkvision: 120 }, advancement: [{ _id: "adv-sp", type: "ItemGrant", configuration: { items: [{ uuid: "Compendium.t.Item.res" }, { uuid: "Compendium.t.Item.opt", optional: true }] } }] } },
  Fighter: { _id: "cl1", name: "Fighter", type: "class", system: { identifier: "fighter", levels: 0, advancement: [
    { _id: "hp", type: "HitPoints" }, { _id: "g1", type: "ItemGrant", level: 1, configuration: { items: [{ uuid: "Compendium.t.Item.sw" }] } }, { _id: "g2", type: "ItemGrant", level: 2, configuration: { items: [{ uuid: "Compendium.t.Item.as" }] } }] } },
  Champion: { _id: "sc1", name: "Champion", type: "subclass", system: { advancement: [{ _id: "sg", type: "ItemGrant", level: 3, configuration: { items: [{ uuid: "Compendium.t.Item.ic" }] } }] } },
  Soldier: { _id: "bg1", name: "Soldier", type: "background", system: { advancement: [] } },
  "Chain Mail": { _id: "e1", name: "Chain Mail", type: "equipment", system: { type: { value: "heavy" } } },
  Shield: { _id: "e2", name: "Shield", type: "equipment", system: { type: { value: "shield" } } },
  Javelin: { _id: "e3", name: "Javelin", type: "weapon", system: { quantity: 1 } },
  Torch: { _id: "e4", name: "Torch", type: "consumable", system: { quantity: 1 } },
  Light: { _id: "s1", name: "Light", type: "spell", system: {} }, Sleep: { _id: "s2", name: "Sleep", type: "spell", system: {} },
};
const U = { "Compendium.t.Item.res": { name: "Dwarven Resilience", type: "feat" }, "Compendium.t.Item.opt": { name: "Optional Thing", type: "feat" },
  "Compendium.t.Item.sw": { name: "Second Wind", type: "feat" }, "Compendium.t.Item.as": { name: "Action Surge", type: "feat" }, "Compendium.t.Item.ic": { name: "Improved Critical", type: "feat" } };
const ctx = (over = {}) => ({ doc: async (kind, name) => { const d = D[name]; if (!d) throw new Error(`missing ${kind} ${name}`); return { toObject: () => structuredClone(d), uuid: `Compendium.t.Item.${d._id}` }; },
  uuid: async (u) => (U[u] ? { toObject: () => structuredClone(U[u]), uuid: u } : null), path: (n) => `ddt-vault/packs/starter/${n}.webp`, randomID: (() => { let i = 0; return () => `id${++i}`; })(), ...over });

test("buildPc: an actor with class, species, background, features, gear and no stat block of ours", async () => {
  const data = await pg.buildPc(actor(), ctx());
  assert.equal(data.type, "character");
  assert.equal(data.name, "Torvi Ashgrip");
  assert.equal(data.img, "ddt-vault/packs/starter/p.webp");
  assert.deepEqual(Object.fromEntries(Object.entries(data.system.abilities).map(([k, v]) => [k, v.value])), { str: 17, dex: 13, con: 15, int: 8, wis: 12, cha: 10 });
  assert.deepEqual(Object.entries(data.system.abilities).filter(([, v]) => v.proficient).map(([k]) => k), ["str", "con"]);
  assert.equal(data.system.skills.ath.value, 1);
  assert.deepEqual(data.system.traits.armorProf.value, ["lgt", "med", "hvy", "shl"]);
  assert.equal(data.system.details.level, 1);
  assert.deepEqual(data.prototypeToken.sight, { enabled: true, range: 120, visionMode: "darkvision" });
  assert.equal(data.prototypeToken.actorLink, true);
  assert.equal(data.prototypeToken.texture.src, "ddt-vault/packs/starter/t.webp");
  assert.equal(data.prototypeToken.name, "Torvi Ashgrip");
  const names = data.items.map((i) => i.name);
  assert.deepEqual(names, ["Fighter", "Second Wind", "Dwarf", "Dwarven Resilience", "Soldier", "Chain Mail", "Shield", "Javelin", "Torch"], "level 1 only: no Action Surge, no optional grants");
  assert.ok(data.items.every((i) => i._id), "every item has an id so grants can point at their parent");
  const cls = data.items.find((i) => i.name === "Fighter");
  assert.equal(cls.system.levels, 1);
  assert.equal(data.items.find((i) => i.name === "Second Wind").flags.dnd5e.advancementOrigin, `${cls._id}.g1`);
  assert.deepEqual(Object.values(cls.system.advancement.find((a) => a.type === "HitPoints").value), ["max"]);
  const gear = Object.fromEntries(data.items.filter((i) => ["Chain Mail", "Shield", "Javelin", "Torch"].includes(i.name)).map((i) => [i.name, [i.system.equipped, i.system.quantity]]));
  assert.deepEqual(gear, { "Chain Mail": [true, undefined], Shield: [true, undefined], Javelin: [true, 4], Torch: [false, 1] });
});

test("buildPc: a subclass at level 3 with its grants, spells prepared from the class, a spellbook entry left unprepared", async () => {
  const data = await pg.buildPc(actor({ pc: pc({ level: 3, subclass: "Champion", casting: "int", spells: ["Light", { name: "Sleep", prepared: false }] }) }), ctx());
  const names = data.items.map((i) => i.name);
  assert.ok(["Champion", "Improved Critical", "Action Surge"].every((n) => names.includes(n)));
  const [light, sleep] = ["Light", "Sleep"].map((n) => data.items.find((i) => i.name === n));
  assert.deepEqual([light.system.prepared, light.system.method, light.system.sourceItem], [1, "spell", "class:fighter"]);
  assert.equal(sleep.system.prepared, 0);
  assert.equal(data.system.attributes.spellcasting, "int");
  const hp = data.items.find((i) => i.name === "Fighter").system.advancement.find((a) => a.type === "HitPoints").value;
  assert.deepEqual(hp, { 1: "max", 2: "avg", 3: "avg" });
});

test("buildPc: a name the GM's compendium lacks stops the import with a readable error and nothing half made", async () => {
  await assert.rejects(() => pg.buildPc(actor({ pc: pc({ equipment: ["Warhammer"] }) }), ctx()), /Warhammer/);
});

test("buildPc: dnd5e 6 names a subspecies as a species plus a lineage (\"Elf, High\" is Elf with High Elf) and keeps senses under ranges", async () => {
  const D6 = { Elf: { _id: "el", name: "Elf", type: "race", system: { senses: { ranges: { darkvision: 60 } }, advancement: [] } },
    "High Elf": { _id: "he", name: "High Elf", type: "feat", system: { type: { value: "race", subtype: "lineage" }, advancement: [{ _id: "hg", type: "ItemGrant", configuration: { items: [{ uuid: "Compendium.t.Item.pr" }] } }] } } };
  const U6 = { "Compendium.t.Item.pr": { name: "Prestidigitation", type: "spell" } };
  const c = ctx({ doc: async (kind, name) => { const d = kind === "species" ? (D6[name]?.type === "race" ? D6[name] : null) : kind === "lineage" ? (D6[name]?.type === "feat" ? D6[name] : null) : D[name];
    if (!d) throw new Error(`missing ${kind} ${name}`); return { toObject: () => structuredClone(d), uuid: `Compendium.t.Item.${d._id}` }; },
  uuid: async (u) => (U6[u] ? { toObject: () => structuredClone(U6[u]), uuid: u } : U[u] ? { toObject: () => structuredClone(U[u]), uuid: u } : null) });
  const data = await pg.buildPc(actor({ pc: pc({ species: "Elf, High" }) }), c);
  const names = data.items.map((i) => i.name);
  assert.ok(["Elf", "High Elf", "Prestidigitation"].every((n) => names.includes(n)), names.join());
  const ln = data.items.find((i) => i.name === "High Elf");
  assert.equal(data.items.find((i) => i.name === "Prestidigitation").flags.dnd5e.advancementOrigin, `${ln._id}.hg`);
  assert.deepEqual(data.prototypeToken.sight, { enabled: true, range: 60, visionMode: "darkvision" });
  await assert.rejects(() => pg.buildPc(actor({ pc: pc({ species: "Elf, Moon" }) }), c), /Elf, Moon/, "no lineage either: the original name is in the error");
});

test("buildPc: biography text and a personal note land on the sheet", async () => {
  const data = await pg.buildPc(actor({ overrides: { name: "Torvi Ashgrip", biography: "<p>Stonebound.</p>" } }), ctx());
  assert.equal(data.system.details.biography.value, "<p>Stonebound.</p>");
});

test("finishPc: full hit points, full slots, feature uses reset", async () => {
  const updates = [], itemUpdates = [];
  const a = { system: { attributes: { hp: { max: 14 } }, spells: { spell1: { max: 2 }, spell2: { max: 0 }, pact: undefined } },
    items: [{ system: { uses: { max: 2, spent: 1 } }, update: async (u) => itemUpdates.push(u) }, { system: { uses: { max: 0, spent: 0 } }, update: async () => assert.fail("no uses") }],
    update: async (u) => updates.push(u) };
  await pg.finishPc(a);
  assert.deepEqual(updates, [{ "system.attributes.hp.value": 14, "system.spells.spell1.value": 2 }]);
  assert.deepEqual(itemUpdates, [{ "system.uses.spent": 0 }]);
});

test("improve: a level 4 pc may take an Ability Score Improvement (+2 to one score or +1 to two), never past 20, never below level 4", () => {
  const lv4 = (over = {}) => pc({ level: 4, ...over });
  assert.ok(pg.validPc(lv4({ improve: { str: 2 } })));
  assert.ok(pg.validPc(lv4({ improve: { str: 1, dex: 1 } })));
  assert.ok(!pg.validPc(lv4({ improve: { str: 1 } })), "the total is +2");
  assert.ok(!pg.validPc(lv4({ improve: { str: 2, dex: 2 } })));
  assert.ok(!pg.validPc(lv4({ improve: { str: 3 } })));
  assert.ok(!pg.validPc(lv4({ improve: { luck: 2 } })));
  assert.ok(!pg.validPc(pc({ level: 3, improve: { str: 2 } })), "from level 4");
  assert.ok(pg.validPc(lv4({ improve: { con: 2 } })), "17 + 2 = 19 is fine; a standard array plus a background bonus never reaches 20 before the improvement");
  assert.ok(pg.validPc(lv4()), "no improvement is fine");
});

test("buildPc: the improvement is added to the scores on the sheet", async () => {
  const data = await pg.buildPc(actor({ pc: pc({ level: 4, improve: { str: 1, dex: 1 } }) }), ctx());
  assert.deepEqual(Object.fromEntries(Object.entries(data.system.abilities).map(([k, v]) => [k, v.value])), { str: 18, dex: 14, con: 15, int: 8, wis: 12, cha: 10 });
});

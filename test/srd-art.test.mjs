import { test } from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import { buildMapping, artEntry, manifestFlag, SRD_PACKS } from "../module/scripts/srd-art.mjs";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../module/data/${f}`, import.meta.url), "utf8"));
const goblin = { slug: "goblin", name: "Goblin", also: [], scale: 1.3, lock: true, files: { webm: "art/goblin-aaaaaaaaaa.webm", png: "art/goblin-bbbbbbbbbb.png", thumb: "art/goblin-cccccccccc.webp" } };
const ship = { slug: "galley", name: "Galley", also: [], scale: 1, lock: false, width: 3, height: 8, files: { webm: "art/galley-aaaaaaaaaa.webm", png: "art/galley-bbbbbbbbbb.png" } };
const BASE = "https://x.test/";

test("artEntry: portrait and a token object with scale, lock and ring off", () => {
  assert.deepEqual(artEntry(goblin, BASE), { img: `${BASE}art/goblin-bbbbbbbbbb.png`, token: { texture: { src: `${BASE}art/goblin-aaaaaaaaaa.webm`, scaleX: 1.3, scaleY: 1.3 }, lockRotation: true, ring: { enabled: false } } });
  const t = artEntry(ship, BASE).token;
  assert.equal(t.width, 3); assert.equal(t.height, 8);
});

test("buildMapping: keys are pack, then actor id; names match like the Scan tab; unmatched and premium are left out", () => {
  const ids = { "dnd5e.monsters": [["Goblin", "id1"], ["Goblin (Warrior)", "id2"], ["Kraken", "id3"]], "dnd5e.actors24": [["Galley", "id4"], ["Pit Fiend", "id5"]] };
  const m = buildMapping([goblin, ship, { ...goblin, slug: "kraken", name: "Kraken", premium: true }], ids, BASE);
  assert.deepEqual(Object.keys(m), SRD_PACKS);
  assert.deepEqual(Object.keys(m["dnd5e.monsters"]), ["id1", "id2"]);
  assert.deepEqual(Object.keys(m["dnd5e.actors24"]), ["id4"]);
});

test("buildMapping: an empty or missing pack gives no key, and the output does not depend on input order", () => {
  assert.deepEqual(buildMapping([goblin], { "dnd5e.monsters": [["Nothing", "x"]] }, BASE), {});
  const a = buildMapping([goblin], { "dnd5e.monsters": [["Goblin", "b"], ["Goblin", "a"]] }, BASE);
  assert.equal(JSON.stringify(a), JSON.stringify(buildMapping([goblin], { "dnd5e.monsters": [["Goblin", "a"], ["Goblin", "b"]] }, BASE)));
});

test("manifestFlag and module.json point at the generated file", () => {
  const flag = read("../module.json").flags?.compendiumArtMappings;
  assert.deepEqual(flag, manifestFlag("ddt-vault"));
  assert.ok(fs.existsSync(new URL(`../${flag.dnd5e.mapping.replace("modules/ddt-vault/", "module/")}`, import.meta.url)));
});

test("the checked-in srd-art.json is current and has the shape core reads", () => {
  const file = read("srd-art.json");
  assert.equal(JSON.stringify(file, null, 1), JSON.stringify(buildMapping(read("catalog.json").creatures, read("srd-ids.json")), null, 1), "run node tools/gen-srd-art.mjs");
  const packs = Object.keys(file);
  assert.ok(packs.length && packs.every((p) => SRD_PACKS.includes(p)));
  for (const docs of Object.values(file)) for (const [id, a] of Object.entries(docs)) {
    assert.match(id, /^[A-Za-z0-9]{16}$/);
    assert.match(a.img, /^https:\/\/vault\.woodlandwilds\.com\/art\/[a-z0-9-]+-[0-9a-f]{10}\.png$/);
    assert.match(a.token.texture.src, /\.webm$/);
    assert.ok(a.token.texture.scaleX > 0 && typeof a.token.lockRotation === "boolean");
  }
});

test("README tells the GM to move the Vault above dnd5e, whose own mapping wins by default", () => {
  const readme = fs.readFileSync(new URL("../README.md", import.meta.url), "utf8");
  assert.match(readme, /Configure Compendium Art, move Diamond Dice Tavern Vault above D&D Fifth Edition/);
});

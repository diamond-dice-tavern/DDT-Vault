/**
 * Automatic art for the SRD creatures in the GM's own dnd5e compendiums, through Foundry's core Compendium Art system:
 * module.json points its "compendiumArtMappings" flag at data/srd-art.json, and core wears our portrait and token on
 * every mapped actor as it comes out of the pack (no code of ours runs). Core's own "Use compendium art" settings
 * (Configure Compendium Art) switch portraits and tokens on or off per package. Core puts the system first, and dnd5e ships
 * its own mapping (Forgotten Adventures art) for nearly every id here, so ours shows only once the GM moves the Vault above
 * dnd5e in that window: getPackages() sorts by priority and the top package's entry replaces the rest (Object.assign).
 * This file only builds the mapping; tools/gen-srd-art.mjs writes it from the catalog and the SRD id list.
 */
import { fold, matchCreature, nameIndex, ART_HOST } from "./catalog.mjs";

/** The dnd5e packs that hold SRD creatures: 5.1 (2014) monsters and the 5.2 (2024) actors. */
export const SRD_PACKS = ["dnd5e.monsters", "dnd5e.actors24"];

/** The art entry for one creature, in the shape core's CompendiumArt reads: a portrait and a token object merged into the prototype token. */
export function artEntry(c, base = ART_HOST) {
  const token = { texture: { src: `${base}${c.files.webm}`, scaleX: c.scale, scaleY: c.scale }, lockRotation: c.lock, ring: { enabled: false } };
  if (c.width && c.height) { token.width = c.width; token.height = c.height; }
  return { img: `${base}${c.files.png}`, token };
}

/**
 * The mapping file: { "dnd5e.monsters": { <actor id>: art }, ... }. ids: { pack: [[name, id], ...] }, the names and ids of
 * the SRD pack indexes. A name matches the way the Scan tab does (aliases, "(Warrior)" suffix, trailing number).
 * Premium creatures never go in (their files need a patron's pass); output is sorted so it is stable.
 */
export function buildMapping(creatures, ids, base = ART_HOST) {
  const list = creatures.filter((c) => !c.premium && c.files?.png && c.files?.webm);
  const index = nameIndex(list), out = {};
  for (const pack of SRD_PACKS) {
    const rows = [...(ids[pack] ?? [])].sort((a, b) => fold(a[0]).localeCompare(fold(b[0])) || String(a[1]).localeCompare(String(b[1])));
    const mapped = {};
    for (const [name, id] of rows) {
      const c = matchCreature(list, name, index);
      if (c) mapped[id] = artEntry(c, base);
    }
    if (Object.keys(mapped).length) out[pack] = mapped;
  }
  return out;
}

/** The manifest flag value for module.json (per game system id), pointing at the generated file. */
export const manifestFlag = (id) => ({ dnd5e: { mapping: `modules/${id}/data/srd-art.json`, credit: "Diamond Dice Tavern Vault" } });

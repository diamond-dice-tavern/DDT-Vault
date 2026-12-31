// Write module/data/srd-art.json (core Compendium Art mapping) from the catalog and the SRD id list.
//   node tools/gen-srd-art.mjs           write the file
//   node tools/gen-srd-art.mjs --check   exit 1 if the checked-in file is out of date
// The id list (module/data/srd-ids.json: names and actor ids of dnd5e.monsters and dnd5e.actors24) comes from
//   node tools/srd-ids.mjs
import fs from "node:fs";
import { buildMapping } from "../module/scripts/srd-art.mjs";

const read = (f) => JSON.parse(fs.readFileSync(new URL(`../module/data/${f}`, import.meta.url), "utf8"));
const out = new URL("../module/data/srd-art.json", import.meta.url);
const text = JSON.stringify(buildMapping(read("catalog.json").creatures, read("srd-ids.json")), null, 1) + "\n";
if (process.argv.includes("--check")) {
  if (!fs.existsSync(out) || fs.readFileSync(out, "utf8") !== text) { console.error("module/data/srd-art.json is out of date: run node tools/gen-srd-art.mjs"); process.exit(1); }
  console.log("srd-art.json is current");
} else {
  fs.writeFileSync(out, text);
  const n = Object.values(JSON.parse(text)).reduce((s, p) => s + Object.keys(p).length, 0);
  console.log(`wrote module/data/srd-art.json (${n} actors)`);
}

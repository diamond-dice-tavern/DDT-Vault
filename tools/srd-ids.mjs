// Write module/data/srd-ids.json: the names and ids of the SRD creatures in the installed dnd5e system's packs
// (dnd5e.monsters, dnd5e.actors24). Read only: each pack is copied to a temp folder first. Needs Foundry installed
// (its classic-level); set FVTT_APP / FVTT_USERDATA if it is not in the default place.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { SRD_PACKS } from "../module/scripts/srd-art.mjs";

const APP = process.env.FVTT_APP ?? "C:/Program Files/Foundry Virtual Tabletop/resources/app";
const DATA = path.join(process.env.FVTT_USERDATA ?? path.join(process.env.LOCALAPPDATA ?? "", "FoundryVTT"), "Data");
const { ClassicLevel } = createRequire(path.join(APP, "package.json"))("classic-level");
const out = {};
for (const id of SRD_PACKS) {
  const src = path.join(DATA, "systems/dnd5e/packs", id.split(".")[1]), tmp = fs.mkdtempSync(path.join(os.tmpdir(), "srd-ids-"));
  for (const f of fs.readdirSync(src)) if (f !== "LOCK") fs.copyFileSync(path.join(src, f), path.join(tmp, f));
  const db = new ClassicLevel(tmp, { keyEncoding: "utf8", valueEncoding: "json", createIfMissing: false });
  await db.open();
  out[id] = [];
  for await (const [, d] of db.iterator({ gte: "!actors!", lt: "!actors\"" })) if (d?.name && d._id) out[id].push([d.name, d._id]);
  await db.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  out[id].sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
}
fs.writeFileSync(new URL("../module/data/srd-ids.json", import.meta.url), JSON.stringify(out) + "\n");
console.log(SRD_PACKS.map((p) => `${p}: ${out[p].length}`).join(", "));

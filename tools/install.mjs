// Install this module into a local Foundry's Data/modules for testing. Refuses while a world is open on that server.
//   FVTT_USERDATA overrides the Foundry user data folder (default %LOCALAPPDATA%/FoundryVTT); FVTT_PORT the port (30000).
// A test install carries the art inside the module (manifest flag "localArt"), so it works before the repository is
// public; a release reads it from our Cloudflare R2 bucket. --r2 installs it like a release: no art inside, live catalog on.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const SRC = path.join(ROOT, "module");
const USERDATA = process.env.FVTT_USERDATA ?? path.join(process.env.LOCALAPPDATA ?? "", "FoundryVTT");
const PORT = process.env.FVTT_PORT ?? "30000";
const DEST = path.join(USERDATA, "Data", "modules", "ddt-vault");

const status = await fetch(`http://localhost:${PORT}/api/status`, { signal: AbortSignal.timeout(5000) }).then(
  (r) => r.json(),
  (e) => { if (e.cause?.code === "ECONNREFUSED") return { active: false }; throw e; },
);
if (status.active !== false) throw new Error("A world is open. Return to the setup screen first.");

const manifest = JSON.parse(fs.readFileSync(path.join(SRC, "module.json"), "utf8"));
const r2 = process.argv.includes("--r2");
const version = process.argv.slice(2).find((a) => !a.startsWith("--")) ?? `${manifest.version.replace(/^0\.0\.0$/, "0.0.1")}-local`;
fs.rmSync(DEST, { recursive: true, force: true });
fs.cpSync(SRC, DEST, { recursive: true });
if (!r2) fs.cpSync(path.join(ROOT, "art"), path.join(DEST, "art"), { recursive: true });
fs.writeFileSync(path.join(DEST, "module.json"), JSON.stringify({ ...manifest, version, flags: { ...manifest.flags, ...(r2 ? {} : { localArt: true }) } }, null, 2) + "\n");
console.log(`Installed ddt-vault ${version} (${r2 ? "art and catalog from R2" : "art inside the module"}) to ${DEST}`);

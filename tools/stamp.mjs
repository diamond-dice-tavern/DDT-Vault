// Write the version and download URLs into module.json from a release tag.
// A tag with -alpha (v0.14.0-alpha.1) is an alpha: its manifest points at the alpha channel's module.json on our own file
// host, which the release tooling replaces after every alpha release, so a test server on that manifest follows the
// alphas and nobody on the latest-release manifest ever gets one (GitHub's releases/latest skips pre-releases). Its
// download is still the tag's own release asset.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ALPHA_MANIFEST = "https://vault.woodlandwilds.com/alpha/module.json";

export const isAlpha = (tag) => /^v\d+\.\d+\.\d+-alpha(\.[\w.]+)?$/.test(tag);
export function stamp(m, tag, repo) {
  if (!/^v\d+\.\d+\.\d+(-[\w.]+)?$/.test(tag)) throw new Error(`Tag must look like v1.2.3: ${tag}`);
  return {
    ...m, version: tag.slice(1),
    manifest: isAlpha(tag) ? ALPHA_MANIFEST : `https://github.com/${repo}/releases/latest/download/module.json`,
    download: `https://github.com/${repo}/releases/download/${tag}/module.zip`,
  };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const [tag, repo] = process.argv.slice(2);
  const file = "module/module.json";
  fs.writeFileSync(file, JSON.stringify(stamp(JSON.parse(fs.readFileSync(file, "utf8")), tag, repo), null, 2) + "\n");
}

import test from "node:test";
import assert from "node:assert/strict";
import { stamp, isAlpha } from "../tools/stamp.mjs";

const R = "diamond-dice-tavern/DDT-Vault";
test("a release tag points at the latest-release manifest", () => {
  const m = stamp({ id: "ddt-vault", version: "0.0.0" }, "v0.14.0", R);
  assert.equal(m.version, "0.14.0");
  assert.equal(m.manifest, `https://github.com/${R}/releases/latest/download/module.json`);
  assert.equal(m.download, `https://github.com/${R}/releases/download/v0.14.0/module.zip`);
  assert.equal(stamp({}, "v0.14.0-rc.1", R).manifest, `https://github.com/${R}/releases/latest/download/module.json`, "other pre-releases keep the old rule");
});
test("an alpha tag points at the alpha manifest on our file host and downloads its own zip", () => {
  const m = stamp({ id: "ddt-vault" }, "v0.14.0-alpha.1", R);
  assert.equal(m.version, "0.14.0-alpha.1");
  assert.equal(m.manifest, "https://vault.woodlandwilds.com/alpha/module.json");
  assert.equal(m.download, `https://github.com/${R}/releases/download/v0.14.0-alpha.1/module.zip`);
  assert.deepEqual(["v0.14.0-alpha", "v0.14.0-alpha.3", "v0.14.0", "v0.14.0-alphabet", "v0.14.0-rc.1"].map(isAlpha), [true, true, false, false, false]);
  assert.throws(() => stamp({}, "0.14.0", R), /Tag must look like/);
});

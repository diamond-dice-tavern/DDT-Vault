/**
 * The content channel: where the Vault reads its hosted lists and files. "release" (the default, and what every normal
 * world uses) reads https://vault.woodlandwilds.com/...; "alpha" reads the same names under alpha/ there, and premium
 * files from the sign-in service's /alpha/art/ path, with the same level checks. Alpha is for our test server: content is
 * staged there before it is copied to the live names.
 *
 * The setting is world scope and GM-only. It is listed in the module settings only on an alpha build of the module
 * (version like 0.14.0-alpha.1) or when the page address carries ?ddt-alpha; elsewhere it stays hidden at "release".
 * Changing it reloads, so no list read from one channel is kept for the other. The free token catalog (catalog.json,
 * art/) has no alpha copy and always reads the live one.
 */
const ID = "ddt-vault";
export const HOST = "https://vault.woodlandwilds.com/";
export const CHANNELS = Object.freeze(["release", "alpha"]);
export const ALPHA_PREFIX = "alpha/";

/** The key prefix of a channel: "" for release, "alpha/" for alpha. */
export const prefixOf = (ch) => (ch === "alpha" ? ALPHA_PREFIX : "");

/** The world's channel; anything but exactly "alpha" (unset, unregistered, a stray value) is release. */
export function contentChannel() {
  try { return globalThis.game?.settings?.get(ID, "contentChannel") === "alpha" ? "alpha" : "release"; }
  catch { return "release"; }
}

/**
 * Live keys. Files are content-named, so the workshop's alpha upload skips a file that is already live and lists its key
 * in the alpha list's top-level "liveKeys" (fx.json, premium.json, packs/free/index.json). On alpha, a key named there is
 * read from its live address (no alpha/ prefix); every other key from alpha/. Release never looks at them. Only clean
 * keys are kept: no "..", no leading "/", no "alpha/", only letters, digits and . _ / -.
 */
const liveKeys = new Set();
const CLEAN = /^[A-Za-z0-9][A-Za-z0-9._/-]*$/;
export function noteLiveKeys(list) {
  const keys = list?.liveKeys;
  if (!Array.isArray(keys)) return;
  for (const k of keys) if (typeof k === "string" && CLEAN.test(k) && !k.includes("..") && !k.startsWith(ALPHA_PREFIX)) liveKeys.add(k);
}
export const resetLiveKeys = () => liveKeys.clear();

/** The key prefix to read this file under: "" on release or for a key the alpha list marks live, else the channel's. */
export const prefixFor = (ch, key) => (key != null && liveKeys.has(key) ? "" : prefixOf(ch));

/** The public host for the channel's lists and files, ending in "/". With a key: the host that serves that file. */
export const hostBase = (ch = contentChannel(), key) => `${HOST}${prefixFor(ch, key)}`;

/** The sign-in service's path for premium files: /art/ on release, /alpha/art/ on alpha (/art/ for a live key). */
export const workerArtPath = (ch = contentChannel(), key) => `/${prefixFor(ch, key)}art/`;

/** Should the setting be listed in the module settings? Only on an alpha build, or with ?ddt-alpha in the address. Pure. */
export function channelVisible({ version, search } = {}) {
  if (/-alpha(\.|$)/.test(String(version ?? ""))) return true;
  try { return new URLSearchParams(String(search ?? "")).has("ddt-alpha"); } catch { return false; }
}

export function registerChannelSetting({ version = globalThis.game?.modules?.get(ID)?.version, search = globalThis.location?.search } = {}) {
  game.settings.register(ID, "contentChannel", {
    name: "DDTVAULT.Settings.Channel.Name", hint: "DDTVAULT.Settings.Channel.Hint",
    scope: "world", config: channelVisible({ version, search }), restricted: true, type: String, default: "release",
    choices: { release: "DDTVAULT.Settings.Channel.Release", alpha: "DDTVAULT.Settings.Channel.Alpha" },
    requiresReload: true,
    onChange: () => resetLiveKeys(),
  });
}

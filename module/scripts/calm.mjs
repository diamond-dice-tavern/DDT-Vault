/**
 * Calm tokens: a per-client setting that shows the PNG still we ship next to each catalog WebM, and plays the video
 * only on hover, on that token's turn, or while it is controlled. It never writes a document: only this client's
 * token mesh texture is swapped (and the video paused), so the scene, other players and the GM are untouched.
 * Everything above the "Foundry side" line is pure and tested without Foundry.
 */
import { ID, L, ART_HOST, folder, loadCatalog, downloaded } from "./catalog.mjs";

export const MODES = ["animated", "hover", "still"];
const FILE = /^[a-z0-9-]+-[0-9a-f]{10}\.webm$/;

/** The mode a client starts with: still when the browser asks for reduced motion. */
export const defaultMode = (reduced) => (reduced ? "still" : "animated");

/**
 * The matching PNG for one of our catalog WebMs, or null for anything else (other art, other paths, a name the catalog
 * does not pair with a still, such as pack tokens). The PNG has its own content hash, so it comes from `pairs`
 * (WebM file name -> PNG file name), never from swapping the extension.
 */
export function stillOf(src, roots, pairs) {
  if (typeof src !== "string") return null;
  const path = src.split(/[?#]/)[0];
  if (!roots.some((r) => path.startsWith(r))) return null;
  const name = path.split("/").pop();
  const png = FILE.test(name) ? pairs?.get(name) : null;
  return png ? path.slice(0, path.length - name.length) + png : null;
}

/** WebM -> PNG file names from catalog entries, plus the downloaded folder's own pairs (same slug, one PNG) for older downloads. */
export function pairUp(creatures = [], have = new Set()) {
  const base = (f) => String(f ?? "").split("/").pop();
  const pairs = new Map();
  for (const c of creatures) if (c?.files?.webm && c?.files?.png) pairs.set(base(c.files.webm), base(c.files.png));
  const slug = (f) => f.replace(/-[0-9a-f]{10}\.(webm|png)$/, "");
  const pngs = new Map();
  for (const f of have) if (/-[0-9a-f]{10}\.png$/.test(f)) pngs.set(slug(f), pngs.has(slug(f)) ? null : f);
  for (const f of have) if (FILE.test(f) && !pairs.has(f) && pngs.get(slug(f))) pairs.set(f, pngs.get(slug(f)));
  return pairs;
}

/** Should the video play right now? An unknown mode never hides art. */
export function shouldPlay(mode, { hovered = false, controlled = false, turn = false } = {}) {
  if (mode === "still") return false;
  if (mode === "hover") return !!(hovered || controlled || turn);
  return true;
}

/** Is this token the current combatant of a started combat? */
export const isTurn = (combat, tokenId) => !!combat?.started && !!tokenId && combat.combatant?.tokenId === tokenId;

/* ---------- Foundry side ---------- */

const state = new WeakMap(); // token -> { src, still, tex }; src is the document texture the entry was made for
const roots = () => [ART_HOST, `${folder()}/`, `modules/${ID}/`, "ddt-vault/packs/"];
let calmMode = "animated"; // cached: read once at init and on every change of the setting, not on every refresh
const mode = () => calmMode;
let pairs = new Map(), pairsReady;
const loadPairs = () => (pairsReady ??= Promise.all([loadCatalog().catch(() => []), downloaded().catch(() => new Set())]).then(([c, h]) => { pairs = pairUp(c, h); }));
const stillFor = (token) => stillOf(token.document?.texture?.src, roots(), pairs);
const srcOf = (token) => token.document?.texture?.src;
/** Swap the mesh texture, then re-fit it: a PNG and a WebM may differ in pixel size. */
const setTexture = (token, tex) => { token.mesh.texture = tex; token._refreshMeshSizeAndScale?.(); };
const ready = (token) => !token.destroyed && !!token.mesh;

/** Bring one token in line with the mode. Returns at once for tokens that are not ours or when nothing needs to change. */
async function apply(token) {
  if (token.isPreview || token._original) return; // a drag preview shares the original's video: never pause it
  const m = mode();
  if (m !== "animated") await loadPairs();
  if (token.destroyed) return;
  let s = state.get(token);
  if (s && s.src !== srcOf(token)) { state.delete(token); s = undefined; } // the same Token object was redrawn with other art
  if (!s && m === "animated") return; // nothing was ever swapped on this token
  if (!token.mesh || !token.texture) return;
  const still = s?.still ?? stillFor(token);
  if (!still) return;
  s ??= { src: srcOf(token), still, tex: null };
  state.set(token, s);
  const play = shouldPlay(m, { hovered: token.hover, controlled: token.controlled, turn: isTurn(game.combat, token.id) });
  const video = game.video.getVideoSource(token.texture);
  if (play) {
    if (token.mesh.texture !== token.texture) setTexture(token, token.texture);
    if (video?.paused) Promise.resolve(game.video.play(video, { volume: 0 })).catch(() => {}); // a quick hover-out pauses it again: that abort is harmless
    return;
  }
  if (video) holdStill(token, video);
  s.tex ??= foundry.canvas.getTexture(still) ?? await foundry.canvas.loadTexture(still, { fallback: undefined }).catch(() => null);
  // The token may have been destroyed, redrawn or changed while the still loaded: apply only if it still should be still.
  if (s.tex && ready(token) && state.get(token) === s && !shouldPlay(mode(), { hovered: token.hover, controlled: token.controlled, turn: isTurn(game.combat, token.id) })) setTexture(token, s.tex);
}

/**
 * Keep a video stopped while its token shows the still. Foundry starts a token's video when the token is drawn, and until
 * the first click it queues that start (game.video.pending) and runs it on that click, so a plain pause() is undone. Take
 * the video out of the queue and pause it again whenever it starts while it should not be playing. Tokens with the same art
 * share one video, so the video is held by a set of tokens, carries one listener ever, and stops only when none of them
 * should play.
 */
const holders = new WeakMap(); // video -> Set of tokens showing its still
const wants = (token) => shouldPlay(mode(), { hovered: token.hover, controlled: token.controlled, turn: isTurn(game.combat, token.id) });
const anyWants = (video) => { for (const t of holders.get(video) ?? []) { if (t.destroyed || !state.has(t)) holders.get(video).delete(t); else if (wants(t)) return true; } return false; };
function holdStill(token, video) {
  let set = holders.get(video);
  if (!set) { set = new Set(); holders.set(video, set); if (typeof video.addEventListener === "function") video.addEventListener("play", () => { if (!anyWants(video)) video.pause(); }); }
  set.add(token);
  if (anyWants(video)) return;
  video.pause();
  const queue = game.video.pending;
  if (queue?.size) for (const entry of [...queue]) if (entry?.[0] === video) queue.delete(entry);
}

const all = () => { for (const t of canvas.tokens?.placeables ?? []) apply(t).catch(() => {}); };

export function registerCalm() {
  Hooks.once("init", () => {
    const reduced = !!globalThis.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    game.settings.register(ID, "calm", {
      name: "DDTVAULT.Settings.Calm.Name", hint: "DDTVAULT.Settings.Calm.Hint", scope: "client", config: true, type: String, default: defaultMode(reduced),
      choices: { animated: L("Settings.Calm.Animated"), hover: L("Settings.Calm.Hover"), still: L("Settings.Calm.Still") },
      onChange: (v) => { calmMode = v; all(); },
    });
    try { calmMode = game.settings.get(ID, "calm"); } catch { calmMode = "animated"; }
  });
  // Cheap on purpose: every handler returns before doing anything unless the mode is not Animated or the token is already swapped.
  Hooks.on("drawToken", (t) => { state.delete(t); if (mode() !== "animated") apply(t).catch(() => {}); }); // a redraw starts from a fresh mesh
  Hooks.on("refreshToken", (t, flags) => { if (flags?.refreshMesh && (state.has(t) || mode() !== "animated")) apply(t).catch(() => {}); });
  Hooks.on("hoverToken", (t) => { if (state.has(t)) apply(t).catch(() => {}); });
  Hooks.on("controlToken", (t) => { if (state.has(t)) apply(t).catch(() => {}); });
  Hooks.on("updateCombat", () => { if (mode() !== "animated") all(); });
  Hooks.on("deleteCombat", () => { if (mode() !== "animated") all(); });
}

// Item lights: an item whose flags["ddt-vault"].light names one of its activities lights the wielder's tokens when that
// activity is used, and puts the token's own light back when it is used again (a toggle, like Kindle on the Dawnkeeper).
//   flags["ddt-vault"].light = { activity: "<activity id>", bright, dim, color, animation: { type, speed, intensity } }
// Runs on the client of the user who used the activity (an owner of the actor, so allowed to update its tokens), and
// only on tokens of that actor in the scene being viewed. Everything else returns at the first cheap test.
export const ID = "ddt-vault";
const KEEP = "lightBefore";

/** The item's light flag when `activity` is the one it names, else null. Pure. */
export function lightOf(item, activity) {
  const l = item?.flags?.[ID]?.light ?? item?.getFlag?.(ID, "light");
  return l && activity && l.activity === activity.id ? l : null;
}

/**
 * An effect the item applied only while lit: it carries flags["ddt-vault"].whileLit = true (set it on the item's own effect, so it is copied
 * onto the actor when the activity applies it) and its origin is the item, or one of the item's activities. Shuttering the light removes it. Pure.
 */
export function isWhileLit(effect, item) {
  const o = effect?.origin, u = item?.uuid;
  return !!effect?.flags?.[ID]?.whileLit && !!o && !!u && (o === u || o.startsWith(`${u}.`));
}

/** The update for one token: switch on (keeping what it had) or, when already on, restore. Pure. token: { light, flags }. */
export function toggleUpdate(token, light, mode) {
  const kept = token.flags?.[ID]?.[KEEP];
  // mode "on" / "off" forces the state (a token already in it gets no update); no mode flips this token.
  if (mode === "on" && kept) return null;
  if (mode === "off" && !kept) return null;
  // v14 removes a key with the ForcedDeletion operator ("-=" keys are deprecated); older cores and tests use "-=".
  const Del = globalThis.foundry?.data?.operators?.ForcedDeletion;
  if (kept) return { light: kept, ...(Del ? { [`flags.${ID}.${KEEP}`]: new Del() } : { [`flags.${ID}.-=${KEEP}`]: null }) };
  const { bright, dim, color, animation } = light;
  const now = token.light ?? {};
  return { light: { ...now, bright, dim, color, ...(animation ? { animation } : {}), alpha: now.alpha || 0.25 },
    [`flags.${ID}.${KEEP}`]: { bright: now.bright ?? 0, dim: now.dim ?? 0, color: now.color ?? null, alpha: now.alpha ?? 0.5, animation: now.animation ?? { type: null } } };
}

/** The tokens a use lights: a synthetic (unlinked) token's own token alone, otherwise the actor's linked tokens in this scene. */
export function tokensOf(actor, scene = canvas?.scene) {
  if (actor.isToken) return actor.token && actor.token.parent === scene && actor.token.isOwner ? [actor.token] : [];
  return scene.tokens.filter((t) => t.actorId === actor.id && t.actorLink !== false && t.isOwner);
}

// The pending cleanup hook of each actor+item, so a later use (on or off) cancels it instead of letting it eat a legitimately applied effect.
const pending = new Map();
function cancelCleanup(key) {
  const p = pending.get(key);
  if (!p) return;
  Hooks.off("createActiveEffect", p.hook);
  clearTimeout(p.timer);
  pending.delete(key);
}

export async function useLight(activity) {
  const light = lightOf(activity?.item, activity), actor = activity?.actor;
  if (!light || !actor || !canvas?.scene) return false;
  const mine = tokensOf(actor);
  if (!mine.length) return false;
  const key = `${actor.uuid ?? actor.id}|${activity.item.uuid ?? activity.item.id}`;
  cancelCleanup(key);
  // One decision per use, from the first token, applied to all so a mixed set never ends up half lit.
  const mode = mine[0].flags?.[ID]?.[KEEP] ? "off" : "on";
  const ups = mine.map((t) => ({ t, u: toggleUpdate({ light: t.light?.toObject?.() ?? t.light, flags: t.flags }, light, mode) })).filter((x) => x.u).map((x) => ({ _id: x.t.id, ...x.u }));
  if (ups.length) await canvas.scene.updateEmbeddedDocuments("Token", ups);
  // Shuttered: what the item applied while it was lit ends with the light. (The activity that just ran applied its effect again; that goes too.)
  if (mode === "off") {
    const ids = [...(actor.effects ?? [])].filter((e) => isWhileLit(e, activity.item)).map((e) => e.id);
    if (ids.length) await actor.deleteEmbeddedDocuments("ActiveEffect", ids);
    // Midi applies the activity's effect a moment AFTER dnd5e.postUseActivity (seen live: gone, then made again 150 ms later), so for a few seconds
    // a while-lit effect of this item that appears on the actor is removed as it is made.
    const item = activity.item;
    const hook = Hooks.on("createActiveEffect", async (e) => { if (e?.parent === actor && isWhileLit(e, item)) { try { await e.delete(); } catch { /* already gone */ } } });
    const timer = setTimeout(() => cancelCleanup(key), 2000);
    timer.unref?.();
    pending.set(key, { hook, timer });
  }
  return true;
}

export function registerLights() {
  Hooks.on("dnd5e.postUseActivity", (activity) => { useLight(activity).catch((e) => console.warn(`${ID} | item light failed`, e)); });
}

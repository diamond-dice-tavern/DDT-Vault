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

/** The update for one token: switch on (keeping what it had) or, when already on, restore. Pure. token: { light, flags }. */
export function toggleUpdate(token, light) {
  const kept = token.flags?.[ID]?.[KEEP];
  // v14 removes a key with the ForcedDeletion operator ("-=" keys are deprecated); older cores and tests use "-=".
  const Del = globalThis.foundry?.data?.operators?.ForcedDeletion;
  if (kept) return { light: kept, ...(Del ? { [`flags.${ID}.${KEEP}`]: new Del() } : { [`flags.${ID}.-=${KEEP}`]: null }) };
  const { bright, dim, color, animation } = light;
  const now = token.light ?? {};
  return { light: { ...now, bright, dim, color, ...(animation ? { animation } : {}), alpha: now.alpha || 0.25 },
    [`flags.${ID}.${KEEP}`]: { bright: now.bright ?? 0, dim: now.dim ?? 0, color: now.color ?? null, alpha: now.alpha ?? 0.5, animation: now.animation ?? { type: null } } };
}

export async function useLight(activity) {
  const light = lightOf(activity?.item, activity), actor = activity?.actor;
  if (!light || !actor || !canvas?.scene) return false;
  const mine = canvas.scene.tokens.filter((t) => t.actorId === actor.id && t.isOwner);
  if (!mine.length) return false;
  await canvas.scene.updateEmbeddedDocuments("Token", mine.map((t) => ({ _id: t.id, ...toggleUpdate({ light: t.light?.toObject?.() ?? t.light, flags: t.flags }, light) })));
  return true;
}

export function registerLights() {
  Hooks.on("dnd5e.postUseActivity", (activity) => { useLight(activity); });
}

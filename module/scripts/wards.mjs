// The highway wards, for the Lost Ancients' Highway map pack: the Book of Wards window and the wake groups.
// Everything here acts only on a scene flagged flags["ddt-vault"].pack (the pack import sets it) and on that scene's
// own tokens. On any other scene the hooks return at once and nothing changes.
//   Study: Arcana with advantage against DC 15. Success: the ward is studied and its text is whispered to the player.
//          Failing by 5 or more sets the ward off: the GM is told.
//   Switch Off / On: only for studied wards. A GM's client adds or removes "Ward Dormant" on the ward (players do not
//          own ward tokens) through the module socket. A dormant ward's power is blocked by its use condition.
//   Wake group: a hidden group of tokens on a pack scene comes out, joins combat and rolls initiative.
export const ID = "ddt-vault";
export const BOOK = "book-of-wards";
export const WARDS = ["threshold-of-the-quiet-dead", "weavers-pyre", "skitterbane-hum", "warden-lantern", "midnight-broom"];
export const DORMANT = "Ward Dormant";
export const DC = 15;
const CHANNEL = `module.${ID}`;
const ACTIONS = ["setDormant", "wakeGroup"];

const L = (key, data) => (data ? game.i18n.format(`DDTVAULT.Wards.${key}`, data) : game.i18n.localize(`DDTVAULT.Wards.${key}`));
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);

/** True for a scene the pack import flagged. Everything in this file starts from this check. */
export const isPackScene = (scene) => !!scene?.getFlag?.(ID, "pack") || !!scene?.flags?.[ID]?.pack;
const isWardActor = (actor) => !!actor?.items?.some((i) => WARDS.includes(i.system?.identifier));
const gmIds = () => game.users.filter((u) => u.isGM).map((u) => u.id);

/** The rows of the window, nearest first. wards: [{ uuid, name, dormant, distance }]. Pure, so it can be tested. */
export function wardRows(wards, studied = [], unknown = "Unstudied ward") {
  const known = new Set(studied);
  return [...wards].sort((a, b) => (a.distance ?? Infinity) - (b.distance ?? Infinity)).map((w) => {
    const isKnown = known.has(w.uuid);
    return { ...w, studied: isKnown, label: isKnown ? w.name : unknown, dormant: !!w.dormant,
      canStudy: !isKnown, canOff: isKnown && !w.dormant, canOn: isKnown && !!w.dormant };
  });
}
/** What a study roll means: studied, failed, or set off (failing by 5 or more). */
export const studyOutcome = (total) => (total >= DC ? "studied" : total <= DC - 5 ? "set off" : "failed");

/** Run on a GM's client: put a ward to sleep or wake it. Only wards on a pack scene. Trust model: a request that came over
 *  the socket was already checked in onSocket (the sender's own book must have studied this ward); the GM's own calls are trusted. */
export async function setDormant(tokenUuid, dormant, who) {
  const token = fromUuidSync(tokenUuid), actor = token?.actor;
  if (!actor || !isPackScene(token.parent) || !isWardActor(actor)) return false;
  const have = actor.effects.filter((e) => e.name === DORMANT);
  if (dormant && !have.length) await actor.createEmbeddedDocuments("ActiveEffect", [{ name: DORMANT, img: "icons/magic/control/silhouette-hold-change-blue.webp",
    system: { changes: [{ key: "flags.midi-qol.wardDormant", type: "override", value: "1", phase: "initial", priority: 50 }] } }]);
  if (!dormant && have.length) await actor.deleteEmbeddedDocuments("ActiveEffect", have.map((e) => e.id));
  ChatMessage.create({ whisper: gmIds(), content: `<p>${L(dormant ? "Chat.Off" : "Chat.On", { who: `<strong>${esc(who)}</strong>`, ward: `<strong>${esc(token.name)}</strong>` })}</p>` });
  return true;
}

/**
 * Wake a hidden group on a pack scene: reveal its tokens, add them to the combat tracker with initiative rolled, switch
 * the trigger off. Runs on a GM's client; a region script calls wakeGroup on the mover's client.
 */
const waking = new Set(); // trigger uuids being woken right now, so two players crossing together wake the group once
/** The behavior is this group's own trigger: its flag names the group, or its script mentions the group id. */
const isTriggerFor = (behavior, group) => behavior.getFlag?.(ID, "wakeGroup") === group || String(behavior.system?.source ?? "").includes(JSON.stringify(group));
export async function wakeGroupAsGM(sceneUuid, behaviorUuid, group, label) {
  if (waking.has(behaviorUuid)) return false;
  waking.add(behaviorUuid);
  try { return await wake(sceneUuid, behaviorUuid, group, label); } finally { waking.delete(behaviorUuid); }
}
async function wake(sceneUuid, behaviorUuid, group, label) {
  const scene = await fromUuid(sceneUuid), behavior = await fromUuid(behaviorUuid);
  if (!scene || !behavior || behavior.disabled || !isPackScene(scene) || behavior.parent?.parent?.id !== scene.id || !isTriggerFor(behavior, group)) return false;
  const toks = scene.tokens.filter((t) => t.getFlag(ID, "wakeGroup") === group && t.hidden);
  if (!toks.length) return false;
  label ??= toks.map((t) => t.getFlag(ID, "wakeLabel")).find(Boolean) ?? L("Woke");
  await behavior.update({ disabled: true });
  await scene.updateEmbeddedDocuments("Token", toks.map((t) => ({ _id: t.id, hidden: false })));
  const combat = game.combats.find((c) => c.scene?.id === scene.id) ?? await getDocumentClass("Combat").create({ scene: scene.id });
  const made = await combat.createEmbeddedDocuments("Combatant", toks.map((t) => ({ tokenId: t.id, sceneId: scene.id, actorId: t.actorId })));
  await combat.rollInitiative(made.map((c) => c.id), { messageMode: "gm" }); // GM-only cards (v14: a top-level option; the old messageOptions form is only mapped, with a deprecation warning)
  ChatMessage.create({ content: `<p><em>${esc(label)}</em></p>` });
  return true;
}

/** The sender (a user) may switch this ward only if a book on an actor they own has studied it. */
const senderStudied = (user, uuid) => !!user && game.actors.filter((a) => a.testUserPermission?.(user, "OWNER"))
  .some((a) => a.items.some((i) => i.system?.identifier === BOOK && (i.getFlag?.(ID, "studied") ?? []).includes(uuid)));
const HANDLERS = {
  setDormant: (uuid, dormant, _who, sender) => (senderStudied(sender, uuid) ? setDormant(uuid, !!dormant, sender.character?.name ?? sender.name) : false),
  wakeGroup: (sceneUuid, behaviorUuid, group) => wakeGroupAsGM(sceneUuid, behaviorUuid, group), // label comes from the tokens, never the message
};
/** Hand a request to the active GM over the module socket. Players never write to wards themselves. */
function askGM(action, ...args) {
  if (!ACTIONS.includes(action) || !game.users.activeGM) return false;
  game.socket.emit(CHANNEL, { action, args });
  return true;
}
/** The listener: only the active GM acts, only on a known action. */
export async function onSocket(msg, senderId) {
  if (!game.user.isGM || game.users.activeGM?.id !== game.user.id) return false;
  if (!msg || !ACTIONS.includes(msg.action) || !Array.isArray(msg.args)) return false;
  return HANDLERS[msg.action](...msg.args.slice(0, 3), game.users.get?.(senderId));
}
export async function wakeGroup(sceneUuid, behaviorUuid, group, label) {
  if (game.user.isGM) return wakeGroupAsGM(sceneUuid, behaviorUuid, group, label);
  return askGM("wakeGroup", sceneUuid, behaviorUuid, group, label); // no GM online: nothing wakes
}

export const WARDS_STYLE = `
.ddt-vault-wards { max-height:100vh; }
.ddt-vault-wards .window-content { padding:0; background:#17151a; color:#e9dfc8; overflow-y:auto; }
.ddt-vault-wards .ddt-vault-root { --brass:#c9a35a; --brass-hi:#e0bf7a; --brass-lo:#6b5636; --line:#3a3022; --ink:#e9dfc8; --dim:#a89a80; --well:#100e12; padding:12px; background:#17151a; color:var(--ink); font-family:var(--font-body, Signika, sans-serif); font-size:14px; }
.ddt-vault-wards .ddt-vault-root p { margin:0; }
.ddt-vault-wards .ddt-vault-lead { font-style:italic; color:var(--dim); margin-bottom:8px !important; }
.ddt-vault-wards table { width:100%; border-collapse:collapse; }
.ddt-vault-wards th { text-align:left; padding:3px 4px; color:var(--brass); font-family:var(--font-h1, "Modesto Condensed", serif); letter-spacing:.04em; font-weight:400; border-bottom:1px solid var(--line); }
.ddt-vault-wards td { padding:4px; border-bottom:1px solid #26212b; }
.ddt-vault-wards td:last-child { white-space:nowrap; }
.ddt-vault-wards td .ddt-vault-link { height:auto; padding:0; margin:0; background:none; border:0; cursor:pointer; font-weight:700; color:var(--brass-hi); text-align:left; }
.ddt-vault-wards .state { color:#8fb4e8; font-weight:700; }
.ddt-vault-wards tr.dormant .state { color:#888; }
.ddt-vault-wards :where(.window-content) button { width:auto; height:28px; padding:0 10px; margin-right:2px; background:#231f27; border:1px solid var(--brass-lo); border-radius:4px; color:var(--ink); font-family:inherit; }
.ddt-vault-wards :where(.window-content) button:not(:disabled):hover { border-color:var(--brass-hi); }
.ddt-vault-wards :where(.window-content) button:disabled { opacity:.45; }
.ddt-vault-wards fieldset { margin:10px 0 0; border:1px solid var(--line); border-radius:4px; padding:6px 10px 10px; }
.ddt-vault-wards legend { padding:0 6px; color:var(--brass); font-family:var(--font-h1, "Modesto Condensed", serif); letter-spacing:.04em; }
.ddt-vault-wards .ddt-vault-row { display:flex; gap:8px; align-items:center; margin-top:6px; }
.ddt-vault-wards .ddt-vault-primary { background:linear-gradient(#c9a35a,#a8864a); border:1px solid var(--brass-hi); color:#17151a; font-weight:600; }
.ddt-vault-wards .hint { color:var(--dim); font-size:12px; margin-top:8px !important; }
.ddt-vault-wards .ddt-vault-gm { margin-top:8px; text-align:right; }`;

const Base = globalThis.foundry?.applications?.api?.ApplicationV2 ?? class {};
export class WardWindow extends Base {
  static DEFAULT_OPTIONS = { classes: ["ddt-vault-wards"], window: { title: "DDTVAULT.Wards.Title", icon: "fa-solid fa-book-sparkles" }, position: { width: 480, height: "auto" },
    actions: { study: WardWindow.#study, off: WardWindow.#off, on: WardWindow.#on, read: WardWindow.#read, find: WardWindow.#find, reset: WardWindow.#reset, name: WardWindow.#name } };
  static #open = new Map();
  static get anyOpen() { return WardWindow.#open.size > 0; }
  constructor(actor, options = {}) { super({ ...options, id: `${ID}-wards-${actor.id}` }); this.actor = actor; }
  static show(actor) { (WardWindow.#open.get(actor.id) ?? new WardWindow(actor)).render({ force: true }); }
  get book() { return this.actor.items.find((i) => i.system.identifier === BOOK); }

  wards() {
    const me = this.actor.getActiveTokens()[0];
    return (canvas.scene?.tokens.contents ?? []).filter((t) => isWardActor(t.actor)).map((t) => ({
      uuid: t.uuid, id: t.id, name: t.name, dormant: t.actor.effects.some((e) => e.name === DORMANT),
      distance: me && t.object ? Math.round(canvas.grid.measurePath([me.center, t.object.center]).distance) : null }));
  }

  async _renderHTML() {
    const book = this.book;
    if (!book) return `<style>${WARDS_STYLE}</style><div class="ddt-vault-root"><p>${esc(L("NoBook"))}</p></div>`;
    const midi = !!game.modules.get("midi-qol")?.active;
    const rows = wardRows(this.wards(), book.getFlag(ID, "studied") ?? [], L("Unstudied")), u = book.system.uses;
    // Every button names its ward for screen readers (the visible text is the same on every row); unstudied wards are told apart by distance.
    const b = (action, uuid, label, on, who, extra = "") => `<button type="button" data-action="${action}" data-uuid="${uuid}" aria-label="${esc(`${label} ${who}`)}" ${extra} ${on ? "" : "disabled"}>${esc(label)}</button>`;
    const list = rows.map((r) => { const who = `${r.label}${r.studied || r.distance == null ? "" : ` (${r.distance} ft)`}`;
      return `<tr class="${r.dormant ? "dormant" : ""}"><td><button type="button" class="ddt-vault-link" data-action="find" data-uuid="${r.uuid}" title="${esc(L("Find"))}" aria-label="${esc(`${L("Find")}: ${who}`)}">${esc(r.label)}</button></td>
      <td>${r.distance == null ? "" : `${r.distance} ft`}</td><td class="state">${esc(L(r.dormant ? "Dormant" : "Active"))}</td>
      <td>${b("study", r.uuid, L("Study"), r.canStudy, who)}${r.canOn ? b("on", r.uuid, L("SwitchOn"), midi, who) : b("off", r.uuid, L("SwitchOff"), r.canOff && midi, who)}</td></tr>`; }).join("");
    return `<style>${WARDS_STYLE}</style><div class="ddt-vault-root">
      <p class="ddt-vault-lead">${esc(L("Lead"))}</p>
      <table><thead><tr><th scope="col">${esc(L("Ward"))}</th><th scope="col">${esc(L("Distance"))}</th><th scope="col">${esc(L("State"))}</th><th scope="col">${esc(L("Actions"))}</th></tr></thead><tbody>${list || `<tr><td colspan="4">${esc(L("None"))}</td></tr>`}</tbody></table>
      <fieldset><legend>${esc(L("Book"))}</legend>
        <div class="ddt-vault-row"><button type="button" class="ddt-vault-primary" data-action="read" ${u?.value > 0 ? "" : "disabled"}>${esc(L("Read"))}</button><span>${esc(L("Left", { value: u?.value ?? 0, max: u?.max ?? 1 }))}</span></div>
        <div class="ddt-vault-row"><button type="button" data-action="name">${esc(L("WriteName"))}</button><span>${esc(L("WriteNameHint"))}</span></div>
      </fieldset>
      <p class="hint">${esc(L("Hint", { dc: DC }))}</p>${midi ? "" : `<p class="hint">${esc(L("NeedMidi"))}</p>`}
      ${game.user.isGM ? `<div class="ddt-vault-gm"><button type="button" data-action="reset" title="${esc(L("ResetTip"))}">${esc(L("Reset"))}</button></div>` : ""}</div>`;
  }
  _replaceHTML(html, content) { content.innerHTML = html; }
  _onRender() { WardWindow.#open.set(this.actor.id, this); }
  _onClose() { WardWindow.#open.delete(this.actor.id); }
  static refresh(actor) { const w = actor && WardWindow.#open.get(actor.id); if (w?.rendered) w.render(); }
  static refreshAll() { for (const w of WardWindow.#open.values()) if (w.rendered) w.render(); }
  /** A scene change: windows close when the new scene is not a pack scene, and redraw when it is. */
  static syncScene() { for (const w of [...WardWindow.#open.values()]) { if (!isPackScene(canvas.scene)) w.close(); else if (w.rendered) w.render(); } }

  /** Target the ward and use one of the book's powers on it, so its animation and sound play there. */
  async use(name, uuid) {
    const activity = this.book?.system.activities.find((a) => a.name === name);
    if (!activity) { ui.notifications.warn(L("NoPower", { name })); return false; }
    const t = fromUuidSync(uuid); if (t?.object) canvas.tokens.setTargets([t.id]);
    return !!(await activity.use()); // false or undefined when it refuses (out of range, cancelled)
  }

  static async #study(_event, target) {
    if (!isPackScene(canvas.scene)) return ui.notifications.warn(L("NotHere"));
    const uuid = target.dataset.uuid, ward = fromUuidSync(uuid);
    if (!ward || !(await this.use("Study a Ward", uuid))) return;
    const rolls = await this.actor.rollSkill({ skill: "arc", advantage: true, target: DC });
    const total = (Array.isArray(rolls) ? rolls[0] : rolls)?.total;
    if (total == null) return;
    const outcome = studyOutcome(total);
    if (outcome === "studied") {
      const book = this.book, studied = book.getFlag(ID, "studied") ?? [];
      await book.setFlag(ID, "studied", [...new Set([...studied, uuid])]);
      const power = ward.actor.items.find((i) => WARDS.includes(i.system.identifier));
      ChatMessage.create({ whisper: [game.user.id, ...gmIds()], speaker: ChatMessage.getSpeaker({ actor: this.actor }),
        content: `<h3>${esc(power?.name ?? ward.name)}</h3>${power?.system.description.value ?? ""}<p><em>${esc(L("Studied"))}</em></p>` });
    } else if (outcome === "set off") {
      ChatMessage.create({ whisper: gmIds(), content: `<p>${L("Chat.SetOff", { who: `<strong>${esc(this.actor.name)}</strong>`, ward: `<strong>${esc(ward.name)}</strong>`, total })}</p>` });
      ui.notifications.warn(L("Flare"));
    }
    this.render();
  }

  static #off(event, target) { return WardWindow.#switch.call(this, event, target, true); }
  static #on(event, target) { return WardWindow.#switch.call(this, event, target, false); }
  static async #switch(_event, target, dormant) {
    const uuid = target.dataset.uuid;
    if (!game.users.activeGM) return ui.notifications.warn(L("NeedGM"));
    if (!(await this.use(dormant ? "Switch a Ward Off" : "Switch a Ward On", uuid))) return;
    if (game.user.isGM) await setDormant(uuid, dormant, this.actor.name);
    else askGM("setDormant", uuid, dormant, this.actor.name);
  }

  static async #read() { const a = this.book?.system.activities.find((x) => x.name === "Read Sweep the Halls"); if (a) await a.use(); }
  static async #name() {
    if (!game.user.targets.size) return ui.notifications.warn(L("NeedTarget"));
    const a = this.book?.system.activities.find((x) => x.name === "Write a Name"); if (a) await a.use();
  }
  /** GM only: undo a mistake or start fresh. Forgets studied wards, restores the charge, switches this scene's wards back on. */
  static async #reset() {
    if (!game.user.isGM) return;
    const ok = await foundry.applications.api.DialogV2.confirm({ window: { title: L("ResetTitle") }, content: `<p>${L("ResetBody", { name: `<strong>${esc(this.actor.name)}</strong>` })}</p>` });
    if (!ok) return;
    const book = this.book;
    await book.unsetFlag(ID, "studied");
    await book.update({ "system.uses.spent": 0 });
    for (const w of this.wards()) if (w.dormant) await setDormant(w.uuid, false, game.user.name);
    ui.notifications.info(L("ResetDone"));
    this.render();
  }
  static #find(_event, target) { const t = fromUuidSync(target.dataset.uuid)?.object; if (t) canvas.animatePan({ x: t.center.x, y: t.center.y }); }
}

/** Hook everything up. Every hook returns at once unless the scene is a pack scene (or a ward window is open). */
export function registerWards() {
  Hooks.once("setup", () => {
    game.socket.on(CHANNEL, (msg, senderId) => onSocket(msg, senderId));
    const m = game.modules.get(ID); if (m) m.api = { ...(m.api ?? {}), wakeGroup };
  });
  Hooks.on("dnd5e.preUseActivity", (activity) => {
    if (activity.item?.system.identifier !== BOOK || activity.name !== "Ward Book" || !isPackScene(canvas.scene)) return;
    WardWindow.show(activity.actor);
    return false;
  });
  // Redraw open windows when a ward's state, a token, or the book changes. updateToken fires on every move: return unless a window is open.
  const wardDoc = (doc) => isWardActor(doc.parent?.documentName === "Actor" ? doc.parent : doc.actor);
  for (const h of ["createActiveEffect", "deleteActiveEffect"]) Hooks.on(h, (e) => { if (WardWindow.anyOpen && wardDoc(e)) WardWindow.refreshAll(); });
  for (const h of ["createToken", "deleteToken", "updateToken"]) Hooks.on(h, (t) => { if (!WardWindow.anyOpen) return; if (isWardActor(t.actor)) WardWindow.refreshAll(); else if (t.actor) WardWindow.refresh(t.actor); });
  Hooks.on("updateItem", (item) => { if (WardWindow.anyOpen && item.system?.identifier === BOOK) WardWindow.refresh(item.parent); });
  Hooks.on("canvasReady", () => { if (WardWindow.anyOpen) WardWindow.syncScene(); });
}

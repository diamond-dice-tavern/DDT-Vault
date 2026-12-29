/**
 * "Your modules": what the Vault can use in this world, as DDB Importer shows its own checklist. Each row is ok
 * (installed and active, recent enough), warn (installed but disabled, or older than we need) or missing.
 */
export const CHECKS = [
  { id: "dnd5e", system: true, label: "D&D Fifth Edition", min: "5.3.0", why: "Modules.Why.dnd5e", url: "https://foundryvtt.com/packages/dnd5e" },
  { id: "ddb-importer", label: "DDB Importer", why: "Modules.Why.ddb", url: "https://foundryvtt.com/packages/ddb-importer" },
  { id: "midi-qol", label: "Midi QOL", why: "Modules.Why.midi", url: "https://foundryvtt.com/packages/midi-qol" },
  { id: "dae", label: "Dynamic Active Effects", why: "Modules.Why.dae", url: "https://foundryvtt.com/packages/dae" },
  { id: "autoanimations", label: "Automated Animations", why: "Modules.Why.aa", url: "https://foundryvtt.com/packages/autoanimations" },
  { id: "sequencer", label: "Sequencer", why: "Modules.Why.sequencer", url: "https://foundryvtt.com/packages/sequencer" },
  { id: "Rideable", label: "Rideable", why: "Modules.Why.rideable", url: "https://foundryvtt.com/packages/Rideable" },
  { id: ["jb2a_patreon", "JB2A_DnD5e"], label: "JB2A", why: "Modules.Why.jb2a", url: "https://foundryvtt.com/packages/JB2A_DnD5e" },
];

/** Compare dotted versions; true when a >= b. */
export function atLeast(a, b) {
  const pa = String(a ?? "").split(/[.-]/).map((n) => parseInt(n, 10) || 0), pb = String(b ?? "").split(/[.-]/).map((n) => parseInt(n, 10) || 0);
  for (let i = 0; i < Math.max(pa.length, pb.length); i++) if ((pa[i] ?? 0) !== (pb[i] ?? 0)) return (pa[i] ?? 0) > (pb[i] ?? 0);
  return true;
}

/** The checklist rows for this world: { ...check, state, version, edition } where state is ok, warn or missing. */
export function moduleStatus(g = game) {
  return CHECKS.map((c) => {
    if (c.system) {
      const on = g.system?.id === c.id, version = on ? g.system.version : null;
      return { ...c, version, state: !on ? "missing" : c.min && !atLeast(version, c.min) ? "warn" : "ok", reason: on && c.min && !atLeast(version, c.min) ? "old" : null };
    }
    const ids = [c.id].flat();
    const mods = ids.map((id) => g.modules.get(id)).filter(Boolean);
    const active = mods.find((m) => m.active), mod = active ?? mods[0];
    // JB2A: the Patreon edition, when active, unlocks more of our animations than the free one.
    const edition = ids.length > 1 && active ? (active.id === ids[0] ? "patreon" : "free") : null;
    if (!mod) return { ...c, state: "missing", version: null, edition };
    if (!active) return { ...c, state: "warn", version: mod.version, reason: "disabled", edition };
    if (c.min && !atLeast(mod.version, c.min)) return { ...c, state: "warn", version: mod.version, reason: "old", edition };
    return { ...c, state: "ok", version: mod.version, edition };
  });
}

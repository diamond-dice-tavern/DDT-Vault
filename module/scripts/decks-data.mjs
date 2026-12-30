/**
 * Our own tables for the Decks: where a fight happens, which SRD creatures live there, and who the NPCs are.
 * Creature names are the SRD 5.2 names the Vault already carries tokens for; every hook, tip, quirk and motive is our own text.
 * Pool rows are [name, CR, weight]. A name that the GM's actors compendium does not hold is dropped at draw time.
 * XP and budget figures: 2024 rules, SRD 5.2.
 */

/** XP per monster by CR (2024 rules, SRD 5.2). */
export const XP_BY_CR = {
  0: 10, 0.125: 25, 0.25: 50, 0.5: 100, 1: 200, 2: 450, 3: 700, 4: 1100, 5: 1800, 6: 2300, 7: 2900, 8: 3900, 9: 5000, 10: 5900,
  11: 7200, 12: 8400, 13: 10000, 14: 11500, 15: 13000, 16: 15000, 17: 18000, 18: 20000, 19: 22000, 20: 25000, 21: 33000, 22: 41000,
  23: 50000, 24: 62000, 25: 75000, 26: 90000, 27: 105000, 28: 120000, 29: 135000, 30: 155000,
};

/** XP budget per character by level: [low, moderate, high] (2024 rules, SRD 5.2). */
export const BUDGET = {
  1: [50, 75, 100], 2: [100, 150, 200], 3: [150, 225, 400], 4: [250, 375, 500], 5: [500, 750, 1100], 6: [600, 1000, 1400],
  7: [750, 1300, 1700], 8: [1000, 1700, 2100], 9: [1300, 2000, 2600], 10: [1600, 2300, 3100], 11: [1900, 2900, 4100], 12: [2200, 3700, 4700],
  13: [2600, 4200, 5400], 14: [2900, 4900, 6200], 15: [3300, 5400, 7800], 16: [3800, 6100, 9800], 17: [4500, 7200, 11700],
  18: [5000, 8700, 14200], 19: [5500, 10700, 17200], 20: [6400, 13200, 22000],
};
export const BUDGET_SOURCE = "2024 rules, SRD 5.2";
/** The 2024 rules name three levels (Low, Moderate, High). Easy, medium and hard use them; deadly is our own step, High plus a quarter. */
export const DIFFICULTIES = { easy: { col: 0, mult: 1 }, medium: { col: 1, mult: 1 }, hard: { col: 2, mult: 1 }, deadly: { col: 2, mult: 1.25 } };

/** Settings: a plain name, a few terrain tips, and themed groups (a hook line and a creature pool each). */
export const SETTINGS = {
  forest: {
    tips: ["Trees block sight lines: give half cover behind trunks, and let the undergrowth count as difficult terrain.", "A fallen log or a low bank is a good place for the party to hold a line.", "Dim light under the canopy: creatures with keen smell or hearing find the party first."],
    themes: [
      { id: "wolves", w: 3, hook: "A hungry pack has been shadowing the party since noon.", pool: [["Wolf", 0.25, 5], ["Giant Wolf Spider", 0.25, 1], ["Worg", 0.5, 3], ["Dire Wolf", 1, 3], ["Werewolf", 3, 1]] },
      { id: "goblins", w: 3, hook: "Goblins have strung vines across the path and want the packs.", pool: [["Goblin Warrior", 0.25, 6], ["Worg", 0.5, 3], ["Goblin Boss", 1, 2], ["Bugbear Warrior", 1, 2], ["Bugbear Stalker", 3, 1], ["Hobgoblin Captain", 3, 1]] },
      { id: "spiders", w: 2, hook: "Webs glitter between the trunks, and something is wrapped up in them.", pool: [["Giant Wolf Spider", 0.25, 4], ["Giant Spider", 1, 4], ["Ettercap", 2, 2], ["Phase Spider", 3, 2], ["Drider", 6, 1]] },
      { id: "old-wood", w: 3, hook: "The wood itself wakes up and wants the intruders gone.", pool: [["Twig Blight", 0.125, 4], ["Needle Blight", 0.25, 4], ["Vine Blight", 0.5, 3], ["Sprite", 0.25, 2], ["Satyr", 0.5, 2], ["Dryad", 1, 1], ["Awakened Tree", 2, 2], ["Owlbear", 3, 2], ["Shambling Mound", 5, 2], ["Unicorn", 5, 1], ["Treant", 9, 1]] },
      { id: "wyrm", w: 1, hook: "Something enormous has been feeding here, and the animals have fled.", pool: [["Owlbear", 3, 2], ["Ettin", 4, 2], ["Troll", 5, 2], ["Hill Giant", 5, 2], ["Treant", 9, 2], ["Young Green Dragon", 8, 2], ["Ancient Green Dragon", 22, 1]] },
    ],
  },
  road: {
    tips: ["A wagon on its side makes a fine barricade for either side.", "Ditches and hedges on both flanks: nobody can leave the road without a cost.", "Mounted foes want open ground; a narrow bridge or a mired cart takes that away."],
    themes: [
      { id: "bandits", w: 4, hook: "A toll that nobody authorised, collected at the point of a crossbow.", pool: [["Bandit", 0.125, 6], ["Scout", 0.5, 2], ["Thug", 0.5, 2], ["Spy", 1, 1], ["Bandit Captain", 2, 2], ["Archer", 3, 1], ["Veteran", 3, 1], ["Gladiator", 5, 1]] },
      { id: "beasts", w: 2, hook: "A bleeding drover warns that something is on the road ahead.", pool: [["Boar", 0.25, 3], ["Wolf", 0.25, 3], ["Black Bear", 0.5, 2], ["Brown Bear", 1, 2], ["Lion", 1, 1], ["Giant Boar", 2, 2], ["Tiger", 1, 1]] },
      { id: "raiders", w: 3, hook: "A raiding party is hauling loot back to its war camp.", pool: [["Orc Raider", 0.5, 5], ["Ogre", 2, 2], ["Orc War Chief", 4, 1], ["Hill Giant", 5, 1], ["Troll", 5, 1]] },
      { id: "cult", w: 2, hook: "Hooded travellers share the road, and a cart of black candles trails them.", pool: [["Cultist", 0.125, 6], ["Acolyte", 0.25, 2], ["Cult Fanatic", 2, 2], ["Priest", 2, 1], ["Mage", 6, 1], ["Necromancer", 9, 1]] },
      { id: "sky", w: 2, hook: "Shadows cross the road: the herds scatter and the horses scream.", pool: [["Harpy", 1, 2], ["Griffon", 2, 2], ["Manticore", 3, 2], ["Wyvern", 6, 2], ["Chimera", 6, 2], ["Roc", 11, 1]] },
      { id: "warband", w: 1, hook: "A hired warband has made the road its own, and the guard has stopped patrolling.", pool: [["Veteran", 3, 3], ["Knight", 3, 2], ["Champion", 9, 2], ["Warlord", 12, 2], ["Archmage", 12, 1], ["Storm Giant", 13, 1]] },
    ],
  },
  cave: {
    tips: ["Low ceilings and narrow passages: big creatures squeeze, and area spells have less room.", "Stalagmites give half cover; a drop-off or an underground stream splits the room.", "Torchlight carries: foes in the dark see the party before the party sees them."],
    themes: [
      { id: "kobolds", w: 3, hook: "Kobold traps, a lot of them, and a dragon they swear is their god.", pool: [["Kobold", 0.125, 6], ["Kobold Dragonshield", 1, 2], ["Kobold Scale Sorcerer", 1, 2], ["Red Dragon Wyrmling", 4, 1], ["Young White Dragon", 6, 1]] },
      { id: "goblin-warren", w: 3, hook: "A goblin warren, its tunnels full of rope bridges and bad ideas.", pool: [["Goblin Warrior", 0.25, 6], ["Goblin Boss", 1, 2], ["Hobgoblin Warrior", 0.5, 2], ["Bugbear Warrior", 1, 2], ["Hobgoblin Captain", 3, 1], ["Ogre", 2, 1]] },
      { id: "vermin", w: 3, hook: "The floor is moving: the cave is alive with things that eat the dead.", pool: [["Giant Rat", 0.125, 6], ["Swarm of Insects", 0.5, 2], ["Giant Spider", 1, 2], ["Carrion Crawler", 2, 2], ["Ankheg", 2, 2], ["Rust Monster", 0.5, 2], ["Otyugh", 5, 1]] },
      { id: "oozes", w: 2, hook: "The cave walls glisten, and something old sleeps in the damp.", pool: [["Gray Ooze", 0.5, 3], ["Mimic", 2, 2], ["Gelatinous Cube", 2, 2], ["Ochre Jelly", 2, 2], ["Black Pudding", 4, 1], ["Gibbering Mouther", 2, 1]] },
      { id: "giants", w: 2, hook: "A giant's lair, full of stolen goods and one very light sleeper.", pool: [["Ogre", 2, 4], ["Ettin", 4, 2], ["Troll", 5, 2], ["Hill Giant", 5, 2], ["Stone Giant", 7, 1], ["Fire Giant", 9, 1], ["Hydra", 8, 1]] },
      { id: "constructs", w: 2, hook: "Old guardians still walk the halls, and they were told to let no one pass.", pool: [["Flying Sword", 0.25, 3], ["Animated Armor", 1, 3], ["Gargoyle", 2, 2], ["Helmed Horror", 4, 2], ["Flesh Golem", 5, 1], ["Shield Guardian", 7, 1], ["Clay Golem", 9, 1], ["Stone Golem", 10, 1], ["Iron Golem", 16, 1]] },
      { id: "hoard", w: 1, hook: "Gold glitters in the dark, and the hoard has an owner.", pool: [["Red Dragon Wyrmling", 4, 2], ["Young White Dragon", 6, 2], ["Young Green Dragon", 8, 2], ["Adult White Dragon", 13, 2], ["Adult Bronze Dragon", 15, 1], ["Adult Red Dragon", 17, 2], ["Ancient White Dragon", 20, 1]] },
    ],
  },
  ruins: {
    tips: ["Broken walls give cover but not shelter: ranged foes pop up and drop back.", "A collapsed floor is a gift to the cunning: let a rotten beam or a hole change the fight.", "Statues and rubble make decent hiding places; let the party roll before the fight starts."],
    themes: [
      { id: "restless", w: 4, hook: "The old garrison never left, and it still guards what is no longer there.", pool: [["Skeleton", 0.25, 5], ["Zombie", 0.25, 4], ["Ghoul", 1, 2], ["Specter", 1, 2], ["Shadow", 0.5, 2], ["Wight", 3, 1], ["Mummy", 3, 1], ["Wraith", 5, 1]] },
      { id: "squatters", w: 3, hook: "Someone has moved in: cooking fires, sentries and a flag on a broken tower.", pool: [["Bandit", 0.125, 5], ["Cultist", 0.125, 3], ["Scout", 0.5, 2], ["Thug", 0.5, 2], ["Bandit Captain", 2, 2], ["Priest", 2, 1], ["Veteran", 3, 1]] },
      { id: "stone-watchers", w: 3, hook: "The carvings turn their heads when you pass.", pool: [["Scarecrow", 1, 2], ["Animated Armor", 1, 3], ["Gargoyle", 2, 3], ["Basilisk", 3, 1], ["Gorgon", 5, 1], ["Medusa", 6, 1], ["Galeb Duhr", 6, 1], ["Stone Golem", 10, 1]] },
      { id: "haunt", w: 2, hook: "Cold spots, whispers, and a lantern that lights itself.", pool: [["Specter", 1, 3], ["Will-o'-Wisp", 2, 2], ["Banshee", 4, 2], ["Ghost", 4, 2], ["Allip", 5, 2], ["Wraith", 5, 2], ["Boneclaw", 12, 1]] },
      { id: "watcher", w: 1, hook: "A floating eye watches from the dark, and it has been waiting a long while.", pool: [["Nothic", 2, 2], ["Spectator", 3, 2], ["Grell", 3, 1], ["Shield Guardian", 7, 1], ["Mind Flayer", 7, 1], ["Beholder", 13, 1]] },
    ],
  },
  swamp: {
    tips: ["Open water, mud and reeds: treat reeds as difficult terrain and deep water as a swim.", "Fog hides the far side: creatures beyond a short distance count as lightly obscured.", "Solid footing is rare: tell the party which patches will hold, and make them choose."],
    themes: [
      { id: "lizardfolk", w: 3, hook: "Lizardfolk guard their fishing grounds, and strangers were not invited.", pool: [["Lizardfolk", 0.5, 5], ["Giant Lizard", 0.25, 2], ["Crocodile", 0.5, 2], ["Giant Constrictor Snake", 2, 1], ["Troll", 5, 1]] },
      { id: "bog-beasts", w: 3, hook: "Ripples that don't match the wind, and a smell worse than rot.", pool: [["Frog", 0, 3], ["Giant Frog", 0.25, 4], ["Giant Toad", 1, 3], ["Constrictor Snake", 0.25, 2], ["Crocodile", 0.5, 2], ["Giant Constrictor Snake", 2, 2], ["Hydra", 8, 1]] },
      { id: "drowned-dead", w: 3, hook: "The marsh gives back what it kept, one slow step at a time.", pool: [["Zombie", 0.25, 5], ["Ghoul", 1, 2], ["Ghast", 2, 2], ["Specter", 1, 1], ["Will-o'-Wisp", 2, 2], ["Wight", 3, 1], ["Ogre Zombie", 2, 2], ["Greater Zombie", 5, 1]] },
      { id: "mire", w: 2, hook: "The reeds shiver, and a pile of rotting plants stands up.", pool: [["Twig Blight", 0.125, 3], ["Vine Blight", 0.5, 3], ["Shambling Mound", 5, 3], ["Troll", 5, 2], ["Rot Troll", 9, 2], ["Otyugh", 5, 1], ["Merrow", 2, 2], ["Water Weird", 3, 1]] },
      { id: "wyrm-bog", w: 1, hook: "The water is too still, and the trees around the lair are stripped of leaves.", pool: [["Young Green Dragon", 8, 3], ["Hydra", 8, 2], ["Rot Troll", 9, 1], ["Ancient Green Dragon", 22, 1], ["Kraken", 23, 1]] },
    ],
  },
  mountains: {
    tips: ["Steep slopes: climbing costs extra movement, and a push over a ledge is a real threat.", "Cold and wind: long ranged attacks are awkward, and an exposed camp makes a miserable rest.", "A narrow pass favours the defender; make the party decide who goes first."],
    themes: [
      { id: "wolves", w: 3, hook: "Howls echo off the rock, and the answers come from three sides.", pool: [["Wolf", 0.25, 5], ["Worg", 0.5, 2], ["Dire Wolf", 1, 3], ["Saber-Toothed Tiger", 2, 2], ["Yeti", 3, 2], ["Polar Bear", 2, 2]] },
      { id: "high-beasts", w: 3, hook: "Ledges, nests and angry parents.", pool: [["Giant Goat", 0.5, 3], ["Elk", 0.25, 2], ["Harpy", 1, 2], ["Griffon", 2, 3], ["Manticore", 3, 2], ["Wyvern", 6, 2], ["Chimera", 6, 1], ["Roc", 11, 1]] },
      { id: "giants", w: 3, hook: "A giant's boulder lands on the road, and the laughter that follows is closer than it should be.", pool: [["Ogre", 2, 3], ["Ettin", 4, 2], ["Hill Giant", 5, 3], ["Stone Giant", 7, 2], ["Frost Giant", 8, 2], ["Cloud Giant", 9, 1], ["Storm Giant", 13, 1]] },
      { id: "orcs", w: 3, hook: "A war camp on the heights, and its scouts have seen you.", pool: [["Orc Raider", 0.5, 6], ["Ogre", 2, 2], ["Orc War Chief", 4, 1], ["Troll", 5, 1], ["Ettin", 4, 1]] },
      { id: "elements", w: 1, hook: "The mountain itself shifts, and the wind carries a voice.", pool: [["Magma Mephit", 0.5, 3], ["Xorn", 5, 2], ["Air Elemental", 5, 2], ["Earth Elemental", 5, 2], ["Galeb Duhr", 6, 2], ["Remorhaz", 11, 1]] },
      { id: "white-wyrm", w: 1, hook: "Frost on the stones that never melts, and bones frozen into the ice.", pool: [["Young White Dragon", 6, 3], ["Frost Giant", 8, 2], ["Adult White Dragon", 13, 2], ["Remorhaz", 11, 1], ["Ancient White Dragon", 20, 1]] },
    ],
  },
  coast: {
    tips: ["A pitching deck or slick rocks: a push, a trip or a wave can topple anyone.", "Tide and surf: a creature in the shallows is easy to reach, and a retreating one is easy to lose.", "Fog and spray make sight short; a lantern is a beacon for both sides."],
    themes: [
      { id: "pirates", w: 4, hook: "A black flag on a low ship, and a boarding party already in the rigging.", pool: [["Pirate", 1, 5], ["Bandit", 0.125, 4], ["Berserker", 2, 1], ["Bandit Captain", 2, 2], ["Spy", 1, 1], ["Veteran", 3, 1], ["Gladiator", 5, 1]] },
      { id: "shore-things", w: 3, hook: "The tide pools churn and the crab claws are bigger than they should be.", pool: [["Crab", 0, 3], ["Giant Crab", 0.125, 4], ["Crocodile", 0.5, 2], ["Giant Octopus", 1, 2], ["Hunter Shark", 2, 2], ["Chuul", 4, 1]] },
      { id: "sea-folk", w: 3, hook: "Sahuagin raiders have come ashore for the fishing fleet.", pool: [["Sahuagin Priestess", 2, 2], ["Merrow", 2, 3], ["Kuo-toa", 0.25, 4], ["Sahuagin Blademaster", 6, 1], ["Water Weird", 3, 1], ["Giant Octopus", 1, 1]] },
      { id: "drowned", w: 2, hook: "A wreck rises in the low tide, and the crew is still aboard.", pool: [["Zombie", 0.25, 5], ["Skeleton", 0.25, 4], ["Ghoul", 1, 2], ["Specter", 1, 2], ["Giant Shark Skeleton", 5, 1], ["Wraith", 5, 1], ["Banshee", 4, 1]] },
      { id: "deep", w: 1, hook: "Something very large moves under the ship, and the sea is suddenly warm.", pool: [["Water Elemental", 5, 2], ["Giant Octopus", 1, 3], ["Hunter Shark", 2, 2], ["Dragon Turtle", 17, 2], ["Kraken", 23, 1]] },
    ],
  },
  city: {
    tips: ["Rooftops, awnings and alleys: reward a climb or a jump with a real advantage.", "A watchful crowd changes everything: a brawl may bring the guard, and nobody wants that.", "Lamp light and shadow: a lantern snuffed is a lost sight line, and a spilled barrel is a slick street."],
    themes: [
      { id: "alley", w: 4, hook: "Four figures step out of an alley, and the other end is blocked too.", pool: [["Thug", 0.5, 4], ["Tough", 0.5, 4], ["Bandit", 0.125, 4], ["Spy", 1, 2], ["Bandit Captain", 2, 2], ["Assassin", 8, 1], ["Gladiator", 5, 1]] },
      { id: "cult-rite", w: 3, hook: "Chanting under a warehouse floor, and the lamps have gone out.", pool: [["Cultist", 0.125, 6], ["Cult Fanatic", 2, 2], ["Imp", 1, 1], ["Quasit", 1, 1], ["Priest", 2, 1], ["Necromancer", 9, 1], ["Vampire Spawn", 5, 1]] },
      { id: "night-prowlers", w: 3, hook: "The guard has been told to stay indoors after midnight, and the reason is circling the rooftops.", pool: [["Giant Rat", 0.125, 4], ["Swarm of Ravens", 0.25, 2], ["Wererat", 2, 2], ["Gargoyle", 2, 2], ["Doppelganger", 3, 1], ["Vampire Spawn", 5, 2], ["Vampire", 13, 1]] },
      { id: "masquerade", w: 2, hook: "A friendly face at the party is wearing someone else's.", pool: [["Noble", 0.125, 2], ["Spy", 1, 3], ["Doppelganger", 3, 2], ["Assassin", 8, 1], ["Knight", 3, 1], ["Mage", 6, 1], ["Archmage", 12, 1]] },
      { id: "arcane-quarter", w: 2, hook: "A spell has gone wrong in the old academy, and its works have gone loose.", pool: [["Flying Sword", 0.25, 3], ["Animated Armor", 1, 3], ["Homunculus", 0, 2], ["Rug of Smothering", 2, 1], ["Mimic", 2, 1], ["Mage", 6, 2], ["Shield Guardian", 7, 1], ["Necromancer", 9, 1], ["Archmage", 12, 1]] },
    ],
  },
  crypt: {
    tips: ["Sarcophagi and pillars: cover that the undead ignore and the living can't.", "Cold and quiet: give the first round to the one who hears the lid slide.", "Holy symbols and open flame make a door worth holding."],
    themes: [
      { id: "bones", w: 4, hook: "The dust is stirred, and the first rattle comes from behind the party.", pool: [["Skeleton", 0.25, 6], ["Dwarf Skeleton", 0.5, 2], ["Zombie", 0.25, 4], ["Ash Zombie", 0.25, 2], ["Ogre Zombie", 2, 2], ["Ghoul", 1, 2], ["Greater Zombie", 5, 1]] },
      { id: "hungry-dead", w: 3, hook: "Claw marks around the coffin lids: all on the inside.", pool: [["Ghoul", 1, 4], ["Ghast", 2, 3], ["Crawling Claw", 0, 3], ["Specter", 1, 2], ["Wight", 3, 2], ["Mummy", 3, 2], ["Vampire Spawn", 5, 1]] },
      { id: "restless", w: 3, hook: "Whispers read the names on the tombs, and one name is yours.", pool: [["Shadow", 0.5, 3], ["Specter", 1, 3], ["Banshee", 4, 2], ["Ghost", 4, 2], ["Flameskull", 4, 2], ["Allip", 5, 2], ["Wraith", 5, 2], ["Boneclaw", 12, 1]] },
      { id: "honour-guard", w: 2, hook: "A king's honour guard, still at its post, still obeying.", pool: [["Sword Wraith Warrior", 3, 4], ["Sword Wraith Commander", 8, 2], ["Wight", 3, 2], ["Mummy", 3, 2], ["Vampire", 13, 1], ["Lich", 21, 1]] },
      { id: "rite", w: 2, hook: "A necromancer's rite is half done, and the bodies are already moving.", pool: [["Cultist", 0.125, 4], ["Skeleton", 0.25, 4], ["Zombie", 0.25, 3], ["Ghoul", 1, 2], ["Necromancer", 9, 2], ["Vampire Spawn", 5, 1], ["Lich", 21, 1]] },
    ],
  },
  caverns: {
    tips: ["Total darkness: whoever carries light is seen first, and darkvision is worth more than armour.", "Narrow tunnels and sudden shafts: use the vertical space and let a cave-in change the plan.", "Strange fungus glow and echoes: sound travels, and so does an alarm."],
    themes: [
      { id: "ambush", w: 3, hook: "A pale shape drops from the ceiling, and the lamp goes out.", pool: [["Grimlock", 0.25, 5], ["Darkmantle", 0.5, 3], ["Quaggoth", 2, 2], ["Carrion Crawler", 2, 2], ["Hook Horror", 3, 2], ["Cloaker", 8, 1]] },
      { id: "frog-priests", w: 2, hook: "Wet footprints lead to a shrine of fish scales and a priest who prays to the dark.", pool: [["Kuo-toa", 0.25, 6], ["Grimlock", 0.25, 2], ["Chuul", 4, 1], ["Giant Octopus", 1, 1], ["Spirit Naga", 8, 1]] },
      { id: "mind-games", w: 3, hook: "Everyone hears the same quiet voice, and nobody speaks.", pool: [["Intellect Devourer", 2, 3], ["Grimlock", 0.25, 4], ["Gibbering Mouther", 2, 2], ["Nothic", 2, 2], ["Mind Flayer", 7, 2], ["Mind Flayer Arcanist", 11, 1], ["Elder Brain", 14, 1]] },
      { id: "burrowers", w: 3, hook: "The floor trembles, then opens.", pool: [["Grick", 2, 3], ["Rust Monster", 0.5, 2], ["Umber Hulk", 5, 2], ["Roper", 5, 2], ["Bulette", 5, 2], ["Otyugh", 5, 1], ["Xorn", 5, 1], ["Purple Worm", 15, 1]] },
      { id: "eyes", w: 1, hook: "Many eyes open in the dark, and every one of them knows your name.", pool: [["Spectator", 3, 3], ["Grell", 3, 2], ["Beholder", 13, 2], ["Elder Brain", 14, 1], ["Fomorian", 8, 2], ["Mind Flayer", 7, 1]] },
    ],
  },
};

// ---------------------------------------------------------------- NPC cards (our own tables)

export const NPC_SPECIES = ["human", "human", "human", "elf", "dwarf", "halfling", "gnome", "orc", "tiefling", "dragonborn", "half-orc"];
/** Roles the Forge understands (see ROLES in forge.mjs), each with a plain label. */
export const NPC_ROLES = ["innkeeper", "merchant", "guard", "priest", "smuggler", "scout", "mage", "thug", "noble", "cultist", "bandit", "druid", "sage", "veteran", "pirate", "gladiator", "healer", "apprentice", "spy", "knight", "hunter", "farmer", "thief", "sailor"];

export const NPC_QUIRKS = [
  "Never sits with their back to a door.", "Talks to a pet rat as if it were an advisor.", "Taps out a rhythm on the nearest table while thinking.",
  "Is painfully honest, even when it costs them.", "Always smells faintly of woodsmoke and cloves.", "Wears three rings and will tell you who gave each one.",
  "Misquotes proverbs, then insists they are right.", "Strikes a new heroic pose whenever they think someone is watching.", "Offers food before any conversation, and takes offence if it is refused.",
  "Counts everything out loud: coins, steps, stairs, enemies.", "Never uses a name when a nickname will do.", "Keeps a ledger of favours owed, in both directions.",
  "Whistles when nervous, and is nervous often.", "Cannot lie to a child, and so avoids them.", "Has a scar they tell a different story about every time.",
  "Pauses for a long time before answering, and often forgets the question.", "Tips every servant and thanks every guard.", "Carries a small book and writes a line about everyone they meet.",
  "Is superstitious about the number thirteen, and blushes when it comes up.", "Laughs only at jokes nobody else finds funny.", "Wears gloves indoors and will not say why.",
  "Always arrives a little early and leaves a little late.", "Hates the sound of bells.", "Speaks of far-off places they have clearly never been.",
  "Keeps a hand on their coin purse, and then pretends they don't.", "Is oddly good with animals and bad with people.", "Brags about a duel nobody saw.",
  "Gives every stranger a brief lecture on some very small subject.", "Wears an enormous hat for no reason anyone can name.", "Ends every sentence with a question mark, even statements.",
];

export const NPC_MOTIVES = [
  "Wants to pay off a debt before the next full moon.", "Hopes to find a lost sibling who left for the coast.", "Is quietly saving up to buy the shop they work in.",
  "Wants revenge on a rival who ruined their name.", "Is hiding from someone who wants an old promise kept.", "Wants to see the place their mother always sang about.",
  "Needs a rare herb to heal someone they love.", "Seeks proof that a local official is skimming the taxes.", "Wants to be taken seriously for once.",
  "Is training a successor and running out of time.", "Wants the party to deliver a letter without opening it.", "Is protecting a secret: a refugee in the cellar.",
  "Wants to prove an old story true, whatever it costs.", "Is stuck between two employers who would both ruin them.", "Hopes to leave the trade before it breaks them.",
  "Wants a long-dead mentor's last work finished.", "Is afraid of an inheritance they don't want.", "Wants the town to forgive something they did years ago.",
  "Is watching for a particular stranger to come through.", "Seeks a patron who will fund one wild idea.", "Needs an escort to a place they will not name.",
  "Wants an old rival's help, and will not ask.", "Is trying to keep a family business out of a bigger one's hands.", "Is collecting stories before they are forgotten.",
  "Wants a quiet life and is doing everything wrong to get one.", "Is waiting for a signal that has not come yet.", "Is paying for someone else's crime.",
  "Wants to earn a place in a guild that keeps rejecting them.", "Is carrying a message that is no longer true.", "Wants to learn one spell and has tried for years.",
];

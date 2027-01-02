# Diamond Dice Tavern Vault & DM Toolkit

[![Downloads](https://img.shields.io/github/downloads/diamond-dice-tavern/DDT-Vault/total?label=downloads)](https://github.com/diamond-dice-tavern/DDT-Vault/releases) [![Latest version downloads](https://img.shields.io/github/downloads/diamond-dice-tavern/DDT-Vault/latest/total?label=latest%20version)](https://github.com/diamond-dice-tavern/DDT-Vault/releases/latest)

**Free animated tokens for Foundry VTT** (v14, dnd5e): a Foundry token browser with 413 animated tokens for the official D&D monsters and SRD vehicles, 248 spell and item effects with 371 sounds, and five free adventure packs you import in one click. Find a creature, watch it move, put it on your actors or drop the whole adventure into your world. Everything for official books and adventures is free.

<p align="center">
  <img src="docs/readme/vault-demo.gif" alt="Opening the Vault from the Actors tab, browsing the animated tokens, filtering to dragons and importing a free adventure from the Toolkit" width="100%">
</p>

<p align="center">
  <a href="https://tavern.woodlandwilds.com/workshop/vault/"><img src="docs/readme/vault-demo-poster.webp" alt="Watch the longer demo of the Vault" width="70%"></a><br>
  <a href="https://tavern.woodlandwilds.com/workshop/vault/">Watch the longer demo</a>
</p>

## Install

In Foundry: **Add-on Modules › Install Module**, paste this into **Manifest URL** and press Install:

```
https://github.com/diamond-dice-tavern/DDT-Vault/releases/latest/download/module.json
```

Enable **Diamond Dice Tavern Vault** in your world, then press the **Vault** or **Toolkit** button at the top of the Actors tab. Needs Foundry VTT v14 and the dnd5e system.

## Free, for everyone

- **413 animated tokens** for the monsters of the official books and adventures, and the SRD vehicles as long top-down tokens (oars rowing, sails stirring).
- **Five free adventure packs**, imported from the Adventures tab with maps, scenes (walls, doors, lights), tokens and a setup guide: **Lost Mine of Phandelver** and **Dragon of Icespire Peak** (bring your own copy of the book), and our three starter one-shots for new GMs, **Dawnkeeper: The Sword Under Greywater**, **The Lamp Galleries of Copperhollow** and **The Horn of Brindlemoor Fair**, each with four ready heroes.
- **Spell and item effects** for Sequencer and Automated Animations, with the **Effects coverage** window that shows what each attack, save, damage and heal in your world would play. A creature attack or save with damage that matches nothing else plays a general effect chosen by its damage type (a bolt, hit or burst in its colour), listed in coverage as **General (by damage type)**.
- **DM Toolkit:** the Forge (describe an NPC, get an actor with a token), encounter and NPC decks, Scan for actors that match our art, the Automation check, the Update check, Compendium scan and Report a problem.
- No account needed, and no statistics or book text: creatures and vehicles take their statistics from your own dnd5e compendiums.

## Patreon (optional)

Members of [Diamond Dice Tavern on Patreon](https://www.patreon.com/cw/DiamondDiceTavern) link their membership in the **Patron** tab to unlock our own creations: creatures and characters we designed, premium effects made for them, and premium packs (scenes, actors, items and journal in one go). What you download stays in your world if your membership ends, and your link is kept in your own browser only. None of this is needed for the free content above, which stays free.

## In pictures

<p align="center">
  <img src="docs/readme/vault-browse.webp" alt="The Browse tab: searching for dragons, the animated token grid and an Adult Red Dragon's details" width="100%"><br>
  <em>Browse: search by name, book, adventure, type and size, and watch each token move.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-token-on-scene.webp" alt="The Adult Red Dragon token put on an actor and its placed token on a town map, with the Vault beside it" width="100%"><br>
  <em>Put it on your actors: the placed tokens change too, and the old art can be put back.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-toolkit.webp" alt="The Toolkit tab: cards for the Forge, Decks, Premium pack import, Assign players, Wards, Automation check, Effects coverage, Report a problem and Compendium scan" width="100%"><br>
  <em>The Toolkit: every GM tool in one place, with a starter guide for new GMs.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-adventures-import.webp" alt="The Adventures list filtered to starter one-shots, with The Horn of Brindlemoor Fair importing" width="100%"><br>
  <em>Adventures: free packs import straight into your world.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-effect-dragon-breath.webp" alt="A fire cone effect from the Adult Red Dragon token on a town map" width="100%"><br>
  <em>Effects: a fire cone from the Vault, played through Sequencer.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-effects-coverage.webp" alt="The Effects coverage window listing items, activities and the effect each would play" width="100%"><br>
  <em>Effects coverage: what each item in your world would play, so gaps show.</em>
</p>

<p align="center">
  <img src="docs/readme/vault-patron.webp" alt="The Patron tab: a linked membership, premium creatures and the premium packs" width="100%"><br>
  <em>Patron: premium creatures, characters and packs for members.</em>
</p>

## What is new in v0.20.0

- **A clearer window.** The first row is what most GMs come for: **Tokens**, **Adventures**, **Map packs** and **Premium**. Everything else sits under **Advanced**: **Toolkit** (GM helpers: Forge, Decks, Item tables, Assign players, Wards, Automation check, Update check, Report a problem), **Effects** (search, downloads and coverage), **Macros**, **Scan** and **Your modules**. The window reopens on the tab and Advanced entry you used last (kept in this browser only). The Actors sidebar has a third button, **Adventures**, beside Vault and Toolkit, and Report a problem has an icon in the window header.
- **Macros** (Advanced, GM only): twelve ready macros, each with a one-line description, **Add to hotbar** (makes a normal Foundry script macro in the first free slot, once) and **Copy** (the script, to edit): light a torch, teleport a token to where you click, place the party around a click, toggle darkvision, play an effect on a token, open or close the door under the cursor, draw a random encounter from a deck, roll an item table, mark a spot, hide or reveal with a shimmer, drop a light, and short rest for the party. They only touch tokens you control, check you are the GM before changing the scene, use our effects when Sequencer and the effect are there and work without them, and never write a setting.
- **Who's playing** (Random encounter and Loot generator, GM only): the Vault plans for the heroes who are actually at the table, found in this order: the dnd5e **Primary Party** (if set and it has character members), else the characters assigned to the players signed in now, else the player characters with a token on the scene you are viewing, else every player character. A line names which was used, and each hero has a tick box (name and level) and an **Add** picker for anyone else. The ticks set the party size, average level and strength for the encounter lines ("4 heroes, average level 5") and the level and Give-to list of the loot generator. Your changes last until you close or switch tabs; the list refreshes when a player signs in or out. To set a Primary Party, open the Actors tab, create a **Group** actor, add your characters as members, then right-click the group in the directory and choose **Set as Primary Party** (dnd5e). **Place party in this scene** (the same list, and the included macro of that name) asks, then you click the canvas: the ticked heroes stand around it on free squares that are not behind walls, using each character's own token; with **Move heroes already here** on (the default) tokens already on the scene move instead of being copied. **Undo place** removes the new tokens and moves the others back.
- **Name generator** (Advanced, Toolkit, GM only): ten names at a time for a people (human regions, dwarf, elf, halfling, gnome, half-orc and orc, tiefling, dragonborn) or a place (tavern, village, shop, ship), any, feminine or masculine. Click a name to copy it, pin favourites, generate more, or create a blank NPC with that name. The syllables and words are our own; a small blocklist keeps out offensive and trademarked names.
- **Macro editor and My Macros** (Advanced, Macros, GM only): write or paste a script macro in a text area with line numbers. **Check** reads it against this world without ever running it and marks each problem with its line and why: a Sequencer path that does not exist (and what is there instead), one of our effect families that is not downloaded, a module that is missing or switched off, an actor, scene or item name that is not in the world, and JavaScript syntax errors. Suggestions come as you type (Sequencer paths, our effects, common Foundry and Sequencer calls, names in your world). Warnings never stop you: **Save anyway** saves it. **Test** runs it only when you press it, after a first confirmation. Saved macros are normal Foundry macros, listed under **My Macros** apart from the included ones, each with edit, run, add to hotbar, copy and delete; an included macro can be copied to My Macros to customise it.
- **Item tables** (Advanced, Toolkit, GM only): two lists side by side, the items to pick from and the table you are building. Sort by name, type or value, search with the same autocomplete as the token search, tick **Include my compendiums** to add your own Item compendiums to the SRD item packs, add by button or drag, set price, weight and stock, and save as a Foundry RollTable, a shop journal page players can read, or both. Six starter tables (Starter shop, recommended for levels 1 to 4; Apothecary; Low-level loot; Trinkets; Travelling merchant; Spell scrolls) use free SRD items only: they name items and a rough price and point at the items already installed, and no item data is copied. They are a suggestion to get you started, not official loot rules.
- **Your compendiums, indexed once** (all tools): a few seconds after the world loads, the GM's computer quietly reads the names, types, prices, rarities and challenge ratings of the SRD and your own Item and Actor compendiums (one pack at a time, with a pause between, never whole documents) and keeps the result on that computer for a day. Item tables, Decks and the generators search it. Each search shows how old it is (for example "Indexed 3 h ago"), a **Resync my compendiums** link, and a **Stop** button while it runs (what was read so far is kept). Every result has an info icon that opens its sheet before or after you add it. The client setting **Index my compendiums** (on by default) switches it off, and **Include my compendiums** then waits, with a hint, until you turn it back on.
- **Include my compendiums in the Decks:** search and sort creatures by CR, type or name (same autocomplete) and add the ones you want to the encounter card.
- **Duplicate to customise:** the ready-made tables (starter Item tables, the encounter environments, the loot tables) are read only. Press **Duplicate to customise** for your own editable copy. Hint: "Duplicate a table to add your own items".
- **Roll a random NPC** (Forge, GM only): a button beside the Forge's text box fills the normal Forge preview with a name, role, appearance, personality, voice, what they want, a GM-only secret and a rumour, and a fitting SRD base, level and token. Create, Re-roll and Undo work as always; the card goes into the biography with the secret in the GM-only part. Options for people, names, role, attitude and level sit under the button.
- **Random encounter** (Decks, GM only): party size and level come from your player characters. Choose an environment, a target and where creatures may come from (your world, the SRD, your compendiums). The result shows counts, XP, a hook and tokens, with a live badge in words and colour: **Comfortable** (green), **Challenging** (yellow), **Hard** (red) or **Deadly** (dark red), with the numbers. The lines follow the 2024 SRD 5.2 budget, stretched by **party experience** and, if you tick **Adjust the lines for party strength** (off by default; the strength factor is always shown), by a rule of thumb for party strength (hit points, armour class, magic items). Party experience is New to the game x0.8, Seasoned x1.5, Veteran x3. A recommended enemy count warns when a fight has too few enemies and would be swarmed onto one target; creatures far above the party's level (more than 2 levels, or 5 for veterans) are flagged. **Solo boss** favours creatures with legendary actions and offers **Preview boss loot**. Swap a creature, reroll, **Add to scene** (hidden, hostile) or **Save as Deck card**.
- **Loot generator** (Advanced, Toolkit, GM only): pick a bag, crate, chest, wagon or **boss hoard**, and poor, moderate, rich or loaded, and draw coins, gear, trade goods and potions from our ready-made free-SRD tables, your own saved tables and, if ticked, your compendiums. Rich and loaded containers hold an SRD magic item of a rarity that suits the party's level; a boss hoard holds one signature item a tier above it. See every line's value and the total, reroll all or one line, **Give to** a character, **Drop as loot pile**, or copy as text. The boss hoard follows the Richness choice (twice a chest of that richness). A loot pile is made through the Item Piles module when it is active; otherwise it is a plain actor every player can open but not change (observer). A player presses Take on items and coins: their client asks the GM's client, which checks the character is theirs and that the item is still there, removes it from the pile and then gives it to the character, so two players cannot both take the same thing. **A GM must be online for players to take loot.** Items given to a D&D Beyond-linked character are marked so the next D&D Beyond import keeps them, set to CR 0 / 0 XP with a biography that says it is a loot pile.

## Features in detail

- **Tokens** (the old Browse tab): browse the tokens by book, adventure, creature type and size, and watch each one move. Start typing and the search suggests creatures, books and adventures (arrow keys and Enter work too).
- **Copy link** downloads the token into your data folder, then copies its path to paste into any token's or actor's image field.
- **Download** a token into your own data folder, where it stays even if you update or remove the Vault.
- **Put it on your actors:** actors with the creature's name come first, or search your Actors tab for any other. The old art is kept, so you can put it back.
- **Vehicles:** **Import with our art** copies the vehicle from your own dnd5e compendium into your world wearing our token, ready for riders when Rideable is installed.
- **Always current:** the token list is read live from the Vault's server, so new tokens show up without a module update (offline, the list inside the module is used). When a token is repainted, actors wearing the old version get an **Update art** button; nothing changes until you press it.
- **Scan:** one button finds every actor in your world that matches one of our creatures (also with a "(Warrior)" suffix or a trailing number), lists them with their current and our art and how many tokens are placed, and puts our art on all the ticked ones. Everything not already ours starts ticked; the old art can be put back.
- **Compendium scan** (Toolkit tab, GM only): looks through an Actor compendium for our creatures and puts our art on them, in place or on imported copies.
- **Adventures** and **Map packs** (own tabs, GM only): free and premium packs in one list (a premium row imports in place once your Patreon unlocks it); import a whole adventure into your world in one go, scenes, tokens, journal and ready-made heroes included, then follow its setup guide.
- **When a foe falls** (from v0.18.0, with Auto effects on): a hostile or secret foe at 0 hit points tips over, stops moving and is marked dead once the spell or attack that dropped it has landed, in full colour and fully visible so the party can find and loot the body; healing stands it back up. It works on every adventure and pack you have already imported, with no re-import needed (the still picture comes from our token files, the free token list or the pack's own portrait). A world setting picks Fall, Fade (the old dissolve) or Nothing.
- **Buffs and class features** (from v0.19.0, with Auto effects on): Rage, Divine Favor, Heat Metal, the energy protections (Protection from Energy, Resistance), Fire Shield, Death Ward, Levitate, Beacon of Hope and Enhance Ability show a mark on the token while they last, and Magic Weapon and Shillelagh mark the token of whoever holds the enchanted weapon. Divine Smite, Hunter's Mark, Hex, Guidance, Resistance, Bardic Inspiration, Second Wind, Action Surge, Relentless Endurance, Turn Undead and Divine Spark play their own effect and sound when used. Nothing is written to your items or characters.
- **Creature actions, gazes and more spells** (from v0.21.0, with Auto effects on): engulf, swallow, constrict, entangle, trample, touches and grips, whips and vines, webs and nets, spit, pistols and muskets, thorns, gazes, frightful presence and breath weapons have their own effects, as do Sacred Flame, Shatter, Color Spray, Chill Touch, Shocking Grasp, Ice Knife, Counterspell, Dispel Magic, Fear, Banishment, Revivify, Spiritual Weapon and others. A petrified creature shows a stone mark. Until a world downloads the new effects, a similar effect it already has plays instead.
- **More creature attacks, spells, items and traps** (from v0.21.0, with Auto effects on): swarms, crab pincers, stirges, grabs, whirlwinds, wind swipes, wisps and hurled flame; divination spells (an opening eye), Bestow Curse, Contagion, Hypnotic Pattern, the prismatic spells, Meteor Swarm, Spider Climb and Warding Bond; caltrops, ball bearings, hunting traps and poison; Stunning Strike and Flurry of Blows; dart, net, pit, gas and glyph traps. Chromatic Orb, Sorcerous Burst and Glyph of Warding play when the damage is rolled, in the colour of the damage type chosen.
- **Update check** (Toolkit tab, GM only): your Foundry, dnd5e and key module versions against the setups we have tested (`compat/tested.json`, bundled), with known problems, links and a before-you-update checklist. It only reads, and makes no network request. An optional setting (off by default) shows one notice per problem when the world loads.
- **Your modules:** a checklist of what the Vault can use in your world.
- **Premium** (the old Patron tab): link your Patreon to unlock our own creatures and characters, for members of Diamond Dice Tavern. What you download stays yours if your membership ends. Everything for official books and adventures stays free in Browse.

Actors imported from D&D Beyond get their art back from it on the next import: apply ours again afterwards.

## Decks (GM only)

The **Decks** tab draws an encounter card for a setting (forest, road, cave, ruins, swamp, mountains, coast, city, crypt, deep caverns), a party level and size, and a difficulty. The XP budget follows the 2024 rules (SRD 5.2): easy, medium and hard use its Low, Moderate and High columns, and deadly is High plus a quarter. A card is a themed group of SRD creatures with a hook and a terrain tip. **Drop on scene** asks you to click a point, imports the creatures from your own dnd5e compendium into a *Vault Encounters* folder with our art, and places the tokens in a loose cluster; **Add to combat** adds them to the scene's combat. The NPC deck draws named NPCs with a quirk and a motive, and **Make actor** builds one through the Forge. The tables are ours; statistics always come from your own compendium.

The encounter deck draws from your own creatures: your world NPC actors first, then every Actor compendium you have (D&D Beyond monster packs, other modules), then the SRD pack `dnd5e.actors24`. Each theme finds creatures by type, subtype, habitat and CR (plus a few generic name words), read once per window from the pack indexes only (use **Rescan sources** after adding some, and switch any source off under *Choose sources*); our fixed SRD list is the fallback when yours is thin. Creatures we hold an animated token for are strongly preferred, matched the same way as the Scan tab (aliases, a "(Warrior)" suffix, a trailing number), and **Only creatures with our animated tokens** (on by default) keeps to them, saying so when too few fit. On a drop, a world actor is used as it is (our token goes on its placed token only if it still has Foundry's default art); a compendium creature is copied into *Vault Encounters* wearing our art, with its previous art kept in the flag. Compendiums, D&D Beyond ones included, are only read. Each drawn creature has a **Use our token art** box (ticked when we matched it, unticked and kept as theirs if you clear it), a **Choose art…** button when nothing matched (it searches our catalog like the Browse tab, and the pick is remembered for that name), or the Scan tab's *Ours* badge when it already wears our art (a drop leaves it alone). After a drop, the *Placed* list offers **Apply our art…** for any creature that did not get ours; the previous art is kept so it can be restored.

## SRD art, automatically

The Vault registers a Compendium Art mapping (module.json flag `compendiumArtMappings`, file `data/srd-art.json`), so creatures dragged out of the dnd5e SRD packs (`dnd5e.monsters`, `dnd5e.actors24`) arrive wearing our portrait and animated token, with our scale and rotation lock, and no Vault code runs. **One step first:** dnd5e ships its own token art for the same creatures and core lists the system above modules, so the system's art wins until you open Game Settings › Core › Configure Compendium Art, move Diamond Dice Tavern Vault above D&D Fifth Edition, save and reload (or untick dnd5e's tokens and portraits there). The Toolkit's SRD monster art card does the move for you after a confirm, shows whether ours is first, and has an Undo that restores the order it saved. The same window switches ours off. Trade-off: core accepts hosted https addresses, so the art streams from our bucket (files are named by their content and never change) and needs a connection; use the Browse tab's Download or Apply when you want copies in your own data folder. The mapping is pinned to the token revisions of the release. To regenerate it: `node tools/srd-ids.mjs` (needs Foundry installed; only when dnd5e adds creatures), then `node tools/gen-srd-art.mjs` (`--check` tells whether it is current).

## Automation check

In the Toolkit tab, the GM can open an Automation check. It compares your Midi QOL, Dynamic Active Effects, Automated Animations and their helper modules, plus 15 of their settings, with a setup we run on Foundry v14 and dnd5e 5.3, and gives a reason for each difference. Export saves your current values to a file. Apply recommended lists exactly what will change and waits for your confirm; it only changes world settings of modules you have enabled, and Undo puts the old values back unless you changed them again since. Only the settings named in the check are read or written. It is a starting point, not a rule: if you like confirming each roll yourself, keep your own values. It has not been tested on dnd5e 6 with every module version, so export first.

## Report a problem

In the Toolkit tab, the GM can press Report a problem. It gathers the Foundry, system and module versions, the active module ids and versions, and the last 10 errors from our modules (kept in memory only, never saved). Web addresses, hostnames, IP addresses, file paths and keys are removed, and you see and can edit everything before pressing a button. Open GitHub issue opens a prefilled issue form (a long report is copied to the clipboard instead, with a note); Copy for Discord copies the text for our support forum. Nothing is sent by the module itself. The Toolkit also shows a Known issues card from a public list at vault.woodlandwilds.com/known-issues.json, limited to the modules and versions you have; if the list is missing, nothing is shown. The manifest sets `bugs` and `flags.allowBugReporter`, so the League Bug Reporter module can file issues too.

## What ships here

Our own token art, and each creature's name, book and adventure, used only to find your own actors. No statistics or book text: imported vehicles take their statistics from your own dnd5e system.

## Community and support

Questions, bug reports and table stories: join our public [Discord](https://discord.gg/UVyg8mTKn), or open an issue here. Everything for official adventures is free, and stays free. If you'd like to keep it coming, you can support us on [Patreon](https://www.patreon.com/cw/DiamondDiceTavern).

## License

Code: MIT (`LICENSE`). Token art: free to use in your games, not for resale or redistribution (`LICENSE-CONTENT.md`). Effects: see `LICENSE-EFFECTS.md`.

Diamond Dice Tavern Vault is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

## Adventures library

The Toolkit tab (GM only) lists every pack of the free index (`packs/free/index.json`) with its thumbnail, category, size, description and state (not imported, imported at a revision, update available), and imports or updates it from the Vault, with Assign players when the pack ships ready-made characters. Optional index fields: `category` (`starter`, `official`), `description`, `sizeMB`, `order`, `pregens`. Lost Mine of Phandelver comes to this library as an `official` pack; the old separate Lost Mine of Phandelver module is retired and archived, and if it is still active in a world the card shows a one-line note saying so.

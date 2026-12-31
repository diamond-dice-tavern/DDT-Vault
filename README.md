# Diamond Dice Tavern Vault & DM Toolkit

[![Downloads](https://img.shields.io/github/downloads/diamond-dice-tavern/DDT-Vault/total?label=downloads)](https://github.com/diamond-dice-tavern/DDT-Vault/releases) [![Latest version downloads](https://img.shields.io/github/downloads/diamond-dice-tavern/DDT-Vault/latest/total?label=latest%20version)](https://github.com/diamond-dice-tavern/DDT-Vault/releases/latest)

Free animated token art for official D&D monsters and SRD vehicles, for Foundry VTT v14 and dnd5e.

<p align="center">
  <img src="docs/readme/vault-browse.webp" alt="The Vault's Browse tab: search suggestions for creatures and books, the token grid and a Storm Giant's details" width="100%">
</p>

- **Browse** the tokens by book, adventure, creature type and size, and watch each one move. Start typing and the search suggests creatures, books and adventures (arrow keys and Enter work too).
- **Copy link** downloads the token into your data folder, then copies its path to paste into any token's or actor's image field.
- **Download** a token into your own data folder, where it stays even if you update or remove the Vault.
- **Put it on your actors:** actors with the creature's name come first, or search your Actors tab for any other. The old art is kept, so you can put it back.
- **Vehicles:** the SRD ships and the Apparatus of the Crab as long, animated top-down tokens (oars rowing, sails stirring). **Import with our art** copies the vehicle from your own dnd5e compendium into your world wearing our token, ready for riders when Rideable is installed.
- **Always current:** the token list is read live from the Vault's server, so new tokens show up without a module update (offline, the list inside the module is used). When a token is repainted, actors wearing the old version get an **Update art** button; nothing changes until you press it.
- **Scan:** one button finds every actor in your world that matches one of our creatures (also with a "(Warrior)" suffix or a trailing number), lists them with their current and our art and how many tokens are placed, and puts our art on all the ticked ones. Everything not already ours starts ticked; the old art can be put back.
- **Adventures** (Toolkit tab, GM only): import a whole adventure into your world in one go, scenes, tokens, journal and ready-made heroes included. Out now: **Dawnkeeper**, our free starter one-shot for a first-time GM. Coming next: **Lost Mine of Phandelver** (maps, scenes and tokens; bring your own copy of the book), which replaces our old separate Lost Mine module.
- **Update check** (Toolkit tab, GM only): your Foundry, dnd5e and key module versions against the setups we have tested (`compat/tested.json`, bundled), with known problems, links and a before-you-update checklist. It only reads, and makes no network request. An optional setting (off by default) shows one notice per problem when the world loads.
- **Your modules:** a checklist of what the Vault can use in your world.
- **Patron:** link your Patreon to unlock our own creatures and characters, for members of Diamond Dice Tavern. What you download stays yours if your membership ends. Everything for official books and adventures stays free in Browse.

<p align="center">
  <img src="docs/readme/vault-patron.webp" alt="The Vault's Patron tab: the membership card, a creatures and characters switch, and our premium tokens" width="100%">
</p>

Actors imported from D&D Beyond get their art back from it on the next import: apply ours again afterwards.

Scanning compendiums comes in a later version.

## Decks (GM only)

The **Decks** tab draws an encounter card for a setting (forest, road, cave, ruins, swamp, mountains, coast, city, crypt, deep caverns), a party level and size, and a difficulty. The XP budget follows the 2024 rules (SRD 5.2): easy, medium and hard use its Low, Moderate and High columns, and deadly is High plus a quarter. A card is a themed group of SRD creatures with a hook and a terrain tip. **Drop on scene** asks you to click a point, imports the creatures from your own dnd5e compendium into a *Vault Encounters* folder with our art, and places the tokens in a loose cluster; **Add to combat** adds them to the scene's combat. The NPC deck draws named NPCs with a quirk and a motive, and **Make actor** builds one through the Forge. The tables are ours; statistics always come from your own compendium.

The encounter deck draws from your own creatures: your world NPC actors first, then every Actor compendium you have (D&D Beyond monster packs, other modules), then the SRD pack `dnd5e.actors24`. Each theme finds creatures by type, subtype, habitat and CR (plus a few generic name words), read once per window from the pack indexes only (use **Rescan sources** after adding some, and switch any source off under *Choose sources*); our fixed SRD list is the fallback when yours is thin. Creatures we hold an animated token for are strongly preferred, matched the same way as the Scan tab (aliases, a "(Warrior)" suffix, a trailing number), and **Only creatures with our animated tokens** (on by default) keeps to them, saying so when too few fit. On a drop, a world actor is used as it is (our token goes on its placed token only if it still has Foundry's default art); a compendium creature is copied into *Vault Encounters* wearing our art, with its previous art kept in the flag. Compendiums, D&D Beyond ones included, are only read. Each drawn creature has a **Use our token art** box (ticked when we matched it, unticked and kept as theirs if you clear it), a **Choose art…** button when nothing matched (it searches our catalog like the Browse tab, and the pick is remembered for that name), or the Scan tab's *Ours* badge when it already wears our art (a drop leaves it alone). After a drop, the *Placed* list offers **Apply our art…** for any creature that did not get ours; the previous art is kept so it can be restored.

## SRD art, automatically

The Vault registers a Compendium Art mapping (module.json flag `compendiumArtMappings`, file `data/srd-art.json`), so creatures dragged out of the dnd5e SRD packs (`dnd5e.monsters`, `dnd5e.actors24`) arrive wearing our portrait and animated token, with our scale and rotation lock, and no Vault code runs. **One step first:** dnd5e ships its own token art for the same creatures and core lists the system above modules, so the system's art wins until you open Game Settings › Core › Configure Compendium Art, move Diamond Dice Tavern Vault above D&D Fifth Edition, save and reload (or untick dnd5e's tokens and portraits there). The Toolkit's SRD monster art card does the move for you after a confirm, shows whether ours is first, and has an Undo that restores the order it saved. The same window switches ours off. Trade-off: core accepts hosted https addresses, so the art streams from our bucket (files are named by their content and never change) and needs a connection; use the Browse tab's Download or Apply when you want copies in your own data folder. The mapping is pinned to the token revisions of the release. To regenerate it: `node tools/srd-ids.mjs` (needs Foundry installed; only when dnd5e adds creatures), then `node tools/gen-srd-art.mjs` (`--check` tells whether it is current).

## Automation check

In the Toolkit tab, the GM can open an Automation check. It compares your Midi QOL, Dynamic Active Effects, Automated Animations and their helper modules, plus 15 of their settings, with a setup we run on Foundry v14 and dnd5e 5.3, and gives a reason for each difference. Export saves your current values to a file. Apply recommended lists exactly what will change and waits for your confirm; it only changes world settings of modules you have enabled, and Undo puts the old values back unless you changed them again since. Only the settings named in the check are read or written. It is a starting point, not a rule: if you like confirming each roll yourself, keep your own values. It has not been tested on dnd5e 6 with every module version, so export first.

## Report a problem

In the Toolkit tab, the GM can press Report a problem. It gathers the Foundry, system and module versions, the active module ids and versions, and the last 10 errors from our modules (kept in memory only, never saved). Web addresses, hostnames, IP addresses, file paths and keys are removed, and you see and can edit everything before pressing a button. Open GitHub issue opens a prefilled issue form (a long report is copied to the clipboard instead, with a note); Copy for Discord copies the text for our support forum. Nothing is sent by the module itself. The Toolkit also shows a Known issues card from a public list at vault.woodlandwilds.com/known-issues.json, limited to the modules and versions you have; if the list is missing, nothing is shown. The manifest sets `bugs` and `flags.allowBugReporter`, so the League Bug Reporter module can file issues too.

## Install

In Foundry: **Add-on Modules › Install Module**, paste the manifest link from the latest release into **Manifest URL**, and press Install. Enable it in your world, then open the **Vault** button at the top of the Actors tab.

## What ships here

Our own token art, and each creature's name, book and adventure, used only to find your own actors. No statistics or book text: imported vehicles take their statistics from your own dnd5e system.

## Support

Everything for official adventures is free, and stays free. If you'd like to keep it coming, you can support us on [Patreon](https://www.patreon.com/cw/DiamondDiceTavern).

## License

Code: MIT (`LICENSE`). Token art: free to use in your games, not for resale or redistribution (`LICENSE-CONTENT.md`).

Diamond Dice Tavern Vault is unofficial Fan Content permitted under the Fan Content Policy. Not approved/endorsed by Wizards. Portions of the materials used are property of Wizards of the Coast. ©Wizards of the Coast LLC.

## Adventures library

The Toolkit tab (GM only) lists every pack of the free index (`packs/free/index.json`) with its thumbnail, category, size, description and state (not imported, imported at a revision, update available), and imports or updates it from the Vault, with Assign players when the pack ships ready-made characters. Optional index fields: `category` (`starter`, `official`), `description`, `sizeMB`, `order`, `pregens`. Lost Mine of Phandelver comes to this library as an `official` pack; the old separate Lost Mine of Phandelver module is retired and archived, and if it is still active in a world the card shows a one-line note saying so.

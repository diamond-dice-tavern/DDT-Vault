// Lint rules for the module (browser code inside Foundry), its tests and tools (Node).
import js from "@eslint/js";
import globals from "globals";

// Globals Foundry v14 and dnd5e put on window. Add one here only after checking it exists in the installed source.
const foundry = Object.fromEntries(["game", "ui", "Hooks", "foundry", "CONFIG", "CONST", "canvas", "fromUuid", "fromUuidSync",
  "Folder", "Scene", "Actor", "Item", "JournalEntry", "ChatMessage", "Roll", "getDocumentClass", "_loc"].map((g) => [g, "readonly"]));

export default [
  { ignores: ["node_modules/", "module/packs/"] },
  js.configs.recommended,
  {
    files: ["module/**/*.mjs"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.browser, ...foundry } },
  },
  {
    // The Patreon sign-in service runs on Cloudflare Workers (web-standard globals, no Foundry).
    files: ["worker/**/*.mjs"],
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.serviceworker } },
  },
  {
    files: ["test/**/*.mjs", "tools/**/*.mjs", "eslint.config.mjs"],
    // Tests build their own stand-ins for Foundry's globals.
    languageOptions: { ecmaVersion: 2024, sourceType: "module", globals: { ...globals.node, ...Object.fromEntries(Object.keys(foundry).map((g) => [g, "writable"])) } },
  },
  {
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", varsIgnorePattern: "^_", caughtErrors: "none" }],
      eqeqeq: ["error", "smart"],
      "no-implicit-globals": "error",
      "no-var": "error",
      "prefer-const": "error",
    },
  },
];

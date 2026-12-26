import { loadExplainers } from "./explainers.ts";

const [root, ...rest] = process.argv.slice(2);
if (!root || rest.length) throw new Error("Usage: node scripts/validate-explainers.ts DIRECTORY");
console.log(`Validated ${(await loadExplainers(root)).size} explainer pages.`);

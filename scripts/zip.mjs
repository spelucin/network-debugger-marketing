// Packages the built extension into the store-upload zip.
//
//   npm run zip   → npm run build, then release/network-decoder-vX.Y.Z.zip
//
// The archive mirrors dist/ at its root (manifest.json, background.js,
// content-*.js, sidepanel.html, options.html, assets/, fonts/, icons/) —
// Chrome Web Store uploads require the manifest at the zip top level.
import { mkdirSync, readFileSync, rmSync } from "node:fs";
import { resolve, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { execSync } from "node:child_process";
import zip from "bestzip";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const dist = resolve(root, "dist");
const outDir = resolve(root, "release");

// Build before reading the manifest so clean checkouts work and the artifact
// name always matches the package being uploaded.
execSync("node scripts/build.mjs", { cwd: root, stdio: "inherit" });

const manifest = JSON.parse(readFileSync(resolve(dist, "manifest.json"), "utf8"));
const version = manifest.version;
const name = `network-decoder-v${version}.zip`;
const destination = resolve(outDir, name);

mkdirSync(outDir, { recursive: true });
rmSync(destination, { force: true });

const sources = [
  "manifest.json",
  "background.js",
  "content-main.js",
  "content-relay.js",
  "sidepanel.html",
  "options.html",
  "assets",
  "fonts",
  "icons",
];

await zip({ source: sources, destination, cwd: dist });

console.log(`✓ ${name} → ${destination}`);

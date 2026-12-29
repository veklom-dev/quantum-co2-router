import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, "..", "dist-landing");

fs.rmSync(outDir, { recursive: true, force: true });
fs.mkdirSync(outDir, { recursive: true });

for (const entry of fs.readdirSync(__dirname, { withFileTypes: true })) {
  if (entry.name === "build.mjs") continue;
  const src = path.join(__dirname, entry.name);
  const dst = path.join(outDir, entry.name);
  fs.cpSync(src, dst, { recursive: true });
}

const required = ["index.html", "main.js", "style.css", "kit/veklom-ecosystem-kit.js", "kit/veklom-ecosystem-kit.css"];
for (const rel of required) {
  const full = path.join(outDir, rel);
  if (!fs.existsSync(full)) {
    throw new Error(`Missing build output: ${full}`);
  }
}

console.log(`Built static landing cleanly -> ${outDir}`);

import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const manifest = readFileSync("public/manifest.json", "utf8");
JSON.parse(manifest);

const compiler = spawnSync(process.execPath, ["node_modules/typescript/bin/tsc"], {
  stdio: "inherit",
});
if (compiler.error) throw compiler.error;
if (compiler.status !== 0) process.exit(compiler.status ?? 1);

writeFileSync("dist/manifest.json", manifest);
console.info("Built extension in dist/");

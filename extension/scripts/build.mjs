import { spawnSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";

const manifest = readFileSync("public/manifest.json", "utf8");
JSON.parse(manifest);
const hostManifest = JSON.parse(readFileSync(
  new URL("../../tools/native-host-macos/manifest.template.json", import.meta.url), "utf8",
));
const hostName = process.env.DAYTRACE_NATIVE_HOST ?? hostManifest.name;
if (!/^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/.test(hostName) || hostName.trim() !== hostName) {
  throw new Error("DAYTRACE_NATIVE_HOST must be a valid native messaging host name or disabled");
}

const compiler = spawnSync(process.execPath, ["node_modules/typescript/bin/tsc"], {
  stdio: "inherit",
});
if (compiler.error) throw compiler.error;
if (compiler.status !== 0) process.exit(compiler.status ?? 1);

writeFileSync("dist/manifest.json", manifest);
writeFileSync("dist/native-host-config.js", `export const nativeHostName = ${JSON.stringify(hostName === "disabled" ? null : hostName)};\n`);
console.info("Built extension in dist/");

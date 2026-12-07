import { spawnSync } from "node:child_process";
import { cpSync, lstatSync, readFileSync, rmSync, writeFileSync } from "node:fs";

JSON.parse(readFileSync("public/manifest.json", "utf8"));
const variant = process.argv[2];
if (variant !== undefined && variant !== "--dev" && variant !== "--prod") {
  throw new Error("Expected --dev or --prod");
}
const production = variant === "--prod";
const outDir = production ? "dist-prod" : "dist";
const { name: developmentHost } = JSON.parse(readFileSync(
  new URL("../../tools/native-host-macos/manifest.template.json", import.meta.url), "utf8",
));
const { name: productionHost } = JSON.parse(readFileSync(
  new URL("../../contracts/native-messaging/windows-host.template.json", import.meta.url), "utf8",
));
const defaultHost = production ? productionHost : developmentHost;
const hostName = (variant === undefined ? process.env.DAYTRACE_NATIVE_HOST : undefined) ?? defaultHost;
if (!/^[a-z0-9_]+(?:\.[a-z0-9_]+)*$/.test(hostName) || hostName.trim() !== hostName) {
  throw new Error("DAYTRACE_NATIVE_HOST must be a valid native messaging host name or disabled");
}

if (production) {
  const output = new URL("../dist-prod", import.meta.url);
  if (lstatSync(output, { throwIfNoEntry: false })?.isSymbolicLink()) {
    throw new Error("dist-prod must be a regular output directory");
  }
  rmSync(output, { recursive: true, force: true });
}

const compiler = spawnSync(process.execPath, ["node_modules/typescript/bin/tsc", "--outDir", outDir], {
  stdio: "inherit",
});
if (compiler.error) throw compiler.error;
if (compiler.status !== 0) process.exit(compiler.status ?? 1);

const hostMode = hostName === productionHost ? "production" : hostName === developmentHost ? "development" : null;
cpSync("public", outDir, { recursive: true });
writeFileSync(`${outDir}/native-host-config.js`,
  `export const nativeHostName = ${JSON.stringify(hostName === "disabled" ? null : hostName)};\n` +
  `export const nativeHostMode = ${JSON.stringify(hostMode)};\n`);
console.info(`Built extension in ${outDir}/`);

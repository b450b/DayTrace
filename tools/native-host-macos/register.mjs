import { constants, accessSync, linkSync, lstatSync, mkdirSync, readFileSync,
  renameSync, rmdirSync, unlinkSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { fileURLToPath } from "node:url";

function stat(path) {
  return lstatSync(path, { throwIfNoEntry: false });
}

function shellQuote(value) {
  return "'" + value.replaceAll("'", "'\\''") + "'";
}

function register([action, extensionId, nodePath]) {
  const userDataDir = process.env.DAYTRACE_CHROME_USER_DATA_DIR ??
    join(homedir(), "Library/Application Support/Google/Chrome");
  if (!isAbsolute(userDataDir)) throw new Error("DAYTRACE_CHROME_USER_DATA_DIR must be absolute");

  const template = JSON.parse(readFileSync(new URL("./manifest.template.json", import.meta.url), "utf8"));
  const directory = join(userDataDir, "NativeMessagingHosts");
  const manifestPath = join(directory, template.name + ".json");
  const launcherPath = join(directory, template.name + ".launcher");
  const lock = join(directory, "." + template.name + ".registration");
  const host = fileURLToPath(new URL("./host.mjs", import.meta.url));
  const prefix = "#!/bin/sh\n# DayTrace development native messaging launcher\nexec ";
  const suffix = ` ${shellQuote(host)} ${shellQuote(manifestPath)} "$@"\n`;
  const validExtensionId = id => typeof id === "string" && id.length === 32 && /^[a-p]{32}$/u.test(id);

  if (action === "install") {
    if (!validExtensionId(extensionId)) throw new Error("Invalid Extension ID (expected 32 letters a–p)");
    if (Number(process.versions.node.split(".")[0]) < 22) throw new Error("Node.js 22+ is required");
    for (const file of [host, fileURLToPath(new URL("./framing.mjs", import.meta.url)),
      fileURLToPath(new URL("../../extension/dist/native-protocol.js", import.meta.url)),
      fileURLToPath(new URL("../../extension/dist/context.js", import.meta.url))]) {
      if (!stat(file)?.isFile()) throw new Error(`Required file is missing: ${file}. Run npm run build in extension/.`);
    }
    mkdirSync(directory, { recursive: true, mode: 0o700 });
  } else if (action !== "uninstall") {
    throw new Error("Expected install or uninstall");
  } else if (!stat(directory)) {
    console.info("DayTrace development registration is already absent.");
    return;
  }

  function checkOwnership() {
    const manifest = stat(manifestPath);
    const launcher = stat(launcherPath);
    if (manifest) {
      const config = manifest.isFile() ? JSON.parse(readFileSync(manifestPath, "utf8")) : {};
      const origin = config?.allowed_origins?.[0];
      if (Object.keys(config ?? {}).length !== Object.keys(template).length ||
          config.name !== template.name || config.description !== template.description ||
          config.type !== template.type || config.path !== launcherPath ||
          !Array.isArray(config.allowed_origins) || config.allowed_origins.length !== 1 ||
          typeof origin !== "string" || !origin.startsWith("chrome-extension://") ||
          !origin.endsWith("/") || !validExtensionId(origin.slice(19, -1))) {
        throw new Error(`Refusing to change an unowned registration: ${manifestPath}`);
      }
    }
    if (launcher) {
      const script = launcher.isFile() ? readFileSync(launcherPath, "utf8") : "";
      if (!script.startsWith(prefix) || !script.endsWith(suffix)) {
        throw new Error(`Refusing to change an unowned launcher: ${launcherPath}`);
      }
    }
    return { manifest, launcher };
  }

  function publish(path, value, mode, existing) {
    const temporary = join(lock, "new");
    writeFileSync(temporary, value, { mode, flag: "wx" });
    if (existing) renameSync(temporary, path);
    else {
      linkSync(temporary, path);
      unlinkSync(temporary);
    }
  }

  mkdirSync(lock, { mode: 0o700 });
  try {
    const { manifest, launcher } = checkOwnership();
    if (action === "install") {
      const origin = `chrome-extension://${extensionId}/`;
      publish(launcherPath, prefix + shellQuote(nodePath) + suffix, 0o700, launcher);
      const config = { ...template, path: launcherPath, allowed_origins: [origin] };
      publish(manifestPath, JSON.stringify(config, null, 2) + "\n", 0o600, manifest);
      checkOwnership();
      accessSync(launcherPath, constants.X_OK);
      console.info(`Installed ${manifestPath}\nLauncher: ${launcherPath}\nAllowed origin: ${origin}`);
    } else {
      if (manifest) unlinkSync(manifestPath);
      if (launcher) unlinkSync(launcherPath);
      console.info(manifest || launcher ? `Removed DayTrace development registration: ${manifestPath}` :
        "DayTrace development registration is already absent.");
    }
  } finally {
    const temporary = join(lock, "new");
    if (stat(temporary)) unlinkSync(temporary);
    rmdirSync(lock);
  }
}

try {
  register(process.argv.slice(2));
} catch (error) {
  console.error(`[DayTrace registration] ${error.message}`);
  process.exitCode = 1;
}

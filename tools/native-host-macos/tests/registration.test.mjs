import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { constants, accessSync, existsSync, mkdirSync, mkdtempSync, readFileSync,
  rmSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { encodeFrame } from "../framing.mjs";

const template = JSON.parse(readFileSync(new URL("../manifest.template.json", import.meta.url), "utf8"));
const extensionId = "a".repeat(32);

function profile(t) {
  const root = mkdtempSync(join(tmpdir(), "daytrace profile's "));
  t.after(() => rmSync(root, { recursive: true }));
  const copiedNode = join(root, "Node's bin");
  symlinkSync(process.execPath, copiedNode);
  const directory = join(root, "NativeMessagingHosts");
  function run(script, args = [], overrides = {}) {
    const result = spawnSync(fileURLToPath(new URL(`../${script}.sh`, import.meta.url)), args, {
      cwd: root, encoding: "utf8", timeout: 3_000,
      env: { ...process.env, DAYTRACE_CHROME_USER_DATA_DIR: root, DAYTRACE_NODE: copiedNode, ...overrides },
    });
    assert.ifError(result.error);
    return result;
  }
  return {
    directory, run,
    manifest: join(directory, template.name + ".json"),
    launcher: join(directory, template.name + ".launcher"),
  };
}

test("install writes JSON and an executable launcher that works without terminal PATH; reinstall is idempotent", t => {
  const p = profile(t);
  for (let run = 0; run < 2; run++) {
    const install = p.run("install", [extensionId]);
    assert.equal(install.status, 0, install.stderr);
  }
  const config = JSON.parse(readFileSync(p.manifest, "utf8"));
  assert.deepEqual(config, {
    ...template, path: p.launcher, allowed_origins: [`chrome-extension://${extensionId}/`],
  });
  assert.doesNotThrow(() => accessSync(p.launcher, constants.X_OK));
  const result = spawnSync(p.launcher, config.allowed_origins, { env: { PATH: "" }, timeout: 3_000 });
  assert.ifError(result.error);
  assert.equal(result.status, 0, result.stderr.toString());
  assert.equal(result.stdout.length, 0);
  assert.match(result.stderr.toString(), /Process started/);
});

test("install rejects invalid IDs, a missing interpreter and a relative profile directory", t => {
  const p = profile(t);
  const invalid = p.run("install", ["q".repeat(32)]);
  assert.notEqual(invalid.status, 0);
  assert.match(invalid.stderr, /Invalid Extension ID/);
  const missing = p.run("install", [extensionId], { DAYTRACE_NODE: join(p.directory, "missing") });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /missing or not executable/);
  const wrongProgram = p.run("install", [extensionId], { DAYTRACE_NODE: "/usr/bin/true" });
  assert.notEqual(wrongProgram.status, 0);
  assert.match(wrongProgram.stderr, /not Node.js/);
  const relative = p.run("install", [extensionId], { DAYTRACE_CHROME_USER_DATA_DIR: "relative" });
  assert.notEqual(relative.status, 0);
  assert.equal(existsSync(p.directory), false);
});

test("install and uninstall preserve a foreign manifest, launcher and symlink", t => {
  const p = profile(t);
  mkdirSync(p.directory);
  writeFileSync(p.manifest, JSON.stringify({ ...template, path: "/some/other/executable" }));
  for (const [script, args] of [["install", [extensionId]], ["uninstall", []]]) {
    const result = p.run(script, args);
    assert.notEqual(result.status, 0);
    assert.match(result.stderr, /unowned registration/);
  }
  assert.equal(existsSync(p.launcher), false);
  rmSync(p.manifest);
  const other = join(p.directory, "another-host");
  writeFileSync(other, "untouched");
  symlinkSync(other, p.launcher);
  assert.notEqual(p.run("install", [extensionId]).status, 0);
  assert.notEqual(p.run("uninstall").status, 0);
  assert.equal(readFileSync(other, "utf8"), "untouched");
});

test("uninstall removes only its registration and launcher; repeating it succeeds", t => {
  const p = profile(t);
  assert.equal(p.run("uninstall").status, 0);
  assert.equal(p.run("install", [extensionId]).status, 0);
  const other = join(p.directory, "com.daytrace.browser_host.json");
  writeFileSync(other, "untouched");
  for (let run = 0; run < 2; run++) assert.equal(p.run("uninstall").status, 0);
  assert.equal(existsSync(p.manifest), false);
  assert.equal(existsSync(p.launcher), false);
  assert.equal(readFileSync(other, "utf8"), "untouched");
});

test("reinstall changes the one accepted Chrome origin", t => {
  const p = profile(t);
  const newId = "p".repeat(32);
  assert.equal(p.run("install", [extensionId]).status, 0);
  assert.equal(p.run("install", [newId]).status, 0);
  const result = spawnSync(p.launcher, [`chrome-extension://${extensionId}/`], {
    input: encodeFrame({}), timeout: 3_000,
  });
  assert.ifError(result.error);
  assert.equal(result.status, 1);
  assert.match(result.stderr.toString(), /Extension origin rejected/);
  assert.deepEqual(JSON.parse(readFileSync(p.manifest, "utf8")).allowed_origins, [`chrome-extension://${newId}/`]);
});

import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readdirSync, readFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("production builds into its own directory with the Windows host even amid a development override", async () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const developmentConfig = read("../dist/native-host-config.js");
  execFileSync(process.execPath, ["scripts/build.mjs", "--prod"], {
    cwd: fileURLToPath(new URL("../", import.meta.url)),
    env: { ...process.env, DAYTRACE_NATIVE_HOST: "com.daytrace.browser_host.dev" },
    timeout: 15_000,
  });
  const { nativeHostName, nativeHostMode } = await import("../dist-prod/native-host-config.js");
  assert.equal(nativeHostName, "com.daytrace.browser_host");
  assert.equal(nativeHostMode, "production");
  assert.equal(read("../dist/native-host-config.js"), developmentConfig);
  assert.deepEqual(JSON.parse(read("../dist-prod/manifest.json")), JSON.parse(read("../public/manifest.json")));
  const artifact = readdirSync(new URL("../dist-prod/", import.meta.url));
  assert.ok(artifact.includes("service-worker.js"));
  for (const name of artifact) {
    assert.match(name, /^(manifest\.json|[a-z-]+\.js)$/u);
    assert.doesNotMatch(read("../dist-prod/" + name), /com\.daytrace\.browser_host\.dev|(?:\/Users\/|[A-Z]:\\Users\\)|(?:from\s+["']node:|node_modules)/u);
  }
});

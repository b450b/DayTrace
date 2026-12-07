import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import test from "node:test";
import { fileURLToPath } from "node:url";

test("production builds into its own directory with the Windows host even amid a development override", async () => {
  const read = path => readFileSync(new URL(path, import.meta.url), "utf8");
  const developmentConfig = read("../dist/native-host-config.js");
  const output = new URL("../dist-prod/", import.meta.url);
  mkdirSync(output, { recursive: true });
  writeFileSync(new URL("obsolete.js", output), "// Simulate a file left over from an older build");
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
  assert.ok(!artifact.includes("obsolete.js"));
  assert.ok(artifact.includes("service-worker.js"));
  assert.ok(artifact.includes("popup.js"));
  assert.ok(artifact.includes("popup.css"));
  assert.ok(artifact.includes("icons"));
  for (const name of artifact.filter(name => name !== "icons")) {
    assert.match(name, /^(manifest\.json|popup\.(html|css)|[a-z-]+\.js)$/u);
    assert.doesNotMatch(read("../dist-prod/" + name), /com\.daytrace\.browser_host\.dev|(?:\/Users\/|[A-Z]:\\Users\\)|(?:from\s+["']node:|node_modules)/u);
  }
  const manifest = JSON.parse(read("../dist-prod/manifest.json"));
  assert.deepEqual(manifest.permissions, ["tabs", "nativeMessaging", "alarms", "storage"]);
  assert.equal(manifest.incognito, "not_allowed");
  for (const key of ["host_permissions", "optional_host_permissions", "content_scripts", "externally_connectable", "content_security_policy"]) {
    assert.equal(manifest[key], undefined, `Unexpected manifest override: ${key}`);
  }
  assert.equal(manifest.action.default_popup, "popup.html");
  for (const [size, path] of Object.entries({ ...manifest.icons, ...manifest.action.default_icon })) {
    const icon = readFileSync(new URL("../dist-prod/" + path, import.meta.url));
    assert.equal(icon.readUInt32BE(16), Number(size));
    assert.equal(icon.readUInt32BE(20), Number(size));
  }
  const html = read("../dist-prod/popup.html");
  assert.doesNotMatch(html, /https?:\/\/|on(?:click|change)=|<script(?![^>]*\bsrc=)/iu);
  for (const match of html.matchAll(/(?:src|href)="([^"#]+)(?:#([^"]+))?"/gu)) {
    const resource = read("../dist-prod/" + match[1]);
    if (match[2]) assert.ok(resource.includes(`id="${match[2]}"`));
  }
});

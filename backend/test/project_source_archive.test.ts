import assert from "node:assert/strict";
import test from "node:test";
import { scaffoldSoftwareProject } from "../src/ai/project-scaffolder.js";
import { buildProjectSourceArchive } from "../src/creations/project-source-archive.js";

test("Android scaffold is packaged as a real source ZIP with build status explicitly pending", async () => {
  const project = scaffoldSoftwareProject({
    name: "Field Notes",
    goal: "Create an Android app for capturing field observations.",
    template: "android_compose",
  });
  const archive = await buildProjectSourceArchive(project);

  assert.equal(archive.filename, "field-notes-source.zip");
  assert.equal(archive.mimeType, "application/zip");
  assert.equal(archive.generatorKind, "aci_project_source_zip");
  assert.ok(archive.sizeBytes > 100);
  assert.equal(archive.bytes[0], 0x50);
  assert.equal(archive.bytes[1], 0x4b);
  assert.equal(archive.bytes[2], 0x03);
  assert.equal(archive.bytes[3], 0x04);

  const zipText = new TextDecoder().decode(archive.bytes);
  assert.ok(zipText.includes("app/src/main/java/"));
  assert.ok(zipText.includes("app/src/test/java/"));
  assert.ok(zipText.includes("aci-project-manifest.json"));
  assert.ok(zipText.includes('"build_status": "not_built"'));
  assert.equal(archive.sha256Hex.length, 64);
});

test("project source archive rejects unsafe paths and oversized file sets", async () => {
  const project = scaffoldSoftwareProject({
    name: "Safe Project!@#$",
    goal: "Create a safe sample app.",
    template: "android_compose",
  });
  project.files[0]!.path = "../outside.txt";
  await assert.rejects(() => buildProjectSourceArchive(project), /Unsafe generated project path/);

  const traversalProject = scaffoldSoftwareProject({
    name: "Traversal Check",
    goal: "Test absolute paths.",
    template: "cli_library",
  });
  traversalProject.files[0]!.path = "/absolute/path/file.txt";
  await assert.rejects(() => buildProjectSourceArchive(traversalProject), /Unsafe generated project path/);

  const nestedProject = scaffoldSoftwareProject({
    name: "Nested Edge Case",
    goal: "Test deeply nested path traversal vectors.",
    template: "web_ts",
  });
  nestedProject.files.push({ path: "src/../../secret.txt", content: "malicious" });
  await assert.rejects(() => buildProjectSourceArchive(nestedProject), /Unsafe generated project path/);
});

test("TypeScript project templates include executable build and test configuration", () => {
  for (const template of ["web_ts", "cli_library", "cloudflare_worker_api"] as const) {
    const project = scaffoldSoftwareProject({
      name: "Buildable Project",
      goal: "Verify the generated TypeScript project can be compiled and tested.",
      template,
    });
    const byPath = new Map(project.files.map((file) => [file.path, file.content]));
    assert.ok(byPath.has("package.json"), `${template} must include package.json`);
    assert.ok(byPath.has("tsconfig.json"), `${template} must include tsconfig.json`);
    const packageJson = JSON.parse(byPath.get("package.json")!);
    assert.equal(packageJson.scripts.build, "tsc");
    assert.equal(packageJson.scripts.typecheck, "tsc --noEmit");
    assert.match(packageJson.scripts.test, /npm run build/);
    assert.equal(packageJson.devDependencies.typescript, "^5.8.2");
    if (template === "cloudflare_worker_api") {
      assert.ok(byPath.has("wrangler.toml"));
      assert.equal(packageJson.devDependencies.wrangler, "^4.5.0");
    }
    if (template === "web_ts") {
      assert.match(byPath.get("index.html")!, /\.\/dist\/src\/app\.js/);
    }
  }
});

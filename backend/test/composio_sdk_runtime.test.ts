import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import test from "node:test";

test("all ACI Worker configurations enable the Node.js compatibility runtime required by Composio SDK", () => {
  for (const file of ["wrangler.toml", "wrangler.test.toml", "wrangler.storage.toml"]) {
    const content = readFileSync(resolve(process.cwd(), file), "utf8");
    assert.match(content, /^compatibility_date = "2026-09-21"$/m, file);
    assert.match(content, /^compatibility_flags = \["nodejs_compat"\]$/m, file);
  }
});

test("the production Worker remains the main aci service and uses the production D1 database", () => {
  const production = readFileSync(resolve(process.cwd(), "wrangler.toml"), "utf8");
  assert.match(production, /^name = "aci"$/m);
  assert.match(production, /^database_name = "aci-core-db"$/m);
  assert.match(production, /^database_id = "7a4cdb16-fc7b-42cf-b7a9-f904aaf4a34c"$/m);
  assert.doesNotMatch(production, /name = "aci-test"/);
});

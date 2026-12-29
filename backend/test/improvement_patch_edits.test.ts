import assert from "node:assert/strict";
import test from "node:test";
import { applyAnchoredTextEdits } from "../src/ai/improvement-patch-edits.js";
import { buildBoundedSourceContext } from "../src/ai/improvement-analyzer.js";

test("anchored edits preserve all source outside the exact replacement", () => {
  const original = "before\nfunction target() { return 1; }\nafter\n";
  const updated = applyAnchoredTextEdits(original, [
    { anchor: "return 1;", replacement: "return 2;" },
  ]);
  assert.equal(updated, "before\nfunction target() { return 2; }\nafter\n");
  assert.ok(updated.startsWith("before\n"));
  assert.ok(updated.endsWith("\nafter\n"));
});

test("anchored edits reject missing anchors", () => {
  assert.throws(
    () => applyAnchoredTextEdits("const value = 1;", [
      { anchor: "value = 2", replacement: "value = 3" },
    ]),
    /PATCH_ANCHOR_MISSING/
  );
});

test("anchored edits reject ambiguous anchors", () => {
  assert.throws(
    () => applyAnchoredTextEdits("first();\nfirst();", [
      { anchor: "first();", replacement: "second();" },
    ]),
    /PATCH_ANCHOR_AMBIGUOUS/
  );
});

test("anchored edits reject overlapping changes", () => {
  assert.throws(
    () => applyAnchoredTextEdits("abcdefghij", [
      { anchor: "abcdef", replacement: "ABCDEF" },
      { anchor: "efghij", replacement: "EFGHIJ" },
    ]),
    /PATCH_EDITS_OVERLAP/
  );
});

test("anchored edits apply multiple non-overlapping edits from the end", () => {
  const original = "alpha();\nbeta();\ngamma();";
  const updated = applyAnchoredTextEdits(original, [
    { anchor: "alpha();", replacement: "alpha(1);" },
    { anchor: "gamma();", replacement: "gamma(3);" },
  ]);
  assert.equal(updated, "alpha(1);\nbeta();\ngamma(3);");
});

test("anchored edits reject empty and excessive edit sets", () => {
  assert.throws(() => applyAnchoredTextEdits("source", []), /PATCH_EDITS_INVALID/);
  assert.throws(
    () => applyAnchoredTextEdits("source", Array.from({ length: 21 }, () => ({
      anchor: "source",
      replacement: "changed",
    }))),
    /PATCH_EDITS_INVALID/
  );
});

test("source context preserves exact multi-line anchors from original files", () => {
  const original = "function update() {\n  const value = 1;\n  return value;\n}\n";
  const context = buildBoundedSourceContext([{ path: "backend/src/example.ts", content: original }]);
  assert.ok(context.includes("function update() {\n  const value = 1;\n  return value;\n}"));
  assert.ok(!context.includes("1: function update"));
});

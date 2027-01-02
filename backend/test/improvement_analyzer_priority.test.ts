import assert from "node:assert/strict";
import test from "node:test";
import {
  ACI_ANDROID_CORE_SOURCE_PATHS,
  prioritizeCandidatePaths,
  splitCandidatePathsForRotation,
} from "../src/ai/improvement-analyzer.js";

test("autonomous repository inspection always prioritizes real ACI Android app source", () => {
  const entries = [
    { path: "backend/src/index.ts", type: "blob" as const, sha: "1", size: 100 },
    { path: "app/src/main/java/com/example/ui/screens/HomeScreen.kt", type: "blob" as const, sha: "2", size: 100 },
    { path: "app/src/main/java/com/example/MainActivity.kt", type: "blob" as const, sha: "3", size: 100 },
    { path: "app/build.gradle.kts", type: "blob" as const, sha: "4", size: 100 },
    { path: "app/src/main/java/com/example/core/update/SelfUpdateManager.kt", type: "blob" as const, sha: "5", size: 100 },
    { path: "app/src/test/java/com/example/ClipboardAndImagesRepairTest.kt", type: "blob" as const, sha: "6", size: 100 },
  ];

  const ordered = prioritizeCandidatePaths(entries);
  assert.deepEqual(
    ordered.slice(0, ACI_ANDROID_CORE_SOURCE_PATHS.length).map((entry) => entry.path).sort(),
    [...ACI_ANDROID_CORE_SOURCE_PATHS].sort()
  );
});

test("active proposal paths retain priority alongside the always-inspected Android core", () => {
  const entries = [
    { path: "backend/src/index.ts", type: "blob" as const, sha: "1", size: 100 },
    { path: "app/src/main/java/com/example/ui/screens/HomeScreen.kt", type: "blob" as const, sha: "2", size: 100 },
    { path: "backend/src/ai/task-executor.ts", type: "blob" as const, sha: "3", size: 100 },
  ];
  const ordered = prioritizeCandidatePaths(entries, new Set(["backend/src/ai/task-executor.ts"]));
  assert.deepEqual(ordered.slice(0, 2).map((entry) => entry.path).sort(), [
    "app/src/main/java/com/example/ui/screens/HomeScreen.kt",
    "backend/src/ai/task-executor.ts",
  ]);
});

test("Android core and active proposal paths are never moved into the rotating tail", () => {
  const entries = [
    ...ACI_ANDROID_CORE_SOURCE_PATHS.map((path, index) => ({
      path, type: "blob" as const, sha: String(index + 1), size: 100,
    })),
    { path: "backend/src/ai/task-executor.ts", type: "blob" as const, sha: "6", size: 100 },
    ...Array.from({ length: 30 }, (_, index) => ({
      path: `backend/test/rotation-${index}.test.ts`,
      type: "blob" as const,
      sha: String(index + 7),
      size: 100,
    })),
  ];
  const activePath = "backend/src/ai/task-executor.ts";
  const ordered = prioritizeCandidatePaths(entries, new Set([activePath]));
  const { priorityHead, rotatingTail } = splitCandidatePathsForRotation(ordered, new Set([activePath]));
  const priorityPaths = new Set(priorityHead.map((entry) => entry.path));
  for (const path of ACI_ANDROID_CORE_SOURCE_PATHS) assert.ok(priorityPaths.has(path), path);
  assert.ok(priorityPaths.has(activePath));
  assert.equal(rotatingTail.some((entry) => priorityPaths.has(entry.path)), false);
  const rotated = [...rotatingTail.slice(17), ...rotatingTail.slice(0, 17)];
  assert.equal(rotated.some((entry) => priorityPaths.has(entry.path)), false);
});

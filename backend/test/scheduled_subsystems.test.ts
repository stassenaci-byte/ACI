import assert from "node:assert/strict";
import test from "node:test";
import { runScheduledSubsystems } from "../src/index.js";

test("scheduled subsystems continue after an earlier subsystem fails", async () => {
  const completed: string[] = [];
  const errors: Array<{ name: string; message: string }> = [];

  await runScheduledSubsystems(
    [
      {
        name: "mission scheduler",
        run: async () => {
          completed.push("mission-started");
          throw new Error("mission database temporarily unavailable");
        },
      },
      {
        name: "self-assessment",
        run: async () => {
          completed.push("assessment");
        },
      },
      {
        name: "task queue",
        run: async () => {
          completed.push("tasks");
        },
      },
      {
        name: "opportunity monitor",
        run: async () => {
          completed.push("opportunities");
        },
      },
    ],
    (name, error) => {
      errors.push({
        name,
        message: error instanceof Error ? error.message : String(error),
      });
    }
  );

  assert.deepEqual(completed, [
    "mission-started",
    "assessment",
    "tasks",
    "opportunities",
  ]);
  assert.deepEqual(errors, [
    {
      name: "mission scheduler",
      message: "mission database temporarily unavailable",
    },
  ]);
});

test("a failing error reporter does not starve later scheduled subsystems", async () => {
  const completed: string[] = [];

  await runScheduledSubsystems(
    [
      {
        name: "first",
        run: async () => {
          throw new Error("first failed");
        },
      },
      {
        name: "second",
        run: async () => {
          completed.push("second");
        },
      },
    ],
    () => {
      throw new Error("reporter failed");
    }
  );

  assert.deepEqual(completed, ["second"]);
});

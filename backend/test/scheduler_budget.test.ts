import assert from "node:assert/strict";
import test from "node:test";
import { getSchedulerWorkLimits } from "../src/env.js";

test("scheduler work limits default to bounded multi-stage batches", () => {
  assert.deepEqual(getSchedulerWorkLimits({} as never), {
    budgetMs: 60_000,
    reserveMs: 7_200,
    maxMissionSteps: 3,
    maxTasks: 8,
    maxConcurrency: 3,
  });
});

test("scheduler work limits clamp unsafe configuration values", () => {
  assert.deepEqual(
    getSchedulerWorkLimits({
      ACI_SCHEDULER_BUDGET_MS: "999999",
      ACI_SCHEDULER_MAX_MISSION_STEPS: "99",
      ACI_SCHEDULER_MAX_TASKS: "0",
      ACI_SCHEDULER_MAX_CONCURRENCY: "99",
    } as never),
    {
      budgetMs: 180_000,
      reserveMs: 10_000,
      maxMissionSteps: 5,
      maxTasks: 1,
      maxConcurrency: 5,
    }
  );
});

test("invalid scheduler configuration falls back to safe defaults", () => {
  assert.deepEqual(
    getSchedulerWorkLimits({
      ACI_SCHEDULER_BUDGET_MS: "not-a-number",
      ACI_SCHEDULER_MAX_MISSION_STEPS: "x",
      ACI_SCHEDULER_MAX_TASKS: "",
      ACI_SCHEDULER_MAX_CONCURRENCY: "NaN",
    } as never),
    {
      budgetMs: 60_000,
      reserveMs: 7_200,
      maxMissionSteps: 3,
      maxTasks: 8,
      maxConcurrency: 3,
    }
  );
});

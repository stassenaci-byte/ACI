import assert from "node:assert/strict";
import test from "node:test";
import { EXPECTED_ACI_INDEXES, EXPECTED_ACI_TABLES, verifySqliteMasterRows, } from "../scripts/verify-d1-schema.mjs";
import { SqliteD1Database } from "./helpers/sqliteD1.js";
test("verifySqliteMasterRows detects unmigrated _cf_KV-only database as failed", () => {
    const report = verifySqliteMasterRows([{ type: "table", name: "_cf_KV", tbl_name: "_cf_KV" }]);
    assert.equal(report.passed, false);
    assert.equal(report.presentTables.length, 0);
    assert.equal(report.missingTables.length, 12);
    assert.equal(report.missingIndexes.length, 13);
});
test("verifySqliteMasterRows confirms all 12 tables and 13 indexes from 0001_initial_schema.sql", async () => {
    const db = new SqliteD1Database();
    const result = await db
        .prepare("SELECT type, name, tbl_name FROM sqlite_master WHERE type IN ('table', 'index') AND name NOT LIKE 'sqlite_%' ORDER BY type, name")
        .all();
    const report = verifySqliteMasterRows(result.results);
    assert.equal(report.passed, true);
    assert.equal(report.presentTables.length, EXPECTED_ACI_TABLES.length);
    assert.equal(report.presentIndexes.length, EXPECTED_ACI_INDEXES.length);
    assert.deepEqual(report.missingTables, []);
    assert.deepEqual(report.missingIndexes, []);
});
//# sourceMappingURL=verify_d1_schema.test.js.map
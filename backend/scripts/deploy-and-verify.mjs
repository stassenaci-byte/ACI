import { spawnSync } from "node:child_process";
import { runRemoteSqliteMasterVerification } from "./verify-d1-schema.mjs";
import { verifyDeployment } from "./verify-deployment.mjs";

function parseArgs(argv) {
  const opts = {
    config: "wrangler.toml",
    url: process.env.ACI_WORKER_URL ?? "https://aci.stassenaci.workers.dev",
    strict: true,
    requireR2: false,
    migrate: false,
    rollbackOnFail: true,
    retries: 4,
    retryDelayMs: 3000,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--config" && argv[i + 1]) {
      opts.config = argv[++i];
    } else if (arg === "--storage") {
      opts.config = "wrangler.storage.toml";
      opts.requireR2 = true;
    } else if (arg === "--url" && argv[i + 1]) {
      opts.url = argv[++i];
    } else if (arg === "--strict") {
      opts.strict = true;
    } else if (arg === "--allow-degraded") {
      opts.strict = false;
    } else if (arg === "--require-r2") {
      opts.requireR2 = true;
    } else if (arg === "--optional-r2") {
      opts.requireR2 = false;
    } else if (arg === "--migrate") {
      opts.migrate = true;
    } else if (arg === "--no-rollback") {
      opts.rollbackOnFail = false;
    } else if (arg === "--retries" && argv[i + 1]) {
      opts.retries = Number(argv[++i]);
    }
  }
  return opts;
}

function runWrangler(args, capture = false) {
  const result = spawnSync("npx", ["wrangler", ...args], {
    stdio: capture ? ["ignore", "pipe", "pipe"] : "inherit",
    encoding: "utf8",
  });
  return result;
}

function getCurrentLiveVersionId(configPath) {
  const res = runWrangler(["deployments", "list", "--config", configPath, "--json"], true);
  if (res.status !== 0 || !res.stdout) return null;
  try {
    const parsed = JSON.parse(res.stdout);
    const list = Array.isArray(parsed) ? parsed : [];
    const latest = list[0];
    const versions = latest?.versions;
    if (Array.isArray(versions) && versions[0]?.version_id) {
      return String(versions[0].version_id);
    }
    if (latest?.id) {
      return String(latest.id);
    }
    return null;
  } catch {
    return null;
  }
}

function rollbackIfConfigured(opts, previousVersionId) {
  if (!opts.rollbackOnFail || !previousVersionId) return;
  console.warn(`Attempting non-destructive Worker rollback to ${previousVersionId}...`);
  const rollbackRes = runWrangler([
    "rollback",
    previousVersionId,
    "--config",
    opts.config,
    "--yes",
    "--message",
    "Automated rollback after failed post-deployment verification",
  ]);
  if (rollbackRes.status === 0) {
    console.warn("Rollback completed.");
  } else {
    console.error("Automatic rollback failed; check Cloudflare dashboard deployments.");
  }
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));
  const previousVersionId = opts.rollbackOnFail ? getCurrentLiveVersionId(opts.config) : null;
  if (previousVersionId) {
    console.log(`Recorded previous live Worker version for safe recovery: ${previousVersionId}`);
  }

  console.log(`Deploying Worker with config=${opts.config} (requireR2=${opts.requireR2})...`);
  const deployRes = runWrangler(["deploy", "--config", opts.config]);
  if (deployRes.status !== 0) {
    console.error("Wrangler deploy failed.");
    process.exit(deployRes.status ?? 1);
  }

  if (opts.migrate) {
    console.log("Applying remote D1 migrations (aci-core-db)...");
    const migrateRes = runWrangler(["d1", "migrations", "apply", "aci-core-db", "--remote", "--config", opts.config]);
    if (migrateRes.status !== 0) {
      console.error("Remote D1 migration failed.");
      rollbackIfConfigured(opts, previousVersionId);
      process.exit(migrateRes.status ?? 1);
    }
  }

  if (opts.strict || opts.migrate) {
    const schemaReport = runRemoteSqliteMasterVerification({
      databaseName: "aci-core-db",
      config: opts.config,
      remote: true,
    });
    if (!schemaReport.passed) {
      console.error(
        `Remote D1 schema incomplete: missingTables=${schemaReport.missingTables.join(",")}, missingIndexes=${schemaReport.missingIndexes.join(",")}`
      );
      rollbackIfConfigured(opts, previousVersionId);
      process.exit(1);
    }
    console.log(
      `[VERIFIED] Remote D1 schema via sqlite_master: ${schemaReport.presentTables.length} tables, ${schemaReport.presentIndexes.length} indexes.`
    );
  }

  const report = await verifyDeployment({
    baseUrl: opts.url,
    strict: opts.strict,
    requireR2: opts.requireR2,
    retries: opts.retries,
    retryDelayMs: opts.retryDelayMs,
  });

  console.log(
    `\nACI Post-Deployment Verification -> ${report.baseUrl} (strict=${report.strict}, requireR2=${report.requireR2})`
  );
  for (const item of report.results) {
    console.log(`[${item.status}] ${item.name}: ${item.detail}`);
  }

  if (!report.passed) {
    console.error("\nPost-deployment verification FAILED.");
    rollbackIfConfigured(opts, previousVersionId);
    if (opts.rollbackOnFail && previousVersionId) {
      console.warn("Re-checking health endpoint after rollback...");
      await verifyDeployment({ baseUrl: opts.url, strict: false, requireR2: false, retries: 2, retryDelayMs: 1500 });
    }
    process.exit(1);
  }

  console.log("\nDeployment and post-deployment verification PASSED.");
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

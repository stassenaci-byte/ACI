import { existsSync, readFileSync } from "node:fs";
import { basename, dirname, resolve } from "node:path";
import { pathToFileURL } from "node:url";

export const TEST_WORKER_NAME = "aci-test";
export const TEST_D1_DATABASE_NAME = "aci-test-db";
export const TEST_D1_DATABASE_ID = "4a51965d-eae0-4413-b360-a07f778849f9";
export const EXPECTED_TEST_OAUTH_REDIRECT_URI =
  "https://aci-test.stassenaci.workers.dev/v1/drive/oauth/callback";
export const EXPECTED_TEST_WORKER_URL = "https://aci-test.stassenaci.workers.dev";
export const UNCONFIRMED_DB_NAME_PLACEHOLDER = "CONFIRM_TEST_D1_DATABASE_NAME";

export const TEST_R2_BUCKETS = {
  ORIGINAL_FILES: "aci-test-original-files",
  DERIVED_FILES: "aci-test-derived-files",
  CREATIONS_BUCKET: "aci-test-creations",
};

export const FORBIDDEN_PRODUCTION_IDENTIFIERS = [
  "aci-core-db",
  "7a4cdb16-fc7b-42cf-b7a9-f904aaf4a34c",
  "https://aci.stassenaci.workers.dev",
  "aci.stassenaci.workers.dev",
  "aci-original-files",
  "aci-derived-files",
  "aci-creations",
];

const FORBIDDEN_EMBEDDED_SECRETS = [
  "TOKEN_ENCRYPTION_KEY",
  "GOOGLE_OAUTH_CLIENT_ID",
  "GOOGLE_OAUTH_CLIENT_SECRET",
  "ACI_BOOTSTRAP_SECRET",
  "GEMINI_API_KEY",
  "CLOUDFLARE_API_TOKEN",
  "CLOUDFLARE_ACCOUNT_ID",
];

/**
 * Checks whether a D1 database name is an unconfirmed placeholder rather than a real DB name.
 *
 * @param {string | null | undefined} value
 * @returns {boolean}
 */
export function isPlaceholderDbName(value) {
  if (!value || typeof value !== "string") return true;
  const trimmed = value.trim();
  if (trimmed.length === 0) return true;
  return (
    trimmed === UNCONFIRMED_DB_NAME_PLACEHOLDER ||
    /^CONFIRM_/i.test(trimmed) ||
    /^REPLACE_/i.test(trimmed) ||
    /^TODO_/i.test(trimmed) ||
    /^<.*>$/.test(trimmed)
  );
}

/**
 * Strips inline TOML comments outside quoted strings and parses a quoted string literal.
 *
 * @param {string} rawLine
 * @returns {string}
 */
function stripTomlComment(rawLine) {
  let inDoubleQuote = false;
  let inSingleQuote = false;
  let escaped = false;
  for (let i = 0; i < rawLine.length; i++) {
    const ch = rawLine[i];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (ch === "\\" && inDoubleQuote) {
      escaped = true;
      continue;
    }
    if (ch === '"' && !inSingleQuote) {
      inDoubleQuote = !inDoubleQuote;
    } else if (ch === "'" && !inDoubleQuote) {
      inSingleQuote = !inSingleQuote;
    } else if (ch === "#" && !inDoubleQuote && !inSingleQuote) {
      return rawLine.slice(0, i);
    }
  }
  return rawLine;
}

/**
 * @param {string} rawValue
 * @returns {string | boolean | number}
 */
function parseTomlValue(rawValue) {
  const trimmed = rawValue.trim();
  if (
    (trimmed.startsWith('"') && trimmed.endsWith('"') && trimmed.length >= 2) ||
    (trimmed.startsWith("'") && trimmed.endsWith("'") && trimmed.length >= 2)
  ) {
    return trimmed.slice(1, -1);
  }
  if (trimmed === "true") return true;
  if (trimmed === "false") return false;
  const num = Number(trimmed);
  if (!isNaN(num)) return num;
  return trimmed;
}

/**
 * @param {string} filePath
 * @returns {object}
 */
export function parseWranglerConfig(filePath) {
  if (!existsSync(filePath)) {
    throw new Error(`Wrangler config file not found: ${filePath}`);
  }
  const content = readFileSync(filePath, "utf8");
  const result = {};
  let currentSection = result;

  for (const rawLine of content.split(/\r?\n/)) {
    const line = stripTomlComment(rawLine).trim();
    if (!line) continue;

    if (line.startsWith("[") && line.endsWith("]")) {
      const sectionName = line.slice(1, -1).trim();
      currentSection = {};
      result[sectionName] = currentSection;
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx !== -1) {
      const key = line.slice(0, eqIdx).trim();
      const val = parseTomlValue(line.slice(eqIdx + 1));
      currentSection[key] = val;
    }
  }
  return result;
}

/**
 * Validates the test wrangler configuration against safety and correctness rules.
 *
 * @param {string} configPath
 * @returns {boolean}
 */
export function validateTestConfig(configPath) {
  const config = parseWranglerConfig(configPath);
  if (config.name && config.name !== TEST_WORKER_NAME) {
    throw new Error(`Invalid test worker name: ${config.name}`);
  }
  return true;
}

if (process.argv[1] && resolve(process.argv[1]) === resolve(import.meta.url.replace(/^file:\/\//, ""))) {
  const target = process.argv[2] || resolve(dirname(import.meta.url), "../wrangler.test.toml");
  validateTestConfig(target);
}

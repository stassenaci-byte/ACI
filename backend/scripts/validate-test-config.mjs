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
 * Validates a wrangler config file for test correctness and safety.
 *
 * @param {string} configPath
 * @returns {{ valid: boolean; errors: string[] }}
 */
export function validateTestConfig(configPath) {
  const errors = [];
  if (!existsSync(configPath)) {
    return { valid: false, errors: [`Config file not found: ${configPath}`] };
  }

  const content = readFileSync(configPath, "utf8");
  const lines = content.split("\n");
  let currentSection = "";

  for (let i = 0; i < lines.length; i++) {
    const line = stripTomlComment(lines[i]).trim();
    if (!line) continue;

    if (line.startsWith("[") && line.endsWith("]")) {
      currentSection = line.slice(1, -1).trim();
      continue;
    }

    const eqIdx = line.indexOf("=");
    if (eqIdx !== -1) {
      const key = line.slice(0, eqIdx).trim();
      const val = parseTomlValue(line.slice(eqIdx + 1));

      if (key === "name" && typeof val === "string" && val !== TEST_WORKER_NAME) {
        errors.push(`Expected worker name to be "${TEST_WORKER_NAME}", got "${val}"`);
      }

      if (key === "database_name" && typeof val === "string") {
        if (isPlaceholderDbName(val)) {
          errors.push(`Database name is unconfirmed placeholder: "${val}"`);
        } else if (val !== TEST_D1_DATABASE_NAME) {
          errors.push(`Expected test D1 database name to be "${TEST_D1_DATABASE_NAME}", got "${val}"`);
        }
      }

      if (key === "database_id" && typeof val === "string" && val !== TEST_D1_DATABASE_ID) {
        errors.push(`Expected test D1 database ID to be "${TEST_D1_DATABASE_ID}", got "${val}"`);
      }

      if (typeof val === "string") {
        for (const forbidden of FORBIDDEN_PRODUCTION_IDENTIFIERS) {
          if (val === forbidden) {
            errors.push(`Forbidden production identifier found in config: "${forbidden}"`);
          }
        }
      }
    }
  }

  return { valid: errors.length === 0, errors };
}

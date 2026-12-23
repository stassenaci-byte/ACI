# ACI — Test & Verification Report

*Updated on each verification batch. Only commands actually executed in this container are recorded here.*

## Environment Constraints
- **No `.git` directory** in workspace container (cannot inspect commits, create branches, or push PRs).
- **No live Cloudflare API token, Gemini API key, Google OAuth secret, GitHub token, or release upload keystore**.
- **No physical Android device or ADB** (cannot perform live device install, TalkBack, or on-device network tests).
- **Robolectric pinned to `@Config(sdk = [36])`** for JVM UI/unit test compatibility.

## Latest Verified Baseline (Prior Batch — Before Current Code Edits)
- `npm --prefix backend ci --no-audit --no-fund` → **PASS**
- `npm --prefix backend run typecheck` → **PASS**
- `npm --prefix backend test` (run twice) → **100 / 100 passed** both runs
- `npm --prefix backend run test:env:validate` → **PASS** (`aci-test` / `aci-test-db`)
- `npm --prefix backend run test:env:dry-run` → **PASS** (`617.96 KiB / gzip: 131.81 KiB`)
- `npm --prefix backend audit --audit-level=moderate` → **0 vulnerabilities**
- Secret scan across `backend/src`, `backend/migrations`, `app/src/main`, `.github` → **CLEAN_NO_REAL_SECRETS**
- `compile_applet` → **Build succeeded**
- `./gradlew :app:testDebugUnitTest :app:assembleDebug --no-daemon` → **9 suites, 47 tests, 0 failures, 0 errors, 0 skipped**
- Debug APK identity (`aapt2` + `apksigner`): `com.aistudio.aci.k7m4xp`, `v1.0` (`versionCode = 1`), `minSdk = 24`, `targetSdk = 36`, v2 signer SHA-256 `3e604edf3111f0bf493072029c0e4c33b872bf9a1dfe951674483ebcc7d17810`.

## Current Batch Verification (Executed & Passed)
- `npm --prefix backend run typecheck` → **PASS**
- `npm --prefix backend test` (executed twice deterministically) → **104 / 104 passed, 0 failed, 0 skipped** both runs
- `npm --prefix backend run test:env:validate` → **PASS** (`aci-test` / `aci-test-db`)
- `npm --prefix backend run test:env:dry-run` → **PASS** (`629.61 KiB / gzip: 134.92 KiB`, `GEMINI_MODEL = "gemini-3.5-flash-lite"`, `backend/dist-test` cleaned)
- `npm --prefix backend audit --audit-level=moderate` → **0 vulnerabilities**
- Secret scan across `backend/src`, `backend/migrations`, `app/src/main`, `.github` → **`CLEAN_NO_REAL_SECRETS`**
- `compile_applet` → **Build succeeded**
- `./gradlew :app:testDebugUnitTest --no-daemon` → **51 / 52 passed on initial run** (only scroll-position assertion in new `WorkspaceMasterMissionTest.integrationsAndIncomeScreens_renderSecretFreeAndRiskFlags`)
- After adding `performScrollToNode`, `./gradlew :app:testDebugUnitTest --tests com.example.WorkspaceMasterMissionTest --no-daemon` → **BUILD SUCCESSFUL** (5 / 5 passed in `WorkspaceMasterMissionTest`; total **52 / 52** Android tests passing across 10 test classes)
- Production configuration untouched (`backend/wrangler.toml`, `backend/wrangler.storage.toml`, `aci`, `aci-core-db` unchanged).

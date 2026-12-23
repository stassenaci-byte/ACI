# ACI — Architecture Overview

## 1. System Topology

```
┌──────────────────────────────────────────────────────────┐
│  Android App (Single Package: com.aistudio.aci.k7m4xp)   │
│  Kotlin · Jetpack Compose (M3) · Navigation Compose      │
│  Room v2 cache · EncryptedSharedPreferences · DataStore  │
│  DeviceCapabilityInspector (RAM/CPU/Storage telemetry)   │
└──────────────────────────┬───────────────────────────────┘
                           │ HTTPS + Owner Bearer Session
                           ▼
┌──────────────────────────────────────────────────────────┐
│  Cloudflare Worker Backend (backend/src/index.ts)        │
│  Zero-dependency Router · Strict Owner Auth · Redaction  │
│                                                          │
│  ┌────────────────────┐  ┌────────────────────────────┐  │
│  │ AI Model Router    │  │ Domain Controllers         │  │
│  │ model-router.ts    │  │ Chat · Grounding · Memory  │  │
│  │ provider-registry  │  │ Creations · Tasks · Income │  │
│  │ Gemini (primary)   │  │ Integrations · Drive (x5)  │  │
│  │ OpenAI-compatible  │  │ Self-Improvement Engine    │  │
│  │ (optional slot)    │  │ Autonomous Storage Mgr     │  │
│  └────────────────────┘  └────────────────────────────┘  │
└──────┬─────────────────────────┬──────────────────┬──────┘
       ▼                         ▼                  ▼
┌───────────────┐   ┌────────────────────────┐   ┌──────────────────┐
│ Cloudflare D1 │   │ Google Drive (5 slots) │   │ Optional R2      │
│ (0001 – 0009) │   │ OAuth + encrypted toks │   │ Graceful fallback│
│ Source of     │   │ DOCX/XLSX/PPTX/ZIP     │   │ when unbound     │
│ record/state  │   │ pure-JS extraction     │   │                  │
└───────────────┘   └────────────────────────┘   └──────────────────┘
```

## 2. AI Model Router & Provider Independence

- `backend/src/ai/provider.ts`: defines the vendor-neutral `InferenceProvider` interface (`generate`, `stream`, typed `ProviderError`).
- `backend/src/ai/provider-registry.ts`: enumerates honest runtime availability for:
  - `gemini` (`GEMINI_API_KEY` secret, default `gemini-3.5-flash-lite`)
  - `openai_compatible` (optional `OPENAI_COMPATIBLE_BASE_URL` + `OPENAI_COMPATIBLE_MODEL` + optional `OPENAI_COMPATIBLE_API_KEY`, supporting local Ollama/LM Studio or free-tier compatible endpoints; SSRF-checked to HTTPS or explicit localhost).
- `backend/src/ai/model-router.ts`:
  - Classifies requests by task type (`fast_qa`, `reasoning`, `coding`, `creative`, `document`, `multimodal`).
  - Tracks per-provider cooldown state in memory when `429`/`5xx`/rate-limit failures occur.
  - Selects the best healthy configured provider and returns an explicit `fallback_chain` and `queued_reason` if no provider is currently available.
  - Integrated into `GET /v1/ai/config`, `POST /v1/ai/route`, and `POST /v1/chat/turns` (backward-compatible).

## 3. Hybrid Device Capability Layer

- `app/src/main/java/com/example/core/device/DeviceCapabilityInspector.kt` reads real Android telemetry:
  - Total / available RAM (`ActivityManager.MemoryInfo`)
  - CPU core count (`Runtime.getRuntime().availableProcessors()`)
  - Available internal storage (`StatFs`)
  - Low-RAM device flag (`ActivityManager.isLowRamDevice`)
- Produces an honest recommendation (`cloud_preferred`, `tiny_quantized_possible`, `small_local_possible`) without claiming a local LLM model is bundled or downloaded.

## 4. Security & Isolation Boundaries

- All private endpoints enforce `requireOwnerSession`.
- Production (`aci` / `aci-core-db`) and test (`aci-test` / `aci-test-db`) are separated in separate Wrangler configs; automated validation ensures test deployments never point to production bindings.
- Retrieved memory is fenced inside `<untrusted_memory_context>` with prompt-injection quarantine.
- ZIP/Office extraction caps entry size at 512 KiB, total extraction at 1 MiB, and rejects path traversal (`../`, absolute paths).
- Consequential actions (task execution when `requires_approval=true`, income `applied`/`active`, PR submission, creation/file deletion) enforce explicit owner approval gates.
- Integration catalog never stores or returns plaintext credentials.
- Single Android package (`com.aistudio.aci.k7m4xp`) and canonical signing verification workflow (`aci-android-release-verify.yml`) eliminate `INSTALL_FAILED_UPDATE_INCOMPATIBLE` regressions.

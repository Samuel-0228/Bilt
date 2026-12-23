# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [1.1.9] - 2026-12-23

### Agent Loop P0 — Close the Loop for AI Coding Agents

- **Compact & shaped agent output** (`bilt check --format agent`): new `--compact`, `--fields <list>`, `--min-precision <tier>`, `--severities <list>`, `--limit/--offset`, and `--only-new` options, plus a `view` block describing what was returned. Compact mode cuts output by ~66% on this repo (42 KB → 14 KB). `--fail-on <list>` promotes matching severities to exit code 1.
- **Per-finding lifecycle**: every finding now carries `lifecycle: new | persisted | regressed` (delta vs. the previous session run).
- **Guided questions + evidence protocol**: `needs-review` findings now carry structured `questions[]` (confirm/select/file-path/text). New `bilt evidence <fingerprint> --answer <id>=<value>` records answers to `.bilt/evidence.json`; complete evidence flips `evidenceStatus` to `satisfied` and clears the review gate with an audit trail.
- **Patch-per-finding**: new `bilt patch [fingerprint] --format agent|human` prints the exact unified diff Bilt would apply (working tree left untouched), and `bilt patch <fp> --apply --safe` applies a single safe fix. `bilt check --fix` applies safe fixes then re-verifies in one run.
- **MCP server v2**: new tools `bilt_patch`, `bilt_evidence`, `bilt_verify` (8 total), tool annotations, `structuredContent` mirroring text content, and `bilt_check` now returns the canonical AgentResponse (schemaVersion "1") with shaping arguments. `bilt_explain` includes a `reproTest` where available.
- **Repro tests in `explain`**: `bilt explain <rule> --format agent` includes `reproTest` (minimal failing snippet + verification assertion) for covered rules.
- **Fix**: `AUTHZ-GUIDED-002` now emits route `locations[]`/`filesToInspect[]` instead of empty arrays.

## [1.1.8] - 2026-10-21

### Architectural Refactoring & Robustness
- **Deconstructed God Modules**:
  - `src/core/project-model/builder.ts` (~1267 LOC) split into modular extractors under `src/core/project-model/extractors/` (`routes`, `components`, `styles`, `auth`, `authorization`, `navigation`, `api`, `dependencies`, `flows`, `content`).
  - `src/commands/fix.ts` (~1265 LOC) split into `src/commands/fix/` (`plan`, `apply`, `interactive`, `verification`).
  - `src/cli.ts` (~1042 LOC) decomposed into thin commander registrations under `src/cli/`.
  - `src/core/design/rules/v1/index.ts` (~1032 LOC) modularized into focused rule suites under `src/core/design/rules/v1/`.
- **Internal Diagnostic Logging**:
  - Added `src/core/logging/` diagnostic logger with log levels, namespacing, and stderr routing to protect machine-readable stdout formats. Replaced scattered internal `console.*` calls.

### Test Suite & Behavioral Coverage
- Expanded test suite to **112 test files (579 passing tests)**.
- Achieved strict Vitest coverage gates: **84.6% Lines**, **85.9% Functions**, and **70.1% Branches**.
- Added comprehensive adversarial suites: path traversal, ANSI stripping, broken symlinks, large file thresholds, binary detection, and loop escalation prevention (exit code 4).
- Added full JSON-RPC stdio protocol tests for the Model Context Protocol (MCP) server (`initialize`, `tools/list`, `tools/call`).
- Resolved real AST matcher bug in `SEC-CFG-001` when chaining response methods like `res.status(500).json(...)`.
- Resolved path prefix normalization bug in `secrets-and-env` readiness check.

### Dependency, Security & CI/CD Hygiene
- Established single authoritative package manager (`npm` with `package-lock.json`), removing redundant `pnpm-lock.yaml`.
- Configured automated dependency maintenance via `.github/dependabot.yml`.
- Isolated and documented synthetic test fixtures in `tests/fixtures/secrets/README.md`.
- Reconciled `.env.example` with all application environment variables.
- Hardened CI pipeline into a complete quality gate (lint → typecheck → build → test:all → test:coverage → audit → npm pack smoke test).
- Added GitHub issue templates and PR verification templates.

## [1.1.7] - 2026-10-13

### Added & Deepened — Multi-Layered Deterministic Analysis Engine (L0–L10 Architecture)

- **Layered Architecture Pipeline (L0–L10)**: Substantially deepened Bilt from superficial rules into an 11-layer deterministic analysis engine where each layer strictly consumes the layer below it, verified by automated architecture linting and pure `QueryFacade` contracts.
- **L0 Safe Ingestion & Hostile Repo Sandbox**: Enforces hard parse depth limits, timeout worker sandboxes, symlink escape guards, and strict zero-execution guarantees on untrusted repositories.
- **L1 Tri-State Fact Model & Coverage Degradation**: Introduces machine-checkable `Fact<T>` (`confirmed`, `absent`, `unknown`), fact dependency graphs, and automated rule degradation when required static facts cannot be reliably extracted.
- **L2 Unified Project Model & Adapters**: Normalized representation of routes, components, endpoints, entities, dependencies, and navigation across Next.js, Express, Nest.js, Fastify, and Prisma.
- **L3 Style Resolver & Design Tokens**: Computed style extraction normalizing Tailwind, CSS variables, typography, colors, radii, and spacing distributions.
- **L4 Interprocedural Call Graph & Taint Engine**: Call graphs and source-to-sink taint analysis across middleware chains and route handlers.
- **L4 Deep Security Rules & Anti-Gaming Remediation**:
  - `SEC-AUTHZ-001`: IDOR / BOLA detection for unowned dynamic parameter lookups.
  - `SEC-INPUT-002`: Mass assignment detection on database update/create calls.
  - `SEC-DATA-003`: Sensitive field exposure in API responses (password hashes, secrets).
  - `SEC-AUTHZ-004`: Client-driven privilege escalation and role assignment.
  - `SEC-TENANT-001`: Multi-tenant data isolation and missing tenant filter detection.
  - Anti-gaming `verify()` engine rejecting dead code evasions (`if (false)`), deleted routes, and late checks.
- **L5 Product Quality & Experience Analysis**:
  - `UX-FLOW-001`: User flow state completeness checking (verifying entry, loading, error, success, retry states).
  - `IA-ORPHAN-001`: Information architecture reachability graph reporting dead-end and orphan page routes.
  - `A11Y-MODAL-001`: Dialog accessibility verifying focus trapping and focus restoration.
  - `UI-FAKE-METRIC-001`: Discrepancy detector flagging hardcoded cosmetic metric claims without dynamic data sources.
- **L6 Design Grammar & Template Motif Analysis**:
  - `DESIGN-STRUCTURE-001`: Template SaaS composition detector evaluating multi-motif co-occurrence across $\ge 4$ distinct design families (hero, layout, decoration, copy, proof, CTA) with zero false-positives on single gradients or data-driven grids.
  - Component tree normalization (`normalizeComponentTree`) and structural similarity comparison.
- **L8–L10 Pipeline Hardening, Cache & SARIF Output**:
  - Integration of SHA-256 incremental caching, inline suppressions, diff scoping (`--changed`, `--base`), and standard SARIF 2.1.0 output formatting.

## [1.1.6] - 2026-10-09

### Added & Enhanced — Pre-Implementation Design Brief Gate & Dual-Registry Release Pipeline

- **Dual-Registry Release Architecture**: Automated publishing workflow for GitHub Packages (`@samuel-0228/bilt-toolkit`), public npm (`bilt-toolkit`), and attached `.tgz` release assets on GitHub Releases.
- **Pre-Implementation Gate for UI / Frontend Work**: Added Section 2A to `AGENTS.md` and agent instruction templates. AI coding agents are strictly gated from generating or modifying UI code before querying `npx bilt design-brief --format agent`.
- **Anti-Deferral Directives for Design Intent**: Prohibits agents from deferring the 4 Design Intent questions to end-of-session summaries. When unconfigured, Bilt mandates an immediate mid-session pause to capture user intent (or "Surprise me" creative freedom) before UI files are created.
- **Strict Blocking Status on Missing Design Brief**: Clarified `needs_review` status in agent protocols so unconfigured design briefs are treated as strictly blocking rather than advisory wrap-up metadata.
- **CI & Test Pipeline Race Condition Fix**: Added `pretest` build hook, CI build ordering before test execution, and file stat guards in CLI integration tests to eliminate `ERR_MODULE_NOT_FOUND` during parallel test runs.

## [1.1.5] - 2026-10-07

### Added & Enhanced — Agent Protocol, Supervision Layer & Telemetry Hardening

- **Component Tag Casing in Design Auto-Fixer (`src/core/design/fix.ts`)**: Preserves `<Button>` casing on accessible button fixes, avoiding JSX element downgrades to native HTML `<button>` tags.
- **Protected Ecosystem Dependencies & Expanded Scanning (`src/core/scan/dependencies.ts`)**: Added common web ecosystem libraries (`zod`, `react-hook-form`, `swr`, `date-fns`, `clsx`, `tailwind-merge`, `lucide-react`) to the protected allowlist and increased the scan limit to 2,000 files with support for dynamic imports and re-exports.
- **Loop Supervision & Auto-Reset (`src/core/loop/state.ts`)**: Auto-resets loop state when all findings are resolved, increased default iteration budget to 15, and added automatic reset on `bilt init` and `bilt baseline create`.
- **New `bilt loop` Command (`src/cli.ts`)**: Added `bilt loop reset` and `bilt loop status` for inspection and management of agent supervision state.
- **Strict Agent Response Protocol (`src/core/agent/protocol.ts`)**: Built canonical builder for schema version `"1"` returning `status`, `summary`, `findings`, `nextAction` (`type`, `findingIds`, `instruction`), `execution` (`command`, `projectRoot`, `durationMs`), and `progress` (`previous`, `current`, `resolved`, `introduced`, `regressed`, `net`).
- **Machine-Actionable Finding Contract (`src/core/readiness/finding.ts`)**: Upgraded `BiltCheckFinding` with content-based `id`, structured `agentAction` contract (`objective`, `allowedChanges`, `forbiddenChanges`, `filesToInspect`, `verificationCommand`), `locations[]`, and `lifecycleStatus`.
- **Line-Number-Independent Fingerprints**: `generateCheckFingerprint()` now computes content-normalized SHA256 hashes without raw line numbers so fingerprints survive refactoring and code movement.
- **Action Plan in Readiness Check**: Enhanced `bilt check` human output with an explicit, high-visibility `ACTION PLAN FOR DEVELOPERS & AI CODING AGENTS` detailing runnable commands (`bilt design-check --fix`, `bilt fix --safe`, `bilt baseline create`, `bilt design-brief --format agent`, `bilt explain <rule>`).
- **Autonomous Remediation Protocol**: Codified the mandatory `AUTONOMOUS REMEDIATION PROTOCOL (DO NOT MERELY REPORT AND HALT)` across `AGENTS.md` and templates.

## [1.1.2] - 2026-09-28

### Fixed
- **npm Package Packaging**: Explicitly added `README.md` and `LICENSE` to the `files` array in `package.json` to ensure immediate and reliable rendering on npmjs.com package pages.

## [1.1.1] - 2026-09-28

### Added & Fixed - Hardening & AI Agent Ergonomics

- **Framework-Aware Dependency Detection**: Automatic framework heuristic detection (Next.js, Remix, Vite, Nuxt, Astro, SvelteKit) eliminates false-positive `dep-unused` warnings for framework runtimes like `react-dom` in Next.js.
- **Configurable `ignoreUnused` & Framework Presets**: Added `ignoreUnused: string[]` and `framework: string` in `.biltrc.json` to allow granular dependency overrides.
- **Supabase SSR Cookie Security Analysis**: Suppressed false positives for cookie options forwarded dynamically through `@supabase/ssr` (`createServerClient`, `setAll(cookiesToSet)`). Added context-aware diagnostics and official `getAll`/`setAll` code snippets when static cookies lack required flags.
- **Resilient CLI Argument Parsing for `accept-risk`**: Supports flexible flag ordering, positional IDs, `--id <id>`, `--finding <id>`, and multi-word reasons. Provides actionable error diagnostics with examples and fuzzy matching for approximate rule IDs.
- **Infinite Loop & Agent Oscillation Prevention**: Upgraded agent loop detection to escalate on $N \ge 3$ consecutive duplicate iterations and detect $A \to B \to A \to B$ oscillation thrashing, terminating cleanly with exit code 4 (`status: "escalate"`). Persists state in `.bilt/.agent-state.json` and `.bilt/loop-state.json`.

## [1.1.0] - 2026-09-25

### Added - Production Readiness Gate for AI-Built Software

- **`bilt check` Production Gate**: Added new primary pre-production verification command (`bilt check`) with `--format human|agent|json`, `--changed`, and `--base` flags. Evaluates applications against an honest 14-category production readiness gate.
- **14-Category Readiness Taxonomy**: Implemented canonical taxonomy across 14 security, data, and infrastructure domains:
  - Enforced (automated): `secrets-and-env`, `auth`, `input-validation`.
  - Guided: `authorization`, `api-abuse-and-cost`.
  - Partial: `database`, `dependencies`, `error-handling-logs`, `transport-and-headers`, `deploy-config`.
  - Coming Soon: `file-uploads`, `payments`, `privacy-and-pii`, `monitoring-rollback`.
- **Mandatory Category Invariant**: Defined 6 core categories (`secrets-and-env`, `auth`, `authorization`, `input-validation`, `api-abuse-and-cost`, `database`) that must be verified or fixed before production gate passes.
- **Automated Ground-Truth Route Map (3B)**: Independent route extraction engine covering Express, Fastify, Next.js (App & Pages Router), FastAPI, Django, and Rails, cross-checking guided agent claims against actual endpoints.
- **Evidence Fabrication Heuristics (14B)**: Enforced anti-gaming validation on guided check submissions:
  - Completeness verification against canonical route map.
  - Uniqueness checks preventing duplicate evidence locations.
  - Existence verification ensuring every reported line exists in the repository.
  - Timing checks flagging unrealistically rapid evidence generation.
- **Distinct Risk Acceptance Mechanism (8B)**: Added `bilt accept-risk <id> --reason "..." --owner "<name>" [--expires <date>]` storing formally accepted non-mandatory risks in `.bilt/accepted-risk.json`. Explicitly forbids risk acceptance on mandatory categories.
- **Concepts & Educational Layer**: Added `bilt explain <category>` with 14 comprehensive markdown concept guides explaining real-world consequences and remediation steps for AI-built software.
- **Non-Suppressible Disclaimer (15B)**: Every `bilt check` output guarantees explicit signaling: *"Bilt is an automated readiness check, not a certified security audit. A 'production-ready' result means known common gaps were checked and not found; it does not guarantee the absence of vulnerabilities."*
- **File-Hash Caching & Safety Bounds (16B)**: Added SHA-256 content caching in `.bilt/cache/readiness-cache.json` and 1MB per-file scanning size guardrails.
- **Strict Integer Schema Versioning (9B)**: Machine-readable agent output (`--format agent`) uses integer `schemaVersion: 1` with backward-compatible additive evolution guarantees.

## [1.0.5] - 2026-09-24

### Added - Agent-Native Security & Testing Interface

- **Engine Architecture & Wrappers**: Introduced modular `Engine` interface (`src/core/engine/types.ts`) and wrapped existing checks (secrets, security rules, API scan, env/gitignore) without altering legacy interfaces.
- **Finding Model & Stable Fingerprints**: Added normalized `Finding` model with explicit precision tiers (`high`, `medium`, `low`), maturity flags (`stable`, `experimental`), and SHA-256 content fingerprints immune to line shifts and line deletions.
- **Static Template Ownership**: Enforced that finding explanations and remediation actions are owned strictly by static Bilt templates—never interpolated from untrusted repository text.
- **Git-Aware Scoping & Baseline**: Added `--changed` and `--base <ref>` flags to scope analysis strictly to newly modified lines and files. Added `bilt baseline create` to freeze legacy repository debt into `.bilt/baseline.json`.
- **Versioned Agent JSON Schema & Formatter**: Published `src/core/output/schemas/agent.schema.json` and agent output formatter emitting machine-readable results with exit codes 0 through 4 (`pass`, `fail`, `needs_review`, `error`, `escalate`).
- **SARIF 2.1.0 Formatter & Ingestion**: Added SARIF 2.1.0 export (`--format sarif`) and ingest adapter (`importSarif`) allowing external static analysis results to be ingested into Bilt's finding model.
- **Untrusted Agent & Hostile Input Protection**: Implemented ANSI and terminal control character stripping, max snippet length limits (200 chars), and universal secret redaction (`[REDACTED]`). Tested against hostile prompt injection and payload fixtures.
- **Suppression Policy & Accountability**: Added suppression parser requiring explicit `reason` (>= 10 chars), expiration dates (`expires`), and an active repository suppression budget to prevent silent security decay.
- **Anti-Tamper Detection & Verification**: Added `bilt verify --base <ref>` to detect tampering with configuration files (`.biltrc`, `bilt.config.*`, `.biltignore`), lowered severities, relaxed thresholds, and blanket wildcard ignores.
- **Loop Termination & Iteration Budgeting**: Implemented `.bilt/loop-state.json` to monitor agent iterations, halting runaway loops with `status: "escalate"` (exit code 4) upon consecutive duplicate runs or budget exhaustion.
- **Deterministic Rule Pack**: Implemented 6 precision-crafted security rules:
  - `RULE-SEC-001`: Hardcoded secrets detection (High precision, Stable).
  - `RULE-ENV-001`: Committed environment files and frontend prefix leaks (High precision, Stable).
  - `RULE-AUTH-001`: Missing route authentication middleware (High precision, Stable).
  - `RULE-INPUT-001`: Missing input validation on request bodies (High precision, Stable).
  - `RULE-HTTP-001`: Wildcard HTTP method matchers (High precision, Stable).
  - `RULE-IDOR-001`: Client-controlled role and object identifiers (Medium precision, Experimental - emits `needs_review`).
    Every rule is backed by positive and negative test fixtures.
- **Model Context Protocol (MCP) Server**: Added native MCP stdio server (`bilt mcp`) exposing `bilt_check`, `bilt_explain`, and `bilt_list_rules` for Claude Code, Cursor, and MCP-compatible agents.
- **Agent Initialization & Prompt Templates**: Added `bilt init --agent` with diff preview and overwrite safeguards, generating `AGENTS.md` and `.claude/hooks.json`. Added `bilt prompt [--agent <name>]` loading modular templates from `templates/`.
- **CI Verification Workflow**: Added `.github/workflows/verify.yml` with diff-scoped verify execution, SARIF export, and GitHub Code Scanning upload.
- **Precision Benchmark Harness**: Added `tests/bench/benchmark.ts` and `npm run test:bench` enforcing a strict 100% precision gate on all stable rules across all fixtures.

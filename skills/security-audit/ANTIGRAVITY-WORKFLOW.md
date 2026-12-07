# Google Antigravity Execution & Token-Smart Guide

This companion defines how Google Antigravity executes `security-audit` reliably across Windows, macOS, and Linux while protecting user API token quotas, preventing `HTTP 429 (RESOURCE_EXHAUSTED)` bursts, and honoring workspace rules.

## 1. Antigravity Tool, Lean Sandbox Worker & Contract Mapping

- **`Task tool` -> `invoke_subagent` (Lean Dedicated Worker Only):**
  - Use `invoke_subagent` with `TypeName: "research"` for read-only Phase 1 Reconnaissance, static Phase 2 Hunters, Coverage Critics, source-only Phase 3 Candidate Verifiers, and Phase 5 Independent Record Verifiers.
  - When a Hunter or Phase 3 Verifier must execute bounded offline local fixtures inside Antigravity's terminal sandbox, register a dedicated lean subagent **once** at audit start via `define_subagent` instead of cloning the Parent's full prompt/skills/plugins context:
    - `Name`: `"audit-sandbox-worker"`
    - `EnableWriteTools: true`, `EnableMCPTools: false`, `EnableSubagentTools: false`
    - `SystemPrompt` (~15 lines): enforce source-first evidence, strict sandbox isolation (`BypassSandbox: false` on every `run_command` — never bypass the sandbox for target-controlled code), scratch writes confined exclusively to `os.tmpdir()` or the assigned `scratch/` directory, zero reads of `.env` / live credentials / databases, and single raw JSON output (*Emit Once, Zero Echo*).
  - Each `invoke_subagent` invocation returns a distinct `conversationId`. Derive canonical lowercase `agent_id` values (e.g., `hunter-auth-01`, `verifier-auth-01`) so `finder_id !== verifier_id` is strictly upheld.
- **Compact Subagent Schema Contract ([`references/antigravity-subagent-contract.md`](./references/antigravity-subagent-contract.md)):**
  - Point delegated Hunters, Critics, and Verifiers to [`references/antigravity-subagent-contract.md`](./references/antigravity-subagent-contract.md) instead of having every subagent re-read the 461-line [`report-schema.json`](./report-schema.json).
  - The Parent still runs [`scripts/antigravity-validate.cjs`](./scripts/antigravity-validate.cjs) against the official `report-schema.json` and `validate-coverage-ledger.cjs` in Phases 1, 4, and 5.
- **Default Output Root (Sandbox-Compatible):**
  - When the user does not specify an output path in full audit mode, write run outputs under `<Artifact Directory Path>/security-audit/<repo-name>/run-<N>` (writable inside Antigravity's standard sandbox on Windows, macOS, and Linux), and surface `REPORT.md` as a clickable `file://` link or user-facing artifact.
- **Cross-Platform Validators (Windows + POSIX):**
  - Always invoke the cross-platform wrapper [`scripts/antigravity-validate.cjs`](./scripts/antigravity-validate.cjs) instead of calling `validate-*.cjs` directly (direct CLI calls fail on Windows because POSIX `O_NOFOLLOW` is absent on Win32):
    ```bash
    node "<skill_dir>/scripts/antigravity-validate.cjs" ledger "<output-dir>/coverage-ledger.json"
    node "<skill_dir>/scripts/antigravity-validate.cjs" findings "<output-dir>/findings.json"
    ```

## 2. Pre-Audit Context Check, Workspace Context & Sensitive-File Guard

Before Phase 1 Reconnaissance (or focused guidance exploration):

1. **Pre-Audit Context Check (`/compact` or Clean Session):**
   - Running a full 6-phase audit at the tail end of a long coding conversation (>100 steps) forces the Parent to re-send hundreds of thousands of cached history tokens on every subagent wakeup.
   - Before launching **Gear 2 (`standard` / `deep`)** in a long implementation session, recommend `/compact` (or starting a clean audit conversation guided by `PROJECT_MAP.md`) prior to Phase 1.
2. **Check for workspace orientation files (`PROJECT_MAP.md`, `PROJECT_TASKS.md`, `SECURITY.md`, `GLOSSARY.md`):**
   - **If `PROJECT_MAP.md` exists:** Read `PROJECT_MAP.md` (and `SECURITY.md` if present) first! Pass its module map into Reconnaissance/Hunter briefs so agents read target source surgically (`StartLine`/`EndLine`) instead of burning tokens on blind directory scans.
   - **If `PROJECT_MAP.md` does not exist:** Fall back cleanly to standard repository reconnaissance.
3. **Strict Sensitive-File Protection:**
   - Honor any prohibited file rules in `GEMINI.md`, `AGENTS.md`, or `.agent/rules/`.
   - **Never** read `.env`, active session directories (e.g., `.flask_session/`), local credential stores, `.db`/`.sqlite3` databases, or personal data dumps (`data/`, `liked_songs.json`, etc.). Inspect `.env.example`, schemas, and source code instead.

## 3. Two Token-Smart Execution Gears (With Adaptive Gear 2)

Unbounded parallel subagent fan-out exhausts output/thinking rate limits (`HTTP 429`) without improving audit accuracy. Antigravity dispatches subagents in **controlled sequential queues**:

### Gear 1 — Pre-Push / Branch Diff Gate (`quick` + `scoped`)
*Trigger:* User asks for a pre-push check, PR/branch security check, quick audit, or diff review.
- Automatically scope `scope_paths` to changed files (`git diff develop...HEAD --name-only` or `git diff main...HEAD --name-only`, plus unstaged working-tree edits if dirty) with `profile: "quick"`.
- Execute **sequentially (1 subagent at a time)**:
  1. Compact Reconnaissance over changed files & trust-boundary callers -> write `coverage-ledger.json` -> validate with `antigravity-validate.cjs ledger`.
  2. Launch **1 Hunter** `research` subagent (max 3–4 coverage units per batch) referencing [`references/antigravity-subagent-contract.md`](./references/antigravity-subagent-contract.md).
  3. For any candidate found, launch **1 fresh Verifier** (`finder_id !== verifier_id`) with zero access to Hunter chain-of-thought.
  4. Validate `findings.json` with `antigravity-validate.cjs findings` and present a concise pre-push verdict (`REPORT.md`).

### Gear 2 — Milestone / Pre-Release Full Audit (`standard` or `deep`)
*Trigger:* User explicitly asks for a full/comprehensive repository audit, milestone review, or pre-deploy release gate.
- Run all 6 phases across the target repository (or requested subsystem) using one of two size-adapted sub-gears:
  - **Gear 2-Compact (`< 3,000 LOC` and `<= 15` source files):** Independent Phase 3 Verifiers (`finder_id !== verifier_id`, zero Hunter chain-of-thought) execute both adversarial PoC/source refutation **and** line-by-line schema record verification. In Phase 5, the Parent consolidates `findings.json`, runs `antigravity-validate.cjs findings`, and launches an extra independent Phase 5 verifier **only** when a record was materially edited during consolidation or failed deterministic validation.
  - **Gear 2-Full (`>= 3,000 LOC` or `> 15` source files):** Keeps Phase 3 and Phase 5 passes distinct, executing Phase 5 mechanical record verifiers (`path:line` citation check, severity cap, schema branch check) with `TypeName: "research"` and `Model: "flash"` so primary model quota is preserved for Phase 2 Hunting and Phase 3 Exploitability.
- **Graduated Sequential Queue:** Dispatch **strictly 1 subagent at a time** immediately after any heavy Hunter run (at most 2 lightweight read-only `research` agents concurrently when idle), waiting for each completion notification before launching the next to prevent TPM rate-limit collisions.

## 4. Subagent Output & Batching Discipline (*Emit Once, Zero Echo*)

Include these two rules in every delegated Hunter, Critic, and Verifier prompt:

1. **Single Return (*Emit Once, Zero Echo*):** Do **not** call `send_message` at the end of your task when concluding your turn — output the required raw JSON object **once** in your final turn response (Antigravity delivers it automatically to the Parent). Calling `send_message` with a large JSON payload and repeating that JSON in your final message doubles output token spend and triggers post-send `429` errors. If `send_message` was strictly needed mid-run, your final turn response must contain literally `DONE`.
2. **Hunter Batch & Patch Cap:** Assign each Hunter at most **3–4 coverage units** per invocation (and cap output at **max 4 candidates** per Hunter run, keeping `remediation.code_changes[].fixed_code` excerpts concise at `<= 25` lines) to avoid 40k+ thinking/output token spikes in a single step.

# Google Antigravity Execution & Token-Smart Guide

This companion defines how Google Antigravity executes `security-audit` reliably across Windows, macOS, and Linux while protecting user API token quotas and honoring workspace rules.

## 1. Antigravity Tool & Sandbox Mapping

- **`Task tool` -> `invoke_subagent`:**
  - Use `invoke_subagent` with `TypeName: "research"` for read-only Phase 1 Reconnaissance, source-only Phase 2 Hunters, Coverage Critics, Phase 3 Candidate Verifiers, and Phase 5 Independent Record Verifiers.
  - Use `invoke_subagent` with `TypeName: "self"` only when a Hunter or Verifier must execute bounded offline local fixtures inside Antigravity's terminal sandbox (`BypassSandbox: false` — never bypass the sandbox for target-controlled code!).
  - Each `invoke_subagent` invocation returns a distinct `conversationId`. Derive canonical lowercase `agent_id` values (e.g., `hunter-auth-01`, `verifier-auth-01`) and record the distinct subagent run so `finder_id !== verifier_id` is strictly upheld.
- **Default Output Root (Sandbox-Compatible):**
  - When the user does not specify an output path in full audit mode, write run outputs under `<Artifact Directory Path>/security-audit/<repo-name>/run-<N>` (accessible inside Antigravity's standard sandbox on Windows, macOS, and Linux without requiring host home permissions), and surface `REPORT.md` as a clickable `file://` link or user-facing artifact.
- **Cross-Platform Validators (Windows + POSIX):**
  - Always invoke the cross-platform wrapper [`scripts/antigravity-validate.cjs`](./scripts/antigravity-validate.cjs) instead of calling `validate-*.cjs` directly (direct CLI calls fail on Windows because POSIX `O_NOFOLLOW` is absent on Win32):
    ```bash
    node "<skill_dir>/scripts/antigravity-validate.cjs" ledger "<output-dir>/coverage-ledger.json"
    node "<skill_dir>/scripts/antigravity-validate.cjs" findings "<output-dir>/findings.json"
    ```

## 2. Graceful Workspace Context & Sensitive-File Guard

Before Phase 1 Reconnaissance (or focused guidance exploration):

1. **Check for workspace orientation files (`PROJECT_MAP.md`, `PROJECT_TASKS.md`, `SECURITY.md`, `GLOSSARY.md`):**
   - **If `PROJECT_MAP.md` exists:** Read `PROJECT_MAP.md` (and `SECURITY.md` if present) first! Pass its module map into Reconnaissance/Hunter briefs so agents read target source surgically (`StartLine`/`EndLine`) instead of burning tokens on blind directory scans.
   - **If `PROJECT_MAP.md` does not exist:** Fall back cleanly to standard repository reconnaissance.
2. **Strict Sensitive-File Protection:**
   - Honor any prohibited file rules in `GEMINI.md`, `AGENTS.md`, or `.agent/rules/`.
   - **Never** read `.env`, active session directories (e.g., `.flask_session/`), local credential stores, `.db`/`.sqlite3` databases, or personal data dumps (`data/`, `liked_songs.json`, etc.). Inspect `.env.example`, schemas, and source code instead.

## 3. Two Token-Smart Execution Gears (Sequential Concurrency Control)

Unbounded parallel subagent fan-out can exhaust user token budgets and trigger API rate limits without improving audit accuracy. Antigravity runs subagents in **controlled sequential queues**:

### Gear 1 — Pre-Push / Branch Diff Gate (`quick` + `scoped`)
*Trigger:* User asks for a pre-push check, PR/branch security check, quick audit, or diff review.
- Automatically scope `scope_paths` to changed files (`git diff develop...HEAD --name-only` or `git diff main...HEAD --name-only`, plus unstaged working-tree edits if dirty).
- Set `profile: "quick"` and `budget` conservatively.
- Execute **sequentially (1 subagent at a time)**:
  1. Compact Reconnaissance over changed files & their trust-boundary callers (leveraging `PROJECT_MAP.md` when available) -> write `coverage-ledger.json` -> validate with `antigravity-validate.cjs ledger`.
  2. Launch **1 Hunter** `research` subagent for the in-scope diff units.
  3. For any candidate found, launch **1 fresh Verifier** `research` subagent (`finder_id !== verifier_id`) with zero access to Hunter chain-of-thought.
  4. Validate `findings.json` with `antigravity-validate.cjs findings` and present a concise pre-push verdict (`REPORT.md`).

### Gear 2 — Milestone / Pre-Release Full Audit (`standard` or `deep`)
*Trigger:* User explicitly asks for a full/comprehensive repository audit, milestone review, or pre-deploy release gate.
- Run all 6 phases across the target repository (or requested subsystem).
- **Concurrency Cap:** Dispatch **at most 1 to 2 subagents concurrently** (preferring sequential 1-by-1 execution unless the user explicitly asks for parallel speed). Wait for each subagent notification before launching the next batch so token spend stays predictable and rate-limit safe.

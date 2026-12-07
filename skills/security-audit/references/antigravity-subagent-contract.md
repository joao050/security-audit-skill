# Antigravity Compact Subagent Schema & Output Contract

> **Purpose:** Token-efficient reference for delegated **Hunters (Phase 2)** and **Verifiers (Phases 3 & 5)**. Read this file instead of the 461-line `report-schema.json`. Every object enforces `additionalProperties: false`.

## 1. Mandatory Invariants (Enforced by `antigravity-validate.cjs`)

- **Output Discipline (*Emit Once, Zero Echo*):** Return **only** the requested raw JSON object in your final turn response (no surrounding markdown prose). Do **not** call `send_message` before returning; if `send_message` was strictly required mid-task, your final message must be literally `DONE`.
- **`fingerprint`:** Matches `^[A-Za-z0-9][A-Za-z0-9._:/@+-]*$`. Stable across states (never embed line numbers, wave, agent ID, severity, or verdict). `findings.json` must be **sorted lexicographically** by `fingerprint`.
- **Source Paths (`file`, `file_name`, `reviewed_paths`):** Repository-relative POSIX paths (`src/auth/handler.js`). Never use absolute paths, `~`, `..`, `.`, `\`, `:`, trailing spaces/dots, or Windows reserved names (`CON`, `NUL`, `AUX`, `PRN`, `COM1..9`, `LPT1..9`).
- **`trace` Ordering (`line` >= 1 integer):**
  - 1 item: `kind` must be `"entrypoint"` or `"sink"`.
  - 2+ items: `trace[0].kind === "entrypoint"`, intermediate items `"propagation"`, last item `"sink"`.
- **`conditions[].kind` Enum:** `"authentication_level" | "authorization_role" | "user_interaction" | "system_configuration" | "network_routing" | "environmental_dependency" | "data_state" | "timing_dependency" | "third_party_dependency"`.
- **`severity` & `confidence` (`confirmed` ONLY — forbidden in `needs_validation` and `rejected`):**
  - `severity.likelihood.score`, `severity.impact.score`, `severity.overall_severity`: `"informational" | "low" | "medium" | "high" | "critical"`, with **`overall_severity <= impact.score`**.
  - `confidence`: `{ "score": "low" | "medium" | "high", "reason": "<non-empty>" }`.
- **Mutually Exclusive Branch Fields:**
  - `confirmed`: requires `root_cause`, `intended_behavior`, `conditions`, `execution`, `remediation`, `severity`, `confidence`. Forbids `claimed_root_cause`, `blockers`, `validation_plan`, `reason`.
  - `needs_validation`: requires `claimed_root_cause`, `blockers` (non-empty), `validation_plan` (at least one visible `local` or `deployment` string). Forbids `root_cause`, `severity`, `execution`, `remediation`, `reason`.
  - `rejected`: requires `claimed_root_cause`, `reason`. Forbids `root_cause`, `severity`, `execution`, `remediation`, `blockers`, `validation_plan`.
- **Check Ownership (`agent_id`):** Matches `^[a-z0-9][a-z0-9_-]{0,63}$` (not Windows device names). `method: "source"` requires `artifact: null`; `method: "local"` requires parent-promoted `"agents/<agent_id>/artifacts/<file>"`.

## 2. Canonical `findings.json` Branches (`confirmed`, `needs_validation`, `rejected`)

<!-- contract:findings-examples -->
```json
[
  {
    "verdict": "confirmed",
    "fingerprint": "auth-handler-missing-owner-check",
    "title": "Missing tenant ownership check on record update",
    "description": "Authenticated user A can overwrite tenant B records by supplying B's record ID.",
    "root_cause": "updateRecord loads and writes the record by ID without comparing record.ownerId to session.userId.",
    "intended_behavior": "Only the record owner may modify the target record.",
    "trace": [
      { "kind": "entrypoint", "file": "src/routes/records.js", "line": 18, "scope": "putRecord", "description": "Reads untrusted params.id and body from authenticated request." },
      { "kind": "propagation", "file": "src/services/records.js", "line": 42, "scope": "updateRecord", "description": "Forwards id without passing caller identity." },
      { "kind": "sink", "file": "src/store/records.js", "line": 67, "scope": "saveById", "description": "Persists mutation directly to storage." }
    ],
    "evidence": [
      { "file": "src/services/records.js", "line": 42, "description": "No ownership predicate guards saveById(id, patch)." }
    ],
    "conditions": [
      { "kind": "authentication_level", "description": "Caller holds any valid non-admin user session." }
    ],
    "execution": {
      "attacker_perspective": "Authenticated tenant-A user targeting a known record ID owned by tenant-B.",
      "payloads": ["PUT /api/records/rec_tenant_b {\"title\":\"tampered\"}"],
      "instructions": ["Invoke updateRecord in sandboxed local harness with dummy session user_a and target rec_tenant_b."],
      "observed_result": "rec_tenant_b.title changed to 'tampered' without authorization error."
    },
    "remediation": {
      "strategy": "Enforce record.ownerId === session.userId inside updateRecord before mutating state.",
      "code_changes": [
        { "file_name": "src/services/records.js", "fixed_code": "if (record.ownerId !== actorId) throw new ForbiddenError();" }
      ]
    },
    "severity": {
      "likelihood": { "score": "high", "reason": "Reachable over standard API route by any logged-in user." },
      "impact": { "score": "high", "reason": "Cross-tenant data tampering on arbitrary records." },
      "overall_severity": "high"
    },
    "confidence": { "score": "high", "reason": "Complete source trace verified and reproduced in local sandbox." }
  },
  {
    "verdict": "needs_validation",
    "fingerprint": "parser-size-limit-unverified",
    "title": "Potential unbounded payload size behind reverse proxy",
    "description": "Body buffer allocation lacks an in-app cap if upstream proxy body limit is disabled.",
    "claimed_root_cause": "readRawStream concatenates chunks without checking cumulative byte length.",
    "trace": [
      { "kind": "entrypoint", "file": "src/http/raw.js", "line": 12, "scope": "readRawStream", "description": "Reads request stream chunks into memory." }
    ],
    "evidence": [
      { "file": "src/http/raw.js", "line": 19, "description": "Buffer.concat executes without a maxBytes guard." }
    ],
    "blockers": ["Ingress reverse-proxy max_body_size configuration is absent from this repository."],
    "validation_plan": {
      "deployment": "Owner inspects ingress gateway config to confirm whether client_max_body_size is enforced upstream."
    }
  },
  {
    "verdict": "rejected",
    "fingerprint": "session-cookie-flag-mitigated",
    "title": "Suspected missing HttpOnly cookie attribute",
    "description": "Initial route helper omits cookie flags, but response middleware enforces HttpOnly.",
    "claimed_root_cause": "loginRoute passes raw token string to setSession.",
    "trace": [
      { "kind": "sink", "file": "src/auth/session.js", "line": 31, "scope": "setSession", "description": "Serializes cookie with httpOnly: true hardcoded." }
    ],
    "evidence": [
      { "file": "src/auth/session.js", "line": 31, "description": "COOKIE_DEFAULTS freezes httpOnly: true and cannot be overridden." }
    ],
    "reason": "setSession unconditionally applies httpOnly: true at line 31."
  }
]
```

## 3. Phase 2 Hunter Return Contract (`proposed_verdict` replaces `verdict`)

Each `candidates[]` item matches `confirmed` or `needs_validation` above, except key `"proposed_verdict"` is used instead of `"verdict"`. Cap batches at **max 3–4 coverage units (and max 4 candidates)** per Hunter run, with `fixed_code` excerpts <= 25 lines.

<!-- contract:hunter-example -->
```json
{
  "units": [
    {
      "coverage_id": "HTTP%20API::unauthenticated%20client%20-%3E%20tenant%20store::auth-handler::Broken%20Object%20Level%20Authorization",
      "disposition": "candidate",
      "reviewed_paths": ["src/routes/records.js", "src/services/records.js", "src/store/records.js"],
      "checks": [
        {
          "agent_id": "hunter-auth-01",
          "reviewed_paths": ["src/routes/records.js", "src/services/records.js", "src/store/records.js"],
          "invariant": "Record mutations verify caller ownership before persistence.",
          "method": "source",
          "result": "updateRecord writes by ID without checking caller tenant.",
          "artifact": null
        }
      ],
      "candidate_fingerprints": ["auth-handler-missing-owner-check"],
      "unresolved": []
    }
  ],
  "candidates": [
    {
      "proposed_verdict": "needs_validation",
      "fingerprint": "auth-handler-missing-owner-check",
      "title": "Missing tenant ownership check on record update",
      "description": "updateRecord does not verify record.ownerId when router middleware is bypassed.",
      "claimed_root_cause": "updateRecord omits caller ownership predicate.",
      "trace": [
        { "kind": "entrypoint", "file": "src/routes/records.js", "line": 18, "scope": "putRecord", "description": "Reads params.id." },
        { "kind": "sink", "file": "src/services/records.js", "line": 42, "scope": "updateRecord", "description": "Mutates record by ID." }
      ],
      "evidence": [
        { "file": "src/services/records.js", "line": 42, "description": "No ownerId check before saveById." }
      ],
      "blockers": ["Requires isolated local fixture run to confirm router middleware does not pre-filter params.id."],
      "validation_plan": {
        "local": "Execute putRecord handler with dummy tenant-A session against dummy tenant-B record fixture."
      }
    }
  ],
  "hardening": ["Add unit test asserting ForbiddenError on cross-tenant IDs."],
  "uncovered": []
}
```

## 4. Phase 3 & Phase 5 Verifier Return Contracts

- **Phase 3 Candidate Verifier (`finder_id !== verifier_id`):**

<!-- contract:phase3-verifier-example -->
```json
{
  "decision": "rejected",
  "record": {
    "verdict": "rejected",
    "fingerprint": "session-cookie-flag-mitigated",
    "title": "Suspected missing HttpOnly cookie attribute",
    "description": "setSession enforces httpOnly: true unconditionally.",
    "claimed_root_cause": "loginRoute passes raw token string to setSession.",
    "trace": [
      { "kind": "sink", "file": "src/auth/session.js", "line": 31, "scope": "setSession", "description": "Applies frozen COOKIE_DEFAULTS." }
    ],
    "evidence": [
      { "file": "src/auth/session.js", "line": 31, "description": "httpOnly: true is enforced on all session cookies." }
    ],
    "reason": "Source at src/auth/session.js:31 prevents overriding httpOnly."
  }
}
```

- **Phase 5 Independent Record Verifier (`verified` or `replace`):**

<!-- contract:phase5-verifier-examples -->
```json
[
  { "decision": "verified", "fingerprint": "auth-handler-missing-owner-check" },
  {
    "decision": "replace",
    "reason": "Corrected sink line number from 41 to 42 after current-source line check.",
    "record": {
      "verdict": "needs_validation",
      "fingerprint": "parser-size-limit-unverified",
      "title": "Potential unbounded payload size behind reverse proxy",
      "description": "Body buffer allocation lacks an in-app cap if upstream proxy body limit is disabled.",
      "claimed_root_cause": "readRawStream concatenates chunks without checking cumulative byte length.",
      "trace": [
        { "kind": "entrypoint", "file": "src/http/raw.js", "line": 12, "scope": "readRawStream", "description": "Reads request stream chunks into memory." }
      ],
      "evidence": [
        { "file": "src/http/raw.js", "line": 19, "description": "Buffer.concat executes without a maxBytes guard." }
      ],
      "blockers": ["Ingress reverse-proxy max_body_size configuration is absent from this repository."],
      "validation_plan": {
        "deployment": "Owner inspects ingress gateway config to confirm whether client_max_body_size is enforced upstream."
      }
    }
  }
]
```

## 5. Phase 2 Coverage Critic Return Contract

`stop` is `true` only when `missing_units` and `reassign_ids` are both empty. Critics propose coverage gaps, never findings.

<!-- contract:critic-example -->
```json
{
  "missing_units": [
    {
      "surface": "Webhook Receiver",
      "boundary": "external webhook sender -> signature verifier",
      "subsystem": "webhooks",
      "attack_class": "Signature Verification Bypass",
      "starting_paths": ["src/webhooks/verify.js"],
      "selected_companion_blocks": ["PROTOCOLS-RPC-AND-MESSAGING.md#webhooks"],
      "excluded_blocks": [{ "block": "CLIENT-SIDE.md#dom", "reason": "Server-only endpoint" }],
      "reason": "src/webhooks/verify.js parses HMAC headers outside the main HTTP auth router."
    }
  ],
  "reassign_ids": [],
  "resolved_prior_leads": [],
  "stop": false
}
```

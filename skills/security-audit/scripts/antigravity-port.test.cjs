"use strict";

const assert = require("node:assert/strict");
const { spawnSync } = require("node:child_process");
const fs = require("node:fs");
const os = require("node:os");
const path = require("node:path");
const test = require("node:test");

const { runValidator } = require("./antigravity-validate.cjs");
const ledgerValidator = require("../validate-coverage-ledger.cjs");

const skillDir = path.resolve(__dirname, "..");
const repoRoot = path.resolve(skillDir, "..", "..");
const contractPath = path.join(skillDir, "references", "antigravity-subagent-contract.md");

function extractTaggedJsonBlock(markdown, tag) {
  const escaped = tag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const regex = new RegExp(`<!--\\s*contract:${escaped}\\s*-->\\s*\`\`\`json\\r?\\n([\\s\\S]*?)\\r?\\n\`\`\``);
  const match = markdown.match(regex);
  assert.ok(match, `Missing tagged JSON block <!-- contract:${tag} --> in subagent contract`);
  return JSON.parse(match[1]);
}

function withTempJson(prefix, data, fn) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), `agy-audit-${prefix}-`));
  const filePath = path.join(dir, `${prefix}.json`);
  fs.writeFileSync(filePath, JSON.stringify(data, null, 2), "utf8");
  try {
    return fn(filePath);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

test("Seam 1: subagent contract findings, hunter, and verifier JSON blocks pass official validators", () => {
  assert.equal(fs.existsSync(contractPath), true, "Expected references/antigravity-subagent-contract.md to exist");
  const markdown = fs.readFileSync(contractPath, "utf8");

  // 1. All three findings.json branches (confirmed, needs_validation, rejected) must pass runValidator("findings")
  const findingsExamples = extractTaggedJsonBlock(markdown, "findings-examples");
  assert.equal(Array.isArray(findingsExamples), true);
  assert.deepEqual(
    findingsExamples.map((entry) => entry.verdict),
    ["confirmed", "needs_validation", "rejected"]
  );
  withTempJson("findings", findingsExamples, (filePath) => {
    assert.equal(runValidator("findings", filePath), 0);
  });

  // 2. Phase 2 Hunter output: candidate promoted to verdict passes findings validator, and unit merges cleanly into ledger validator
  const hunterExample = extractTaggedJsonBlock(markdown, "hunter-example");
  assert.equal(Array.isArray(hunterExample.units), true);
  assert.equal(hunterExample.units.length, 1);
  assert.equal(Array.isArray(hunterExample.candidates), true);
  assert.equal(hunterExample.candidates.length, 1);

  const promotedCandidates = hunterExample.candidates.map(({ proposed_verdict, ...rest }) => ({
    verdict: proposed_verdict,
    ...rest,
  }));
  withTempJson("hunter-promoted", promotedCandidates, (filePath) => {
    assert.equal(runValidator("findings", filePath), 0);
  });

  const hunterUnit = hunterExample.units[0];
  const refs = {
    surface: "HTTP API",
    boundary: "unauthenticated client -> tenant store",
    subsystem: "auth-handler",
    attack_class: "Broken Object Level Authorization",
  };
  const coverageId = ledgerValidator.canonicalCoverageId(refs);
  const ledgerDoc = [
    {
      coverage_id: coverageId,
      canonical_refs: refs,
      ...refs,
      starting_paths: hunterUnit.reviewed_paths,
      ordinary_attack_class_block: "ATTACK-CLASSES.md#Access control",
      selected_companion_blocks: ["WEB-PROTOCOL-AND-AUTH.md#Authentication-coverage attack classes"],
      excluded_blocks: [
        {
          block: "MEMORY-SAFETY-AND-BINARY.md#Bounds, integer, and representation attack classes",
          reason: "Pure JavaScript target",
        },
      ],
      prior_status: "new",
      attempts: [],
      wave: 1,
      status: hunterUnit.disposition,
      agent_id: hunterUnit.checks[0].agent_id,
      reviewed_paths: hunterUnit.reviewed_paths,
      local_checks: hunterUnit.checks,
      result_fingerprints: hunterUnit.candidate_fingerprints,
      unresolved: hunterUnit.unresolved,
    },
  ];
  withTempJson("ledger", ledgerDoc, (filePath) => {
    assert.equal(runValidator("ledger", filePath), 0);
  });

  // 3. Phase 3 & Phase 5 Verifier outputs contain valid replacement/verified records
  const phase3Example = extractTaggedJsonBlock(markdown, "phase3-verifier-example");
  assert.equal(phase3Example.decision, phase3Example.record.verdict);
  withTempJson("phase3-record", [phase3Example.record], (filePath) => {
    assert.equal(runValidator("findings", filePath), 0);
  });

  const phase5Examples = extractTaggedJsonBlock(markdown, "phase5-verifier-examples");
  assert.equal(phase5Examples[0].decision, "verified");
  assert.equal(phase5Examples[1].decision, "replace");
  withTempJson("phase5-record", [phase5Examples[1].record], (filePath) => {
    assert.equal(runValidator("findings", filePath), 0);
  });
});

test("Seam 1b: subagent contract covers coverage-critic payload and stays in sync with report-schema.json enums", () => {
  const markdown = fs.readFileSync(contractPath, "utf8");
  const schema = JSON.parse(fs.readFileSync(path.join(skillDir, "report-schema.json"), "utf8"));

  const criticExample = extractTaggedJsonBlock(markdown, "critic-example");
  assert.deepEqual(Object.keys(criticExample).sort(), [
    "missing_units",
    "reassign_ids",
    "resolved_prior_leads",
    "stop",
  ]);
  assert.equal(typeof criticExample.stop, "boolean");

  const confirmedSchema = schema.items.oneOf[0].properties;
  const expectedEnums = [
    ...confirmedSchema.trace.items.properties.kind.enum,
    ...confirmedSchema.conditions.items.properties.kind.enum,
    ...confirmedSchema.severity.properties.overall_severity.enum,
    ...confirmedSchema.confidence.properties.score.enum,
  ];
  for (const token of expectedEnums) {
    assert.equal(
      markdown.includes(`"${token}"`),
      true,
      `Expected contract markdown to document report-schema enum value "${token}"`
    );
  }
});

function assertLocalMarkdownLinksExist(markdownPath, content) {
  const dir = path.dirname(markdownPath);
  const linkRegex = /\[[^\]]+\]\((?!https?:\/\/|mailto:|#)([^)#]+)(?:#[^)]+)?\)/g;
  let match;
  while ((match = linkRegex.exec(content)) !== null) {
    const relTarget = match[1].trim();
    const resolved = path.resolve(dir, relTarget);
    assert.equal(
      fs.existsSync(resolved),
      true,
      `Broken relative link "${relTarget}" in ${path.relative(repoRoot, markdownPath)}`
    );
  }
}

test("Seam 2: port workflow and docs enforce token-smart optimizations across Diff, Unit, and Six-Phase modes", () => {
  const workflowPath = path.join(skillDir, "ANTIGRAVITY-WORKFLOW.md");
  const skillPath = path.join(skillDir, "SKILL.md");
  const guidePath = path.join(repoRoot, "ANTIGRAVITY.md");

  const workflow = fs.readFileSync(workflowPath, "utf8");
  const skill = fs.readFileSync(skillPath, "utf8");
  const guide = fs.readFileSync(guidePath, "utf8");

  // Extract only the Google Antigravity Platform Adapter block from SKILL.md
  const adapterMatch = skill.match(/### Google Antigravity Platform Adapter[\s\S]*?(?=\r?\n## )/);
  assert.ok(adapterMatch, "Expected Google Antigravity Platform Adapter section in SKILL.md");
  const adapterBlock = adapterMatch[0];

  assertLocalMarkdownLinksExist(workflowPath, workflow);
  assertLocalMarkdownLinksExist(skillPath, adapterBlock);
  assertLocalMarkdownLinksExist(guidePath, guide);

  // Improvement 1: audit-sandbox-worker via define_subagent replaces TypeName: "self" & blocks delegate/run-agents.cjs
  assert.equal(workflow.includes('TypeName: "self"'), false, 'ANTIGRAVITY-WORKFLOW.md must not instruct TypeName: "self"');
  assert.equal(adapterBlock.includes('TypeName: "self"'), false, 'SKILL.md adapter must not instruct TypeName: "self"');
  assert.match(workflow, /define_subagent/);
  assert.match(workflow, /audit-sandbox-worker/);
  assert.match(workflow, /EnableWriteTools:\s*true/);
  assert.match(workflow, /EnableMCPTools:\s*false/);
  assert.match(workflow, /EnableSubagentTools:\s*false/);
  assert.match(workflow, /run-agents\.cjs/);
  assert.match(adapterBlock, /audit-sandbox-worker/);
  assert.match(adapterBlock, /run-agents\.cjs/);

  // Improvement 2: compact subagent contract & DIFF-REVIEW / UNIT-REVIEW token guards referenced
  assert.match(workflow, /references\/antigravity-subagent-contract\.md/);
  assert.match(adapterBlock, /references\/antigravity-subagent-contract\.md/);
  assert.match(workflow, /DIFF-REVIEW\.md/);
  assert.match(workflow, /UNIT-REVIEW\.md/);
  assert.match(workflow, /--exclude/);
  assert.match(adapterBlock, /DIFF-REVIEW\.md/);
  assert.match(adapterBlock, /--exclude/);

  // Improvement 3: Emit Once, Zero Echo & Hunter batch limits
  assert.match(workflow, /Emit Once,\s*Zero Echo/i);
  assert.match(workflow, /send_message/);
  assert.match(workflow, /3[–-]4/);

  // Improvement 4: Adaptive Gear 2-Compact (< 3,000 LOC) & Gear 2-Full (Model: "flash" in Phase 5)
  assert.match(workflow, /Gear 2-Compact/);
  assert.match(workflow, /Gear 2-Full/);
  assert.match(workflow, /Model:\s*"flash"/);

  // Improvement 5: Pre-Audit Context Check (/compact) in workflow and guide
  assert.match(workflow, /\/compact/);
  assert.match(guide, /\/compact/);
  assert.match(guide, /Gear 2-Compact/);
});

const validatorCliPath = path.join(__dirname, "antigravity-validate.cjs");

function runCli(args) {
  return spawnSync(process.execPath, [validatorCliPath, ...args], {
    cwd: repoRoot,
    encoding: "utf8",
    timeout: 10000,
  });
}

test("Seam 3a: antigravity-validate CLI supports --self-test, crossChecks parity, and Win32/POSIX hostile input limits", () => {
  // 1. --self-test succeeds cleanly for CI health / upstream-sync validation
  const selfTest = runCli(["--self-test"]);
  assert.equal(selfTest.status, 0, `Expected --self-test exit 0, got stderr: ${selfTest.stderr}`);
  assert.match(selfTest.stdout, /PASS:\s*antigravity-validate self-test/i);

  // 2. Rejects unsafe source path through CLI
  const markdown = fs.readFileSync(contractPath, "utf8");
  const badFinding = structuredClone(extractTaggedJsonBlock(markdown, "findings-examples")[0]);
  badFinding.trace[0].file = "../outside-repo.js";
  withTempJson("unsafe-path", [badFinding], (filePath) => {
    const res = runCli(["findings", filePath]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /must be a safe repository-relative source path/);
  });

  // 3. Rejects nonexistent attack-class block name via crossChecks on both Win32 and POSIX
  const refs = {
    surface: "HTTP API",
    boundary: "client -> store",
    subsystem: "auth",
    attack_class: "BOLA",
  };
  const badBlockLedger = [
    {
      coverage_id: ledgerValidator.canonicalCoverageId(refs),
      canonical_refs: refs,
      ...refs,
      starting_paths: ["src/auth.js"],
      ordinary_attack_class_block: "ATTACK-CLASSES.md#nonexistent-heading-xyz",
      selected_companion_blocks: [],
      excluded_blocks: [],
      prior_status: "new",
      attempts: [],
      wave: 1,
      status: "planned",
      agent_id: null,
      reviewed_paths: [],
      local_checks: [],
      result_fingerprints: [],
      unresolved: [],
    },
  ];
  withTempJson("bad-block-ledger", badBlockLedger, (filePath) => {
    const res = runCli(["ledger", filePath]);
    assert.equal(res.status, 1);
    assert.match(res.stderr, /is not a heading or a bold class name in the skill files/);
  });

  // 4. Rejects excessive nesting depth (>64) without uncaught exception stack
  const deepText = "[".repeat(66) + "]".repeat(66);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-cli-limits-"));
  try {
    const deepFile = path.join(dir, "deep.json");
    fs.writeFileSync(deepFile, deepText, "utf8");
    const deepRes = runCli(["findings", deepFile]);
    assert.equal(deepRes.status, 1);
    assert.match(deepRes.stderr, /64 level nesting depth limit/);
    assert.doesNotMatch(deepRes.stderr, /at Object\./);

    // 5. Rejects oversized top-level array (>1000 items) without uncaught exception stack
    const hugeArrayFile = path.join(dir, "huge.json");
    fs.writeFileSync(hugeArrayFile, `[${new Array(1002).fill("0").join(",")}]`, "utf8");
    const hugeRes = runCli(["findings", hugeArrayFile]);
    assert.equal(hugeRes.status, 1);
    assert.match(hugeRes.stderr, /1000 item array limit/);
    assert.doesNotMatch(hugeRes.stderr, /at Object\./);

    // 6. Escapes terminal control sequences in stderr diagnostics
    const poisoned = structuredClone(extractTaggedJsonBlock(markdown, "findings-examples")[2]);
    poisoned.verdict = "bad\u001b[31m\u202e";
    const poisonedFile = path.join(dir, "poisoned.json");
    fs.writeFileSync(poisonedFile, JSON.stringify([poisoned]), "utf8");
    const poisonedRes = runCli(["findings", poisonedFile]);
    assert.equal(poisonedRes.status, 1);
    assert.equal(poisonedRes.stderr.includes("\u001b"), false);
    assert.equal(poisonedRes.stderr.includes("\u202e"), false);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
});

function resolveUpstreamBaselineRef() {
  const hasRef = (ref) =>
    spawnSync("git", ["rev-parse", "--verify", "--quiet", ref], { cwd: repoRoot, stdio: "ignore" }).status === 0;
  if (hasRef("MERGE_HEAD")) return "MERGE_HEAD";
  if (
    hasRef("upstream/main") &&
    spawnSync("git", ["merge-base", "--is-ancestor", "upstream/main", "HEAD"], { cwd: repoRoot, stdio: "ignore" })
      .status === 0
  ) {
    return "upstream/main";
  }
  return "HEAD";
}

test("Seam 3b: upstream-sync.json validatorCommands pass and upstream core files remain untouched", () => {
  const syncCfgPath = path.join(repoRoot, ".github", "upstream-sync.json");
  const syncCfg = JSON.parse(fs.readFileSync(syncCfgPath, "utf8"));

  assert.equal(
    syncCfg.inPlaceModifiedPaths.includes("skills/security-audit/references/antigravity-subagent-contract.md"),
    true,
    "upstream-sync.json must track antigravity-subagent-contract.md"
  );
  assert.equal(
    syncCfg.inPlaceModifiedPaths.includes("skills/security-audit/scripts/antigravity-port.test.cjs"),
    true,
    "upstream-sync.json must track antigravity-port.test.cjs"
  );
  assert.equal(Array.isArray(syncCfg.validatorCommands) && syncCfg.validatorCommands.length > 0, true);

  for (const cmd of syncCfg.validatorCommands) {
    // Avoid infinite recursion when validatorCommands includes node --test on this file
    if (cmd.includes("antigravity-port.test.cjs")) continue;
    const parts = cmd.split(/\s+/);
    const res = spawnSync(parts[0], parts.slice(1), {
      cwd: repoRoot,
      encoding: "utf8",
      timeout: 15000,
    });
    assert.equal(res.status, 0, `validatorCommand "${cmd}" failed with status ${res.status}: ${res.stderr}`);
  }

  // Verify Zero-Conflict Rule: protected Cloudflare files match upstream/MERGE_HEAD untouched
  const protectedUpstreamFiles = [
    "skills/security-audit/report-schema.json",
    "skills/security-audit/validate-findings.cjs",
    "skills/security-audit/validate-findings.test.cjs",
    "skills/security-audit/validate-coverage-ledger.cjs",
    "skills/security-audit/validate-coverage-ledger.test.cjs",
    "skills/security-audit/RECONNAISSANCE.md",
    "skills/security-audit/HUNTING.md",
    "skills/security-audit/VALIDATION-AND-REPORTING.md",
    "skills/security-audit/ATTACK-CLASSES.md",
  ];
  const baselineRef = resolveUpstreamBaselineRef();
  const diffRes = spawnSync("git", ["diff", "--name-only", baselineRef, "--", ...protectedUpstreamFiles], {
    cwd: repoRoot,
    encoding: "utf8",
  });
  assert.equal(diffRes.status, 0);
  assert.equal(
    diffRes.stdout.trim(),
    "",
    `Protected upstream files must remain untouched relative to ${baselineRef}, modified: ${diffRes.stdout}`
  );
});

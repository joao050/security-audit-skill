"use strict";

/**
 * Runner autonomo zero-dependency para GitHub Actions (.github/scripts/cloud-upstream-sync.cjs).
 * Opera em dois estagios isolados por privilegio:
 *   1. --validate-only (job contents: read, sem GH_TOKEN): valida merge temporario com seguranca.
 *   2. --sync-only (job contents: write / pull-requests: write): nunca executa codigo do upstream,
 *      vincula a janela de 14 dias ao SHA exato do head e usa --match-head-commit no gh pr merge.
 */

const { execFileSync, execSync, spawnSync } = require("node:child_process");
const fs = require("node:fs");
const path = require("node:path");

const SYNC_BRANCH = "chore/upstream-sync";
const BOT_LOGINS = new Set(["github-actions[bot]", "app/github-actions", "github-actions"]);
const TRUSTED_ASSOCIATIONS = new Set(["OWNER", "MEMBER", "COLLABORATOR"]);

function normalizePath(p) {
  return String(p).replace(/\\/g, "/").replace(/\/+$/, "");
}

function matchesPrefixCaseSafe(filePath, prefix) {
  const fLower = filePath.toLowerCase();
  const pLower = prefix.toLowerCase();
  return fLower === pLower || fLower.startsWith(`${pLower}/`);
}

function neutralizeMentions(text) {
  return String(text || "").replace(/@/g, "@\u200b");
}

function runGit(cwd, args) {
  return execFileSync("git", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
}

function hasRef(cwd, ref) {
  return spawnSync("git", ["rev-parse", "--verify", "--quiet", ref], { cwd, stdio: "ignore" }).status === 0;
}

function writeGithubOutput(key, value) {
  if (process.env.GITHUB_OUTPUT) {
    fs.appendFileSync(process.env.GITHUB_OUTPUT, `${key}=${value}\n`, "utf8");
  }
}

function runGhJson(cwd, args) {
  const out = execFileSync("gh", args, {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  }).trim();
  return out ? JSON.parse(out) : null;
}

function listCommits(cwd, revisionArgs) {
  const format = "%H%x1f%h%x1f%an%x1f%aI%x1f%s";
  const raw = execFileSync("git", ["log", "-z", `--format=${format}`, ...revisionArgs], {
    cwd,
    encoding: "utf8",
    stdio: ["ignore", "pipe", "pipe"],
  });
  if (!raw) return [];
  return raw
    .split("\0")
    .filter(Boolean)
    .map((record) => {
      const [sha, shortSha, author, date, subject] = record.trim().split("\x1f");
      return { sha, shortSha, author, date, subject };
    });
}

function checkMergeTreeConflict(cwd, baseRef, upstreamRef) {
  const res = spawnSync(
    "git",
    ["merge-tree", "--write-tree", "--name-only", baseRef, upstreamRef],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  if (res.status === 0) return null;

  const stdout = (res.stdout || "").replace(/\r\n/g, "\n");
  const sections = stdout.split("\n\n");
  const headerLines = (sections[0] || "").split("\n").map((l) => l.trim()).filter(Boolean);
  const conflictedSet = new Set(headerLines.slice(1));
  for (const line of stdout.split("\n")) {
    const match = line.match(/Merge conflict in (.+)$/);
    if (match && match[1]) conflictedSet.add(match[1].trim());
  }
  return { conflictedFiles: Array.from(conflictedSet) };
}

function detectPortingTargets(changedFiles, cfg) {
  const targets = [];
  const mirroredEntries = Object.entries(cfg.mirroredPaths || {}).map(([s, d]) => [
    normalizePath(s),
    normalizePath(d),
  ]);
  const inPlaceList = (cfg.inPlaceModifiedPaths || []).map(normalizePath);

  for (const rawFile of changedFiles) {
    const file = normalizePath(rawFile);

    if (matchesPrefixCaseSafe(file, ".github")) {
      targets.push({
        type: "PROTECTED_AUTOMATION",
        sourcePrefix: ".github",
        targetPath: ".github",
        upstreamFile: file,
      });
    }

    for (const [sourcePrefix, targetPath] of mirroredEntries) {
      if (matchesPrefixCaseSafe(file, sourcePrefix)) {
        targets.push({ type: "MIRRORED", sourcePrefix, targetPath, upstreamFile: file });
      } else if (targetPath && matchesPrefixCaseSafe(file, targetPath)) {
        targets.push({ type: "MIRRORED_DEST", sourcePrefix, targetPath, upstreamFile: file });
      }
    }

    for (const inPlacePath of inPlaceList) {
      if (matchesPrefixCaseSafe(file, inPlacePath)) {
        targets.push({
          type: "IN_PLACE",
          sourcePrefix: inPlacePath,
          targetPath: inPlacePath,
          upstreamFile: file,
        });
      }
    }
  }
  return targets;
}

function parseTimestamp(value) {
  if (!value) return null;
  const ts = value instanceof Date ? value.getTime() : Date.parse(value);
  if (Number.isNaN(ts)) {
    throw new Error(`Timestamp invalido: ${value}`);
  }
  return ts;
}

function evaluateCloudSyncDecision(input = {}) {
  const {
    classification,
    validatorsPassed = false,
    prCreatedAt = null,
    lastHumanActivityAt = null,
    headUpdatedAt = null,
    previousHeadSha = null,
    targetHeadSha = null,
    now = new Date(),
    inactivityDays = 14,
  } = input;

  if (classification === "UP_TO_DATE") {
    return { action: "NO_OP", reason: "UP_TO_DATE", elapsedDays: 0 };
  }

  const nowTs = parseTimestamp(now);
  const createdTs = parseTimestamp(prCreatedAt);
  const humanTs = parseTimestamp(lastHumanActivityAt);
  const headTs = parseTimestamp(headUpdatedAt);

  if (previousHeadSha && targetHeadSha && previousHeadSha !== targetHeadSha) {
    if (classification === "CONFLICT") {
      return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_CONFLICT", elapsedDays: 0 };
    }
    if (classification === "NEEDS_PORTING") {
      return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_NEEDS_PORTING", elapsedDays: 0 };
    }
    if (!validatorsPassed) {
      return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_VALIDATORS", elapsedDays: 0 };
    }
    return { action: "OPEN_OR_UPDATE_PR", reason: "HEAD_COMMIT_UPDATED_RESET_WINDOW", elapsedDays: 0 };
  }

  const baselineTs =
    createdTs === null
      ? null
      : Math.max(createdTs, humanTs !== null ? humanTs : 0, headTs !== null ? headTs : 0);
  const elapsedDays = baselineTs === null ? 0 : Math.max(0, (nowTs - baselineTs) / 86400000);

  if (classification === "CONFLICT") {
    return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_CONFLICT", elapsedDays };
  }
  if (classification === "NEEDS_PORTING") {
    return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_NEEDS_PORTING", elapsedDays };
  }
  if (!validatorsPassed) {
    return { action: "OPEN_OR_UPDATE_PR", reason: "BLOCKED_BY_VALIDATORS", elapsedDays };
  }
  if (createdTs === null) {
    return { action: "OPEN_OR_UPDATE_PR", reason: "INITIAL_PR_WINDOW", elapsedDays: 0 };
  }
  if (elapsedDays < inactivityDays) {
    return { action: "OPEN_OR_UPDATE_PR", reason: "WAITING_INACTIVITY_WINDOW", elapsedDays };
  }

  return {
    action: "AUTO_MERGE",
    reason: "INACTIVITY_THRESHOLD_REACHED_CLEAN",
    elapsedDays,
  };
}

function buildCloudPrBody({
  repoReport = {},
  decision = {},
  validatorsPassed = false,
  inactivityDays = 14,
  upstreamHeadSha = null,
  headUpdatedAt = null,
}) {
  const classification = repoReport.classification || "UNKNOWN";
  const validatorBadge = validatorsPassed
    ? "✅ Aprovados"
    : "❌ Falharam (ou não executados por conflito)";
  const elapsedStr = Number(decision.elapsedDays || 0).toFixed(1);

  let policyLine = `⏳ **Janela de Afastamento:** \`${elapsedStr} / ${inactivityDays} dias\` sem atividade do mantenedor (aguardando sua decisão local no Antigravity).`;
  if (decision.action === "AUTO_MERGE") {
    policyLine = `🤖 **Auto-Merge Autorizado:** \`${elapsedStr} dias\` de afastamento com mudança \`CLEAN\` e validadores aprovados.`;
  } else if (
    decision.reason === "BLOCKED_BY_NEEDS_PORTING" ||
    decision.reason === "BLOCKED_BY_CONFLICT" ||
    decision.reason === "BLOCKED_BY_VALIDATORS"
  ) {
    policyLine = `🛑 **Auto-merge bloqueado (${decision.reason}):** Exige revisão humana mesmo após \`${inactivityDays} dias\` de afastamento.`;
  }

  const lines = [];
  if (upstreamHeadSha && headUpdatedAt) {
    lines.push(`<!-- upstream-sync-head: ${upstreamHeadSha} ${headUpdatedAt} -->`);
  }
  lines.push(
    `## 🔄 Sincronização Semanal com Upstream — \`${repoReport.displayName || repoReport.id}\``,
    "",
    `- **Classificação:** \`${classification}\``,
    `- **Validadores do Fork:** ${validatorBadge}`,
    `- ${policyLine}`,
    "",
    "### 📜 Commits Novos no Upstream"
  );

  for (const commit of repoReport.upstreamCommits || []) {
    lines.push(
      `- \`${commit.shortSha}\` ${neutralizeMentions(commit.subject)} *(${neutralizeMentions(commit.author)})*`
    );
  }

  if ((repoReport.portingTargets || []).length > 0) {
    lines.push("", "### 🛠️ Checklist de Curadoria Antigravity (`NEEDS_PORTING`)");
    for (const target of repoReport.portingTargets) {
      lines.push(
        `- [ ] Revisar \`${target.upstreamFile}\` e portar melhorias pertinentes para \`${target.targetPath}\``
      );
    }
  }

  if (repoReport.conflictDetails && (repoReport.conflictDetails.conflictedFiles || []).length > 0) {
    lines.push("", "### ⚠️ Conflitos Detectados (`CONFLICT`)");
    for (const file of repoReport.conflictDetails.conflictedFiles) {
      lines.push(`- [ ] Resolver conflito manual em \`${file}\``);
    }
  }

  return `${lines.join("\n")}\n`;
}

function runValidatorsInTempMerge(cwd, baseBranch, upstreamRef, commands) {
  if (!commands || commands.length === 0) return true;
  if (process.env.GH_TOKEN || process.env.GITHUB_TOKEN) {
    throw new Error(
      "Refusing to execute untrusted validators while GH_TOKEN/GITHUB_TOKEN is set; run with --validate-only in an unprivileged job."
    );
  }

  const safeEnv = {
    PATH: process.env.PATH || "",
    HOME: process.env.HOME || "",
    SYSTEMROOT: process.env.SYSTEMROOT || "",
    TEMP: process.env.TEMP || "",
    TMP: process.env.TMP || "",
    CI: "true",
  };

  runGit(cwd, ["config", "user.name", "github-actions[bot]"]);
  runGit(cwd, ["config", "user.email", "41898282+github-actions[bot]@users.noreply.github.com"]);
  runGit(cwd, ["checkout", "-B", "tmp-validate-merge", `origin/${baseBranch}`]);
  try {
    runGit(cwd, ["merge", "--no-edit", upstreamRef]);
    for (const cmd of commands) {
      execSync(cmd, { cwd, env: safeEnv, stdio: "inherit" });
    }
    return true;
  } catch (_err) {
    return false;
  } finally {
    spawnSync("git", ["merge", "--abort"], { cwd, stdio: "ignore" });
    runGit(cwd, ["checkout", "--force", baseBranch]);
    spawnSync("git", ["clean", "-fd"], { cwd, stdio: "ignore" });
    spawnSync("git", ["branch", "-D", "tmp-validate-merge"], { cwd, stdio: "ignore" });
  }
}

function isTrustedHumanAuthor(entry, allowedLogins) {
  const login = entry && entry.author && entry.author.login;
  if (!login || BOT_LOGINS.has(login) || login.toLowerCase().endsWith("[bot]")) {
    return false;
  }
  if (allowedLogins && allowedLogins.size > 0 && allowedLogins.has(login.toLowerCase())) {
    return true;
  }
  if (entry.authorAssociation && TRUSTED_ASSOCIATIONS.has(entry.authorAssociation)) {
    return true;
  }
  return false;
}

function extractLastHumanActivity(pr, options = {}) {
  const defaultLogins = process.env.GITHUB_REPOSITORY_OWNER
    ? [process.env.GITHUB_REPOSITORY_OWNER]
    : [];
  const allowedLogins = new Set(
    (options.allowedLogins || defaultLogins).map((u) => String(u).toLowerCase())
  );

  const timestamps = [];
  for (const comment of pr.comments || []) {
    if (isTrustedHumanAuthor(comment, allowedLogins) && comment.createdAt) {
      timestamps.push(Date.parse(comment.createdAt));
    }
  }
  for (const review of pr.reviews || []) {
    if (isTrustedHumanAuthor(review, allowedLogins) && review.submittedAt) {
      timestamps.push(Date.parse(review.submittedAt));
    }
  }
  if (timestamps.length === 0) return null;
  return new Date(Math.max(...timestamps)).toISOString();
}

function main(argv = process.argv.slice(2)) {
  const validateOnly = argv.includes("--validate-only");
  const syncOnly = argv.includes("--sync-only");
  if (validateOnly && syncOnly) {
    throw new Error("Cannot combine --validate-only and --sync-only.");
  }

  const cwd = process.cwd();
  const cfgPath = path.join(cwd, ".github", "upstream-sync.json");
  const cfg = JSON.parse(fs.readFileSync(cfgPath, "utf8"));
  const branch = cfg.branch || "main";
  const inactivityDays = cfg.inactivityDays || 14;
  const repoOwner = process.env.GITHUB_REPOSITORY_OWNER || cfg.owner || null;

  const remotes = runGit(cwd, ["remote"]).split(/\r?\n/);
  if (!remotes.includes("upstream")) {
    runGit(cwd, ["remote", "add", "upstream", cfg.upstreamUrl]);
  }
  if (!validateOnly || !hasRef(cwd, `refs/remotes/origin/${branch}`)) {
    runGit(cwd, ["fetch", "origin", branch, "--quiet"]);
  }
  runGit(cwd, ["fetch", "upstream", branch, "--quiet"]);

  const upstreamRef = `upstream/${branch}`;
  const upstreamSha = runGit(cwd, ["rev-parse", upstreamRef]);
  const upstreamCommits = listCommits(cwd, [`origin/${branch}..${upstreamRef}`]);

  if (validateOnly) {
    if (upstreamCommits.length === 0) {
      writeGithubOutput("validators_passed", "true");
      writeGithubOutput("validated_sha", upstreamSha);
      return;
    }
    const conflictDetails = checkMergeTreeConflict(cwd, `origin/${branch}`, upstreamRef);
    const passed = conflictDetails
      ? false
      : runValidatorsInTempMerge(cwd, branch, upstreamRef, cfg.validatorCommands || []);
    writeGithubOutput("validators_passed", String(passed));
    writeGithubOutput("validated_sha", upstreamSha);
    return;
  }

  if (upstreamCommits.length === 0) {
    process.stdout.write(`[upstream-sync] Fork ja esta 100% em dia com ${upstreamRef}.\n`);
    return;
  }

  const mergeBase = runGit(cwd, ["merge-base", `origin/${branch}`, upstreamRef]);
  const diffRaw = execFileSync(
    "git",
    [
      "-c",
      "core.quotepath=false",
      "diff",
      "--no-renames",
      "--name-only",
      "-z",
      `${mergeBase}..${upstreamRef}`,
    ],
    { cwd, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }
  );
  const changedFiles = diffRaw ? diffRaw.split("\0").filter(Boolean).map(normalizePath) : [];
  const conflictDetails = checkMergeTreeConflict(cwd, `origin/${branch}`, upstreamRef);
  const portingTargets = detectPortingTargets(changedFiles, cfg);

  let classification = "CLEAN";
  if (conflictDetails) classification = "CONFLICT";
  else if (portingTargets.length > 0) classification = "NEEDS_PORTING";

  const validatorsPassed = conflictDetails
    ? false
    : syncOnly
      ? process.env.VALIDATED_SHA === upstreamSha && process.env.VALIDATORS_PASSED === "true"
      : runValidatorsInTempMerge(cwd, branch, upstreamRef, cfg.validatorCommands || []);

  // Consulta PR existente ANTES do push para detectar mudanca de head SHA e impedir cross-fork PRs
  const qualifiedHead = repoOwner ? `${repoOwner}:${SYNC_BRANCH}` : SYNC_BRANCH;
  const openPrsRaw =
    runGhJson(cwd, [
      "pr",
      "list",
      "--head",
      qualifiedHead,
      "--base",
      branch,
      "--state",
      "open",
      "--json",
      "number,createdAt,headRefOid,isCrossRepository,headRepositoryOwner,body,comments,reviews",
    ]) || [];

  const sameRepoPrs = openPrsRaw.filter(
    (pr) =>
      pr.isCrossRepository === false &&
      (!repoOwner ||
        (pr.headRepositoryOwner &&
          String(pr.headRepositoryOwner.login || "").toLowerCase() === repoOwner.toLowerCase()))
  );
  const existingPr = sameRepoPrs[0] || null;
  const previousHeadSha = existingPr ? existingPr.headRefOid : null;
  const now = new Date();
  const nowIso = now.toISOString();

  let headUpdatedAt = nowIso;
  if (existingPr && previousHeadSha === upstreamSha) {
    const marker = (existingPr.body || "").match(
      /<!-- upstream-sync-head: ([0-9a-f]{40}) ([^>\s]+) -->/
    );
    headUpdatedAt = marker && marker[1] === upstreamSha ? marker[2] : existingPr.createdAt;
  }

  if (!existingPr || previousHeadSha !== upstreamSha) {
    runGit(cwd, ["push", "--force", "origin", `refs/remotes/${upstreamRef}:refs/heads/${SYNC_BRANCH}`]);
  }

  const lastHumanActivityAt = existingPr
    ? extractLastHumanActivity(existingPr, {
        allowedLogins: cfg.trustedHumanLogins || (repoOwner ? [repoOwner] : []),
      })
    : null;

  const decision = evaluateCloudSyncDecision({
    classification,
    validatorsPassed,
    prCreatedAt: existingPr ? existingPr.createdAt : null,
    lastHumanActivityAt,
    headUpdatedAt,
    previousHeadSha,
    targetHeadSha: upstreamSha,
    now,
    inactivityDays,
  });

  const repoReport = {
    id: cfg.id,
    displayName: cfg.displayName,
    classification,
    upstreamCommits,
    portingTargets,
    conflictDetails,
  };

  const prTitle = `chore(upstream): sincronizar ${upstreamCommits.length} commit(s) do upstream [${classification}]`;
  const prBody = buildCloudPrBody({
    repoReport,
    decision,
    validatorsPassed,
    inactivityDays,
    upstreamHeadSha: upstreamSha,
    headUpdatedAt,
  });
  const bodyFile = path.join(cwd, ".git", "UPSTREAM_PR_BODY.md");
  fs.writeFileSync(bodyFile, prBody, "utf8");

  let prNumber = existingPr ? existingPr.number : null;
  if (!prNumber) {
    execFileSync(
      "gh",
      [
        "pr",
        "create",
        "--base",
        branch,
        "--head",
        SYNC_BRANCH,
        "--title",
        prTitle,
        "--body-file",
        bodyFile,
      ],
      { cwd, stdio: "inherit" }
    );
  } else {
    execFileSync(
      "gh",
      ["pr", "edit", String(prNumber), "--title", prTitle, "--body-file", bodyFile],
      { cwd, stdio: "inherit" }
    );
  }

  if (decision.action === "AUTO_MERGE" && prNumber) {
    process.stdout.write(`[upstream-sync] Aplicando auto-merge seguro no PR #${prNumber}...\n`);
    execFileSync(
      "gh",
      [
        "pr",
        "merge",
        String(prNumber),
        "--merge",
        "--delete-branch",
        "--match-head-commit",
        upstreamSha,
      ],
      { cwd, stdio: "inherit" }
    );
  } else {
    process.stdout.write(`[upstream-sync] Decisao: ${decision.action} (${decision.reason}).\n`);
  }
}

if (require.main === module) {
  main();
}

module.exports = {
  evaluateCloudSyncDecision,
  buildCloudPrBody,
  extractLastHumanActivity,
  runValidatorsInTempMerge,
  detectPortingTargets,
};

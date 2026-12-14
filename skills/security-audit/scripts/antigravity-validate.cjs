#!/usr/bin/env node

/**
 * Cross-platform (Windows + POSIX) deterministic validator wrapper for Google Antigravity.
 *
 * Keeps upstream `validate-coverage-ledger.cjs` and `validate-findings.cjs` 100% untouched
 * for conflict-free upstream merges while ensuring deterministic 1:1 validation parity across
 * Windows and POSIX (including Win32 reserved device-name checks, ancestor symlink rejection,
 * local check artifact verification, and skill block cross-checks).
 *
 * Usage:
 *   node antigravity-validate.cjs ledger <path-to-coverage-ledger.json> [--repo <dir>] [--findings <file>] [--parent <id>] [--skill <dir>]
 *   node antigravity-validate.cjs findings <path-to-findings.json> [--repo <dir>]
 *   node antigravity-validate.cjs --self-test
 */

"use strict";

const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawnSync } = require("child_process");
const { TextDecoder } = require("util");

const skillDir = path.resolve(__dirname, "..");
const ledgerValidator = require(path.join(skillDir, "validate-coverage-ledger.cjs"));
const findingsValidator = require(path.join(skillDir, "validate-findings.cjs"));

const UTF8_DECODER = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });
const HAS_POSIX_NOFOLLOW =
  process.platform !== "win32" &&
  typeof fs.constants.O_NOFOLLOW === "number" &&
  typeof fs.constants.O_NONBLOCK === "number";

const USAGE =
  "Usage: node antigravity-validate.cjs <ledger|findings> <path-to-json> [options] | --self-test";

function escapeUnsafe(value) {
  return String(value).replace(findingsValidator.UNSAFE_DIAGNOSTIC_CHARACTER, (ch) => {
    const cp = ch.codePointAt(0);
    return cp <= 0xffff
      ? `\\u${cp.toString(16).padStart(4, "0")}`
      : `\\u{${cp.toString(16)}}`;
  });
}

function readRegularFileSafelyWin32(targetPath, maxBytes) {
  if (typeof targetPath !== "string" || targetPath.trim() === "") {
    throw new Error("missing input path");
  }
  const resolved = path.resolve(targetPath);
  const parts = resolved.split(path.sep).filter(Boolean);
  for (const segment of parts) {
    if (findingsValidator.WINDOWS_RESERVED_COMPONENT.test(segment)) {
      throw new Error("input path uses a reserved Windows device name");
    }
  }

  // Walk every ancestor with lstatSync to reject symlinks / junctions / reparse points
  let current = path.parse(resolved).root;
  const relSegments = resolved.slice(current.length).split(path.sep).filter(Boolean);
  for (let i = 0; i < relSegments.length; i++) {
    current = path.join(current, relSegments[i]);
    const stat = fs.lstatSync(current);
    if (stat.isSymbolicLink()) {
      throw new Error("input must not be a symlink or junction");
    }
    const isLeaf = i === relSegments.length - 1;
    if (!isLeaf && !stat.isDirectory()) {
      throw new Error("parent component is not a directory");
    }
    if (isLeaf) {
      if (!stat.isFile()) {
        throw new Error("input must be a regular file");
      }
      if (stat.size > maxBytes) {
        throw new Error(`input exceeds ${maxBytes} byte limit`);
      }
    }
  }

  const fd = fs.openSync(resolved, fs.constants.O_RDONLY);
  try {
    const statBefore = fs.fstatSync(fd);
    if (!statBefore.isFile()) {
      throw new Error("opened descriptor is not a regular file");
    }
    if (statBefore.size > maxBytes) {
      throw new Error(`input exceeds ${maxBytes} byte limit`);
    }
    const buffer = Buffer.allocUnsafe(statBefore.size);
    let offset = 0;
    while (offset < statBefore.size) {
      const bytesRead = fs.readSync(fd, buffer, offset, statBefore.size - offset, offset);
      if (bytesRead === 0) break;
      offset += bytesRead;
    }
    const statAfter = fs.fstatSync(fd);
    if (statAfter.size !== statBefore.size || offset !== statBefore.size) {
      throw new Error("input file changed while being read");
    }
    try {
      return UTF8_DECODER.decode(buffer);
    } catch {
      throw new Error("input is not valid UTF-8");
    }
  } finally {
    fs.closeSync(fd);
  }
}

function enforceArrayAndDepthLimits(text, maxDepth, maxArrayItems) {
  const containers = [];
  let inString = false;
  let escaped = false;

  const markItem = () => {
    const top = containers[containers.length - 1];
    if (top && top.type === "array" && top.expectsItem) {
      top.items += 1;
      top.expectsItem = false;
      if (maxArrayItems && top.items > maxArrayItems) {
        throw new Error(`input exceeds ${maxArrayItems} item array limit`);
      }
    }
  };

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inString) {
      if (escaped) escaped = false;
      else if (ch === "\\") escaped = true;
      else if (ch === '"') inString = false;
      continue;
    }
    if (ch === '"') {
      markItem();
      inString = true;
    } else if (ch === "[" || ch === "{") {
      markItem();
      if (containers.length >= maxDepth) {
        throw new Error(`input exceeds ${maxDepth} level nesting depth limit`);
      }
      containers.push({ type: ch === "[" ? "array" : "object", expectsItem: ch === "[", items: 0 });
    } else if (ch === "]" || ch === "}") {
      containers.pop();
    } else if (ch === ",") {
      const top = containers[containers.length - 1];
      if (top && top.type === "array") top.expectsItem = true;
    } else if (!/\s/.test(ch)) {
      markItem();
    }
  }
}

function parseValidatorArgs(kind, restArgs) {
  if (kind === "ledger") {
    const opts = { skill: skillDir, repo: null, findings: null, parent: null };
    let targetPath = null;
    for (let i = 0; i < restArgs.length; i++) {
      const arg = restArgs[i];
      const key = { "--repo": "repo", "--skill": "skill", "--findings": "findings", "--parent": "parent" }[arg];
      if (key) {
        if (i + 1 >= restArgs.length || restArgs[i + 1] === "") return null;
        opts[key] = restArgs[++i];
      } else if (typeof arg !== "string" || arg === "" || arg.startsWith("-") || targetPath !== null) {
        return null;
      } else {
        targetPath = arg;
      }
    }
    return targetPath ? { targetPath, opts } : null;
  }

  if (kind === "findings") {
    let targetPath = null;
    let repo = null;
    for (let i = 0; i < restArgs.length; i++) {
      const arg = restArgs[i];
      if (arg === "--repo") {
        if (repo !== null || i + 1 >= restArgs.length || restArgs[i + 1] === "") return null;
        repo = restArgs[++i];
      } else if (typeof arg !== "string" || arg === "" || arg.startsWith("-") || targetPath !== null) {
        return null;
      } else {
        targetPath = arg;
      }
    }
    return targetPath ? { targetPath, opts: { repo } } : null;
  }

  return null;
}

function resolveExistingDirectory(directory) {
  if (typeof directory !== "string" || directory.length === 0) return null;
  try {
    const root = fs.realpathSync(directory);
    return fs.statSync(root).isDirectory() ? root : null;
  } catch {
    return null;
  }
}

function runSelfTest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "agy-validate-selftest-"));
  try {
    const ledgerFile = path.join(tmpDir, "ledger.json");
    const findingsFile = path.join(tmpDir, "findings.json");
    const invalidFile = path.join(tmpDir, "invalid.json");

    fs.writeFileSync(ledgerFile, "[]\n", "utf8");
    fs.writeFileSync(findingsFile, "[]\n", "utf8");
    fs.writeFileSync(invalidFile, "[{\"verdict\":\"unknown\"}]\n", "utf8");

    if (runValidator("ledger", ledgerFile) !== 0) return 1;
    if (runValidator("findings", findingsFile) !== 0) return 1;

    const origError = console.error;
    let invalidStatus;
    try {
      console.error = () => {};
      invalidStatus = runValidator("findings", invalidFile);
    } finally {
      console.error = origError;
    }
    if (invalidStatus === 0) {
      console.error("FAIL: antigravity-validate self-test accepted invalid findings payload");
      return 1;
    }

    console.log("PASS: antigravity-validate self-test ok");
    return 0;
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function runValidator(kind, ...restArgs) {
  if (kind === "--self-test") {
    return runSelfTest();
  }
  if (kind !== "ledger" && kind !== "findings") {
    console.error(USAGE);
    return 1;
  }

  const parsedArgs = parseValidatorArgs(kind, restArgs);
  if (!parsedArgs) {
    console.error(USAGE);
    return 1;
  }

  if (HAS_POSIX_NOFOLLOW) {
    const scriptName = kind === "ledger" ? "validate-coverage-ledger.cjs" : "validate-findings.cjs";
    const res = spawnSync(process.execPath, [path.join(skillDir, scriptName), ...restArgs], {
      stdio: "inherit",
    });
    return typeof res.status === "number" ? res.status : 1;
  }

  const { targetPath, opts } = parsedArgs;
  const validator = kind === "ledger" ? ledgerValidator : findingsValidator;
  const label = kind === "ledger" ? "coverage ledger" : "findings JSON";

  let repoRoot = null;
  if (kind === "findings" && opts.repo !== null) {
    repoRoot = resolveExistingDirectory(opts.repo);
    if (repoRoot === null) {
      console.error("Failed to read repository directory: --repo must name an existing directory");
      return 1;
    }
  }

  let text;
  try {
    text = readRegularFileSafelyWin32(targetPath, validator.LIMITS.inputBytes);
  } catch (err) {
    console.error(`Failed to read ${label}: ${escapeUnsafe(err.message)}`);
    return 1;
  }

  try {
    if (kind === "ledger") {
      ledgerValidator.preflightJsonText(text);
    } else {
      enforceArrayAndDepthLimits(
        text,
        findingsValidator.LIMITS.nestingDepth,
        findingsValidator.LIMITS.arrayItems
      );
    }
  } catch (err) {
    console.error(`Failed to parse ${label}: ${escapeUnsafe(err.message)}`);
    return 1;
  }

  let parsed;
  try {
    parsed = JSON.parse(text);
  } catch {
    console.error(`Failed to parse ${label}: invalid JSON syntax`);
    return 1;
  }

  let errors;
  try {
    if (kind === "ledger") {
      const artifactRoot = path.dirname(path.resolve(targetPath));
      errors = ledgerValidator.validateDocument(parsed, artifactRoot);
      if (
        Array.isArray(parsed) &&
        errors.length === 0 &&
        typeof ledgerValidator.crossChecks === "function"
      ) {
        errors = ledgerValidator.crossChecks(parsed, opts).slice(0, validator.LIMITS.validationErrors);
      }
    } else {
      const schemaText = readRegularFileSafelyWin32(
        path.join(skillDir, "report-schema.json"),
        findingsValidator.LIMITS.inputBytes
      );
      const schema = JSON.parse(schemaText);
      errors = findingsValidator.validateDocument(parsed, schema, repoRoot);
    }
  } catch (err) {
    console.error(`Failed to validate ${label}: ${escapeUnsafe(err.message)}`);
    return 1;
  }

  for (const msg of errors) {
    console.error("ERROR:", escapeUnsafe(msg));
  }
  if (errors.length > 0) {
    const cap =
      errors.length === validator.LIMITS.validationErrors
        ? `; output capped at ${validator.LIMITS.validationErrors}`
        : "";
    console.error(`FAIL: ${errors.length} validation error(s)${cap}`);
    return 1;
  }

  if (kind === "ledger") {
    console.log(`PASS: ${parsed.length} coverage units valid`);
  } else {
    console.log(`PASS: ${parsed.length} findings valid`);
  }
  return 0;
}

if (require.main === module) {
  process.exit(runValidator(...process.argv.slice(2)));
}

module.exports = { runValidator, runSelfTest };

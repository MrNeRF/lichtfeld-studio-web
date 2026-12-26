#!/usr/bin/env node
/**
 * Tier 1 Fast CPU-Only Executable Docs Verifier (`pnpm docs:verify`).
 *
 * Validates every Markdown page under `--docs-dir` (default `src/content/docs`),
 * backed snippets under `--snippets-dir` (default `docs-snippets`), and pinned
 * v0.5.5 manifests/stubs under `--manifests-dir` (default `docs-harness/v0.5.5`).
 *
 * All validation primitives are exported so Vitest unit tests can exercise them
 * directly as well as end-to-end via CLI.
 */

import { execFileSync, spawnSync } from "node:child_process";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "../..");

export const VALID_SECTIONS = new Set([
  "getting-started",
  "workflows",
  "reference",
  "python-plugins",
]);

export const EXECUTABLE_LANGS = new Set([
  "bash",
  "sh",
  "shell",
  "zsh",
  "python",
  "py",
  "json",
  "jsonc",
  "toml",
  "glsl",
  "slang",
  "hlsl",
  "xml",
  "rml",
  "css",
  "rcss",
]);

export const VALID_EXEC_MODES = new Set([
  "python",
  "headless-python",
  "cli",
  "cli-smoke-gpu",
  "plugin",
  "plugin-toml",
  "config-opt",
  "config-batch",
  "config-temporal",
  "config-slam",
  "config-theme",
  "config-json",
  "mcp",
  "shader",
  "rml",
  "rcss",
]);

export const VALID_CHECK_MODES = new Set([
  "cli",
  "typecheck",
  "syntax",
  "mcp",
  "config-opt",
  "config-batch",
  "config-temporal",
  "config-slam",
  "config-theme",
  "config-json",
  "json",
  "plugin-toml",
  "toml",
  "shader",
  "rml",
  "rcss",
  "none",
]);

const MCP_DYNAMIC_SCHEMA_TOOLS = new Set([
  "scene_delete_node",
  "camera_selection_start",
]);

export const ALLOWED_IMAGE_EXTENSIONS = new Set([".webp", ".png", ".jpg", ".jpeg", ".svg"]);
export const MAX_IMAGE_BYTES = 400 * 1024; // 400 KiB

const KNOWN_SITE_ROUTES = new Set([
  "/",
  "/docs",
  "/docs/",
  "/download",
  "/download/",
  "/plugins",
  "/plugins/",
  "/showcase",
  "/showcase/",
  "/blog",
  "/blog/",
  "/stats",
  "/stats/",
  "/bounty",
  "/bounty/",
  "/contributing",
  "/contributing/",
  "/llms.txt",
]);

// =============================================================================
// Utilities
// =============================================================================

function walkFiles(dir, baseDir = dir) {
  if (!fs.existsSync(dir)) return [];
  const out = [];
  const entries = fs.readdirSync(dir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (
      entry.name === ".git" ||
      entry.name === "__pycache__" ||
      entry.name === ".venv" ||
      entry.name === ".DS_Store" ||
      entry.name.endsWith(".pyc")
    ) {
      continue;
    }
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      out.push(...walkFiles(full, baseDir));
    } else if (entry.isFile()) {
      out.push(path.relative(baseDir, full).split(path.sep).join("/"));
    }
  }
  return out;
}

function isPlainObject(val) {
  return typeof val === "object" && val !== null && !Array.isArray(val);
}

function normalizeEnumToken(str) {
  return String(str)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "");
}

// =============================================================================
// 1. Frontmatter Parser & Validator
// =============================================================================

export function parseFrontmatter(markdown) {
  const normalized = markdown.replace(/\r\n/g, "\n");
  if (!normalized.startsWith("---\n")) {
    return { data: null, body: normalized, bodyStartLine: 1, error: "Missing YAML frontmatter block (must start with ---)" };
  }
  const endIdx = normalized.indexOf("\n---", 4);
  if (endIdx === -1) {
    return { data: null, body: normalized, bodyStartLine: 1, error: "Unterminated YAML frontmatter block (missing closing ---)" };
  }
  const afterClose = normalized.slice(endIdx + 4);
  if (afterClose.length > 0 && !afterClose.startsWith("\n")) {
    return { data: null, body: normalized, bodyStartLine: 1, error: "Invalid YAML frontmatter closing delimiter" };
  }

  const rawYaml = normalized.slice(4, endIdx);
  const body = afterClose.startsWith("\n") ? afterClose.slice(1) : afterClose;
  const bodyStartLine = rawYaml.split("\n").length + 3;

  const data = {};
  const lines = rawYaml.split("\n");
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith("#")) continue;

    const colonIdx = trimmed.indexOf(":");
    if (colonIdx === -1) {
      return {
        data: null,
        body,
        bodyStartLine,
        error: `Malformed frontmatter line ${i + 2}: "${trimmed}"`,
      };
    }

    const key = trimmed.slice(0, colonIdx).trim();
    let rawVal = trimmed.slice(colonIdx + 1).trim();

    if (rawVal === "") {
      data[key] = "";
      continue;
    }

    // Strip inline comments outside quotes
    if (rawVal.startsWith('"')) {
      const m = rawVal.match(/^"((?:[^"\\]|\\.)*)"(?:\s*#.*)?$/);
      if (!m) {
        return {
          data: null,
          body,
          bodyStartLine,
          error: `Unterminated double-quoted string in frontmatter key "${key}" (line ${i + 2})`,
        };
      }
      data[key] = m[1].replace(/\\"/g, '"').replace(/\\\\/g, "\\").replace(/\\n/g, "\n");
    } else if (rawVal.startsWith("'")) {
      const m = rawVal.match(/^'((?:[^']|'')*)'(?:\s*#.*)?$/);
      if (!m) {
        return {
          data: null,
          body,
          bodyStartLine,
          error: `Unterminated single-quoted string in frontmatter key "${key}" (line ${i + 2})`,
        };
      }
      data[key] = m[1].replace(/''/g, "'");
    } else {
      const commentIdx = rawVal.search(/\s+#/);
      if (commentIdx !== -1) {
        rawVal = rawVal.slice(0, commentIdx).trim();
      }
      if (rawVal === "true") {
        data[key] = true;
      } else if (rawVal === "false") {
        data[key] = false;
      } else if (/^-?\d+(?:\.\d+)?$/.test(rawVal)) {
        data[key] = Number(rawVal);
      } else {
        data[key] = rawVal;
      }
    }
  }

  return { data, body, bodyStartLine, error: null };
}

export function validateFrontmatter(markdown, expectedVersion = "0.5.5") {
  const errors = [];
  const parsed = parseFrontmatter(markdown);
  if (parsed.error || !parsed.data) {
    errors.push(parsed.error || "Missing frontmatter");
    return { errors, data: null, body: parsed.body, bodyStartLine: parsed.bodyStartLine };
  }

  const d = parsed.data;
  if (typeof d.title !== "string" || !d.title.trim()) {
    errors.push("Frontmatter missing required non-empty string field: title");
  }
  if (typeof d.description !== "string" || !d.description.trim()) {
    errors.push("Frontmatter missing required non-empty string field: description");
  }
  if (typeof d.section !== "string" || !VALID_SECTIONS.has(d.section)) {
    errors.push(
      `Frontmatter field "section" must be one of [${[...VALID_SECTIONS].join(", ")}], got ${JSON.stringify(d.section)}`
    );
  }
  if (typeof d.order !== "number" || !Number.isFinite(d.order) || d.order < 0) {
    errors.push(`Frontmatter field "order" must be a non-negative number, got ${JSON.stringify(d.order)}`);
  }
  if (String(d.version) !== String(expectedVersion)) {
    errors.push(
      `Frontmatter field "version" must be "${expectedVersion}", got ${JSON.stringify(d.version)}`
    );
  }
  if (d.badge !== undefined && typeof d.badge !== "string") {
    errors.push(`Frontmatter optional field "badge" must be a string`);
  }
  if (d.summary !== undefined && typeof d.summary !== "string") {
    errors.push(`Frontmatter optional field "summary" must be a string`);
  }

  return { errors, data: d, body: parsed.body, bodyStartLine: parsed.bodyStartLine };
}

// =============================================================================
// 2. Markdown Fence Parser & Region Extractor
// =============================================================================

export function parseFenceMeta(metaString) {
  const attrs = {};
  if (!metaString || !metaString.trim()) return attrs;
  const re = /([a-zA-Z_][\w-]*)(?:=(?:"((?:[^"\\]|\\.)*)"|'([^']*)'|([^\s"']+)))?/g;
  let m;
  while ((m = re.exec(metaString)) !== null) {
    const key = m[1];
    if (m[2] !== undefined) {
      attrs[key] = m[2].replace(/\\"/g, '"').replace(/\\\\/g, "\\");
    } else if (m[3] !== undefined) {
      attrs[key] = m[3];
    } else if (m[4] !== undefined) {
      attrs[key] = m[4];
    } else {
      attrs[key] = true;
    }
  }
  return attrs;
}

export function extractFences(markdown, lineOffset = 0) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const fences = [];
  let active = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    // Strip optional blockquote prefixes (e.g. "> ```bash")
    const stripped = rawLine.replace(/^(?:[ \t]*>[ \t]?)+/, "");

    if (!active) {
      const openMatch = stripped.match(/^[ \t]*(`{3,}|~{3,})([^\n]*)$/);
      if (openMatch) {
        const marker = openMatch[1];
        const info = openMatch[2].trim();
        // CommonMark: backtick info string cannot contain backticks
        if (marker[0] === "`" && info.includes("`")) {
          continue;
        }
        const firstSpace = info.search(/\s/);
        const lang = (firstSpace === -1 ? info : info.slice(0, firstSpace)).toLowerCase();
        const meta = firstSpace === -1 ? "" : info.slice(firstSpace + 1).trim();
        active = {
          markerChar: marker[0],
          markerLen: marker.length,
          lang,
          meta,
          attrs: parseFenceMeta(meta),
          rawInfo: info,
          startLine: lineOffset + i + 1,
          contentLines: [],
        };
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]*${active.markerChar}{${active.markerLen},}[ \\t]*$`);
      if (closeRe.test(stripped)) {
        fences.push({
          lang: active.lang,
          meta: active.meta,
          attrs: active.attrs,
          rawInfo: active.rawInfo,
          startLine: active.startLine,
          endLine: lineOffset + i + 1,
          content: active.contentLines.join("\n"),
        });
        active = null;
      } else {
        active.contentLines.push(rawLine);
      }
    }
  }

  return fences;
}

export function extractSnippetRegion(sourceText, regionName) {
  const lines = sourceText.replace(/\r\n/g, "\n").split("\n");
  const escaped = regionName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const startRe = new RegExp(
    `^\\s*(?:#|//|/\\*|<!--)\\s*region\\s+${escaped}(?:\\s*(?:\\*/|-->))?\\s*$`,
    "i"
  );
  const endRe = new RegExp(
    `^\\s*(?:#|//|/\\*|<!--)\\s*endregion(?:\\s+${escaped})?(?:\\s*(?:\\*/|-->))?\\s*$`,
    "i"
  );

  let startIdx = -1;
  let endIdx = -1;
  for (let i = 0; i < lines.length; i++) {
    if (startIdx === -1) {
      if (startRe.test(lines[i])) {
        startIdx = i;
      }
    } else if (endRe.test(lines[i])) {
      endIdx = i;
      break;
    }
  }

  if (startIdx === -1) {
    return { content: null, error: `Region "${regionName}" start marker not found` };
  }
  if (endIdx === -1) {
    return { content: null, error: `Region "${regionName}" endregion marker not found` };
  }
  const slice = lines.slice(startIdx + 1, endIdx).join("\n");
  if (!slice.trim()) {
    return { content: null, error: `Region "${regionName}" is empty` };
  }
  return { content: slice, error: null };
}

// =============================================================================
// 3. Strict v0.5.5 Purity Checker
// =============================================================================

export function checkV055Purity(text, manifestMeta, fileLabel = "<input>") {
  const errors = [];
  const excluded = manifestMeta?.excluded_post_055 || {};
  const lines = text.replace(/\r\n/g, "\n").split("\n");

  const cliFlags = excluded.cli_flags || ["--schedule", "--training-schedule"];
  const symbols = [
    ...(excluded.python_symbols || []),
    ...(excluded.config_keys || []),
    ...(excluded.eval_metrics || []),
  ];
  const uniqueSymbols = [...new Set(symbols)];

  const flagRegexes = cliFlags.map((fl) => ({
    token: fl,
    re: new RegExp(
      `(?:^|[\\s\`"'(\\[=])${fl.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?=$|[\\s\`"'),.;:\\]=])`
    ),
  }));

  const symRegexes = uniqueSymbols.map((sym) => ({
    token: sym,
    re: new RegExp(`\\b${sym.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\b`),
  }));

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    for (const { token, re } of flagRegexes) {
      if (re.test(line)) {
        errors.push(
          `${fileLabel}:${i + 1}: Forbidden post-v0.5.5 CLI flag "${token}" found (v0.5.5 purity violation)`
        );
      }
    }
    for (const { token, re } of symRegexes) {
      if (re.test(line)) {
        errors.push(
          `${fileLabel}:${i + 1}: Forbidden post-v0.5.5 symbol/metric "${token}" found (v0.5.5 purity violation)`
        );
      }
    }
  }
  return errors;
}

// =============================================================================
// 4. Shell Tokenizer & CLI Validator
// =============================================================================

export function tokenizeShellCommands(script) {
  // Collapse backslash-newline continuations (outside single quotes)
  const commands = [];
  let currentTokens = [];
  let buf = "";
  let inToken = false;
  let quote = null; // null | "'" | '"'

  const pushToken = () => {
    if (inToken) {
      currentTokens.push(buf);
      buf = "";
      inToken = false;
    }
  };
  const pushCommand = () => {
    pushToken();
    if (currentTokens.length > 0) {
      commands.push(currentTokens);
      currentTokens = [];
    }
  };

  const s = script.replace(/\r\n/g, "\n");
  for (let i = 0; i < s.length; i++) {
    const ch = s[i];
    const next = s[i + 1];

    if (quote === "'") {
      if (ch === "'") {
        quote = null;
      } else {
        buf += ch;
      }
      continue;
    }

    if (quote === '"') {
      if (ch === "\\" && (next === '"' || next === "\\" || next === "$" || next === "`")) {
        buf += next;
        i++;
      } else if (ch === "\\" && next === "\n") {
        i++;
      } else if (ch === '"') {
        quote = null;
      } else {
        buf += ch;
      }
      continue;
    }

    // Outside quotes
    if (ch === "\\" && next === "\n") {
      i++;
      continue;
    }
    if (ch === "\\" && next !== undefined) {
      inToken = true;
      buf += next;
      i++;
      continue;
    }
    if (ch === "'" || ch === '"') {
      inToken = true;
      quote = ch;
      continue;
    }
    if (ch === "#" && !inToken) {
      // Comment until newline
      while (i < s.length && s[i] !== "\n") i++;
      pushCommand();
      continue;
    }
    if (ch === "\n" || ch === ";") {
      pushCommand();
      continue;
    }
    if ((ch === "&" && next === "&") || (ch === "|" && next === "|")) {
      pushCommand();
      i++;
      continue;
    }
    if (ch === "|") {
      pushCommand();
      continue;
    }
    if (ch === " " || ch === "\t") {
      pushToken();
      continue;
    }
    // Preserve `<placeholder>` as a single token instead of treating `<` as redirection
    inToken = true;
    buf += ch;
  }
  pushCommand();

  return commands;
}

function isLfsBinaryToken(tok, binaryNames) {
  if (!tok) return false;
  if (tok === "$LFS_BIN" || tok === "${LFS_BIN}") return true;
  const base = path.posix.basename(tok.replace(/\\/g, "/")).replace(/\.exe$/i, "");
  return binaryNames.has(base) || binaryNames.has(base.toLowerCase());
}

function stripRedirections(tokens) {
  const cleaned = [];
  for (let i = 0; i < tokens.length; i++) {
    const tok = tokens[i];
    // Standalone redirection operators like ">", ">>", "2>", "1>", "&>", "2>>"
    if (/^(?:\d?&?>|>>|\d?<)$/.test(tok)) {
      i++; // skip target path
      continue;
    }
    // Combined redirections like "2>&1", ">/dev/null", "2>/tmp/err.log"
    if (/^(?:\d?>&\d+|\d?&?>.+|>>.+)$/.test(tok)) {
      continue;
    }
    cleaned.push(tok);
  }
  return cleaned;
}

function buildFlagLookup(flagList) {
  const byLong = new Map();
  const byShort = new Map();
  for (const f of flagList) {
    if (f.long) {
      byLong.set(f.long, f);
    }
    for (const alias of f.aliases || []) {
      byLong.set(alias, f);
    }
    for (const sh of f.short || []) {
      byShort.set(sh, f);
    }
  }
  return { byLong, byShort };
}

function isDynamicShellValue(val) {
  if (!val) return false;
  return (
    val.includes("$") ||
    val.includes("`") ||
    /^<[^>]+>$/.test(val) ||
    val === "..."
  );
}

// Flags whose CLI choices are strictly enforced (unambiguous on the CLI)
const STRICT_CLI_CHOICE_FLAGS = new Map([
  ["--strategy", new Set(["mrnf", "mcmc", "igs+", "mnrf", "lfs"])],
  ["--log-level", new Set(["trace", "debug", "info", "perf", "warn", "error", "critical", "off"])],
  ["--profile", new Set(["sfm", "lidar", "default", "standard", "lidar-flat", "tersus"])],
  ["--training-profile", new Set(["sfm", "lidar", "default", "standard", "lidar-flat", "tersus"])],
  ["--slam-packed-fisheye", new Set(["side-by-side", "top-bottom"])],
  ["--sharpen-kernel", new Set(["usm", "laplacian4", "laplacian8"])],
  ["--centralize", new Set(["off", "by_pointcloud", "by_cameras"])],
  ["--depth-loss-mode", new Set(["ssi", "ssi-disparity", "ssi-depth", "metric"])],
  ["--spz-version", new Set(["3", "4"])],
  ["--lod-builder", new Set(["bhatt", "octree"])],
  ["--filter", new Set(["cleanup", "none"])],
  ["--inference-backend", new Set(["native", "auto"])],
  ["--bit-depth", new Set(["8", "16"])],
]);

export function validateCliBlock(script, cliManifest, manifestMeta = null, label = "<cli>") {
  const errors = [];
  const binaryNames = new Set(
    (cliManifest.binary_names || ["LichtFeld-Studio", "lichtfeld-studio"]).flatMap((n) => [
      n,
      n.toLowerCase(),
    ])
  );
  const excludedCliFlags = new Set(
    manifestMeta?.excluded_post_055?.cli_flags || ["--schedule", "--training-schedule"]
  );

  const topLookup = buildFlagLookup(cliManifest.top_level_flags || []);
  const subcommandMap = new Map();
  for (const [subName, spec] of Object.entries(cliManifest.subcommands || {})) {
    subcommandMap.set(subName, spec);
    for (const alias of spec.aliases || []) {
      subcommandMap.set(alias, spec);
    }
  }

  const commands = tokenizeShellCommands(script);
  let invocationsChecked = 0;

  for (const rawTokens of commands) {
    let idx = 0;
    // Skip shell control keywords, env prefixes, and wrappers
    while (idx < rawTokens.length) {
      const t = rawTokens[idx];
      if (t === "then" || t === "do" || t === "else" || t === "!" || t === "time" || t === "exec") {
        idx++;
        continue;
      }
      if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) {
        idx++;
        continue;
      }
      if (t === "env") {
        idx++;
        while (idx < rawTokens.length && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rawTokens[idx])) {
          idx++;
        }
        continue;
      }
      if (t === "timeout" && idx + 1 < rawTokens.length) {
        idx += 2;
        continue;
      }
      break;
    }

    if (idx >= rawTokens.length) continue;
    if (!isLfsBinaryToken(rawTokens[idx], binaryNames)) {
      continue;
    }

    invocationsChecked++;
    const args = stripRedirections(rawTokens.slice(idx + 1));
    if (args.length === 0) continue;

    // Determine subcommand if first token matches a known subcommand or alias
    let subSpec = null;
    let argStart = 0;
    if (!args[0].startsWith("-")) {
      if (subcommandMap.has(args[0])) {
        subSpec = subcommandMap.get(args[0]);
        argStart = 1;
      } else if (!isDynamicShellValue(args[0])) {
        errors.push(
          `${label}: Unknown LichtFeld-Studio subcommand or unexpected top-level positional argument "${args[0]}"`
        );
        continue;
      }
    }

    // Build effective flag lookup for this invocation
    const subLookup = subSpec ? buildFlagLookup(subSpec.flags || []) : null;
    const disallowed = new Set(subSpec?.disallowed_flags || []);
    const inheritsTop = Boolean(subSpec?.inherits_top_level_flags);
    const forwardsTraining = Boolean(subSpec?.forwards_training_flags);

    const resolveFlag = (flagName, isShort) => {
      if (excludedCliFlags.has(flagName)) {
        return { error: `Forbidden post-v0.5.5 CLI flag "${flagName}"` };
      }
      if (subSpec && disallowed.has(flagName)) {
        return { error: `Flag "${flagName}" is disallowed for subcommand "${subSpec.name}" in v0.5.5` };
      }
      if (subLookup) {
        const hit = isShort ? subLookup.byShort.get(flagName) : subLookup.byLong.get(flagName);
        if (hit) return { spec: hit };
        if (inheritsTop || forwardsTraining) {
          const topHit = isShort ? topLookup.byShort.get(flagName) : topLookup.byLong.get(flagName);
          if (topHit) return { spec: topHit };
        }
        return {
          error: `Unknown flag "${flagName}" for subcommand "${subSpec.name}" in v0.5.5`,
        };
      }
      const hit = isShort ? topLookup.byShort.get(flagName) : topLookup.byLong.get(flagName);
      if (hit) return { spec: hit };
      return { error: `Unknown top-level CLI flag "${flagName}" in v0.5.5` };
    };

    const validateFlagValue = (flagToken, spec, value) => {
      if (isDynamicShellValue(value)) return;
      const canonical = spec.long || flagToken;
      if (canonical === "--export") {
        const validSet = new Set(spec.choices || []);
        for (const item of value.split(",")) {
          const trimmed = item.trim().toLowerCase();
          if (trimmed && !validSet.has(trimmed)) {
            errors.push(
              `${label}: Invalid --export format "${item}" (valid: ${[...validSet].join(", ")})`
            );
          }
        }
        return;
      }
      if (subSpec?.name === "convert" && canonical === "--format") {
        const validSet = new Set(spec.choices || []);
        if (!validSet.has(value.toLowerCase())) {
          errors.push(
            `${label}: Invalid convert --format "${value}" (valid: ${[...validSet].join(", ")})`
          );
        }
        return;
      }
      if (subSpec?.name === "preprocess" && canonical === "--mode") {
        const validSet = new Set(["depth", "normal", "normals", "both"]);
        if (!validSet.has(value.toLowerCase())) {
          errors.push(
            `${label}: Invalid preprocess --mode "${value}" (valid: depth, normals, both)`
          );
        }
        return;
      }
      const strictChoices = STRICT_CLI_CHOICE_FLAGS.get(canonical);
      if (strictChoices && !strictChoices.has(value.toLowerCase())) {
        errors.push(
          `${label}: Invalid value "${value}" for ${canonical} (valid: ${[...strictChoices].join(", ")})`
        );
      }
    };

    let viewFlagCount = 0;
    const positionals = [];
    let afterDoubleDash = false;
    let sawHelp = false;

    for (let i = argStart; i < args.length; i++) {
      const tok = args[i];
      if (!tok) continue;

      if (tok === "--") {
        if (forwardsTraining) {
          // batch-train may separate forwarded training flags with `--`
          continue;
        }
        afterDoubleDash = true;
        continue;
      }

      if (afterDoubleDash || !tok.startsWith("-") || tok === "-") {
        positionals.push(tok);
        continue;
      }

      // Long flag (--foo or --foo=bar)
      if (tok.startsWith("--")) {
        const eqIdx = tok.indexOf("=");
        const flagName = eqIdx === -1 ? tok : tok.slice(0, eqIdx);
        const inlineVal = eqIdx === -1 ? null : tok.slice(eqIdx + 1);

        if (flagName === "--help") sawHelp = true;
        if (flagName === "--view") viewFlagCount++;

        const res = resolveFlag(flagName, false);
        if (res.error) {
          errors.push(`${label}: ${res.error}`);
          continue;
        }
        const spec = res.spec;

        if (!spec.takes_value) {
          if (inlineVal !== null) {
            errors.push(`${label}: Boolean flag "${flagName}" does not take a value ("${tok}")`);
          }
          continue;
        }

        if (inlineVal !== null) {
          validateFlagValue(flagName, spec, inlineVal);
        } else if (spec.optional_value) {
          if (i + 1 < args.length && !args[i + 1].startsWith("-")) {
            validateFlagValue(flagName, spec, args[++i]);
          }
        } else {
          if (i + 1 >= args.length) {
            errors.push(`${label}: Flag "${flagName}" requires a value`);
          } else {
            const nextVal = args[i + 1];
            // Allow negative numbers / coordinates (e.g. "-1,-1,-1,1,1,1") as flag values,
            // but catch a clearly missing value when followed by another `--flag`
            if (nextVal.startsWith("--")) {
              errors.push(`${label}: Flag "${flagName}" is missing a value before "${nextVal}"`);
            } else {
              validateFlagValue(flagName, spec, args[++i]);
            }
          }
        }
        continue;
      }

      // Short flag(s): -d, -o/tmp, -qh, etc.
      const shortBody = tok.slice(1);
      if (shortBody.length === 1) {
        const flagName = `-${shortBody}`;
        if (flagName === "-h") sawHelp = true;
        if (flagName === "-v") viewFlagCount++;

        const res = resolveFlag(flagName, true);
        if (res.error) {
          errors.push(`${label}: ${res.error}`);
          continue;
        }
        const spec = res.spec;
        if (spec.takes_value) {
          if (i + 1 >= args.length || args[i + 1].startsWith("--")) {
            errors.push(`${label}: Flag "${flagName}" (${spec.long}) requires a value`);
          } else {
            validateFlagValue(flagName, spec, args[++i]);
          }
        }
      } else {
        // Could be -oVALUE / -i100 / -d/path OR combined boolean short flags like -qh
        const firstFlag = `-${shortBody[0]}`;
        const firstRes = resolveFlag(firstFlag, true);
        if (!firstRes.error && firstRes.spec.takes_value) {
          if (firstFlag === "-v") viewFlagCount++;
          const attachedVal = shortBody.slice(1);
          validateFlagValue(firstFlag, firstRes.spec, attachedVal);
        } else {
          // Check each character as bundled boolean short flags
          for (let c = 0; c < shortBody.length; c++) {
            const chFlag = `-${shortBody[c]}`;
            if (chFlag === "-h") sawHelp = true;
            if (chFlag === "-v") viewFlagCount++;
            const chRes = resolveFlag(chFlag, true);
            if (chRes.error) {
              errors.push(`${label}: ${chRes.error}`);
              break;
            }
            if (chRes.spec.takes_value) {
              const rest = shortBody.slice(c + 1);
              if (rest.length > 0) {
                validateFlagValue(chFlag, chRes.spec, rest);
              } else if (i + 1 < args.length && !args[i + 1].startsWith("--")) {
                validateFlagValue(chFlag, chRes.spec, args[++i]);
              } else {
                errors.push(`${label}: Flag "${chFlag}" requires a value`);
              }
              break;
            }
          }
        }
      }
    }

    // Enforce v0.5.5 single-path -v/--view purity rule
    if (viewFlagCount > 1) {
      errors.push(
        `${label}: Multi-path / repeated -v/--view is not supported in v0.5.5 (v0.5.5 accepts a single path)`
      );
    }
    if (!subSpec && viewFlagCount >= 1 && positionals.length > 0) {
      errors.push(
        `${label}: Multi-path -v/--view ("${positionals.join(" ")}") is not supported in v0.5.5 (single path only)`
      );
    } else if (!subSpec && positionals.length > 0) {
      const nonDynamic = positionals.filter((p) => !isDynamicShellValue(p));
      if (nonDynamic.length > 0) {
        errors.push(
          `${label}: Unexpected top-level positional argument(s): ${nonDynamic.join(", ")}`
        );
      }
    }

    // Validate `plugin` sub-actions (create | check | list)
    if (subSpec?.name === "plugin" && !sawHelp) {
      const validActions = new Set((subSpec.sub_actions || []).map((a) => a.name));
      if (positionals.length === 0) {
        errors.push(
          `${label}: "plugin" subcommand requires an action (${[...validActions].join(", ")})`
        );
      } else if (!isDynamicShellValue(positionals[0]) && !validActions.has(positionals[0])) {
        errors.push(
          `${label}: Unknown "plugin" action "${positionals[0]}" (valid: ${[...validActions].join(", ")})`
        );
      }
    }
  }

  return { errors, invocationsChecked };
}

// =============================================================================
// 5. Pure-JS TOML 1.0 Parser & Config Schema Validators
// =============================================================================

function splitTomlUnquoted(str, sep) {
  const parts = [];
  let buf = "";
  let inStr = null;
  let depthBracket = 0;
  let depthBrace = 0;
  for (let i = 0; i < str.length; i++) {
    const ch = str[i];
    if (inStr) {
      buf += ch;
      if (inStr === '"' && ch === "\\" && i + 1 < str.length) {
        buf += str[++i];
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      buf += ch;
      continue;
    }
    if (ch === "[") depthBracket++;
    else if (ch === "]") depthBracket = Math.max(0, depthBracket - 1);
    else if (ch === "{") depthBrace++;
    else if (ch === "}") depthBrace = Math.max(0, depthBrace - 1);
    else if (ch === sep && depthBracket === 0 && depthBrace === 0) {
      parts.push(buf);
      buf = "";
      continue;
    }
    buf += ch;
  }
  if (buf.trim().length > 0 || parts.length > 0) {
    parts.push(buf);
  }
  return parts;
}

function stripTomlComment(line) {
  let inStr = null;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (inStr) {
      if (inStr === '"' && ch === "\\" && i + 1 < line.length) {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === "#") {
      return line.slice(0, i);
    }
  }
  return line;
}

function parseTomlKeyPath(rawKey) {
  const parts = [];
  let buf = "";
  let inStr = null;
  for (let i = 0; i < rawKey.length; i++) {
    const ch = rawKey[i];
    if (inStr) {
      if (inStr === '"' && ch === "\\" && i + 1 < rawKey.length) {
        buf += rawKey[++i];
      } else if (ch === inStr) {
        inStr = null;
      } else {
        buf += ch;
      }
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
    } else if (ch === ".") {
      parts.push(buf.trim());
      buf = "";
    } else {
      buf += ch;
    }
  }
  if (inStr) throw new Error(`Unterminated quoted key: ${rawKey}`);
  parts.push(buf.trim());
  if (parts.some((p) => !p)) throw new Error(`Invalid TOML key path: ${rawKey}`);
  return parts;
}

function parseTomlValue(raw) {
  const v = raw.trim();
  if (!v) throw new Error("Missing TOML value");

  if (v.startsWith('"""') && v.endsWith('"""') && v.length >= 6) {
    return v.slice(3, -3).replace(/^\n/, "");
  }
  if (v.startsWith("'''") && v.endsWith("'''") && v.length >= 6) {
    return v.slice(3, -3).replace(/^\n/, "");
  }
  if (v.startsWith('"')) {
    if (!v.endsWith('"') || v.length < 2) throw new Error(`Unterminated string: ${v}`);
    return JSON.parse(v);
  }
  if (v.startsWith("'")) {
    if (!v.endsWith("'") || v.length < 2) throw new Error(`Unterminated literal string: ${v}`);
    return v.slice(1, -1);
  }
  if (v === "true") return true;
  if (v === "false") return false;
  if (v.startsWith("[")) {
    if (!v.endsWith("]")) throw new Error(`Unterminated array: ${v}`);
    const inner = v.slice(1, -1).trim();
    if (!inner) return [];
    return splitTomlUnquoted(inner, ",")
      .map((item) => item.trim())
      .filter((item) => item.length > 0)
      .map((item) => parseTomlValue(item));
  }
  if (v.startsWith("{")) {
    if (!v.endsWith("}")) throw new Error(`Unterminated inline table: ${v}`);
    const inner = v.slice(1, -1).trim();
    const obj = {};
    if (!inner) return obj;
    for (const pair of splitTomlUnquoted(inner, ",")) {
      const trimmed = pair.trim();
      if (!trimmed) continue;
      const eq = trimmed.indexOf("=");
      if (eq === -1) throw new Error(`Malformed inline table entry: ${trimmed}`);
      const kPath = parseTomlKeyPath(trimmed.slice(0, eq).trim());
      const val = parseTomlValue(trimmed.slice(eq + 1));
      setNestedObject(obj, kPath, val);
    }
    return obj;
  }
  const numClean = v.replace(/_/g, "");
  if (/^[+-]?\d+$/.test(numClean)) return Number.parseInt(numClean, 10);
  if (/^[+-]?(?:\d+\.\d*|\d*\.\d+|\d+)(?:[eE][+-]?\d+)?$/.test(numClean)) {
    return Number.parseFloat(numClean);
  }
  if (/^0x[0-9a-fA-F]+$/.test(numClean)) return Number.parseInt(numClean, 16);
  if (/^0o[0-7]+$/.test(numClean)) return Number.parseInt(numClean.slice(2), 8);
  if (/^0b[01]+$/.test(numClean)) return Number.parseInt(numClean.slice(2), 2);

  throw new Error(`Invalid TOML value: ${v}`);
}

function setNestedObject(root, keyPath, value) {
  let curr = root;
  for (let i = 0; i < keyPath.length - 1; i++) {
    const k = keyPath[i];
    if (curr[k] === undefined) {
      curr[k] = {};
    } else if (!isPlainObject(curr[k])) {
      throw new Error(`Cannot assign nested key "${keyPath.join(".")}" over non-table "${k}"`);
    }
    curr = curr[k];
  }
  curr[keyPath[keyPath.length - 1]] = value;
}

export function parseToml(text) {
  const rawLines = text.replace(/\r\n/g, "\n").split("\n");
  const root = {};
  let currentTable = root;

  for (let i = 0; i < rawLines.length; i++) {
    let line = stripTomlComment(rawLines[i]).trim();
    if (!line) continue;

    // Array of tables [[a.b]]
    if (line.startsWith("[[")) {
      if (!line.endsWith("]]")) {
        throw new Error(`Line ${i + 1}: Unclosed array-of-tables header: ${line}`);
      }
      const keyPath = parseTomlKeyPath(line.slice(2, -2).trim());
      let curr = root;
      for (let j = 0; j < keyPath.length - 1; j++) {
        const k = keyPath[j];
        if (curr[k] === undefined) curr[k] = {};
        curr = Array.isArray(curr[k]) ? curr[k][curr[k].length - 1] : curr[k];
      }
      const last = keyPath[keyPath.length - 1];
      if (!Array.isArray(curr[last])) curr[last] = [];
      const elem = {};
      curr[last].push(elem);
      currentTable = elem;
      continue;
    }

    // Table header [a.b]
    if (line.startsWith("[")) {
      if (!line.endsWith("]")) {
        throw new Error(`Line ${i + 1}: Unclosed table header: ${line}`);
      }
      const keyPath = parseTomlKeyPath(line.slice(1, -1).trim());
      let curr = root;
      for (const k of keyPath) {
        if (curr[k] === undefined) {
          curr[k] = {};
        } else if (Array.isArray(curr[k])) {
          curr = curr[k][curr[k].length - 1];
          continue;
        } else if (!isPlainObject(curr[k])) {
          throw new Error(`Line ${i + 1}: Key "${k}" is already defined as a non-table`);
        }
        curr = curr[k];
      }
      currentTable = curr;
      continue;
    }

    // Key = value (join multi-line arrays / inline tables / multiline strings)
    const eqIdx = line.indexOf("=");
    if (eqIdx === -1) {
      throw new Error(`Line ${i + 1}: Expected key = value, got "${line}"`);
    }
    const keyRaw = line.slice(0, eqIdx).trim();
    let valRaw = line.slice(eqIdx + 1).trim();

    // Handle multi-line arrays / braces / triple-quoted strings
    const needsMoreLines = (str) => {
      if (str.startsWith('"""') && !(str.length >= 6 && str.endsWith('"""'))) return true;
      if (str.startsWith("'''") && !(str.length >= 6 && str.endsWith("'''"))) return true;
      let inStr = null;
      let b = 0;
      let c = 0;
      for (let k = 0; k < str.length; k++) {
        const ch = str[k];
        if (inStr) {
          if (inStr === '"' && ch === "\\" && k + 1 < str.length) k++;
          else if (ch === inStr) inStr = null;
          continue;
        }
        if (ch === '"' || ch === "'") inStr = ch;
        else if (ch === "[") b++;
        else if (ch === "]") b--;
        else if (ch === "{") c++;
        else if (ch === "}") c--;
      }
      return b > 0 || c > 0;
    };

    while (needsMoreLines(valRaw) && i + 1 < rawLines.length) {
      i++;
      const nextChunk =
        valRaw.startsWith('"""') || valRaw.startsWith("'''")
          ? rawLines[i]
          : stripTomlComment(rawLines[i]).trim();
      valRaw += (valRaw.startsWith('"""') || valRaw.startsWith("'''") ? "\n" : " ") + nextChunk;
    }

    const keyPath = parseTomlKeyPath(keyRaw);
    const parsedVal = parseTomlValue(valRaw);
    setNestedObject(currentTable, keyPath, parsedVal);
  }

  return root;
}

function compareVersions(a, b) {
  const pa = a.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const pb = b.split(".").map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i++) {
    const va = pa[i] || 0;
    const vb = pb[i] || 0;
    if (va !== vb) return va < vb ? -1 : 1;
  }
  return 0;
}

export function checkPep440Specifier(specStr, targetVersion) {
  if (typeof specStr !== "string" || !specStr.trim()) {
    return { valid: false, matches: false, error: "Empty version specifier" };
  }
  const clauses = specStr
    .split(",")
    .map((c) => c.trim())
    .filter(Boolean);
  if (clauses.length === 0) {
    return { valid: false, matches: false, error: "Empty version specifier" };
  }

  for (const clause of clauses) {
    const m = clause.match(/^(~=|==|!=|<=|>=|<|>)\s*(\d+(?:\.\d+)*(?:\.\*)?)$/);
    if (!m) {
      return { valid: false, matches: false, error: `Invalid PEP 440 specifier clause "${clause}"` };
    }
    const [, op, rawVer] = m;
    const cleanVer = rawVer.replace(/\.\*$/, "");
    const cmp = compareVersions(targetVersion, cleanVer);
    let ok = false;
    if (op === ">=") ok = cmp >= 0;
    else if (op === "<=") ok = cmp <= 0;
    else if (op === ">") ok = cmp > 0;
    else if (op === "<") ok = cmp < 0;
    else if (op === "==") {
      ok = rawVer.endsWith(".*")
        ? targetVersion === cleanVer || targetVersion.startsWith(`${cleanVer}.`)
        : cmp === 0;
    } else if (op === "!=") {
      ok = rawVer.endsWith(".*")
        ? !(targetVersion === cleanVer || targetVersion.startsWith(`${cleanVer}.`))
        : cmp !== 0;
    } else if (op === "~=") {
      const parts = cleanVer.split(".").map((n) => Number.parseInt(n, 10) || 0);
      if (parts.length < 2) {
        return { valid: false, matches: false, error: `~= requires at least major.minor in "${clause}"` };
      }
      const upper = [...parts.slice(0, -1)];
      upper[upper.length - 1] += 1;
      ok = cmp >= 0 && compareVersions(targetVersion, upper.join(".")) < 0;
    }
    if (!ok) {
      return {
        valid: true,
        matches: false,
        error: `Version ${targetVersion} does not satisfy "${specStr}"`,
      };
    }
  }
  return { valid: true, matches: true, error: null };
}

function checkJsonType(val, expectedType) {
  if (expectedType === "integer") return typeof val === "number" && Number.isInteger(val);
  if (expectedType === "number") return typeof val === "number" && Number.isFinite(val);
  if (expectedType === "boolean") return typeof val === "boolean";
  if (expectedType === "string") return typeof val === "string";
  if (expectedType === "array") return Array.isArray(val);
  if (expectedType === "object") return isPlainObject(val);
  if (expectedType === "array<string>") {
    return Array.isArray(val) && val.every((x) => typeof x === "string");
  }
  return true;
}

export function validatePluginToml(content, configSchemas, label = "<plugin-toml>") {
  const errors = [];
  let data;
  try {
    data = parseToml(content);
  } catch (err) {
    return [`${label}: TOML parse error: ${err.message}`];
  }

  const schema = configSchemas.plugin_pyproject;
  const project = data.project;
  if (!isPlainObject(project)) {
    errors.push(`${label}: Missing [project] section`);
  } else {
    for (const req of schema.sections.project.required) {
      if (typeof project[req] !== "string" || !project[req].trim()) {
        errors.push(`${label}: Missing or invalid required string project.${req}`);
      }
    }
    for (const [k, t] of Object.entries(schema.sections.project.types || {})) {
      if (project[k] !== undefined && !checkJsonType(project[k], t)) {
        errors.push(`${label}: project.${k} must be of type ${t}`);
      }
    }
  }

  const lf = data?.tool?.lichtfeld;
  if (!isPlainObject(lf)) {
    errors.push(`${label}: Missing [tool.lichtfeld] section`);
  } else {
    const allowedLf = new Set([
      ...schema.sections["tool.lichtfeld"].required,
      ...schema.sections["tool.lichtfeld"].optional,
    ]);
    for (const key of Object.keys(lf)) {
      if (!allowedLf.has(key)) {
        errors.push(`${label}: Unknown key tool.lichtfeld.${key}`);
      }
    }
    for (const req of schema.sections["tool.lichtfeld"].required) {
      if (lf[req] === undefined) {
        errors.push(`${label}: Missing required key tool.lichtfeld.${req}`);
      }
    }
    if (lf.hot_reload !== undefined && typeof lf.hot_reload !== "boolean") {
      errors.push(`${label}: tool.lichtfeld.hot_reload must be a boolean`);
    }
    if (lf.auto_start !== undefined && typeof lf.auto_start !== "boolean") {
      errors.push(`${label}: tool.lichtfeld.auto_start must be a boolean`);
    }
    if (lf.plugin_api !== undefined) {
      const check = checkPep440Specifier(lf.plugin_api, schema.plugin_api_version || "1.0");
      if (!check.valid || !check.matches) {
        errors.push(`${label}: tool.lichtfeld.plugin_api: ${check.error}`);
      }
    }
    if (lf.lichtfeld_version !== undefined) {
      const check = checkPep440Specifier(lf.lichtfeld_version, schema.host_version || "0.5.5");
      if (!check.valid || !check.matches) {
        errors.push(`${label}: tool.lichtfeld.lichtfeld_version: ${check.error}`);
      }
    }
    if (lf.required_features !== undefined) {
      const supported = new Set(schema.supported_required_features || []);
      if (!Array.isArray(lf.required_features)) {
        errors.push(`${label}: tool.lichtfeld.required_features must be an array of strings`);
      } else {
        for (const feat of lf.required_features) {
          if (typeof feat !== "string" || !supported.has(feat)) {
            errors.push(
              `${label}: Unsupported plugin feature "${feat}" in tool.lichtfeld.required_features (supported: ${[...supported].join(", ")})`
            );
          }
        }
      }
    }
  }
  return errors;
}

export function validateConfigBlock(
  mode,
  content,
  configSchemas,
  cliManifest = null,
  manifestMeta = null,
  label = "<config>",
  options = {}
) {
  if (mode === "toml") {
    try {
      parseToml(content);
      return [];
    } catch (err) {
      return [`${label}: TOML parse error: ${err.message}`];
    }
  }
  if (mode === "plugin-toml") {
    return validatePluginToml(content, configSchemas, label);
  }

  let data;
  try {
    data = JSON.parse(content);
  } catch (err) {
    return [`${label}: JSON parse error: ${err.message}`];
  }

  if (mode === "json" || mode === "config-json") {
    return [];
  }

  const errors = [];

  if (mode === "config-opt") {
    if (!isPlainObject(data)) {
      return [`${label}: Optimization config must be a JSON object`];
    }
    const allowed = configSchemas.optimization_config.allowed_keys || {};
    const validStrategies = new Set([
      ...(configSchemas.optimization_config.strategies || []),
      "mnrf",
      "lfs",
    ]);

    if (options.requireAllRequiredKeys) {
      for (const [k, meta] of Object.entries(allowed)) {
        if (meta.required && data[k] === undefined) {
          errors.push(`${label}: Missing required optimization_config key "${k}"`);
        }
      }
    }

    for (const [key, val] of Object.entries(data)) {
      const spec = allowed[key];
      if (!spec) {
        errors.push(`${label}: Unknown v0.5.5 optimization config key "${key}"`);
        continue;
      }
      if (!checkJsonType(val, spec.type)) {
        errors.push(
          `${label}: Key "${key}" expects type ${spec.type}, got ${Array.isArray(val) ? "array" : typeof val}`
        );
        continue;
      }
      if (key === "strategy" && !validStrategies.has(String(val).toLowerCase())) {
        errors.push(
          `${label}: Invalid strategy "${val}" (valid: ${[...validStrategies].join(", ")})`
        );
      }
      if (spec.choices && spec.choices.length > 0 && typeof val === "string") {
        const normVal = normalizeEnumToken(val);
        const normChoices = new Set(spec.choices.map(normalizeEnumToken));
        // Also allow exact example_default & common CLI/JSON spellings
        if (spec.example_default) normChoices.add(normalizeEnumToken(spec.example_default));
        if (key === "eval_bit_depth") {
          normChoices.add("8");
          normChoices.add("16");
        }
        if (!normChoices.has(normVal)) {
          errors.push(
            `${label}: Invalid value "${val}" for "${key}" (expected one of ${spec.choices.join(", ")})`
          );
        }
      }
    }
    return errors;
  }

  if (mode === "config-batch") {
    const schema = configSchemas.batch_manifest;
    const allowedTop = new Set(schema.top_level_allowed_keys || []);
    const allowedJob = new Set(schema.job_allowed_keys || []);

    const validateJob = (job, idx) => {
      if (!isPlainObject(job)) {
        errors.push(`${label}: jobs[${idx}] must be a JSON object`);
        return;
      }
      for (const req of schema.job_required_keys || ["dataset"]) {
        if (typeof job[req] !== "string" || !job[req].trim()) {
          errors.push(`${label}: jobs[${idx}] missing required string key "${req}"`);
        }
      }
      for (const [k, v] of Object.entries(job)) {
        if (!allowedJob.has(k)) {
          errors.push(`${label}: jobs[${idx}] has unknown key "${k}"`);
          continue;
        }
        if (schema.job_types[k] && !checkJsonType(v, schema.job_types[k])) {
          errors.push(`${label}: jobs[${idx}].${k} must be of type ${schema.job_types[k]}`);
        }
      }
      if (Array.isArray(job.args) && cliManifest) {
        const cliCmd = `LichtFeld-Studio ${job.args.map((a) => JSON.stringify(String(a))).join(" ")}`;
        const res = validateCliBlock(cliCmd, cliManifest, manifestMeta, `${label}:jobs[${idx}].args`);
        errors.push(...res.errors);
      }
    };

    if (Array.isArray(data)) {
      if (data.length === 0) {
        errors.push(`${label}: Batch manifest array must contain at least one job`);
      }
      data.forEach(validateJob);
    } else if (isPlainObject(data)) {
      for (const [k, v] of Object.entries(data)) {
        if (!allowedTop.has(k)) {
          errors.push(`${label}: Unknown batch manifest top-level key "${k}"`);
          continue;
        }
        if (k === "jobs") {
          if (!Array.isArray(v)) {
            errors.push(`${label}: "jobs" must be an array`);
          } else {
            v.forEach(validateJob);
          }
        } else if (schema.top_level_types[k] && !checkJsonType(v, schema.top_level_types[k])) {
          errors.push(`${label}: "${k}" must be of type ${schema.top_level_types[k]}`);
        }
      }
      if (Array.isArray(data.args) && cliManifest) {
        const cliCmd = `LichtFeld-Studio ${data.args.map((a) => JSON.stringify(String(a))).join(" ")}`;
        const res = validateCliBlock(cliCmd, cliManifest, manifestMeta, `${label}:args`);
        errors.push(...res.errors);
      }
    } else {
      errors.push(`${label}: Batch manifest must be a JSON object or array`);
    }
    return errors;
  }

  if (mode === "config-temporal") {
    if (!isPlainObject(data)) {
      return [`${label}: Temporal manifest must be a JSON object`];
    }
    if (data.frames !== undefined) {
      // sequence.json format
      if (!Array.isArray(data.frames) || data.frames.length < 2) {
        errors.push(`${label}: sequence.json "frames" must be an array with at least 2 entries`);
        return errors;
      }
      let variant = null;
      let prevFrame = -Infinity;
      let prevSeconds = -Infinity;
      for (let i = 0; i < data.frames.length; i++) {
        const f = data.frames[i];
        if (!isPlainObject(f)) {
          errors.push(`${label}: frames[${i}] must be an object`);
          continue;
        }
        if (!Number.isInteger(f.frame)) {
          errors.push(`${label}: frames[${i}].frame must be an integer`);
        } else if (f.frame <= prevFrame) {
          errors.push(`${label}: frames[${i}].frame (${f.frame}) must be strictly increasing`);
        } else {
          prevFrame = f.frame;
        }
        if (typeof f.seconds !== "number" || !Number.isFinite(f.seconds)) {
          errors.push(`${label}: frames[${i}].seconds must be a finite number`);
        } else if (f.seconds <= prevSeconds) {
          errors.push(`${label}: frames[${i}].seconds (${f.seconds}) must be strictly increasing`);
        } else {
          prevSeconds = f.seconds;
        }

        const hasDataset = typeof f.dataset === "string" && f.dataset.length > 0;
        const hasCapture = typeof f.capture === "string" && f.capture.length > 0;
        if (hasDataset && hasCapture) {
          errors.push(`${label}: frames[${i}] cannot specify both "dataset" and "capture"`);
        } else if (hasDataset) {
          if (variant && variant !== "dataset") {
            errors.push(`${label}: frames[${i}] mixes "dataset" and "capture" layouts`);
          }
          variant = "dataset";
        } else if (hasCapture) {
          if (variant && variant !== "capture") {
            errors.push(`${label}: frames[${i}] mixes "dataset" and "capture" layouts`);
          }
          variant = "capture";
          if (!Number.isInteger(f.ordinal) || f.ordinal !== i) {
            errors.push(
              `${label}: frames[${i}].ordinal must be consecutive integer starting at 0 (expected ${i})`
            );
          }
        } else {
          errors.push(
            `${label}: frames[${i}] must specify either "dataset" (exported_sequence) or "capture"+"ordinal" (capture_plan)`
          );
        }
      }
      return errors;
    }

    if (data.logical_origin_timestamp_ns !== undefined || data.cameras !== undefined) {
      // frame_timestamps.json format
      if (
        !Number.isInteger(data.logical_origin_timestamp_ns) ||
        data.logical_origin_timestamp_ns < 0
      ) {
        errors.push(`${label}: logical_origin_timestamp_ns must be a non-negative integer`);
      }
      if (!isPlainObject(data.cameras) || Object.keys(data.cameras).length < 2) {
        errors.push(`${label}: cameras must be an object with at least 2 camera entries`);
        return errors;
      }
      let refTimestamps = null;
      for (const [camName, camObj] of Object.entries(data.cameras)) {
        if (!isPlainObject(camObj) || !Array.isArray(camObj.timestamp_ns)) {
          errors.push(`${label}: cameras.${camName} must contain a timestamp_ns array`);
          continue;
        }
        const ts = camObj.timestamp_ns;
        if (ts.length < 2) {
          errors.push(`${label}: cameras.${camName}.timestamp_ns must have at least 2 entries`);
          continue;
        }
        for (let i = 0; i < ts.length; i++) {
          if (!Number.isInteger(ts[i])) {
            errors.push(`${label}: cameras.${camName}.timestamp_ns[${i}] must be an integer`);
          } else if (i > 0 && ts[i] <= ts[i - 1]) {
            errors.push(`${label}: cameras.${camName}.timestamp_ns must be strictly sorted`);
            break;
          }
        }
        if (refTimestamps === null) {
          refTimestamps = ts;
        } else if (
          ts.length !== refTimestamps.length ||
          ts.some((v, idx) => v !== refTimestamps[idx])
        ) {
          errors.push(
            `${label}: cameras.${camName}.timestamp_ns must match the shared timestamp_ns array of all cameras`
          );
        }
      }
      return errors;
    }

    return [
      `${label}: Temporal manifest must be either sequence.json (with "frames") or frame_timestamps.json (with "logical_origin_timestamp_ns" and "cameras")`,
    ];
  }

  if (mode === "config-slam") {
    if (!isPlainObject(data)) {
      return [`${label}: SLAM calibration must be a JSON object`];
    }
    const schema = configSchemas.slam_calibration;
    const validModels = new Set((schema.projection_models || []).map((m) => m.toUpperCase()));

    const validateIntrinsics = (obj, requiredKeys, optionalKeys, ctx) => {
      const allowed = new Set([...requiredKeys, ...optionalKeys]);
      for (const req of requiredKeys) {
        if (typeof obj[req] !== "number" || !Number.isFinite(obj[req])) {
          errors.push(`${ctx}: Missing or non-numeric required key "${req}"`);
        }
      }
      for (const k of Object.keys(obj)) {
        if (!allowed.has(k)) {
          errors.push(`${ctx}: Unknown SLAM calibration key "${k}"`);
        }
      }
      const proj = obj.projection_model ?? obj.model;
      if (proj !== undefined) {
        if (typeof proj !== "string" || !validModels.has(proj.toUpperCase())) {
          errors.push(
            `${ctx}: Invalid projection_model "${proj}" (valid: ${schema.projection_models.join(", ")})`
          );
        }
      }
    };

    const arrayKey = (schema.multi_camera_rig.sensor_array_keys || ["cameras", "sensors"]).find(
      (k) => data[k] !== undefined
    );
    if (arrayKey) {
      const allowedTop = new Set([
        ...schema.multi_camera_rig.sensor_array_keys,
        ...(schema.multi_camera_rig.optional_top_level_keys || []),
      ]);
      for (const k of Object.keys(data)) {
        if (!allowedTop.has(k)) {
          errors.push(`${label}: Unknown multi-camera rig top-level key "${k}"`);
        }
      }
      if (!Array.isArray(data[arrayKey]) || data[arrayKey].length === 0) {
        errors.push(`${label}: "${arrayKey}" must be a non-empty array of sensors`);
      } else {
        data[arrayKey].forEach((sensor, idx) => {
          if (!isPlainObject(sensor)) {
            errors.push(`${label}: ${arrayKey}[${idx}] must be an object`);
          } else {
            validateIntrinsics(
              sensor,
              schema.multi_camera_rig.sensor_required_keys,
              schema.multi_camera_rig.sensor_optional_keys,
              `${label}:${arrayKey}[${idx}]`
            );
          }
        });
      }
    } else {
      validateIntrinsics(
        data,
        schema.single_camera.required_keys,
        schema.single_camera.optional_keys,
        label
      );
    }
    return errors;
  }

  if (mode === "config-theme") {
    if (!isPlainObject(data)) {
      return [`${label}: Theme v2 config must be a JSON object`];
    }
    const schema = configSchemas.theme_v2;
    const allowedTop = new Set([
      ...(schema.top_level_required || []),
      ...(schema.top_level_optional || []),
    ]);
    for (const k of Object.keys(data)) {
      if (!allowedTop.has(k)) {
        errors.push(`${label}: Unknown Theme v2 top-level key "${k}"`);
      }
    }
    for (const req of schema.top_level_required || []) {
      if (data[req] === undefined) {
        errors.push(`${label}: Missing required Theme v2 key "${req}"`);
      }
    }
    if (data.schema_version !== schema.schema_version) {
      errors.push(`${label}: schema_version must be ${schema.schema_version}`);
    }

    const styleSections = schema.style_sections || {};
    const validateStyleBlock = (block, ctx) => {
      for (const [secName, secVal] of Object.entries(block)) {
        if (!styleSections[secName]) continue;
        if (!isPlainObject(secVal)) {
          errors.push(`${ctx}.${secName}: must be an object`);
          continue;
        }
        const secSchema = styleSections[secName];
        for (const [prop, pval] of Object.entries(secVal)) {
          if (!secSchema[prop]) {
            errors.push(`${ctx}.${secName}: Unknown style property "${prop}"`);
          } else if (!checkJsonType(pval, secSchema[prop])) {
            errors.push(`${ctx}.${secName}.${prop}: Expected type ${secSchema[prop]}`);
          }
        }
      }
    };

    if (data.shared !== undefined) {
      if (!isPlainObject(data.shared)) {
        errors.push(`${label}: "shared" must be an object`);
      } else {
        for (const k of Object.keys(data.shared)) {
          if (!styleSections[k]) {
            errors.push(`${label}.shared: Unknown style section "${k}"`);
          }
        }
        validateStyleBlock(data.shared, `${label}.shared`);
      }
    }

    if (!isPlainObject(data.variants) || Object.keys(data.variants).length === 0) {
      errors.push(`${label}: "variants" must be a non-empty object`);
    } else {
      const allowedVariantNames = new Set(schema.variant_names || ["dark", "light"]);
      const allowedVariantKeys = new Set([
        ...(schema.variant_required || []),
        ...(schema.variant_optional || []),
      ]);
      for (const [vName, vObj] of Object.entries(data.variants)) {
        if (!allowedVariantNames.has(vName)) {
          errors.push(
            `${label}.variants: Unknown variant "${vName}" (expected: ${[...allowedVariantNames].join(", ")})`
          );
        }
        if (!isPlainObject(vObj)) {
          errors.push(`${label}.variants.${vName}: must be an object`);
          continue;
        }
        for (const req of schema.variant_required || []) {
          if (typeof vObj[req] !== "string" || !vObj[req].trim()) {
            errors.push(`${label}.variants.${vName}: Missing required string "${req}"`);
          }
        }
        for (const k of Object.keys(vObj)) {
          if (!allowedVariantKeys.has(k)) {
            errors.push(`${label}.variants.${vName}: Unknown key "${k}"`);
          }
        }
        validateStyleBlock(vObj, `${label}.variants.${vName}`);
      }
    }
    return errors;
  }

  return [`${label}: Unsupported config validation mode "${mode}"`];
}

// =============================================================================
// 6. MCP Validator
// =============================================================================

export function validateMcpBlock(content, mcpManifest, cliManifest = null, manifestMeta = null, label = "<mcp>") {
  let data;
  try {
    data = JSON.parse(content);
  } catch (err) {
    return [`${label}: JSON parse error: ${err.message}`];
  }

  const errors = [];
  const toolMap = new Map();
  for (const t of mcpManifest.tools || []) {
    toolMap.set(t.name, t);
    if (t.raw_name) toolMap.set(t.raw_name, t);
  }

  const exactResources = new Set();
  const prefixResources = [];
  for (const r of mcpManifest.resources || []) {
    if (r.is_prefix) {
      prefixResources.push(r.uri);
    } else {
      exactResources.add(r.uri);
    }
  }

  const validateResourceUri = (uri, ctx) => {
    if (typeof uri !== "string" || !uri.startsWith("lichtfeld://")) {
      errors.push(`${ctx}: Invalid MCP resource URI "${uri}" (must start with lichtfeld://)`);
      return;
    }
    if (exactResources.has(uri)) return;
    if (prefixResources.some((p) => uri === p || uri.startsWith(p))) return;
    errors.push(`${ctx}: Unknown v0.5.5 MCP resource URI "${uri}"`);
  };

  const validateToolCall = (toolName, argsObj, ctx) => {
    if (typeof toolName !== "string" || !toolName.trim()) {
      errors.push(`${ctx}: Tool name must be a non-empty string`);
      return;
    }
    const normalized = toolName.replace(/\./g, "_");
    const spec = toolMap.get(toolName) || toolMap.get(normalized);
    if (!spec) {
      errors.push(`${ctx}: Unknown v0.5.5 MCP tool "${toolName}"`);
      return;
    }

    const args = argsObj ?? {};
    if (!isPlainObject(args)) {
      errors.push(`${ctx}: Arguments for tool "${toolName}" must be a JSON object`);
      return;
    }

    const props = spec.properties || {};
    const propKeys = Object.keys(props);
    for (const req of spec.required || []) {
      if (args[req] === undefined) {
        errors.push(`${ctx}: MCP tool "${toolName}" missing required argument "${req}"`);
      }
    }

    for (const [k, v] of Object.entries(args)) {
      if (propKeys.length === 0) {
        if (!MCP_DYNAMIC_SCHEMA_TOOLS.has(spec.name)) {
          errors.push(`${ctx}: MCP tool "${toolName}" takes no arguments, got unknown key "${k}"`);
        }
        continue;
      }
      if (!props[k]) {
        errors.push(
          `${ctx}: Unknown argument "${k}" for MCP tool "${toolName}" (valid: ${propKeys.join(", ")})`
        );
        continue;
      }
      if (props[k].type && v !== null && !checkJsonType(v, props[k].type)) {
        errors.push(
          `${ctx}: Argument "${k}" for MCP tool "${toolName}" expects type ${props[k].type}`
        );
      }
    }
  };

  let recognizedItems = 0;

  const inspectEntry = (entry, ctx) => {
    if (typeof entry === "string" && entry.startsWith("lichtfeld://")) {
      recognizedItems++;
      validateResourceUri(entry, ctx);
      return;
    }
    if (!isPlainObject(entry)) {
      errors.push(`${ctx}: Expected MCP object entry`);
      return;
    }

    // JSON-RPC 2.0 envelope
    if (entry.jsonrpc === "2.0" && typeof entry.method === "string") {
      recognizedItems++;
      if (entry.method === "tools/call") {
        if (!isPlainObject(entry.params) || typeof entry.params.name !== "string") {
          errors.push(`${ctx}: JSON-RPC tools/call requires params.name`);
        } else {
          validateToolCall(entry.params.name, entry.params.arguments, ctx);
        }
      } else if (entry.method === "resources/read") {
        if (!isPlainObject(entry.params) || typeof entry.params.uri !== "string") {
          errors.push(`${ctx}: JSON-RPC resources/read requires params.uri`);
        } else {
          validateResourceUri(entry.params.uri, ctx);
        }
      }
      return;
    }

    // Tool call object: { tool, arguments } or { name, arguments }
    if (typeof entry.tool === "string") {
      recognizedItems++;
      validateToolCall(entry.tool, entry.arguments ?? entry.args ?? entry.params, ctx);
    } else if (typeof entry.name === "string" && (entry.arguments !== undefined || entry.args !== undefined || toolMap.has(entry.name) || toolMap.has(entry.name.replace(/\./g, "_")))) {
      recognizedItems++;
      validateToolCall(entry.name, entry.arguments ?? entry.args, ctx);
    }

    // Resource read object: { uri } or { resource }
    if (typeof entry.uri === "string") {
      recognizedItems++;
      validateResourceUri(entry.uri, ctx);
    }
    if (typeof entry.resource === "string") {
      recognizedItems++;
      validateResourceUri(entry.resource, ctx);
    }
  };

  // Client configuration shape: { mcpServers: {...} } or { servers: {...} }
  if (isPlainObject(data) && (isPlainObject(data.mcpServers) || isPlainObject(data.servers))) {
    const servers = data.mcpServers || data.servers;
    for (const [srvName, srv] of Object.entries(servers)) {
      recognizedItems++;
      if (!isPlainObject(srv)) {
        errors.push(`${label}: Server "${srvName}" config must be an object`);
        continue;
      }
      if (!srv.command && !srv.url) {
        errors.push(`${label}: Server "${srvName}" must define "command" or "url"`);
      }
      if (Array.isArray(srv.args) && typeof srv.command === "string" && cliManifest) {
        const base = path.posix.basename(srv.command.replace(/\\/g, "/")).replace(/\.exe$/i, "");
        if (base === "LichtFeld-Studio" || base === "lichtfeld-studio") {
          const cmd = `LichtFeld-Studio ${srv.args.map((a) => JSON.stringify(String(a))).join(" ")}`;
          const res = validateCliBlock(cmd, cliManifest, manifestMeta, `${label}:${srvName}`);
          errors.push(...res.errors);
        }
      }
    }
  } else if (Array.isArray(data)) {
    data.forEach((item, idx) => inspectEntry(item, `${label}[${idx}]`));
  } else if (isPlainObject(data)) {
    const listField = ["steps", "calls", "workflow", "tools"].find((k) => Array.isArray(data[k]));
    if (listField) {
      data[listField].forEach((item, idx) => inspectEntry(item, `${label}.${listField}[${idx}]`));
    }
    if (Array.isArray(data.resources)) {
      data.resources.forEach((item, idx) => inspectEntry(item, `${label}.resources[${idx}]`));
    }
    if (!listField && !Array.isArray(data.resources)) {
      inspectEntry(data, label);
    }
  } else {
    errors.push(`${label}: MCP snippet must be a JSON object or array`);
  }

  // Also sweep any stray `lichtfeld://` URIs anywhere in the JSON
  const sweepUris = (node, ctx) => {
    if (typeof node === "string" && node.startsWith("lichtfeld://")) {
      validateResourceUri(node, ctx);
    } else if (Array.isArray(node)) {
      node.forEach((el, i) => sweepUris(el, `${ctx}[${i}]`));
    } else if (isPlainObject(node)) {
      for (const [k, v] of Object.entries(node)) {
        if (k === "uri" || k === "resource") continue; // already validated above
        sweepUris(v, `${ctx}.${k}`);
      }
    }
  };
  sweepUris(data, label);

  if (recognizedItems === 0 && errors.length === 0) {
    errors.push(
      `${label}: MCP JSON block contains no recognized tool call, resource URI, workflow, or mcpServers configuration`
    );
  }

  return errors;
}

// =============================================================================
// 7. Shader / RML / RCSS Validators
// =============================================================================

function checkBalancedDelimiters(code, label) {
  const errors = [];
  const stack = [];
  const pairs = { "{": "}", "(": ")", "[": "]" };
  const closing = new Set(["}", ")", "]"]);
  let inLineComment = false;
  let inBlockComment = false;
  let inStr = null;

  for (let i = 0; i < code.length; i++) {
    const ch = code[i];
    const next = code[i + 1];

    if (inLineComment) {
      if (ch === "\n") inLineComment = false;
      continue;
    }
    if (inBlockComment) {
      if (ch === "*" && next === "/") {
        inBlockComment = false;
        i++;
      }
      continue;
    }
    if (inStr) {
      if (ch === "\\" && i + 1 < code.length) {
        i++;
      } else if (ch === inStr) {
        inStr = null;
      }
      continue;
    }

    if (ch === "/" && next === "/") {
      inLineComment = true;
      i++;
      continue;
    }
    if (ch === "/" && next === "*") {
      inBlockComment = true;
      i++;
      continue;
    }
    if (ch === '"' || ch === "'") {
      inStr = ch;
      continue;
    }

    if (pairs[ch]) {
      stack.push(pairs[ch]);
    } else if (closing.has(ch)) {
      const expected = stack.pop();
      if (expected !== ch) {
        errors.push(`${label}: Unbalanced delimiter "${ch}"`);
        break;
      }
    }
  }

  if (inBlockComment) {
    errors.push(`${label}: Unclosed block comment /* ... */`);
  }
  if (inStr) {
    errors.push(`${label}: Unclosed string literal`);
  }
  if (stack.length > 0 && errors.length === 0) {
    errors.push(`${label}: Unclosed delimiter(s), expected "${stack[stack.length - 1]}"`);
  }
  return errors;
}

function stripCComments(code) {
  return code
    .replace(/\/\*[\s\S]*?\*\//g, " ")
    .replace(/\/\/[^\n]*/g, "");
}

export function validateShader(content, label = "<shader>") {
  const errors = [];
  if (!content || !content.trim()) {
    return [`${label}: Empty shader source`];
  }
  errors.push(...checkBalancedDelimiters(content, label));
  const stripped = stripCComments(content);

  const hasSlangImport = /\bimport\s+lfs(?:_helpers)?\s*;/.test(stripped);
  const hasSlangEffect = /\bLfsElement\s+effect\s*\(\s*LfsElement\b[^)]*\bLfsContext\b[^)]*\)/.test(stripped);
  const hasGlslVersion = /^\s*#version\s+\d+/m.test(stripped);
  const hasGlslMain = /\bvoid\s+main\s*\(\s*(?:void)?\s*\)/.test(stripped);

  if (hasSlangImport || hasSlangEffect || /\bLfsElement\b/.test(stripped)) {
    if (!hasSlangImport) {
      errors.push(`${label}: v0.5.5 Slang user shader must include "import lfs;"`);
    }
    if (!hasSlangEffect) {
      errors.push(
        `${label}: v0.5.5 Slang user shader must define "LfsElement effect(LfsElement e, LfsContext ctx[, Params p])"`
      );
    }
    // Check [LfsParam(min, max, initial)] attribute syntax if used
    const paramRe = /\[\s*LfsParam\s*\(([^)]*)\)\s*\]/g;
    let m;
    while ((m = paramRe.exec(stripped)) !== null) {
      const args = m[1]
        .split(",")
        .map((a) => a.trim())
        .filter(Boolean);
      if (args.length !== 3) {
        errors.push(
          `${label}: [LfsParam(...)] requires exactly 3 arguments (min, max, initial), got ${args.length}`
        );
      }
    }
    // Check reserved _lfs / _Lfs user declarations
    if (/\b(?:struct|float[234]?|int|uint|bool|void)\s+_lfs[A-Za-z0-9_]*\b/i.test(stripped)) {
      errors.push(`${label}: Identifiers starting with "_lfs" or "_Lfs" are reserved by LichtFeld`);
    }
  } else if (hasGlslVersion || hasGlslMain) {
    if (!hasGlslMain && !hasGlslVersion) {
      errors.push(`${label}: GLSL shader missing #version or void main()`);
    }
  } else {
    errors.push(
      `${label}: Shader missing required v0.5.5 entry markers (Slang "import lfs;" + "LfsElement effect(LfsElement, LfsContext)" or GLSL "#version"/"void main()")`
    );
  }

  return errors;
}

export function validateRml(content, label = "<rml>") {
  const errors = [];
  if (!content || !content.trim()) {
    return [`${label}: Empty RML document`];
  }

  // Verify comments are closed and strip them
  let src = content;
  while (src.includes("<!--")) {
    const start = src.indexOf("<!--");
    const end = src.indexOf("-->", start + 4);
    if (end === -1) {
      return [`${label}: Unclosed XML/RML comment <!--`];
    }
    src = src.slice(0, start) + src.slice(end + 3);
  }

  const stack = [];
  let elementCount = 0;
  let i = 0;
  const n = src.length;

  while (i < n) {
    const lt = src.indexOf("<", i);
    if (lt === -1) break;

    // Processing instruction <?...?> or DOCTYPE <!...>
    if (src[lt + 1] === "?" || src[lt + 1] === "!") {
      const endTag = src[lt + 1] === "?" ? src.indexOf("?>", lt + 2) : src.indexOf(">", lt + 2);
      if (endTag === -1) {
        errors.push(`${label}: Unclosed declaration/PI starting near offset ${lt}`);
        break;
      }
      i = endTag + (src[lt + 1] === "?" ? 2 : 1);
      continue;
    }

    // Closing tag </name>
    if (src[lt + 1] === "/") {
      const gt = src.indexOf(">", lt + 2);
      if (gt === -1) {
        errors.push(`${label}: Unclosed closing tag starting near offset ${lt}`);
        break;
      }
      const tagName = src.slice(lt + 2, gt).trim();
      if (!/^[A-Za-z_][\w:-]*$/.test(tagName)) {
        errors.push(`${label}: Malformed closing tag "</${tagName}>"`);
      } else if (stack.length === 0) {
        errors.push(`${label}: Unexpected closing tag "</${tagName}>" with no matching open tag`);
      } else {
        const expected = stack.pop();
        if (expected !== tagName) {
          errors.push(`${label}: Mismatched closing tag "</${tagName}>", expected "</${expected}>"`);
        }
      }
      i = gt + 1;
      continue;
    }

    // Opening or self-closing tag <name attr="val" ...>
    // Scan carefully past quoted attributes (which in RmlUI can contain `&&`, `<`, `>`)
    let j = lt + 1;
    while (j < n && /[A-Za-z0-9_:-]/.test(src[j])) j++;
    const tagName = src.slice(lt + 1, j);
    if (!tagName || !/^[A-Za-z_][\w:-]*$/.test(tagName)) {
      errors.push(`${label}: Malformed opening tag near "${src.slice(lt, lt + 20)}"`);
      break;
    }

    let inQuote = null;
    let closed = false;
    while (j < n) {
      const ch = src[j];
      if (inQuote) {
        if (ch === inQuote) inQuote = null;
      } else if (ch === '"' || ch === "'") {
        inQuote = ch;
      } else if (ch === ">") {
        closed = true;
        break;
      } else if (ch === "<") {
        errors.push(`${label}: Unexpected "<" inside opening tag <${tagName}>`);
        break;
      }
      j++;
    }

    if (inQuote) {
      errors.push(`${label}: Unclosed attribute quote in <${tagName}>`);
      break;
    }
    if (!closed) {
      errors.push(`${label}: Unclosed opening tag <${tagName}>`);
      break;
    }

    elementCount++;
    const selfClosing = src[j - 1] === "/";
    if (!selfClosing) {
      stack.push(tagName);
    }
    i = j + 1;
  }

  if (elementCount === 0 && errors.length === 0) {
    errors.push(`${label}: RML block contains no XML/RML elements`);
  }
  if (stack.length > 0 && errors.length === 0) {
    errors.push(`${label}: Unclosed RML tag(s): ${stack.map((t) => `<${t}>`).join(", ")}`);
  }
  return errors;
}

export function validateRcss(content, label = "<rcss>") {
  const errors = [];
  if (!content || !content.trim()) {
    return [`${label}: Empty RCSS stylesheet`];
  }
  errors.push(...checkBalancedDelimiters(content, label));
  if (errors.length > 0) return errors;

  // Strip /* ... */ comments
  const stripped = content.replace(/\/\*[\s\S]*?\*\//g, "");

  // Walk top-level rules and verify selectors + declaration blocks
  let ruleCount = 0;
  let i = 0;
  const n = stripped.length;

  const validateDeclarations = (blockBody, selector) => {
    const trimmed = blockBody.trim();
    if (!trimmed) return;
    // Nested blocks inside @keyframes / @media / @spritesheet
    if (trimmed.includes("{")) {
      return;
    }
    const decls = trimmed.split(";");
    for (const rawDecl of decls) {
      const decl = rawDecl.trim();
      if (!decl) continue;
      const colonIdx = decl.indexOf(":");
      if (colonIdx === -1) {
        errors.push(
          `${label}: Malformed RCSS declaration "${decl}" inside "${selector}" (missing ":")`
        );
        continue;
      }
      const prop = decl.slice(0, colonIdx).trim();
      const val = decl.slice(colonIdx + 1).trim();
      if (!/^(?:--)?[A-Za-z_][A-Za-z0-9_-]*$/.test(prop)) {
        errors.push(`${label}: Invalid RCSS property name "${prop}" inside "${selector}"`);
      }
      if (!val) {
        errors.push(`${label}: Missing value for RCSS property "${prop}" inside "${selector}"`);
      }
    }
  };

  while (i < n) {
    while (i < n && /\s/.test(stripped[i])) i++;
    if (i >= n) break;

    // At-rule terminated by ';' (e.g., @import "...";)
    if (stripped[i] === "@") {
      const nextBrace = stripped.indexOf("{", i);
      const nextSemi = stripped.indexOf(";", i);
      if (nextSemi !== -1 && (nextBrace === -1 || nextSemi < nextBrace)) {
        ruleCount++;
        i = nextSemi + 1;
        continue;
      }
    }

    const openBrace = stripped.indexOf("{", i);
    if (openBrace === -1) {
      const trailing = stripped.slice(i).trim();
      if (trailing) {
        errors.push(`${label}: Unexpected trailing RCSS outside a rule block: "${trailing.slice(0, 40)}"`);
      }
      break;
    }

    const selector = stripped.slice(i, openBrace).trim();
    if (!selector) {
      errors.push(`${label}: Empty RCSS selector before "{"`);
    }

    // Find matching closing brace
    let depth = 0;
    let j = openBrace;
    let inStr = null;
    while (j < n) {
      const ch = stripped[j];
      if (inStr) {
        if (ch === "\\" && j + 1 < n) j++;
        else if (ch === inStr) inStr = null;
      } else if (ch === '"' || ch === "'") {
        inStr = ch;
      } else if (ch === "{") {
        depth++;
      } else if (ch === "}") {
        depth--;
        if (depth === 0) break;
      }
      j++;
    }

    const body = stripped.slice(openBrace + 1, j);
    ruleCount++;
    validateDeclarations(body, selector || "<rule>");
    i = j + 1;
  }

  if (ruleCount === 0 && errors.length === 0) {
    errors.push(`${label}: RCSS block contains no style rules`);
  }
  return errors;
}

// =============================================================================
// 8. Heading Slugger (Exact github-slugger / Astro rehype-slug match) & Link Checker
// =============================================================================

// Matches github-slugger@2.0.0: strips Unicode punctuation/symbols except space, '-', '_'
const GITHUB_SLUG_STRIP_RE = /[^\p{L}\p{N}\p{M} _-]/gu;

export function slugifyHeading(rawText) {
  let text = rawText.trim();
  // Remove trailing optional closing ATX hashes (`## Title ##`)
  text = text.replace(/\s+#+\s*$/, "");
  // Strip inline markdown links [label](url) -> label
  text = text.replace(/!?\[([^\]]*)\]\([^)]*\)/g, "$1");
  // Strip inline code backticks
  text = text.replace(/`([^`]*)`/g, "$1");
  // Strip emphasis/bold/strikethrough markers
  text = text.replace(/(\*\*|__|~~)(.*?)\1/g, "$2");
  text = text.replace(/(\*|_)(.*?)\1/g, "$2");
  // Strip raw HTML tags
  text = text.replace(/<[^>]+>/g, "");
  return text.toLowerCase().replace(GITHUB_SLUG_STRIP_RE, "").replace(/ /g, "-");
}

export function extractHeadings(markdown) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const slugs = new Set();
  const occurrences = Object.create(null);
  let activeFence = null;

  for (const rawLine of lines) {
    const stripped = rawLine.replace(/^(?:[ \t]*>[ \t]?)+/, "");
    if (!activeFence) {
      const openM = stripped.match(/^[ \t]*(`{3,}|~{3,})/);
      if (openM) {
        activeFence = { char: openM[1][0], len: openM[1].length };
        continue;
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]*${activeFence.char}{${activeFence.len},}[ \\t]*$`);
      if (closeRe.test(stripped)) {
        activeFence = null;
      }
      continue;
    }

    const hMatch = rawLine.match(/^\s{0,3}(#{1,6})\s+(.+?)\s*$/);
    if (hMatch) {
      const base = slugifyHeading(hMatch[2]);
      let finalSlug = base;
      while (Object.prototype.hasOwnProperty.call(occurrences, finalSlug)) {
        occurrences[base] = (occurrences[base] || 0) + 1;
        finalSlug = `${base}-${occurrences[base]}`;
      }
      occurrences[finalSlug] = 0;
      slugs.add(finalSlug);
    }
  }
  return slugs;
}

export function docFileToRoute(relPath) {
  const normalized = relPath.split(path.sep).join("/").replace(/\.md$/i, "");
  if (normalized === "index") return "/docs/";
  if (normalized.endsWith("/index")) {
    return `/docs/${normalized.slice(0, -"/index".length)}/`;
  }
  return `/docs/${normalized}/`;
}

export function extractMarkdownLinks(markdown, lineOffset = 0) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const links = [];
  let activeFence = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const stripped = rawLine.replace(/^(?:[ \t]*>[ \t]?)+/, "");

    if (!activeFence) {
      const openM = stripped.match(/^[ \t]*(`{3,}|~{3,})/);
      if (openM) {
        activeFence = { char: openM[1][0], len: openM[1].length };
        continue;
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]*${activeFence.char}{${activeFence.len},}[ \\t]*$`);
      if (closeRe.test(stripped)) {
        activeFence = null;
      }
      continue;
    }

    // Remove inline code spans so `[a](b)` inside backticks isn't parsed as a link
    const withoutCode = rawLine.replace(/`+[^`]*`+/g, (m) => " ".repeat(m.length));

    // Markdown links: [text](href) — skip images ![alt](src)
    const mdRe = /(?<!!)\[[^\]]*\]\(\s*([^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;
    let m;
    while ((m = mdRe.exec(withoutCode)) !== null) {
      links.push({ href: m[1].replace(/^<|>$/g, ""), line: lineOffset + i + 1 });
    }

    // HTML anchor links: <a ... href="...">
    const htmlRe = /<a\b[^>]*\bhref\s*=\s*(?:"([^"]+)"|'([^']+)')/gi;
    while ((m = htmlRe.exec(withoutCode)) !== null) {
      links.push({ href: m[1] || m[2], line: lineOffset + i + 1 });
    }
  }
  return links;
}

export function validateLinksAndAnchors(pages) {
  // pages: [{ relPath, route, body, bodyStartLine, headings: Set<string> }]
  const errors = [];
  let linksChecked = 0;

  const routeMap = new Map();
  for (const p of pages) {
    const withSlash = p.route.endsWith("/") ? p.route : `${p.route}/`;
    const withoutSlash = withSlash.length > 1 ? withSlash.slice(0, -1) : "/";
    routeMap.set(withSlash, p);
    routeMap.set(withoutSlash, p);
  }

  for (const page of pages) {
    const links = extractMarkdownLinks(page.body, page.bodyStartLine - 1);
    for (const { href, line } of links) {
      if (
        !href ||
        href.startsWith("http://") ||
        href.startsWith("https://") ||
        href.startsWith("mailto:") ||
        href.startsWith("tel:") ||
        href.startsWith("data:") ||
        href.startsWith("javascript:")
      ) {
        continue;
      }

      const [rawTarget, rawAnchor] = href.split("#");
      const anchor = rawAnchor !== undefined ? decodeURIComponent(rawAnchor) : null;

      // Same-page anchor
      if (!rawTarget) {
        linksChecked++;
        if (anchor && !page.headings.has(anchor)) {
          errors.push(
            `${page.relPath}:${line}: Broken same-page anchor "#${anchor}" (no matching heading)`
          );
        }
        continue;
      }

      // Root-relative links
      if (rawTarget.startsWith("/")) {
        if (rawTarget === "/docs" || rawTarget === "/docs/") {
          linksChecked++;
          continue;
        }
        if (rawTarget.startsWith("/docs/")) {
          linksChecked++;
          const targetPage = routeMap.get(rawTarget);
          if (!targetPage) {
            errors.push(`${page.relPath}:${line}: Broken internal docs link "${href}"`);
            continue;
          }
          if (anchor && !targetPage.headings.has(anchor)) {
            errors.push(
              `${page.relPath}:${line}: Broken anchor "#${anchor}" in target "${rawTarget}" (${targetPage.relPath})`
            );
          }
          continue;
        }
        // Known non-docs site routes or static asset paths
        if (KNOWN_SITE_ROUTES.has(rawTarget) || rawTarget.startsWith("/blog/") || rawTarget.startsWith("/images/") || rawTarget.startsWith("/bounty/")) {
          linksChecked++;
          continue;
        }
        continue;
      }

      // Relative links (e.g., `./projects-and-formats`, `../reference/cli#convert`, `guide.md`)
      linksChecked++;
      const currentDir = page.relPath.includes("/")
        ? path.posix.dirname(page.relPath)
        : ".";
      let resolvedRel = path.posix.normalize(path.posix.join(currentDir, rawTarget));
      if (resolvedRel.startsWith("..")) {
        errors.push(`${page.relPath}:${line}: Relative link escapes docs root: "${href}"`);
        continue;
      }
      resolvedRel = resolvedRel.replace(/\/$/, "");
      const candidateRoute =
        resolvedRel === "" || resolvedRel === "." || resolvedRel === "index" || resolvedRel === "index.md"
          ? "/docs/"
          : docFileToRoute(resolvedRel);

      if (candidateRoute === "/docs/") {
        continue;
      }
      const targetPage = routeMap.get(candidateRoute);
      if (!targetPage) {
        errors.push(
          `${page.relPath}:${line}: Broken relative docs link "${href}" (resolved to "${candidateRoute}")`
        );
        continue;
      }
      if (anchor && !targetPage.headings.has(anchor)) {
        errors.push(
          `${page.relPath}:${line}: Broken anchor "#${anchor}" in target "${href}" (${targetPage.relPath})`
        );
      }
    }
  }

  return { errors, linksChecked };
}

export function extractMarkdownImages(markdown, lineOffset = 0) {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const images = [];
  let activeFence = null;

  for (let i = 0; i < lines.length; i++) {
    const rawLine = lines[i];
    const stripped = rawLine.replace(/^(?:[ \t]*>[ \t]?)+/, "");

    if (!activeFence) {
      const openM = stripped.match(/^[ \t]*(`{3,}|~{3,})/);
      if (openM) {
        activeFence = { char: openM[1][0], len: openM[1].length };
        continue;
      }
    } else {
      const closeRe = new RegExp(`^[ \\t]*${activeFence.char}{${activeFence.len},}[ \\t]*$`);
      if (closeRe.test(stripped)) {
        activeFence = null;
      }
      continue;
    }

    const withoutCode = rawLine.replace(/`+[^`]*`+/g, (m) => " ".repeat(m.length));
    const imgRe = /!\[((?:\\.|[^\]])*)\]\(\s*([^)\s]+)(?:\s+["'][^"']*["'])?\s*\)/g;
    let m;
    while ((m = imgRe.exec(withoutCode)) !== null) {
      images.push({
        alt: m[1].replace(/\\([\[\]\\])/g, "$1"),
        href: m[2].replace(/^<|>$/g, ""),
        line: lineOffset + i + 1,
      });
    }
  }
  return images;
}

export function validateImages(pages, assetsDir, options = {}) {
  const maxBytes = options.maxBytes ?? MAX_IMAGE_BYTES;
  const errors = [];
  const warnings = [];
  const referencedAssets = new Set();
  let imagesChecked = 0;

  for (const page of pages) {
    const images = extractMarkdownImages(page.body, page.bodyStartLine - 1);
    const currentDir = page.relPath.includes("/") ? path.posix.dirname(page.relPath) : ".";

    for (const { alt, href, line } of images) {
      imagesChecked++;
      const loc = `${page.relPath}:${line}`;

      if (!alt || !alt.trim()) {
        errors.push(`${loc}: Markdown image "${href}" must have non-empty descriptive alt text`);
      }

      if (
        href.startsWith("http://") ||
        href.startsWith("https://") ||
        href.startsWith("data:")
      ) {
        continue;
      }

      const cleanHref = href.split(/[?#]/)[0];
      let assetRel = null;

      if (cleanHref.startsWith("/static/docs/")) {
        assetRel = cleanHref.slice("/static/docs/".length);
      } else {
        const normalized = path.posix.normalize(path.posix.join(currentDir, cleanHref));
        if (normalized.startsWith("assets/")) {
          assetRel = normalized.slice("assets/".length);
        } else if (/^(?:\.\.?\/)+assets\//.test(cleanHref)) {
          errors.push(
            `${loc}: Image "${href}" has wrong relative depth for "${page.relPath}" (resolved to "${normalized}"; expected "assets/<file>")`
          );
          continue;
        } else {
          errors.push(
            `${loc}: Local docs image "${href}" must reference ./assets/<file> or ../assets/<file>`
          );
          continue;
        }
      }

      if (!assetRel || assetRel.startsWith("/") || assetRel.includes("..")) {
        errors.push(`${loc}: Invalid image asset path "${href}"`);
        continue;
      }

      const ext = path.extname(assetRel).toLowerCase();
      if (!ALLOWED_IMAGE_EXTENSIONS.has(ext)) {
        errors.push(
          `${loc}: Disallowed image extension "${ext || "<none>"}" for "${href}" (allowed: ${[...ALLOWED_IMAGE_EXTENSIONS].join(", ")})`
        );
        continue;
      }

      const assetAbs = path.join(assetsDir, assetRel);
      if (!fs.existsSync(assetAbs) || !fs.statSync(assetAbs).isFile()) {
        errors.push(`${loc}: Missing image asset "${href}" (expected at ${assetAbs})`);
        continue;
      }

      const stat = fs.statSync(assetAbs);
      if (stat.size === 0) {
        errors.push(`${loc}: Image asset "${href}" is empty (0 bytes)`);
        continue;
      }
      if (stat.size > maxBytes) {
        const kb = (stat.size / 1024).toFixed(1);
        const maxKb = (maxBytes / 1024).toFixed(0);
        errors.push(
          `${loc}: Image asset "${href}" exceeds size budget (${kb} KiB > ${maxKb} KiB)`
        );
      }

      referencedAssets.add(assetRel);
    }
  }

  const orphanedAssets = [];
  if (assetsDir && fs.existsSync(assetsDir)) {
    for (const rel of walkFiles(assetsDir)) {
      if (!referencedAssets.has(rel)) {
        orphanedAssets.push(rel);
        warnings.push(`Orphaned docs asset not referenced by any doc: ${rel}`);
      }
    }
  }

  return { errors, warnings, imagesChecked, orphanedAssets };
}

// =============================================================================
// 9. Python AST + Batch Pyright Verifiers
// =============================================================================

export function checkPythonAstBatch(items) {
  // items: [{ id, source }]
  if (items.length === 0) return [];
  const pyScript = `
import ast, json, sys
items = json.load(sys.stdin)
errors = []
for item in items:
    try:
        ast.parse(item["source"], filename=item["id"])
    except SyntaxError as exc:
        errors.append({
            "id": item["id"],
            "line": exc.lineno or 1,
            "message": exc.msg or str(exc),
        })
json.dump(errors, sys.stdout)
`;
  const proc = spawnSync("python3", ["-c", pyScript], {
    input: JSON.stringify(items),
    encoding: "utf8",
    maxBuffer: 20 * 1024 * 1024,
  });
  if (proc.error) {
    return [`Python AST check failed to spawn python3: ${proc.error.message}`];
  }
  if (proc.status !== 0) {
    return [`Python AST check failed: ${(proc.stderr || proc.stdout).trim()}`];
  }
  const parsed = JSON.parse(proc.stdout || "[]");
  return parsed.map((e) => `${e.id}:${e.line}: Python syntax error: ${e.message}`);
}

function findPyrightBin(repoRoot) {
  const localBin = path.join(repoRoot, "node_modules/.bin/pyright");
  if (fs.existsSync(localBin)) return localBin;
  return "pyright";
}

export function runPyrightBatch({
  backedFiles,
  inlineBlocks,
  manifestsDir,
  pyrightConfigPath,
  repoRoot = DEFAULT_REPO_ROOT,
}) {
  // backedFiles: [{ absPath, label }]
  // inlineBlocks: [{ source, label, lineOffset }]
  if (backedFiles.length === 0 && inlineBlocks.length === 0) {
    return { errors: [], filesAnalyzed: 0 };
  }

  const stubsDir = path.resolve(manifestsDir, "stubs");
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-docs-pyright-"));

  try {
    let baseCfg = {
      pythonVersion: "3.12",
      pythonPlatform: "Linux",
      typeCheckingMode: "basic",
      reportMissingImports: "error",
      reportMissingTypeStubs: "none",
      reportMissingModuleSource: "none",
    };
    if (pyrightConfigPath && fs.existsSync(pyrightConfigPath)) {
      try {
        baseCfg = { ...baseCfg, ...JSON.parse(fs.readFileSync(pyrightConfigPath, "utf8")) };
      } catch {
        // Use defaults
      }
    }

    const runtimeCfg = {
      ...baseCfg,
      stubPath: stubsDir,
      extraPaths: [stubsDir],
    };
    const tmpCfgPath = path.join(tmpDir, "pyrightconfig.json");
    fs.writeFileSync(tmpCfgPath, JSON.stringify(runtimeCfg, null, 2), "utf8");

    const fileMap = new Map(); // absPath -> { label, lineOffset }
    const targetPaths = [];

    for (const bf of backedFiles) {
      const abs = path.resolve(bf.absPath);
      if (!fileMap.has(abs)) {
        fileMap.set(abs, { label: bf.label, lineOffset: 0 });
        targetPaths.push(abs);
      }
    }

    inlineBlocks.forEach((blk, idx) => {
      const tmpFile = path.join(tmpDir, `inline_${String(idx).padStart(4, "0")}.py`);
      fs.writeFileSync(tmpFile, blk.source, "utf8");
      fileMap.set(path.resolve(tmpFile), { label: blk.label, lineOffset: blk.lineOffset || 0 });
      targetPaths.push(path.resolve(tmpFile));
    });

    const pyrightBin = findPyrightBin(repoRoot);
    const proc = spawnSync(
      pyrightBin,
      ["--project", tmpCfgPath, "--outputjson", ...targetPaths],
      {
        encoding: "utf8",
        maxBuffer: 50 * 1024 * 1024,
      }
    );

    if (proc.error) {
      return {
        errors: [`Pyright failed to execute (${pyrightBin}): ${proc.error.message}`],
        filesAnalyzed: 0,
      };
    }

    let report;
    try {
      report = JSON.parse(proc.stdout || "{}");
    } catch {
      return {
        errors: [`Pyright produced non-JSON output: ${(proc.stderr || proc.stdout).trim()}`],
        filesAnalyzed: 0,
      };
    }

    const errors = [];
    for (const diag of report.generalDiagnostics || []) {
      if (diag.severity !== "error") continue;
      const abs = path.resolve(diag.file || "");
      const meta = fileMap.get(abs);
      const lineNum = (diag.range?.start?.line ?? 0) + 1 + (meta?.lineOffset || 0);
      const loc = meta ? `${meta.label}:${lineNum}` : `${diag.file}:${lineNum}`;
      const rule = diag.rule ? ` [${diag.rule}]` : "";
      errors.push(`${loc}: Pyright error${rule}: ${diag.message}`);
    }

    return {
      errors,
      filesAnalyzed: report.summary?.filesAnalyzed ?? targetPaths.length,
    };
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

// =============================================================================
// 10. Full Tier 1 Verification Orchestrator
// =============================================================================

export function verifyDocs(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const docsDir = path.resolve(options.docsDir || path.join(repoRoot, "src/content/docs"));
  const snippetsDir = path.resolve(options.snippetsDir || path.join(repoRoot, "docs-snippets"));
  const manifestsDir = path.resolve(
    options.manifestsDir || path.join(repoRoot, "docs-harness/v0.5.5")
  );
  const assetsDir = options.assetsDir
    ? path.resolve(options.assetsDir)
    : fs.existsSync(path.join(docsDir, "assets"))
      ? path.join(docsDir, "assets")
      : path.resolve(docsDir) === path.resolve(repoRoot, "src/content/docs")
        ? path.join(repoRoot, "public/static/docs")
        : path.join(docsDir, "assets");
  const pyrightConfigPath = path.resolve(
    options.pyrightConfigPath || path.join(repoRoot, "docs-harness/pyrightconfig.json")
  );

  const manifestMeta = JSON.parse(
    fs.readFileSync(path.join(manifestsDir, "manifest-meta.json"), "utf8")
  );
  const cliManifest = JSON.parse(
    fs.readFileSync(path.join(manifestsDir, "cli-manifest.json"), "utf8")
  );
  const mcpManifest = JSON.parse(
    fs.readFileSync(path.join(manifestsDir, "mcp-manifest.json"), "utf8")
  );
  const configSchemas = JSON.parse(
    fs.readFileSync(path.join(manifestsDir, "config-schemas.json"), "utf8")
  );

  const errors = [];
  const warnings = [];
  const expectedVersion = manifestMeta.version || "0.5.5";

  const mdFiles = walkFiles(docsDir).filter((f) => f.endsWith(".md"));
  if (mdFiles.length === 0) {
    errors.push(`No Markdown files found under ${docsDir}`);
  }

  let backedSnippets = 0;
  let inlineValidated = 0;
  let nonRunnable = 0;

  const referencedSnippets = new Set();
  const referencedPlugins = new Set();
  const pages = [];

  const pythonAstItems = [];
  const pyrightBackedFiles = [];
  const pyrightInlineBlocks = [];
  const checkedBackedFiles = new Set();

  for (const relPath of mdFiles) {
    const absPath = path.join(docsDir, relPath);
    const raw = fs.readFileSync(absPath, "utf8");

    // (d) Strict v0.5.5 purity across entire doc file
    errors.push(...checkV055Purity(raw, manifestMeta, relPath));

    // (a) Frontmatter validation
    const fm = validateFrontmatter(raw, expectedVersion);
    for (const err of fm.errors) {
      errors.push(`${relPath}: ${err}`);
    }

    // Collect page info for link/anchor validation
    pages.push({
      relPath,
      route: docFileToRoute(relPath),
      body: fm.body,
      bodyStartLine: fm.bodyStartLine,
      headings: extractHeadings(fm.body),
    });

    // (b) Code fence extraction & validation
    const fences = extractFences(fm.body, fm.bodyStartLine - 1);
    for (const fence of fences) {
      const loc = `${relPath}:${fence.startLine}`;
      const { snippet, region, exec: execMode, check: checkMode, reason } = fence.attrs;
      const isExecLang = EXECUTABLE_LANGS.has(fence.lang);

      // Zero unlabeled executable fences
      if (isExecLang && !snippet && !checkMode) {
        errors.push(
          `${loc}: Unlabeled "${fence.lang}" code fence — MUST specify snippet="..." or check="..."`
        );
        continue;
      }

      // Implicitly non-runnable (text/plaintext/mermaid/etc.) with no snippet/check
      if (!snippet && !checkMode) {
        nonRunnable++;
        continue;
      }

      if (execMode && !VALID_EXEC_MODES.has(execMode)) {
        errors.push(
          `${loc}: Invalid exec="${execMode}" (valid: ${[...VALID_EXEC_MODES].join(", ")})`
        );
        continue;
      }
      if (checkMode && !VALID_CHECK_MODES.has(checkMode)) {
        errors.push(
          `${loc}: Invalid check="${checkMode}" (valid: ${[...VALID_CHECK_MODES].join(", ")})`
        );
        continue;
      }

      // Case A: Backed executable snippet
      if (snippet) {
        backedSnippets++;
        if (typeof snippet !== "string" || !snippet.trim()) {
          errors.push(`${loc}: snippet attribute must be a non-empty relative path`);
          continue;
        }
        if (
          snippet.startsWith("/") ||
          snippet.startsWith("docs-snippets/") ||
          snippet.startsWith("docs/snippets/") ||
          snippet.includes("..")
        ) {
          errors.push(
            `${loc}: snippet="${snippet}" must be relative to snippets root without leading slash, "..", or "docs-snippets/" prefix`
          );
          continue;
        }

        const snippetAbs = path.join(snippetsDir, snippet);
        if (!fs.existsSync(snippetAbs) || !fs.statSync(snippetAbs).isFile()) {
          errors.push(`${loc}: Backed snippet file not found: ${snippet} (${snippetAbs})`);
          continue;
        }

        const snippetContent = fs.readFileSync(snippetAbs, "utf8");
        if (!snippetContent.trim()) {
          errors.push(`${loc}: Backed snippet file is empty: ${snippet}`);
          continue;
        }

        referencedSnippets.add(snippet);
        if (snippet.startsWith("plugins/")) {
          const parts = snippet.split("/");
          if (parts.length >= 2) referencedPlugins.add(parts[1]);
        }

        if (region) {
          const reg = extractSnippetRegion(snippetContent, String(region));
          if (reg.error) {
            errors.push(`${loc}: snippet="${snippet}" region="${region}": ${reg.error}`);
          }
        }

        const effectiveMode = execMode || checkMode;
        if (!effectiveMode && isExecLang) {
          errors.push(`${loc}: Backed snippet "${snippet}" must declare exec="..." (or check="...")`);
          continue;
        }

        // Validate each backed snippet file once per mode
        const dedupKey = `${snippet}::${effectiveMode}`;
        if (checkedBackedFiles.has(dedupKey)) {
          continue;
        }
        checkedBackedFiles.add(dedupKey);

        const snippetLabel = `docs-snippets/${snippet}`;

        if (effectiveMode === "cli" || effectiveMode === "cli-smoke-gpu") {
          const cliRes = validateCliBlock(snippetContent, cliManifest, manifestMeta, snippetLabel);
          errors.push(...cliRes.errors);
          // Also check bash syntax on backed .sh files
          if (snippet.endsWith(".sh")) {
            const bashCheck = spawnSync("bash", ["-n", snippetAbs], { encoding: "utf8" });
            if (bashCheck.status !== 0) {
              errors.push(
                `${snippetLabel}: bash -n syntax error: ${(bashCheck.stderr || bashCheck.stdout).trim()}`
              );
            }
          }
        } else if (effectiveMode === "python" || effectiveMode === "headless-python") {
          pythonAstItems.push({ id: snippetLabel, source: snippetContent });
          pyrightBackedFiles.push({ absPath: snippetAbs, label: snippetLabel });
        } else if (effectiveMode === "plugin") {
          if (snippet.endsWith(".toml") || fence.lang === "toml") {
            errors.push(...validatePluginToml(snippetContent, configSchemas, snippetLabel));
          } else if (snippet.endsWith(".py") || fence.lang === "python" || fence.lang === "py") {
            pythonAstItems.push({ id: snippetLabel, source: snippetContent });
            pyrightBackedFiles.push({ absPath: snippetAbs, label: snippetLabel });
            if (path.basename(snippet) === "__init__.py") {
              if (!/\bdef\s+on_load\s*\(/.test(snippetContent)) {
                errors.push(`${snippetLabel}: Plugin __init__.py missing required on_load() hook`);
              }
              if (!/\bdef\s+on_unload\s*\(/.test(snippetContent)) {
                errors.push(`${snippetLabel}: Plugin __init__.py missing required on_unload() hook`);
              }
            }
          } else if (snippet.endsWith(".rml") || fence.lang === "rml" || fence.lang === "xml") {
            errors.push(...validateRml(snippetContent, snippetLabel));
          } else if (snippet.endsWith(".rcss") || fence.lang === "rcss" || fence.lang === "css") {
            errors.push(...validateRcss(snippetContent, snippetLabel));
          }
        } else if (
          effectiveMode === "plugin-toml" ||
          effectiveMode === "toml" ||
          effectiveMode === "config-opt" ||
          effectiveMode === "config-batch" ||
          effectiveMode === "config-temporal" ||
          effectiveMode === "config-slam" ||
          effectiveMode === "config-theme" ||
          effectiveMode === "config-json" ||
          effectiveMode === "json"
        ) {
          errors.push(
            ...validateConfigBlock(
              effectiveMode,
              snippetContent,
              configSchemas,
              cliManifest,
              manifestMeta,
              snippetLabel,
              { requireAllRequiredKeys: effectiveMode === "config-opt" }
            )
          );
        } else if (effectiveMode === "mcp") {
          errors.push(
            ...validateMcpBlock(snippetContent, mcpManifest, cliManifest, manifestMeta, snippetLabel)
          );
        } else if (effectiveMode === "shader") {
          errors.push(...validateShader(snippetContent, snippetLabel));
        } else if (effectiveMode === "rml") {
          errors.push(...validateRml(snippetContent, snippetLabel));
        } else if (effectiveMode === "rcss") {
          errors.push(...validateRcss(snippetContent, snippetLabel));
        }
        continue;
      }

      // Case B: Inline checked fence
      if (checkMode === "none") {
        nonRunnable++;
        if (typeof reason !== "string" || !reason.trim()) {
          errors.push(`${loc}: check="none" requires a non-empty reason="..." attribute`);
        }
        continue;
      }

      inlineValidated++;
      const inlineContent = fence.content;

      if (checkMode === "cli") {
        const cliRes = validateCliBlock(inlineContent, cliManifest, manifestMeta, loc);
        errors.push(...cliRes.errors);
      } else if (checkMode === "typecheck") {
        pythonAstItems.push({ id: loc, source: inlineContent });
        pyrightInlineBlocks.push({
          source: inlineContent,
          label: loc,
          lineOffset: fence.startLine,
        });
      } else if (checkMode === "syntax") {
        pythonAstItems.push({ id: loc, source: inlineContent });
      } else if (checkMode === "mcp") {
        errors.push(...validateMcpBlock(inlineContent, mcpManifest, cliManifest, manifestMeta, loc));
      } else if (
        checkMode === "config-opt" ||
        checkMode === "config-batch" ||
        checkMode === "config-temporal" ||
        checkMode === "config-slam" ||
        checkMode === "config-theme" ||
        checkMode === "config-json" ||
        checkMode === "json" ||
        checkMode === "plugin-toml" ||
        checkMode === "toml"
      ) {
        errors.push(
          ...validateConfigBlock(
            checkMode,
            inlineContent,
            configSchemas,
            cliManifest,
            manifestMeta,
            loc,
            { requireAllRequiredKeys: false }
          )
        );
      } else if (checkMode === "shader") {
        errors.push(...validateShader(inlineContent, loc));
      } else if (checkMode === "rml") {
        errors.push(...validateRml(inlineContent, loc));
      } else if (checkMode === "rcss") {
        errors.push(...validateRcss(inlineContent, loc));
      }
    }
  }

  // Scan ALL snippet files under snippetsDir (outside fixtures/) for purity, plugin helper pyright, and orphans
  const allSnippetFiles = walkFiles(snippetsDir).filter(
    (f) => !f.startsWith("fixtures/") && f !== "fixtures"
  );
  const orphanedSnippets = [];

  for (const rel of allSnippetFiles) {
    const abs = path.join(snippetsDir, rel);
    const label = `docs-snippets/${rel}`;

    // Purity check on all text snippets
    const raw = fs.readFileSync(abs, "utf8");
    errors.push(...checkV055Purity(raw, manifestMeta, label));

    // Also AST + Pyright check any helper `.py` files inside referenced plugin directories
    if (rel.startsWith("plugins/") && rel.endsWith(".py")) {
      const pluginName = rel.split("/")[1];
      if (referencedPlugins.has(pluginName)) {
        if (!checkedBackedFiles.has(`${rel}::plugin`)) {
          pythonAstItems.push({ id: label, source: raw });
          pyrightBackedFiles.push({ absPath: abs, label });
        }
      }
    }

    // Check orphan status (outside fixtures/ and helper files inside referenced plugins)
    if (!referencedSnippets.has(rel)) {
      if (rel.startsWith("plugins/")) {
        const pluginName = rel.split("/")[1];
        if (!referencedPlugins.has(pluginName)) {
          orphanedSnippets.push(rel);
          warnings.push(`Orphaned plugin file not referenced by any doc: ${rel}`);
        }
      } else {
        orphanedSnippets.push(rel);
        warnings.push(`Orphaned snippet file not referenced by any doc: ${rel}`);
      }
    }
  }

  // (f) Run batch Python AST check & batch Pyright typecheck
  errors.push(...checkPythonAstBatch(pythonAstItems));

  const pyrightResult = runPyrightBatch({
    backedFiles: pyrightBackedFiles,
    inlineBlocks: pyrightInlineBlocks,
    manifestsDir,
    pyrightConfigPath,
    repoRoot,
  });
  errors.push(...pyrightResult.errors);

  // (j) Internal links & heading anchors
  const linkResult = validateLinksAndAnchors(pages);
  errors.push(...linkResult.errors);

  // (k) Markdown images & visual assets
  const imageResult = validateImages(pages, assetsDir);
  errors.push(...imageResult.errors);
  warnings.push(...imageResult.warnings);

  const checkedAt = new Date().toISOString();
  const report = {
    version: expectedVersion,
    status: errors.length === 0 ? "pass" : "fail",
    checkedAt,
    docsDir,
    snippetsDir,
    manifestsDir,
    assetsDir,
    summary: {
      pages: mdFiles.length,
      backedSnippets,
      inlineValidated,
      nonRunnable,
      linksChecked: linkResult.linksChecked,
      imagesChecked: imageResult.imagesChecked,
      pythonFilesTypechecked: pyrightResult.filesAnalyzed,
      orphanedSnippets: orphanedSnippets.length,
      orphanedAssets: imageResult.orphanedAssets.length,
      warnings: warnings.length,
      errors: errors.length,
    },
    orphanedSnippets,
    orphanedAssets: imageResult.orphanedAssets,
    warnings,
    errors,
  };

  if (options.reportPath) {
    fs.mkdirSync(path.dirname(options.reportPath), { recursive: true });
    fs.writeFileSync(options.reportPath, `${JSON.stringify(report, null, 2)}\n`, "utf8");
  }

  if (options.writeStatusPath) {
    let existing = {};
    if (fs.existsSync(options.writeStatusPath)) {
      try {
        existing = JSON.parse(fs.readFileSync(options.writeStatusPath, "utf8"));
      } catch {
        existing = {};
      }
    }
    const updated = {
      version: expectedVersion,
      tier1: {
        status: errors.length === 0 ? "pass" : "fail",
        checkedAt,
        pages: mdFiles.length,
        backedSnippets,
        inlineValidated,
        nonRunnable,
        linksChecked: linkResult.linksChecked,
        errors: errors.length,
      },
      tier2: existing.tier2 || {
        status: "pending",
        checkedAt: null,
        runtime: "not-run",
        gpu: "unknown",
        passed: 0,
        failed: 0,
        skipped: 0,
        durationMs: 0,
      },
    };
    fs.mkdirSync(path.dirname(options.writeStatusPath), { recursive: true });
    fs.writeFileSync(options.writeStatusPath, `${JSON.stringify(updated, null, 2)}\n`, "utf8");
  }

  return report;
}

// =============================================================================
// CLI Entrypoint
// =============================================================================

function parseCliArgs(argv) {
  const opts = {
    repoRoot: DEFAULT_REPO_ROOT,
    docsDir: null,
    snippetsDir: null,
    manifestsDir: null,
    assetsDir: null,
    pyrightConfigPath: null,
    reportPath: path.join(DEFAULT_REPO_ROOT, "docs-harness/reports/tier1-report.json"),
    writeStatusPath: null,
    failOnOrphans: false,
    help: false,
  };

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--docs-dir" && argv[i + 1]) opts.docsDir = argv[++i];
    else if (arg.startsWith("--docs-dir=")) opts.docsDir = arg.slice("--docs-dir=".length);
    else if (arg === "--snippets-dir" && argv[i + 1]) opts.snippetsDir = argv[++i];
    else if (arg.startsWith("--snippets-dir=")) opts.snippetsDir = arg.slice("--snippets-dir=".length);
    else if (arg === "--manifests-dir" && argv[i + 1]) opts.manifestsDir = argv[++i];
    else if (arg.startsWith("--manifests-dir=")) opts.manifestsDir = arg.slice("--manifests-dir=".length);
    else if (arg === "--assets-dir" && argv[i + 1]) opts.assetsDir = argv[++i];
    else if (arg.startsWith("--assets-dir=")) opts.assetsDir = arg.slice("--assets-dir=".length);
    else if (arg === "--pyright-config" && argv[i + 1]) opts.pyrightConfigPath = argv[++i];
    else if (arg.startsWith("--pyright-config=")) opts.pyrightConfigPath = arg.slice("--pyright-config=".length);
    else if (arg === "--report" && argv[i + 1]) opts.reportPath = argv[++i];
    else if (arg.startsWith("--report=")) opts.reportPath = arg.slice("--report=".length);
    else if (arg === "--no-report") opts.reportPath = null;
    else if (arg === "--write-status") {
      if (argv[i + 1] && !argv[i + 1].startsWith("-")) {
        opts.writeStatusPath = path.resolve(argv[++i]);
      } else {
        opts.writeStatusPath = path.join(DEFAULT_REPO_ROOT, "src/data/docs-verification.json");
      }
    } else if (arg.startsWith("--write-status=")) {
      opts.writeStatusPath = path.resolve(arg.slice("--write-status=".length));
    } else if (arg === "--fail-on-orphans") {
      opts.failOnOrphans = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node docs-harness/scripts/verify-docs.mjs [options]",
        "",
        "Options:",
        "  --docs-dir <path>         Directory containing Markdown docs (default: src/content/docs)",
        "  --snippets-dir <path>     Directory containing backed snippets (default: docs-snippets)",
        "  --manifests-dir <path>    Directory containing v0.5.5 manifests & stubs",
        "  --assets-dir <path>       Directory containing synced/canonical docs visual assets",
        "  --pyright-config <path>   Path to pyrightconfig.json",
        "  --report <path>           Output JSON report path (default: docs-harness/reports/tier1-report.json)",
        "  --no-report               Do not write tier1-report.json",
        "  --write-status [path]     Update tier1 block in src/data/docs-verification.json",
        "  --fail-on-orphans         Exit non-zero if orphaned snippets are found",
        "  -h, --help                Show help",
      ].join("\n")
    );
    return;
  }

  const report = verifyDocs(opts);
  const s = report.summary;

  console.log(
    `[docs:verify] pages=${s.pages} backed=${s.backedSnippets} inline=${s.inlineValidated} ` +
      `nonRunnable=${s.nonRunnable} links=${s.linksChecked} images=${s.imagesChecked} ` +
      `pyrightFiles=${s.pythonFilesTypechecked} warnings=${s.warnings} errors=${s.errors}`
  );

  if (report.warnings.length > 0) {
    console.warn(`[docs:verify] Warnings (${report.warnings.length}):`);
    for (const w of report.warnings) {
      console.warn(`  WARN: ${w}`);
    }
  }

  if (report.errors.length > 0) {
    console.error(`[docs:verify] FAILED with ${report.errors.length} error(s):`);
    for (const err of report.errors) {
      console.error(`  ERROR: ${err}`);
    }
    process.exitCode = 1;
    return;
  }

  if (opts.failOnOrphans && (report.orphanedSnippets.length > 0 || report.orphanedAssets.length > 0)) {
    console.error(
      `[docs:verify] FAILED due to ${report.orphanedSnippets.length} orphaned snippet(s) and ${report.orphanedAssets.length} orphaned asset(s).`
    );
    process.exitCode = 1;
    return;
  }

  console.log(`[docs:verify] PASS (v${report.version}).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  try {
    main();
  } catch (err) {
    console.error(`[docs:verify] FATAL: ${err.message}`);
    process.exit(1);
  }
}

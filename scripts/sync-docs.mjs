#!/usr/bin/env node
/**
 * Pattern A Canonical Docs Sync (`pnpm docs:sync` / `pnpm docs:sync:check`).
 *
 * Syncs canonical LichtFeld Studio documentation, runnable snippets, pinned
 * v0.5.5 verification manifests/stubs, and the Tier 2 runner from either:
 *   - `--source <local-path>` (e.g. a local LichtFeld-Studio git worktree), OR
 *   - `--ref <git-ref>` (fetches the GitHub tarball of MrNeRF/LichtFeld-Studio).
 *
 * Writes `src/data/docs-sync-meta.json` with real sourceCommit, pageCount, and
 * snippetCount. With `--check`, exits non-zero if any synced file differs from
 * the canonical source or if stale files exist in the target tree.
 */

import { execFileSync } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const DEFAULT_REPO_ROOT = path.resolve(__dirname, "..");

const IGNORED_NAMES = new Set([
  ".git",
  ".DS_Store",
  "__pycache__",
  ".venv",
  "node_modules",
  ".pytest_cache",
  ".mypy_cache",
]);

function shouldIgnoreEntry(name) {
  return IGNORED_NAMES.has(name) || name.endsWith(".pyc") || name.endsWith(".pyo");
}

export function listFilesRecursive(rootDir, baseDir = rootDir, exclude = []) {
  if (!fs.existsSync(rootDir)) {
    return [];
  }
  const normalizedExcludes = (exclude || []).map((e) =>
    String(e).replace(/^\/+|\/+$/g, "")
  );
  const isExcluded = (relPath) =>
    normalizedExcludes.some((ex) => relPath === ex || relPath.startsWith(`${ex}/`));

  const results = [];
  const entries = fs.readdirSync(rootDir, { withFileTypes: true });
  entries.sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of entries) {
    if (shouldIgnoreEntry(entry.name)) {
      continue;
    }
    const full = path.join(rootDir, entry.name);
    const rel = path.relative(baseDir, full).split(path.sep).join("/");
    if (isExcluded(rel)) {
      continue;
    }
    if (entry.isDirectory()) {
      results.push(...listFilesRecursive(full, baseDir, exclude));
    } else if (entry.isFile()) {
      results.push(rel);
    }
  }
  return results;
}

function sha256File(filePath) {
  return crypto.createHash("sha256").update(fs.readFileSync(filePath)).digest("hex");
}

function removeEmptyDirs(dirPath, stopAt) {
  if (!fs.existsSync(dirPath)) return;
  const entries = fs.readdirSync(dirPath);
  for (const entry of entries) {
    const full = path.join(dirPath, entry);
    if (fs.statSync(full).isDirectory()) {
      removeEmptyDirs(full, stopAt);
    }
  }
  if (path.resolve(dirPath) !== path.resolve(stopAt)) {
    if (fs.readdirSync(dirPath).length === 0) {
      fs.rmdirSync(dirPath);
    }
  }
}

export function countDocsAndSnippets(repoRoot) {
  const docsFiles = listFilesRecursive(path.join(repoRoot, "src/content/docs")).filter((f) =>
    f.endsWith(".md")
  );
  const snippetFiles = listFilesRecursive(path.join(repoRoot, "docs-snippets")).filter(
    (f) => !f.startsWith("fixtures/") && f !== "fixtures"
  );
  const assetFiles = listFilesRecursive(path.join(repoRoot, "public/static/docs"));
  return {
    pageCount: docsFiles.length,
    snippetCount: snippetFiles.length,
    assetCount: assetFiles.length,
  };
}

export function countSourceDocsAndSnippets(sourceRoot, mappings) {
  const docsMapping = mappings.find((m) => m.to === "src/content/docs");
  const snippetsMapping = mappings.find((m) => m.to === "docs-snippets");
  const assetsMapping = mappings.find((m) => m.to === "public/static/docs");
  const docsFiles = docsMapping
    ? listFilesRecursive(
        path.join(sourceRoot, docsMapping.from),
        path.join(sourceRoot, docsMapping.from),
        docsMapping.exclude || []
      ).filter((f) => f.endsWith(".md"))
    : [];
  const snippetFiles = snippetsMapping
    ? listFilesRecursive(
        path.join(sourceRoot, snippetsMapping.from),
        path.join(sourceRoot, snippetsMapping.from),
        snippetsMapping.exclude || []
      ).filter((f) => !f.startsWith("fixtures/") && f !== "fixtures")
    : [];
  const assetFiles = assetsMapping
    ? listFilesRecursive(
        path.join(sourceRoot, assetsMapping.from),
        path.join(sourceRoot, assetsMapping.from),
        assetsMapping.exclude || []
      )
    : [];
  return {
    pageCount: docsFiles.length,
    snippetCount: snippetFiles.length,
    assetCount: assetFiles.length,
  };
}

function resolveGitMetadata(localDir, fallbackRef, fallbackCommit) {
  let commit = fallbackCommit || "unknown";
  let ref = fallbackRef || "v0.5.5";

  try {
    const sha = execFileSync("git", ["-C", localDir, "rev-parse", "--short=10", "HEAD"], {
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    }).trim();
    if (sha) commit = sha;
  } catch {
    // Non-git directory; fall back to manifest-meta.json if present.
  }

  if (!fallbackRef) {
    try {
      const exactTag = execFileSync(
        "git",
        ["-C", localDir, "describe", "--tags", "--exact-match"],
        { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }
      ).trim();
      if (exactTag) {
        ref = exactTag;
      } else {
        const branch = execFileSync("git", ["-C", localDir, "rev-parse", "--abbrev-ref", "HEAD"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (branch && branch !== "HEAD") ref = branch;
      }
    } catch {
      try {
        const branch = execFileSync("git", ["-C", localDir, "rev-parse", "--abbrev-ref", "HEAD"], {
          encoding: "utf8",
          stdio: ["ignore", "pipe", "ignore"],
        }).trim();
        if (branch && branch !== "HEAD") ref = branch;
      } catch {
        // Keep fallback ref
      }
    }
  }

  return { ref, commit };
}

function readManifestMeta(sourceRoot) {
  const metaPath = path.join(sourceRoot, "docs/harness/v0.5.5/manifest-meta.json");
  if (!fs.existsSync(metaPath)) return null;
  try {
    return JSON.parse(fs.readFileSync(metaPath, "utf8"));
  } catch {
    return null;
  }
}

async function fetchGitHubArchive(sourceRepo, ref) {
  const token = process.env.GITHUB_TOKEN || process.env.GH_TOKEN || "";
  const headers = {
    "User-Agent": "lichtfeld-studio-web-docs-sync",
    Accept: "application/vnd.github+json",
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }

  let commitShort = "unknown";
  try {
    const commitUrl = `https://api.github.com/repos/${sourceRepo}/commits/${encodeURIComponent(ref)}`;
    const commitResp = await fetch(commitUrl, { headers });
    if (commitResp.ok) {
      const data = await commitResp.json();
      if (typeof data?.sha === "string" && data.sha.length >= 10) {
        commitShort = data.sha.slice(0, 10);
      }
    }
  } catch {
    // Non-fatal: manifest-meta.json fallback will be used if commit API is rate-limited
  }

  const tarballUrl = `https://api.github.com/repos/${sourceRepo}/tarball/${encodeURIComponent(ref)}`;
  const resp = await fetch(tarballUrl, { headers, redirect: "follow" });
  if (!resp.ok) {
    throw new Error(
      `Failed to fetch GitHub archive ${tarballUrl}: HTTP ${resp.status} ${resp.statusText}`
    );
  }

  const tmpBase = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-docs-sync-"));
  const tgzPath = path.join(tmpBase, "archive.tar.gz");
  const extractDir = path.join(tmpBase, "src");
  fs.mkdirSync(extractDir, { recursive: true });

  const buf = Buffer.from(await resp.arrayBuffer());
  fs.writeFileSync(tgzPath, buf);

  execFileSync("tar", ["-xzf", tgzPath, "-C", extractDir, "--strip-components=1"], {
    stdio: "pipe",
  });

  return {
    sourceRoot: extractDir,
    commitShort,
    cleanup: () => fs.rmSync(tmpBase, { recursive: true, force: true }),
  };
}

export function syncDirectory({ srcDir, destDir, clean, check, exclude = [], optional = false }) {
  const diffs = [];
  let copied = 0;
  let removed = 0;

  const srcExists = fs.existsSync(srcDir);
  if (!srcExists && !optional) {
    throw new Error(`Canonical source directory does not exist: ${srcDir}`);
  }

  const srcFiles = srcExists ? listFilesRecursive(srcDir, srcDir, exclude) : [];
  const srcSet = new Set(srcFiles);
  const destFiles = fs.existsSync(destDir) ? listFilesRecursive(destDir) : [];

  for (const rel of srcFiles) {
    const srcFile = path.join(srcDir, rel);
    const destFile = path.join(destDir, rel);
    if (!fs.existsSync(destFile)) {
      if (check) {
        diffs.push({ kind: "missing", path: destFile, rel });
      } else {
        fs.mkdirSync(path.dirname(destFile), { recursive: true });
        fs.copyFileSync(srcFile, destFile);
        fs.chmodSync(destFile, fs.statSync(srcFile).mode);
        copied++;
      }
    } else if (sha256File(srcFile) !== sha256File(destFile)) {
      if (check) {
        diffs.push({ kind: "modified", path: destFile, rel });
      } else {
        fs.copyFileSync(srcFile, destFile);
        fs.chmodSync(destFile, fs.statSync(srcFile).mode);
        copied++;
      }
    }
  }

  if (clean) {
    for (const rel of destFiles) {
      if (!srcSet.has(rel)) {
        const staleFile = path.join(destDir, rel);
        if (check) {
          diffs.push({ kind: "stale", path: staleFile, rel });
        } else {
          fs.rmSync(staleFile, { force: true });
          removed++;
        }
      }
    }
    if (!check && fs.existsSync(destDir)) {
      removeEmptyDirs(destDir, destDir);
    }
  }

  return { copied, removed, totalSource: srcFiles.length, diffs };
}

export function syncSingleFile({ srcFile, destFile, check }) {
  const diffs = [];
  let copied = 0;

  if (!fs.existsSync(srcFile)) {
    throw new Error(`Canonical source file does not exist: ${srcFile}`);
  }

  if (!fs.existsSync(destFile)) {
    if (check) {
      diffs.push({ kind: "missing", path: destFile, rel: path.basename(destFile) });
    } else {
      fs.mkdirSync(path.dirname(destFile), { recursive: true });
      fs.copyFileSync(srcFile, destFile);
      fs.chmodSync(destFile, fs.statSync(srcFile).mode);
      copied = 1;
    }
  } else if (sha256File(srcFile) !== sha256File(destFile)) {
    if (check) {
      diffs.push({ kind: "modified", path: destFile, rel: path.basename(destFile) });
    } else {
      fs.copyFileSync(srcFile, destFile);
      fs.chmodSync(destFile, fs.statSync(srcFile).mode);
      copied = 1;
    }
  }

  return { copied, removed: 0, totalSource: 1, diffs };
}

export async function runSync(options = {}) {
  const repoRoot = path.resolve(options.repoRoot || DEFAULT_REPO_ROOT);
  const configPath = path.resolve(
    options.configPath || path.join(repoRoot, "docs-sync.config.json")
  );
  const config = JSON.parse(fs.readFileSync(configPath, "utf8"));
  const check = Boolean(options.check);

  let sourceRoot = null;
  let cleanup = null;
  let resolvedRef = options.ref || "";
  let resolvedCommit = "";

  if (options.source) {
    sourceRoot = path.resolve(options.source);
    if (!fs.existsSync(sourceRoot)) {
      throw new Error(`--source path does not exist: ${sourceRoot}`);
    }
  } else if (options.ref) {
    const fetched = await fetchGitHubArchive(config.sourceRepo, options.ref);
    sourceRoot = fetched.sourceRoot;
    cleanup = fetched.cleanup;
    resolvedRef = options.ref;
    resolvedCommit = fetched.commitShort;
  } else if (process.env.DOCS_SYNC_SOURCE) {
    sourceRoot = path.resolve(process.env.DOCS_SYNC_SOURCE);
  } else {
    const candidateLocal = config.defaultLocalSource
      ? path.resolve(repoRoot, config.defaultLocalSource)
      : null;
    if (candidateLocal && fs.existsSync(path.join(candidateLocal, "docs/site"))) {
      sourceRoot = candidateLocal;
    } else {
      const refToFetch = config.defaultRef || "v0.5.5";
      const fetched = await fetchGitHubArchive(config.sourceRepo, refToFetch);
      sourceRoot = fetched.sourceRoot;
      cleanup = fetched.cleanup;
      resolvedRef = refToFetch;
      resolvedCommit = fetched.commitShort;
    }
  }

  try {
    const manifestMeta = readManifestMeta(sourceRoot);
    const version = manifestMeta?.version || config.version || "0.5.5";

    if (!resolvedCommit) {
      const gitMeta = resolveGitMetadata(
        sourceRoot,
        resolvedRef || config.defaultRef,
        manifestMeta?.commit_short
      );
      resolvedCommit = gitMeta.commit;
      if (!resolvedRef) {
        resolvedRef = gitMeta.ref || config.defaultRef || `v${version}`;
      }
    }

    const allDiffs = [];
    let totalCopied = 0;
    let totalRemoved = 0;

    for (const mapping of config.mappings) {
      const srcPath = path.join(sourceRoot, mapping.from);
      const destPath = path.join(repoRoot, mapping.to);

      if (mapping.type === "file") {
        // Optional skip only if source run-docs.py doesn't exist? No — strictly require canonical files.
        const res = syncSingleFile({ srcFile: srcPath, destFile: destPath, check });
        totalCopied += res.copied;
        allDiffs.push(
          ...res.diffs.map((d) => ({ ...d, target: mapping.to }))
        );
      } else {
        const res = syncDirectory({
          srcDir: srcPath,
          destDir: destPath,
          clean: mapping.clean !== false,
          check,
          exclude: mapping.exclude || [],
          optional: Boolean(mapping.optional),
        });
        totalCopied += res.copied;
        totalRemoved += res.removed;
        allDiffs.push(
          ...res.diffs.map((d) => ({ ...d, target: `${mapping.to}/${d.rel}` }))
        );
      }
    }

    const metaPath = path.join(repoRoot, config.metaOutput || "src/data/docs-sync-meta.json");
    const counts = check
      ? countSourceDocsAndSnippets(sourceRoot, config.mappings)
      : countDocsAndSnippets(repoRoot);

    const meta = {
      version,
      sourceRepo: config.sourceRepo,
      ref: resolvedRef || config.defaultRef || `v${version}`,
      sourceCommit: resolvedCommit,
      syncedAt: new Date().toISOString(),
      pageCount: counts.pageCount,
      snippetCount: counts.snippetCount,
      assetCount: counts.assetCount,
    };

    if (check) {
      if (!fs.existsSync(metaPath)) {
        allDiffs.push({
          kind: "missing",
          path: metaPath,
          target: config.metaOutput || "src/data/docs-sync-meta.json",
        });
      } else {
        try {
          const existingMeta = JSON.parse(fs.readFileSync(metaPath, "utf8"));
          if (
            existingMeta.version !== meta.version ||
            existingMeta.pageCount !== meta.pageCount ||
            existingMeta.snippetCount !== meta.snippetCount ||
            (existingMeta.assetCount ?? 0) !== meta.assetCount
          ) {
            allDiffs.push({
              kind: "modified",
              path: metaPath,
              target: config.metaOutput || "src/data/docs-sync-meta.json",
              detail: `meta mismatch (expected version=${meta.version}, pages=${meta.pageCount}, snippets=${meta.snippetCount}, assets=${meta.assetCount})`,
            });
          }
        } catch {
          allDiffs.push({
            kind: "modified",
            path: metaPath,
            target: config.metaOutput || "src/data/docs-sync-meta.json",
            detail: "invalid JSON",
          });
        }
      }
    } else {
      fs.mkdirSync(path.dirname(metaPath), { recursive: true });
      fs.writeFileSync(metaPath, `${JSON.stringify(meta, null, 2)}\n`, "utf8");
    }

    return {
      ok: allDiffs.length === 0,
      check,
      sourceRoot,
      copied: totalCopied,
      removed: totalRemoved,
      diffs: allDiffs,
      meta,
    };
  } finally {
    if (cleanup) {
      cleanup();
    }
  }
}

export function parseCliArgs(argv) {
  const opts = {
    source: null,
    ref: null,
    check: false,
    repoRoot: DEFAULT_REPO_ROOT,
    configPath: null,
    quiet: false,
  };
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === "--") continue;
    if (arg === "--source" && argv[i + 1]) {
      opts.source = argv[++i];
    } else if (arg.startsWith("--source=")) {
      opts.source = arg.slice("--source=".length);
    } else if (arg === "--ref" && argv[i + 1]) {
      opts.ref = argv[++i];
    } else if (arg.startsWith("--ref=")) {
      opts.ref = arg.slice("--ref=".length);
    } else if (arg === "--check") {
      opts.check = true;
    } else if (arg === "--repo-root" && argv[i + 1]) {
      opts.repoRoot = argv[++i];
    } else if (arg.startsWith("--repo-root=")) {
      opts.repoRoot = arg.slice("--repo-root=".length);
    } else if (arg === "--config" && argv[i + 1]) {
      opts.configPath = argv[++i];
    } else if (arg.startsWith("--config=")) {
      opts.configPath = arg.slice("--config=".length);
    } else if (arg === "--quiet" || arg === "-q") {
      opts.quiet = true;
    } else if (arg === "--help" || arg === "-h") {
      opts.help = true;
    } else {
      throw new Error(`Unknown option: ${arg}`);
    }
  }
  return opts;
}

async function main() {
  const opts = parseCliArgs(process.argv.slice(2));
  if (opts.help) {
    console.log(
      [
        "Usage: node scripts/sync-docs.mjs [options]",
        "",
        "Options:",
        "  --source <path>     Sync from a local LichtFeld-Studio checkout/worktree",
        "  --ref <git-ref>     Fetch and sync from GitHub tarball (MrNeRF/LichtFeld-Studio)",
        "  --check             Verify synced files match canonical source (exit 1 on drift)",
        "  --repo-root <path>  Target lichtfeld-studio-web repository root",
        "  --config <path>     Path to docs-sync.config.json",
        "  -h, --help          Show help",
      ].join("\n")
    );
    return;
  }

  const result = await runSync(opts);
  if (opts.check) {
    if (result.ok) {
      if (!opts.quiet) {
        console.log(
          `[docs:sync:check] OK — ${result.meta.pageCount} pages, ${result.meta.snippetCount} snippets, ${result.meta.assetCount} assets in sync (ref=${result.meta.ref}, commit=${result.meta.sourceCommit}).`
        );
      }
      return;
    }
    console.error(`[docs:sync:check] DRIFT DETECTED (${result.diffs.length} difference(s)):`);
    for (const d of result.diffs) {
      const extra = d.detail ? ` (${d.detail})` : "";
      console.error(`  [${d.kind.toUpperCase()}] ${d.target}${extra}`);
    }
    process.exitCode = 1;
    return;
  }

  if (!opts.quiet) {
    console.log(
      `[docs:sync] Synced ${result.meta.pageCount} pages, ${result.meta.snippetCount} snippets, and ${result.meta.assetCount} assets ` +
        `(copied=${result.copied}, removed=${result.removed}, ref=${result.meta.ref}, commit=${result.meta.sourceCommit}).`
    );
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === __filename) {
  main().catch((err) => {
    console.error(`[docs:sync] ERROR: ${err.message}`);
    process.exit(1);
  });
}

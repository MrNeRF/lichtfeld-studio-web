import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { parseCliArgs, runSync } from "../../scripts/sync-docs.mjs";

function seedCanonicalSource(srcRoot: string) {
  fs.mkdirSync(path.join(srcRoot, "docs/site/getting-started"), { recursive: true });
  fs.mkdirSync(path.join(srcRoot, "docs/snippets/cli"), { recursive: true });
  fs.mkdirSync(path.join(srcRoot, "docs/snippets/fixtures"), { recursive: true });
  fs.mkdirSync(path.join(srcRoot, "docs/harness/v0.5.5"), { recursive: true });
  fs.mkdirSync(path.join(srcRoot, "docs/harness/scripts"), { recursive: true });

  fs.writeFileSync(
    path.join(srcRoot, "docs/site/getting-started/index.md"),
    "# Getting Started\n",
    "utf8"
  );
  fs.writeFileSync(path.join(srcRoot, "docs/site/guide.md"), "# Guide\n", "utf8");
  fs.writeFileSync(
    path.join(srcRoot, "docs/snippets/cli/check.sh"),
    "#!/usr/bin/env bash\necho ok\n",
    "utf8"
  );
  fs.writeFileSync(path.join(srcRoot, "docs/snippets/fixtures/mini.ply"), "ply\n", "utf8");
  fs.writeFileSync(
    path.join(srcRoot, "docs/harness/v0.5.5/manifest-meta.json"),
    JSON.stringify({ version: "0.5.5", commit_short: "b496983141" }),
    "utf8"
  );
  fs.writeFileSync(
    path.join(srcRoot, "docs/harness/scripts/run-docs.py"),
    "#!/usr/bin/env python3\nprint('runner')\n",
    "utf8"
  );
}

function seedTargetRepo(targetRoot: string) {
  const realCfg = path.resolve(import.meta.dirname, "../../docs-sync.config.json");
  fs.copyFileSync(realCfg, path.join(targetRoot, "docs-sync.config.json"));
  // Seed a stale page and stale snippet to verify clean sync removes them
  fs.mkdirSync(path.join(targetRoot, "src/content/docs"), { recursive: true });
  fs.writeFileSync(path.join(targetRoot, "src/content/docs/stale-old-page.md"), "stale", "utf8");
  fs.mkdirSync(path.join(targetRoot, "docs-snippets/cli"), { recursive: true });
  fs.writeFileSync(path.join(targetRoot, "docs-snippets/cli/stale.sh"), "stale", "utf8");
}

describe("Canonical docs sync script (scripts/sync-docs.mjs)", () => {
  it("parses CLI arguments cleanly", () => {
    const opts = parseCliArgs(["--source", "/tmp/src", "--check", "--ref=v0.5.5"]);
    expect(opts.source).toBe("/tmp/src");
    expect(opts.check).toBe(true);
    expect(opts.ref).toBe("v0.5.5");
  });

  it("performs clean sync, removes stale files, writes docs-sync-meta.json, and detects drift with --check", async () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-sync-test-"));
    try {
      const srcRoot = path.join(tmp, "canonical");
      const targetRoot = path.join(tmp, "web");
      fs.mkdirSync(srcRoot, { recursive: true });
      fs.mkdirSync(targetRoot, { recursive: true });

      seedCanonicalSource(srcRoot);
      seedTargetRepo(targetRoot);

      // 1. Sync
      const syncRes = await runSync({
        repoRoot: targetRoot,
        source: srcRoot,
        ref: "v0.5.5",
        check: false,
      });

      expect(syncRes.ok).toBe(true);
      expect(syncRes.removed).toBe(2);
      expect(fs.existsSync(path.join(targetRoot, "src/content/docs/stale-old-page.md"))).toBe(
        false
      );
      expect(fs.existsSync(path.join(targetRoot, "docs-snippets/cli/stale.sh"))).toBe(false);
      expect(fs.existsSync(path.join(targetRoot, "src/content/docs/getting-started/index.md"))).toBe(
        true
      );
      expect(fs.existsSync(path.join(targetRoot, "docs-harness/scripts/run-docs.py"))).toBe(true);

      const meta = JSON.parse(
        fs.readFileSync(path.join(targetRoot, "src/data/docs-sync-meta.json"), "utf8")
      );
      expect(meta.version).toBe("0.5.5");
      expect(meta.sourceRepo).toBe("MrNeRF/LichtFeld-Studio");
      expect(meta.ref).toBe("v0.5.5");
      expect(meta.sourceCommit).toBe("b496983141");
      expect(meta.pageCount).toBe(2);
      expect(meta.snippetCount).toBe(1); // excludes fixtures/mini.ply

      // 2. --check passes when cleanly synced
      const checkPass = await runSync({
        repoRoot: targetRoot,
        source: srcRoot,
        ref: "v0.5.5",
        check: true,
      });
      expect(checkPass.ok).toBe(true);
      expect(checkPass.diffs).toEqual([]);

      // 3. Modify a synced file & add a stale file -> --check detects drift
      fs.writeFileSync(
        path.join(targetRoot, "src/content/docs/guide.md"),
        "# Modified locally\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(targetRoot, "src/content/docs/unexpected.md"),
        "# Extra stale\n",
        "utf8"
      );

      const checkDrift = await runSync({
        repoRoot: targetRoot,
        source: srcRoot,
        ref: "v0.5.5",
        check: true,
      });
      expect(checkDrift.ok).toBe(false);
      expect(checkDrift.diffs.some((d: { kind: string; target: string }) => d.kind === "modified" && d.target.includes("guide.md"))).toBe(true);
      expect(checkDrift.diffs.some((d: { kind: string; target: string }) => d.kind === "stale" && d.target.includes("unexpected.md"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

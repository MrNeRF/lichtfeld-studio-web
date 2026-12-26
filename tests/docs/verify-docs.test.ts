import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  checkPep440Specifier,
  checkPythonAstBatch,
  checkV055Purity,
  docFileToRoute,
  extractFences,
  extractHeadings,
  extractMarkdownImages,
  extractSnippetRegion,
  parseFenceMeta,
  parseFrontmatter,
  parseToml,
  slugifyHeading,
  tokenizeShellCommands,
  validateCliBlock,
  validateConfigBlock,
  validateFrontmatter,
  validateImages,
  validateLinksAndAnchors,
  validateMcpBlock,
  validatePluginToml,
  validateRcss,
  validateRml,
  validateShader,
  verifyDocs,
} from "../../docs-harness/scripts/verify-docs.mjs";

const REPO_ROOT = path.resolve(import.meta.dirname, "../..");
const MANIFESTS_DIR = path.join(REPO_ROOT, "docs-harness/v0.5.5");
const manifestMeta = JSON.parse(
  fs.readFileSync(path.join(MANIFESTS_DIR, "manifest-meta.json"), "utf8")
);
const cliManifest = JSON.parse(
  fs.readFileSync(path.join(MANIFESTS_DIR, "cli-manifest.json"), "utf8")
);
const mcpManifest = JSON.parse(
  fs.readFileSync(path.join(MANIFESTS_DIR, "mcp-manifest.json"), "utf8")
);
const configSchemas = JSON.parse(
  fs.readFileSync(path.join(MANIFESTS_DIR, "config-schemas.json"), "utf8")
);

describe("Frontmatter parser & validator", () => {
  it("accepts valid v0.5.5 frontmatter", () => {
    const md = [
      "---",
      'title: "CLI Reference: All Flags"',
      "description: Complete CLI flag reference for v0.5.5",
      'section: "reference"',
      "order: 1",
      'version: "0.5.5"',
      'badge: "Complete Reference"',
      "---",
      "",
      "# CLI Reference",
    ].join("\n");

    const parsed = parseFrontmatter(md);
    expect(parsed.error).toBeNull();
    expect(parsed.data?.title).toBe("CLI Reference: All Flags");
    expect(parsed.data?.order).toBe(1);

    const res = validateFrontmatter(md, "0.5.5");
    expect(res.errors).toEqual([]);
  });

  it("rejects missing required fields, wrong section, and wrong version", () => {
    const md = [
      "---",
      'title: "Bad Page"',
      'section: "invalid-section"',
      "order: -1",
      'version: "0.5.6-dev"',
      "---",
      "# Body",
    ].join("\n");

    const res = validateFrontmatter(md, "0.5.5");
    expect(res.errors.length).toBeGreaterThanOrEqual(4);
    expect(res.errors.some((e: string) => e.includes("description"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("section"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("order"))).toBe(true);
    expect(res.errors.some((e: string) => e.includes("version"))).toBe(true);
  });
});

describe("Fence parser & region extractor", () => {
  it("parses backed snippets, inline checks, and nested fences", () => {
    const md = [
      '```python snippet="python/tensor_basics.py" exec="python" region="demo" title="CUDA tensors"',
      "```",
      "",
      '```bash check="cli"',
      "LichtFeld-Studio --version",
      "```",
      "",
      '````markdown check="none" reason="Example markdown syntax"',
      "```bash",
      "inner-not-parsed-as-separate-fence",
      "```",
      "````",
    ].join("\n");

    const fences = extractFences(md);
    expect(fences).toHaveLength(3);
    expect(fences[0].lang).toBe("python");
    expect(fences[0].attrs).toEqual({
      snippet: "python/tensor_basics.py",
      exec: "python",
      region: "demo",
      title: "CUDA tensors",
    });
    expect(fences[1].attrs).toEqual({ check: "cli" });
    expect(fences[2].lang).toBe("markdown");
    expect(fences[2].content).toContain("inner-not-parsed-as-separate-fence");
  });

  it("parses fence meta attributes with quotes and escapes", () => {
    const attrs = parseFenceMeta(
      'snippet="cli/foo.sh" exec="cli" title="Run \\"fast\\" check" run="bash cli/foo.sh"'
    );
    expect(attrs.snippet).toBe("cli/foo.sh");
    expect(attrs.exec).toBe("cli");
    expect(attrs.title).toBe('Run "fast" check');
    expect(attrs.run).toBe("bash cli/foo.sh");
  });

  it("extracts named regions using # and // markers and rejects missing regions", () => {
    const py = [
      "import lichtfeld as lf",
      "# region basics",
      "t = lf.Tensor.zeros([2, 3])",
      "# endregion basics",
      "print(t)",
    ].join("\n");

    const ok = extractSnippetRegion(py, "basics");
    expect(ok.error).toBeNull();
    expect(ok.content).toBe("t = lf.Tensor.zeros([2, 3])");

    const missing = extractSnippetRegion(py, "does-not-exist");
    expect(missing.error).toContain("start marker not found");

    const glsl = [
      "// region effect",
      "LfsElement effect(LfsElement e, LfsContext ctx) { return e; }",
      "// endregion effect",
    ].join("\n");
    expect(extractSnippetRegion(glsl, "effect").error).toBeNull();
  });
});

describe("Strict v0.5.5 purity checker", () => {
  it("flags 0.5.6-dev CLI flags, Python symbols, config keys, and eval metrics", () => {
    const dirty = [
      "LichtFeld-Studio -d ./scene --schedule fast",
      "LichtFeld-Studio -d ./scene --training-schedule=fast",
      "params.training_schedule = 'fast'",
      "apply_training_schedule(params)",
      '{"fast_schedule": true}',
      "Metrics: mean_alpha, mean_transmittance, light_through",
    ].join("\n");

    const errs = checkV055Purity(dirty, manifestMeta, "dirty.md");
    expect(errs.some((e: string) => e.includes("--schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes("--training-schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes("training_schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes("apply_training_schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes("fast_schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes("mean_alpha"))).toBe(true);
    expect(errs.some((e: string) => e.includes("light_through"))).toBe(true);
  });

  it("passes clean v0.5.5 content", () => {
    const clean = [
      "LichtFeld-Studio -d ./scene -o ./out --strategy mrnf --iter 30000 --headless",
      "Metrics: PSNR, SSIM, LPIPS, FLIP",
    ].join("\n");
    expect(checkV055Purity(clean, manifestMeta, "clean.md")).toEqual([]);
  });
});

describe("CLI flag validator", () => {
  it("tokenizes line continuations, quotes, comments, and chained commands", () => {
    const cmds = tokenizeShellCommands(`
      # Run training
      LFS_LOG_LEVEL=debug "$LFS_BIN" \\
        -d "./my scene" \\
        --strategy=mrnf \\
        --iter 1000 && echo "done"
    `);
    expect(cmds).toHaveLength(2);
    expect(cmds[0]).toEqual([
      "LFS_LOG_LEVEL=debug",
      "$LFS_BIN",
      "-d",
      "./my scene",
      "--strategy=mrnf",
      "--iter",
      "1000",
    ]);
  });

  it("validates top-level flags, aliases, short flags, and all 10 subcommands", () => {
    const validCli = `
      #!/usr/bin/env bash
      set -euo pipefail
      LFS_LOG_LEVEL=info "$LFS_BIN" -d ./scene -o ./out -i 5000 --strategy mrnf --export ply,spz --headless --train
      LichtFeld-Studio --view ./model.ply
      LichtFeld-Studio convert ./in.ply ./out.spz --format spz --spz-version 4 -y
      LichtFeld-Studio voxelize ./in.ply ./out.voxel.json --voxel-size 0.05 --filter cleanup -y
      LichtFeld-Studio compare ./ref ./test -o ./report --eval-flip
      LichtFeld-Studio eval ./project.licht -d ./scene -o ./eval_out --headless --eval-flip
      LichtFeld-Studio mesh-to-splat ./mesh.obj ./out.ply --resolution 1024 -f ply -y
      LichtFeld-Studio mask-video ./clip.mp4 -o ./masked --fps 2 --fisheye -y
      LichtFeld-Studio preprocess ./dataset --mode both --bit-depth 16 -y
      LichtFeld-Studio batch-train --manifest ./batch.json --dry-run --strategy mrnf --iter 10000
      LichtFeld-Studio batch ./datasets/ -o ./outputs/ --recursive --stop-on-failure --headless
      LichtFeld-Studio plugin create my-plugin
      LichtFeld-Studio plugin check my-plugin
      LichtFeld-Studio plugin list
      LichtFeld-Studio licht ./project.licht --checkpoints
      LichtFeld-Studio licht ./project.licht --embed ./dataset
      LichtFeld-Studio licht ./project.licht --prune-checkpoints --keep 2
    `;
    const res = validateCliBlock(validCli, cliManifest, manifestMeta, "valid.sh");
    expect(res.errors).toEqual([]);
    expect(res.invocationsChecked).toBe(17);
  });

  it("rejects 0.5.6-dev --schedule and --training-schedule flags", () => {
    const res1 = validateCliBlock(
      "LichtFeld-Studio -d ./scene --schedule fast",
      cliManifest,
      manifestMeta
    );
    expect(res1.errors.some((e: string) => e.includes("--schedule"))).toBe(true);

    const res2 = validateCliBlock(
      "LichtFeld-Studio batch-train ./datasets --training-schedule fast",
      cliManifest,
      manifestMeta
    );
    expect(res2.errors.some((e: string) => e.includes("--training-schedule"))).toBe(true);
  });

  it("rejects multi-path and repeated -v/--view in v0.5.5", () => {
    const multiPos = validateCliBlock(
      "LichtFeld-Studio -v a.ply b.ply",
      cliManifest,
      manifestMeta
    );
    expect(multiPos.errors.some((e: string) => e.includes("Multi-path -v/--view"))).toBe(true);

    const repeated = validateCliBlock(
      "LichtFeld-Studio -v a.ply -v b.ply",
      cliManifest,
      manifestMeta
    );
    expect(repeated.errors.some((e: string) => e.includes("repeated -v/--view"))).toBe(true);
  });

  it("rejects disallowed flags on eval subcommand", () => {
    const res = validateCliBlock(
      "LichtFeld-Studio eval ./project.licht --iter 1000 --train",
      cliManifest,
      manifestMeta
    );
    expect(res.errors.some((e: string) => e.includes('disallowed for subcommand "eval"'))).toBe(
      true
    );
  });

  it("rejects unknown subcommands, unknown flags, and invalid enum values", () => {
    const res = validateCliBlock(
      `
      LichtFeld-Studio bogus-cmd ./foo
      LichtFeld-Studio --nonexistent-flag 123
      LichtFeld-Studio -d ./scene --strategy turbo9000
      LichtFeld-Studio plugin destroy my-plugin
      LichtFeld-Studio --headless=true
      `,
      cliManifest,
      manifestMeta
    );
    expect(res.errors.length).toBeGreaterThanOrEqual(5);
  });
});

describe("MCP validator", () => {
  it("validates underscored and dotted tool names, workflows, resources, and client configs", () => {
    const workflow = JSON.stringify({
      steps: [
        { tool: "camera_get", arguments: {} },
        { tool: "camera.set_view", arguments: { eye: [0, 1, 3], target: [0, 0, 0] } },
        {
          jsonrpc: "2.0",
          id: 1,
          method: "tools/call",
          params: {
            name: "shader_set_source",
            arguments: {
              name: "Identity",
              source: "import lfs; LfsElement effect(LfsElement e, LfsContext ctx) { return e; }",
            },
          },
        },
        { uri: "lichtfeld://scene/nodes" },
        { resource: "lichtfeld://shaders/assets/abc-123" },
      ],
    });
    expect(validateMcpBlock(workflow, mcpManifest, cliManifest, manifestMeta)).toEqual([]);

    const clientCfg = JSON.stringify({
      mcpServers: {
        lichtfeld: {
          command: "python3",
          args: ["scripts/lichtfeld_mcp_bridge.py"],
        },
      },
    });
    expect(validateMcpBlock(clientCfg, mcpManifest, cliManifest, manifestMeta)).toEqual([]);
  });

  it("rejects unknown MCP tools, missing required args, unknown args, and invalid resource URIs", () => {
    const bad = JSON.stringify([
      { tool: "totally_fake_tool", arguments: {} },
      { tool: "camera_set_view", arguments: { eye: [0, 0, 1] } }, // missing required "target"
      { tool: "camera_set_view", arguments: { eye: [0, 0, 1], target: [0, 0, 0], bogus_arg: 1 } },
      { uri: "lichtfeld://does/not/exist" },
    ]);
    const errs = validateMcpBlock(bad, mcpManifest, cliManifest, manifestMeta);
    expect(errs.some((e: string) => e.includes("totally_fake_tool"))).toBe(true);
    expect(errs.some((e: string) => e.includes('missing required argument "target"'))).toBe(true);
    expect(errs.some((e: string) => e.includes('Unknown argument "bogus_arg"'))).toBe(true);
    expect(errs.some((e: string) => e.includes("lichtfeld://does/not/exist"))).toBe(true);
  });
});

describe("Config & TOML validators", () => {
  it("validates optimization config keys, wire enum spellings, and rejects 0.5.6 keys", () => {
    const validOpt = JSON.stringify({
      strategy: "mrnf",
      iterations: 30000,
      sh_degree: 3,
      bg_mode: "solid_color",
      densify_error_map: "ssim_cs",
      normal_loss_space: "camera-opencv",
      eval_bit_depth: "16",
      mask_mode: "segment_and_ignore",
    });
    expect(
      validateConfigBlock("config-opt", validOpt, configSchemas, cliManifest, manifestMeta)
    ).toEqual([]);

    const badOpt = JSON.stringify({
      strategy: "mrnf",
      training_schedule: "fast",
      iterations: "not-a-number",
    });
    const errs = validateConfigBlock(
      "config-opt",
      badOpt,
      configSchemas,
      cliManifest,
      manifestMeta,
      "bad.json",
      { requireAllRequiredKeys: true }
    );
    expect(errs.some((e: string) => e.includes("training_schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes('Key "iterations" expects type integer'))).toBe(true);
    expect(errs.some((e: string) => e.includes("Missing required optimization_config key"))).toBe(
      true
    );
  });

  it("validates batch-manifest JSON and forwarded CLI args", () => {
    const ok = JSON.stringify({
      output_dir: "./out",
      args: ["--strategy", "mrnf", "--iter", "10000"],
      jobs: [{ name: "scene1", dataset: "./fixtures/mini-dataset" }],
    });
    expect(
      validateConfigBlock("config-batch", ok, configSchemas, cliManifest, manifestMeta)
    ).toEqual([]);

    const bad = JSON.stringify({
      args: ["--schedule", "fast"],
      jobs: [{ name: "missing-dataset" }],
    });
    const errs = validateConfigBlock(
      "config-batch",
      bad,
      configSchemas,
      cliManifest,
      manifestMeta
    );
    expect(errs.some((e: string) => e.includes("--schedule"))).toBe(true);
    expect(errs.some((e: string) => e.includes('missing required string key "dataset"'))).toBe(
      true
    );
  });

  it("validates temporal, SLAM calibration, and Theme v2 configs", () => {
    const temporalOk = JSON.stringify({
      frames: [
        { frame: 0, seconds: 0.0, dataset: "frames/0000" },
        { frame: 1, seconds: 0.033, dataset: "frames/0001" },
      ],
    });
    expect(validateConfigBlock("config-temporal", temporalOk, configSchemas)).toEqual([]);

    const temporalBad = JSON.stringify({
      frames: [{ frame: 0, seconds: 0.0, dataset: "frames/0000" }],
    });
    expect(validateConfigBlock("config-temporal", temporalBad, configSchemas).length).toBe(1);

    const slamOk = JSON.stringify({
      cameras: [
        {
          name: "front",
          projection_model: "OPENCV_FISHEYE",
          width: 1920,
          height: 1080,
          fx: 900,
          fy: 900,
          cx: 960,
          cy: 540,
        },
      ],
    });
    expect(validateConfigBlock("config-slam", slamOk, configSchemas)).toEqual([]);

    const themeOk = JSON.stringify({
      schema_version: 2,
      id: "midnight",
      name: "Midnight",
      variants: {
        dark: {
          id: "midnight-dark",
          name: "Midnight Dark",
          palette: { background: [0.08, 0.09, 0.11, 1.0] },
        },
      },
    });
    expect(validateConfigBlock("config-theme", themeOk, configSchemas)).toEqual([]);
  });

  it("parses TOML and validates plugin pyproject.toml against v0.5.5 compat rules", () => {
    const validToml = `
[project]
name = "hello-panel"
version = "0.1.0"
description = "Example v0.5.5 panel plugin"

[tool.lichtfeld]
hot_reload = true
plugin_api = ">=1,<2"
lichtfeld_version = ">=0.5.5"
required_features = ["panels.v1", "operators.v1"]
`;
    const parsed = parseToml(validToml);
    expect(parsed.project.name).toBe("hello-panel");
    expect(parsed.tool.lichtfeld.required_features).toEqual(["panels.v1", "operators.v1"]);
    expect(validatePluginToml(validToml, configSchemas)).toEqual([]);

    expect(checkPep440Specifier(">=0.5.0,<0.6.0", "0.5.5").matches).toBe(true);
    expect(checkPep440Specifier(">=0.6.0", "0.5.5").matches).toBe(false);

    const badToml = `
[project]
name = "bad-plugin"
version = "0.1.0"
description = "Incompatible plugin"

[tool.lichtfeld]
hot_reload = "yes"
plugin_api = ">=2.0"
lichtfeld_version = ">=0.6.0"
required_features = ["panels.v1", "telepathy.v9"]
`;
    const errs = validatePluginToml(badToml, configSchemas);
    expect(errs.some((e: string) => e.includes("hot_reload"))).toBe(true);
    expect(errs.some((e: string) => e.includes("plugin_api"))).toBe(true);
    expect(errs.some((e: string) => e.includes("lichtfeld_version"))).toBe(true);
    expect(errs.some((e: string) => e.includes("telepathy.v9"))).toBe(true);
  });
});

describe("Shader, RML, and RCSS validators", () => {
  it("accepts valid v0.5.5 Slang shaders and GLSL shaders, and rejects broken ones", () => {
    const validSlang = `
import lfs;
struct Params {
    [LfsParam(0, 1, 0.5)] float strength;
};
LfsElement effect(LfsElement e, LfsContext ctx, Params p) {
    e.color *= p.strength;
    return e;
}
`;
    expect(validateShader(validSlang)).toEqual([]);

    const validGlsl = `
#version 450
void main() {
    float x = 1.0;
}
`;
    expect(validateShader(validGlsl)).toEqual([]);

    const badSlang = `
struct Params {
    [LfsParam(0, 1)] float broken;
};
LfsElement effect(LfsElement e, LfsContext ctx) {
    return e;
`;
    const errs = validateShader(badSlang);
    expect(errs.some((e: string) => e.includes("Unclosed delimiter"))).toBe(true);
    expect(errs.some((e: string) => e.includes('import lfs;'))).toBe(true);
    expect(errs.some((e: string) => e.includes("LfsParam"))).toBe(true);
  });

  it("validates RML with RmlUI && attribute expressions and rejects mismatched tags", () => {
    const validRml = `
<rml>
  <head>
    <link type="text/rcss" href="panel.rcss"/>
  </head>
  <body data-model="hello">
    <div data-if="enabled && count > 0">
      <span>{{label}}</span>
    </div>
  </body>
</rml>
`;
    expect(validateRml(validRml)).toEqual([]);

    const badRml = `<rml><body><div><span>oops</div></span></body></rml>`;
    expect(validateRml(badRml).some((e: string) => e.includes("Mismatched closing tag"))).toBe(
      true
    );
  });

  it("validates RCSS rules and rejects broken syntax", () => {
    const validRcss = `
.panel-box {
    display: flex;
    padding: 8dp 12dp;
    --accent: #38bdf8;
}
`;
    expect(validateRcss(validRcss)).toEqual([]);

    const badRcss = `.panel-box { padding 8dp; `;
    const errs = validateRcss(badRcss);
    expect(errs.length).toBeGreaterThan(0);
  });
});

describe("Heading slugger & internal link/anchor checker", () => {
  it("matches github-slugger@2.0.0 output including duplicate suffixing", () => {
    expect(slugifyHeading("Projects & Formats (.licht)")).toBe("projects--formats-licht");
    expect(slugifyHeading("C++ / Python API")).toBe("c--python-api");
    expect(slugifyHeading("`lf.Tensor.zeros()`")).toBe("lftensorzeros");

    const headings = extractHeadings(
      [
        "# Overview",
        "## Setup",
        "```bash",
        "# Not a heading inside code fence",
        "```",
        "## Setup",
      ].join("\n")
    );
    expect([...headings]).toEqual(["overview", "setup", "setup-1"]);
  });

  it("validates internal /docs/ links, relative links, and #anchors", () => {
    const pageA = {
      relPath: "getting-started/index.md",
      route: docFileToRoute("getting-started/index.md"),
      body: [
        "# Start",
        "See [CLI](/docs/reference/cli/#convert-subcommand), [Local](#start), and [Rel](./projects.md#formats).",
        "Broken: [Missing](/docs/does-not-exist/) and [BadAnchor](/docs/reference/cli/#nope).",
      ].join("\n"),
      bodyStartLine: 1,
      headings: extractHeadings("# Start"),
    };
    const pageB = {
      relPath: "getting-started/projects.md",
      route: docFileToRoute("getting-started/projects.md"),
      body: "## Formats",
      bodyStartLine: 1,
      headings: extractHeadings("## Formats"),
    };
    const pageC = {
      relPath: "reference/cli.md",
      route: docFileToRoute("reference/cli.md"),
      body: "## Convert Subcommand",
      bodyStartLine: 1,
      headings: extractHeadings("## Convert Subcommand"),
    };

    const res = validateLinksAndAnchors([pageA, pageB, pageC]);
    expect(res.linksChecked).toBe(5);
    expect(res.errors).toHaveLength(2);
    expect(res.errors[0]).toContain("/docs/does-not-exist/");
    expect(res.errors[1]).toContain("#nope");
  });
});

describe("End-to-end verifyDocs + Pyright + Python AST", () => {
  it("validates a complete fixture workspace with zero errors and updates docs-verification.json preserving tier2", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-verify-ok-"));
    try {
      const docsDir = path.join(tmp, "docs");
      const snippetsDir = path.join(tmp, "snippets");
      const statusPath = path.join(tmp, "docs-verification.json");

      fs.mkdirSync(path.join(docsDir, "getting-started"), { recursive: true });
      fs.mkdirSync(path.join(snippetsDir, "python"), { recursive: true });
      fs.mkdirSync(path.join(snippetsDir, "cli"), { recursive: true });
      fs.mkdirSync(path.join(snippetsDir, "shaders"), { recursive: true });
      fs.mkdirSync(path.join(snippetsDir, "plugins/sample"), { recursive: true });

      fs.writeFileSync(
        statusPath,
        JSON.stringify({
          version: "0.5.5",
          tier1: { status: "pending" },
          tier2: {
            status: "pass",
            checkedAt: "2026-12-26T00:00:00Z",
            runtime: "LichtFeld Studio v0.5.5",
            gpu: "RTX 4090",
            passed: 5,
            failed: 0,
            skipped: 0,
            durationMs: 1234,
          },
        }),
        "utf8"
      );

      fs.writeFileSync(
        path.join(snippetsDir, "python/demo.py"),
        "import lichtfeld as lf\nt = lf.Tensor.zeros([2, 3])\nprint(t.shape)\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(snippetsDir, "cli/check.sh"),
        '#!/usr/bin/env bash\nset -euo pipefail\n"$LFS_BIN" --version\n',
        "utf8"
      );
      fs.writeFileSync(
        path.join(snippetsDir, "shaders/tint.glsl"),
        "import lfs;\nLfsElement effect(LfsElement e, LfsContext ctx) {\n  return e;\n}\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(snippetsDir, "plugins/sample/pyproject.toml"),
        [
          "[project]",
          'name = "sample"',
          'version = "0.1.0"',
          'description = "Sample plugin"',
          "",
          "[tool.lichtfeld]",
          "hot_reload = true",
          'plugin_api = ">=1,<2"',
          'lichtfeld_version = ">=0.5.5"',
          'required_features = ["panels.v1"]',
        ].join("\n"),
        "utf8"
      );
      fs.writeFileSync(
        path.join(snippetsDir, "plugins/sample/__init__.py"),
        "def on_load() -> None:\n    pass\n\ndef on_unload() -> None:\n    pass\n",
        "utf8"
      );
      fs.writeFileSync(
        path.join(snippetsDir, "python/orphan.py"),
        "x = 1\n",
        "utf8"
      );

      fs.writeFileSync(
        path.join(docsDir, "getting-started/index.md"),
        [
          "---",
          'title: "Quickstart"',
          'description: "Fixture doc"',
          'section: "getting-started"',
          "order: 1",
          'version: "0.5.5"',
          "---",
          "",
          "# Quickstart",
          "",
          '```python snippet="python/demo.py" exec="python"',
          "```",
          "",
          '```bash snippet="cli/check.sh" exec="cli"',
          "```",
          "",
          '```glsl snippet="shaders/tint.glsl" exec="shader"',
          "```",
          "",
          '```toml snippet="plugins/sample/pyproject.toml" exec="plugin"',
          "```",
          "",
          '```python check="typecheck"',
          "import lichtfeld as lf",
          "assert lf.Tensor.ones([1]).shape == (1,)",
          "```",
          "",
          '```json check="mcp"',
          '{"tool": "camera_get", "arguments": {}}',
          "```",
          "",
          '```text',
          "Plaintext diagram",
          "```",
          "",
          "Back to [Quickstart](#quickstart).",
        ].join("\n"),
        "utf8"
      );

      const report = verifyDocs({
        repoRoot: REPO_ROOT,
        docsDir,
        snippetsDir,
        manifestsDir: MANIFESTS_DIR,
        writeStatusPath: statusPath,
      });

      expect(report.errors).toEqual([]);
      expect(report.status).toBe("pass");
      expect(report.summary.pages).toBe(1);
      expect(report.summary.backedSnippets).toBe(4);
      expect(report.summary.inlineValidated).toBe(2);
      expect(report.summary.nonRunnable).toBe(1);
      expect(report.orphanedSnippets).toEqual(["python/orphan.py"]);

      const writtenStatus = JSON.parse(fs.readFileSync(statusPath, "utf8"));
      expect(writtenStatus.tier1.status).toBe("pass");
      expect(writtenStatus.tier1.backedSnippets).toBe(4);
      expect(writtenStatus.tier2.status).toBe("pass");
      expect(writtenStatus.tier2.passed).toBe(5);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("fails on unlabeled fences, Pyright attribute errors, and Python syntax errors", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-verify-fail-"));
    try {
      const docsDir = path.join(tmp, "docs");
      const snippetsDir = path.join(tmp, "snippets");
      fs.mkdirSync(docsDir, { recursive: true });
      fs.mkdirSync(snippetsDir, { recursive: true });

      fs.writeFileSync(
        path.join(docsDir, "broken.md"),
        [
          "---",
          'title: "Broken"',
          'description: "Fixture with intentional errors"',
          'section: "reference"',
          "order: 1",
          'version: "0.5.5"',
          "---",
          "",
          "```bash",
          "LichtFeld-Studio --version",
          "```",
          "",
          '```python check="typecheck"',
          "import lichtfeld as lf",
          "lf.definitely_not_in_v055_api()",
          "```",
          "",
          '```python check="syntax"',
          "def broken(:",
          "```",
        ].join("\n"),
        "utf8"
      );

      const report = verifyDocs({
        repoRoot: REPO_ROOT,
        docsDir,
        snippetsDir,
        manifestsDir: MANIFESTS_DIR,
      });

      expect(report.status).toBe("fail");
      expect(report.errors.some((e: string) => e.includes('Unlabeled "bash" code fence'))).toBe(
        true
      );
      expect(report.errors.some((e: string) => e.includes("definitely_not_in_v055_api"))).toBe(
        true
      );
      expect(report.errors.some((e: string) => e.includes("Python syntax error"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });

  it("reports batch Python AST errors cleanly", () => {
    const errs = checkPythonAstBatch([
      { id: "ok.py", source: "x = 1 + 2\n" },
      { id: "bad.py", source: "if True\n  pass\n" },
    ]);
    expect(errs).toHaveLength(1);
    expect(errs[0]).toContain("bad.py:1");
  });
});

describe("Markdown image & visual asset verification gate", () => {
  it("extracts images outside code fences and validates existence, alt text, extensions, size budget, and orphans", () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "lfs-verify-img-"));
    try {
      const assetsDir = path.join(tmp, "assets");
      fs.mkdirSync(assetsDir, { recursive: true });
      fs.writeFileSync(path.join(assetsDir, "workspace.webp"), Buffer.alloc(1024, 1));
      fs.writeFileSync(path.join(assetsDir, "diagram.svg"), "<svg></svg>", "utf8");
      fs.writeFileSync(path.join(assetsDir, "huge.png"), Buffer.alloc(410 * 1024, 2));
      fs.writeFileSync(path.join(assetsDir, "unused.webp"), Buffer.alloc(512, 3));

      const bodyNested = [
        "![Workspace screenshot](../assets/workspace.webp)",
        "```markdown",
        "![Ignored inside fence](../assets/does-not-exist.webp)",
        "```",
      ].join("\n");
      const bodyRoot = "![Lifecycle diagram](./assets/diagram.svg)\n";

      expect(extractMarkdownImages(bodyNested)).toHaveLength(1);

      const okRes = validateImages(
        [
          { relPath: "getting-started/index.md", body: bodyNested, bodyStartLine: 1 },
          { relPath: "guide.md", body: bodyRoot, bodyStartLine: 1 },
        ],
        assetsDir
      );
      expect(okRes.errors).toEqual([]);
      expect(okRes.imagesChecked).toBe(2);
      expect(okRes.orphanedAssets).toEqual(["huge.png", "unused.webp"]);

      const badRes = validateImages(
        [
          {
            relPath: "workflows/test.md",
            body: [
              "![](../assets/workspace.webp)",
              "![Missing](../assets/missing.webp)",
              "![Oversized](../assets/huge.png)",
              "![Bad ext](../assets/anim.gif)",
            ].join("\n"),
            bodyStartLine: 1,
          },
          {
            relPath: "guide.md",
            body: "![Wrong relative depth](../assets/diagram.svg)\n",
            bodyStartLine: 1,
          },
        ],
        assetsDir
      );

      expect(badRes.errors.some((e: string) => e.includes("non-empty descriptive alt text"))).toBe(
        true
      );
      expect(badRes.errors.some((e: string) => e.includes("Missing image asset"))).toBe(true);
      expect(badRes.errors.some((e: string) => e.includes("exceeds size budget"))).toBe(true);
      expect(badRes.errors.some((e: string) => e.includes("Disallowed image extension"))).toBe(
        true
      );
      expect(badRes.errors.some((e: string) => e.includes("wrong relative depth"))).toBe(true);
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true });
    }
  });
});

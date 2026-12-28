import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const DEFAULT_SNIPPETS_DIR = path.join(REPO_ROOT, "docs-snippets");
const DOCS_VERSION = "0.5.5";

const TIER2_EXEC_MODES = new Set([
  "python",
  "headless-python",
  "cli",
  "cli-smoke-gpu",
  "plugin",
  "config-opt",
  "config-batch",
]);

const REGION_START_RE =
  /^\s*(?:#|\/\/|\/\*|<!--)\s*region\s+([A-Za-z0-9_.:-]+)\s*(?:\*\/|-->)?\s*$/;
const REGION_END_RE =
  /^\s*(?:#|\/\/|\/\*|<!--)\s*endregion(?:\s+([A-Za-z0-9_.:-]+))?\s*(?:\*\/|-->)?\s*$/;
const DOC_ASSET_URL_RE = /^(?:\.\.?\/)+assets\/([A-Za-z0-9._/-]+)$/;

/**
 * Resolve the site base URL prefix matching astro.config.mjs so rewritten doc asset
 * paths work identically on custom domains ("/") and fork subpaths ("/<repo>/").
 * @param {string} [overrideBase]
 * @returns {string}
 */
export function resolveBasePrefix(overrideBase) {
  const override = overrideBase ?? process.env.BASE_PATH;
  if (override) {
    const withLead = override.startsWith("/") ? override : `/${override}`;
    return withLead.endsWith("/") ? withLead : `${withLead}/`;
  }

  const repo = process.env.GITHUB_REPOSITORY;
  if (repo) {
    const name = repo.split("/")[1] ?? "";
    return name.endsWith(".github.io") ? "/" : `/${name}/`;
  }

  return "/";
}

/**
 * Rewrite a relative doc asset image URL (`../assets/<file>` or `./assets/<file>`)
 * into `<basePrefix>static/docs/<file>`, rejecting any path traversal.
 * Returns null if `url` is not a relative docs asset path.
 * @param {string | null | undefined} url
 * @param {string} basePrefix
 * @param {string} fileLabel
 * @returns {string | null}
 */
export function rewriteDocAssetUrl(url, basePrefix, fileLabel) {
  if (!url || typeof url !== "string") return null;
  const match = url.match(DOC_ASSET_URL_RE);
  if (!match) return null;

  const rel = match[1];
  const segments = rel.split("/");
  if (segments.some((seg) => seg === "" || seg === "." || seg === "..")) {
    throw new Error(`Invalid doc asset path "${url}" in ${fileLabel}: path traversal is not allowed.`);
  }
  return `${basePrefix}static/docs/${rel}`;
}

/**
 * Render a standalone documentation figure using the shared `.prose .article-figure` styling.
 * @param {string} src
 * @param {string} alt
 * @param {string | null | undefined} title
 * @returns {string}
 */
function renderFigureHtml(src, alt, title) {
  const safeSrc = escapeHtml(src);
  const safeAlt = escapeHtml(alt || "");
  const titleAttr = title ? ` title="${escapeHtml(title)}"` : "";
  const captionText = (alt || "").trim();
  const captionHtml = captionText ? `<figcaption>${escapeHtml(captionText)}</figcaption>` : "";
  return `<figure class="article-figure"><img src="${safeSrc}" alt="${safeAlt}"${titleAttr} loading="lazy" decoding="async" />${captionHtml}</figure>`;
}

/**
 * Check if a paragraph node contains only a single image (ignoring whitespace-only text nodes).
 * @param {any} node
 * @returns {any | null}
 */
function getStandaloneImage(node) {
  if (!node || node.type !== "paragraph" || !Array.isArray(node.children)) return null;
  const meaningful = node.children.filter(
    (child) => !(child && child.type === "text" && typeof child.value === "string" && child.value.trim() === ""),
  );
  if (meaningful.length === 1 && meaningful[0]?.type === "image") {
    return meaningful[0];
  }
  return null;
}

/**
 * Parse key="value", key='value', or key=value pairs from a Markdown code fence info/meta string.
 * @param {string | null | undefined} meta
 * @returns {Record<string, string>}
 */
export function parseFenceMeta(meta) {
  /** @type {Record<string, string>} */
  const attrs = {};
  if (!meta) return attrs;

  const re = /([A-Za-z0-9_-]+)=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)'|([^\s]+))/g;
  let match;
  while ((match = re.exec(meta)) !== null) {
    const key = match[1];
    const raw = match[2] ?? match[3] ?? match[4] ?? "";
    attrs[key] = raw.replace(/\\(["'\\])/g, "$1");
  }
  return attrs;
}

/**
 * Strip common leading indentation and trim leading/trailing blank lines.
 * @param {string[]} lines
 * @returns {string}
 */
function normalizeExtractedLines(lines) {
  let start = 0;
  let end = lines.length;
  while (start < end && lines[start].trim() === "") start += 1;
  while (end > start && lines[end - 1].trim() === "") end -= 1;

  const trimmed = lines.slice(start, end);
  let minIndent = Infinity;
  for (const line of trimmed) {
    if (line.trim() === "") continue;
    const indent = line.match(/^(\s*)/)?.[1].length ?? 0;
    if (indent < minIndent) minIndent = indent;
  }

  if (!Number.isFinite(minIndent) || minIndent === 0) {
    return trimmed.join("\n");
  }
  return trimmed.map((line) => (line.trim() === "" ? "" : line.slice(minIndent))).join("\n");
}

/**
 * Remove `# region ...` / `# endregion ...` (and `//`, `/*`, `<!--` variants) from full-file content.
 * @param {string} source
 * @returns {string}
 */
export function stripRegionMarkers(source) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  const filtered = lines.filter((line) => !REGION_START_RE.test(line) && !REGION_END_RE.test(line));
  return normalizeExtractedLines(filtered);
}

/**
 * Extract lines inside a named region marker.
 * @param {string} source
 * @param {string} regionName
 * @param {string} snippetLabel
 * @returns {string}
 */
export function extractRegion(source, regionName, snippetLabel) {
  const lines = source.replace(/\r\n/g, "\n").split("\n");
  /** @type {string[]} */
  const collected = [];
  let inRegion = false;
  let found = false;

  for (const line of lines) {
    const startMatch = line.match(REGION_START_RE);
    if (startMatch) {
      if (startMatch[1] === regionName) {
        if (inRegion) {
          throw new Error(`Nested duplicate region "${regionName}" in snippet "${snippetLabel}".`);
        }
        inRegion = true;
        found = true;
      }
      continue;
    }

    const endMatch = line.match(REGION_END_RE);
    if (endMatch) {
      if (inRegion && (!endMatch[1] || endMatch[1] === regionName)) {
        inRegion = false;
        break;
      }
      continue;
    }

    if (inRegion) {
      collected.push(line);
    }
  }

  if (!found) {
    throw new Error(`Region "${regionName}" not found in snippet "${snippetLabel}".`);
  }
  if (inRegion) {
    throw new Error(`Unclosed region "${regionName}" in snippet "${snippetLabel}".`);
  }
  return normalizeExtractedLines(collected);
}

/**
 * @param {string} value
 * @returns {string}
 */
function escapeHtml(value) {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

const SHIKI_LANG_ALIASES = {
  rml: "xml",
  rcss: "css",
  slang: "hlsl",
};

/**
 * Format code fence language for display.
 * @param {string | null | undefined} lang
 * @returns {string}
 */
function formatLangLabel(lang) {
  if (!lang) return "code";
  const normalized = lang.toLowerCase();
  const labels = {
    bash: "bash",
    sh: "sh",
    shell: "shell",
    python: "python",
    py: "python",
    json: "json",
    toml: "toml",
    glsl: "glsl",
    xml: "xml",
    rml: "rml",
    css: "css",
    rcss: "rcss",
    yaml: "yaml",
    text: "text",
  };
  return labels[normalized] ?? normalized;
}

/**
 * Derive a truthful default run command for a backed snippet.
 * @param {string} snippet
 * @param {string | undefined} execMode
 * @returns {string}
 */
function defaultRunCommand(snippet, execMode) {
  if (execMode && TIER2_EXEC_MODES.has(execMode)) {
    return `pnpm docs:run --only ${snippet}`;
  }
  return "pnpm docs:verify";
}

/**
 * Build an SSR-visible self-contained header block right before the Shiki `<pre>`.
 * `DocsLayout.astro` progressively enhances it into a unified framed code block
 * with working Copy Code and Copy Run Command buttons.
 *
 * @param {{
 *   lang: string;
 *   snippet?: string;
 *   region?: string;
 *   exec?: string;
 *   check?: string;
 *   title?: string;
 *   runCmd?: string;
 *   reason?: string;
 *   version: string;
 * }} meta
 * @returns {string}
 */
function renderHeaderHtml(meta) {
  const isBacked = Boolean(meta.snippet);
  const isExec = isBacked && Boolean(meta.exec && TIER2_EXEC_MODES.has(meta.exec));
  const isVerified = (isBacked && !isExec) || Boolean(meta.check && meta.check !== "none");

  const displayTitle = meta.title || meta.snippet || formatLangLabel(meta.lang);
  const showPathChip = Boolean(meta.snippet && meta.title && meta.title !== meta.snippet);
  const langLabel = formatLangLabel(meta.lang);
  const showLangChip = Boolean(langLabel && langLabel.toLowerCase() !== displayTitle.toLowerCase());

  const badgeHtml = isExec
    ? `<span class="doc-snippet-badge doc-snippet-badge--exec" title="Executed against LichtFeld Studio v${escapeHtml(meta.version)}">Executable · v${escapeHtml(meta.version)}</span>`
    : isVerified
      ? `<span class="doc-snippet-badge doc-snippet-badge--verified" title="Statically verified against v${escapeHtml(meta.version)} manifests and stubs">Verified · v${escapeHtml(meta.version)}</span>`
      : "";

  const runBtnHtml = meta.runCmd
    ? `<button type="button" class="doc-snippet-btn doc-snippet-btn--run" data-doc-copy-run aria-label="Copy run command" title="${escapeHtml(meta.runCmd)}"><span class="doc-snippet-btn__label">Copy run</span></button>`
    : "";

  const copyBtnHtml = `<button type="button" class="doc-snippet-btn doc-snippet-btn--copy" data-doc-copy-code aria-label="Copy code"><span class="doc-snippet-btn__label">Copy</span></button>`;

  const dataAttrs = [
    'class="doc-snippet-header"',
    'data-doc-snippet-header="true"',
    `data-lang="${escapeHtml(langLabel)}"`,
    meta.snippet ? `data-snippet="${escapeHtml(meta.snippet)}"` : "",
    meta.region ? `data-region="${escapeHtml(meta.region)}"` : "",
    meta.exec ? `data-exec="${escapeHtml(meta.exec)}"` : "",
    meta.check ? `data-check="${escapeHtml(meta.check)}"` : "",
    meta.title ? `data-title="${escapeHtml(meta.title)}"` : "",
    meta.runCmd ? `data-run-cmd="${escapeHtml(meta.runCmd)}"` : "",
    meta.reason ? `data-reason="${escapeHtml(meta.reason)}"` : "",
  ]
    .filter(Boolean)
    .join(" ");

  const pathChipHtml = showPathChip
    ? `<code class="doc-snippet-header__path">${escapeHtml(meta.snippet ?? "")}</code>`
    : "";
  const langChipHtml = showLangChip
    ? `<span class="doc-snippet-header__lang">${escapeHtml(langLabel)}</span>`
    : "";

  return `<div ${dataAttrs}><div class="doc-snippet-header__meta"><span class="doc-snippet-header__title">${escapeHtml(displayTitle)}</span>${pathChipHtml}${langChipHtml}</div><div class="doc-snippet-header__actions">${badgeHtml}${runBtnHtml}${copyBtnHtml}</div></div>`;
}

/**
 * Remark plugin that resolves `snippet="..."` executable code fences from `docs-snippets/`,
 * emits SSR-visible verification/execution metadata headers before highlighted code blocks,
 * rewrites relative `../assets/...` / `./assets/...` image URLs to `<base>static/docs/...`,
 * and wraps standalone doc images in semantic `.article-figure` elements.
 *
 * @param {{ snippetsDir?: string; version?: string; basePath?: string }} [options]
 */
export default function remarkDocSnippets(options = {}) {
  const snippetsDir = path.resolve(options.snippetsDir ?? DEFAULT_SNIPPETS_DIR);
  const version = options.version ?? DOCS_VERSION;
  const basePrefix = resolveBasePrefix(options.basePath);

  /**
   * @param {any} tree
   * @param {any} file
   */
  return function transform(tree, file) {
    const fileLabel = file?.path ?? file?.history?.[0] ?? "<unknown markdown>";

    // The upstream v0.5.5 guide describes portable build layouts but its
    // GitHub release only hosts source archives. Keep the synced Markdown
    // intact and point readers of this specific instruction to the web store.
    if (fileLabel.replaceAll("\\", "/").endsWith("/getting-started/index.md")) {
      const install = tree.children.find(
        (node) => node.type === "paragraph" &&
          node.children.some((part) => part.url === "https://github.com/MrNeRF/LichtFeld-Studio/releases/tag/v0.5.5") &&
          node.children.some((part) => part.value?.includes("portable archive for Linux or Windows")),
      );
      if (install) {
        install.children = [
          { type: "text", value: "For Windows, " },
          {
            type: "link",
            url: `${basePrefix}download/`,
            children: [{ type: "text", value: "buy the Windows binaries or sign in" }],
          },
          { type: "text", value: " and download the archive from your portal dashboard. For Linux, " },
          {
            type: "link",
            url: "#building-from-source",
            children: [{ type: "text", value: "build from source" }],
          },
          { type: "text", value: ". If you have a portable package, unpack it into a dedicated folder." },
        ];
      }
    }

    /**
     * @param {any} node
     */
    function visit(node) {
      if (!node || !Array.isArray(node.children)) return;

      for (let i = 0; i < node.children.length; i += 1) {
        const child = node.children[i];

        const standaloneImg = getStandaloneImage(child);
        if (standaloneImg) {
          const rewritten = rewriteDocAssetUrl(standaloneImg.url, basePrefix, fileLabel);
          const isDocsFile = /[/\\](?:src[/\\]content[/\\]docs|docs[/\\]site)[/\\]/.test(fileLabel);
          if (rewritten || isDocsFile) {
            const finalSrc = rewritten ?? standaloneImg.url;
            node.children[i] = {
              type: "html",
              value: renderFigureHtml(finalSrc, standaloneImg.alt ?? "", standaloneImg.title),
            };
          }
          continue;
        }

        if (child && child.type === "image") {
          const rewritten = rewriteDocAssetUrl(child.url, basePrefix, fileLabel);
          if (rewritten) {
            child.url = rewritten;
          }
          continue;
        }

        if (child && child.type === "code") {
          const attrs = parseFenceMeta(child.meta);
          const hasSnippet = Boolean(attrs.snippet);
          const hasDocMeta = Boolean(hasSnippet || attrs.exec || attrs.check || attrs.title || attrs.run);

          if (hasSnippet) {
            const relSnippet = attrs.snippet.replace(/^\/+/, "");
            const resolvedPath = path.resolve(snippetsDir, relSnippet);
            const relCheck = path.relative(snippetsDir, resolvedPath);
            if (relCheck.startsWith("..") || path.isAbsolute(relCheck)) {
              throw new Error(
                `Invalid snippet path "${attrs.snippet}" in ${fileLabel}: escapes snippets directory ${snippetsDir}`,
              );
            }
            if (!fs.existsSync(resolvedPath) || !fs.statSync(resolvedPath).isFile()) {
              throw new Error(
                `Missing executable doc snippet "${attrs.snippet}" referenced in ${fileLabel} (expected at ${resolvedPath}).`,
              );
            }

            const rawContent = fs.readFileSync(resolvedPath, "utf8");
            child.value = attrs.region
              ? extractRegion(rawContent, attrs.region, attrs.snippet)
              : stripRegionMarkers(rawContent);
          }

          const displayLang = child.lang ?? "";
          if (displayLang && SHIKI_LANG_ALIASES[displayLang.toLowerCase()]) {
            child.lang = SHIKI_LANG_ALIASES[displayLang.toLowerCase()];
          }

          if (hasDocMeta) {
            const runCmd = attrs.run || (hasSnippet ? defaultRunCommand(attrs.snippet, attrs.exec) : undefined);
            const headerNode = {
              type: "html",
              value: renderHeaderHtml({
                lang: displayLang,
                snippet: attrs.snippet,
                region: attrs.region,
                exec: attrs.exec,
                check: attrs.check,
                title: attrs.title,
                runCmd,
                reason: attrs.reason,
                version,
              }),
            };
            node.children.splice(i, 0, headerNode);
            i += 1;
          }
          continue;
        }

        visit(child);
      }
    }

    visit(tree);
  };
}

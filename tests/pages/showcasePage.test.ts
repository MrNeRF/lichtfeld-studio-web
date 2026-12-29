import { existsSync, readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";

const source = (path: string) => readFileSync(path, "utf8");
const page = source("src/pages/showcase.astro");
const scripts = ["controller", "render", "feed", "bridge"]
  .map((name) => source(`src/script/showcase/${name}.ts`))
  .join("\n");

describe("live showcase page", () => {
  it("hands the configured feed to the client and contains no legacy gallery", () => {
    expect(page).toContain("import.meta.env.PUBLIC_PORTAL_SHOWCASE_URL || import.meta.env.PUBLIC_PORTAL_BASE_URL");
    expect(page).toContain("data-feed-url={feedUrl}");
    expect(page).toContain("data-canonical-url={canonicalShowcaseUrl}");
    expect(page).toContain("initShowcase(root)");
    expect(scripts).toContain("fetchShowcaseFeed(");
    expect(page + scripts).not.toMatch(
      /SHOWCASE_SCENES|artist-studio|nessundet-bru|botanics|<Splat|playcanvas|innerHTML|outerHTML|set:html|insertAdjacentHTML/i,
    );
    for (const path of ["public/static/artist-studio", "public/static/nessundet-bru", "src/constants/scenes.ts"]) {
      expect(existsSync(path)).toBe(false);
    }
  });
  it("keeps only the fullscreen actions on the player and clears the poster on readiness", () => {
    const player = page.slice(page.indexOf('id="player"'), page.indexOf('id="rail"'));
    expect(player).toContain('id="screen"');
    expect(player).toContain('id="browse"');
    for (const [id, label, title, path] of [
      ["fullscreen", "Enter fullscreen", "Fullscreen (F)", "M8 3H3v5M16 3h5v5M3 16v5h5M21 16v5h-5"],
      ["exit-fullscreen", "Exit fullscreen", "Exit fullscreen (Esc)", "M3 8h5V3M21 8h-5V3M8 21v-5H3M16 21v-5h5"],
    ]) {
      const button = player.slice(player.indexOf('id="' + id + '"')).split("</button>")[0];
      expect(page.split('id="' + id + '"')).toHaveLength(2);
      expect(button).toContain('class="stage-fullscreen-btn"');
      expect(button).toContain('aria-label="' + label + '"');
      expect(button).toContain('title="' + title + '"');
      if (id === "fullscreen") expect(button).toContain('aria-pressed="false"');
      expect(button).toMatch(/<svg\s+width="18"\s+height="18"[^>]*stroke="currentColor"[^>]*aria-hidden="true"/);
      expect(button).toContain('<path d="' + path + '"');
      expect(button).toContain(id === "fullscreen" ? "<span>Fullscreen</span>" : "<span>Exit fullscreen</span>");
    }
    for (const id of ["share", "standalone", "browse-toggle"]) {
      expect(player).not.toContain(`id="${id}"`);
      expect(page.indexOf(`id="${id}"`)).toBeGreaterThan(page.indexOf('id="rail"'));
    }
    expect(page).toMatch(/data-phase="ready"\] .scene-veil\s*\{[^}]*visibility: hidden;[^}]*pointer-events: none;/);
    expect(page).toContain('aria-live="polite"');
  });
  it("supports poster-first loading, responsive geometry and distinct gallery states", () => {
    expect(scripts).toContain("Explore in 3D");
    expect(scripts).toContain("IntersectionObserver");
    expect(scripts).toContain("No scenes published yet");
    expect(scripts).toContain("Gallery temporarily unavailable");
    expect(page).toContain("prefers-reduced-motion: reduce");
    const media = (query: string) => page.split("@media " + query + " {")[1].split("@media")[0];
    const desktop = media("(min-width: 1200px)");
    expect(desktop).toContain("grid-template-columns: minmax(0, 1fr) clamp(21rem, 26vw, 28rem)");
    expect(desktop).toContain("height: calc(100dvh - var(--nav-height))");
    expect(desktop).toContain("gap: 1.5rem");
    expect(desktop).toContain("grid-column: 1");
    expect(desktop).toContain("grid-column: 2");
    expect(desktop).toContain("scrollbar-gutter: stable");
    expect(desktop).toContain("padding: 1rem 1rem 1.25rem 0");
    expect(desktop).toContain("border-left: 0");
    const stacked = media("(max-width: 1199.98px)");
    expect(stacked).toMatch(
      /#showcase #player\s*\{\s*width: 100%;\s*height: clamp\(320px, 60dvh, 520px\);\s*aspect-ratio: auto;/,
    );
    expect(media("(max-width: 991.98px) and (orientation: landscape)")).toMatch(
      /#showcase #player\s*\{\s*height: calc\(100dvh - var\(--nav-height\)\);\s*aspect-ratio: auto;/,
    );
    expect(stacked).toMatch(
      /#showcase #browse\s*\{[^}]*position: fixed;[^}]*inset: var\(--nav-height\) 0 0 0;[^}]*z-index: 60;/,
    );
    expect(scripts).toContain('drawerMediaQuery = "(max-width: 1199.98px)"');
    expect(page).toContain('data-state="empty"');
    expect(page).toContain('data-state="error"');
  });
  it("keeps a single scene heading and the compact rail in reading order", () => {
    expect(page.match(/<h1\b/g)).toHaveLength(1);
    expect(page).toContain('<span class="kicker showcase-title__eyebrow">Interactive Scene</span>');
    expect(page).toContain('<h1 id="scene-title"></h1>');
    expect(page).not.toMatch(
      /scene-dateline|scene-tags|scene-actions|scene-stepper|scene-prev|scene-next|scene-counter|shortcuts-help|scene-size|size-info|id="(published|format)"/,
    );
    const ids = [
      "scene-title",
      "credit",
      "share",
      "share-fallback",
      "description",
      "description-toggle",
      "standalone",
      "more",
      "browse-toggle",
      "more-grid",
    ];
    const offsets = ids.map((id) => page.indexOf(`id="${id}"`));
    expect(offsets.every((offset, index) => offset >= 0 && (!index || offset > offsets[index - 1]))).toBe(true);
    expect(page).toContain('aria-labelledby="browse-heading"');
    expect(page).toContain('aria-controls="description"');
    expect(page).toContain('aria-label="Share scene"');
    expect(page).toContain('aria-label="Open in standalone viewer"');
    expect(page).toContain('aria-controls="browse"');
    expect(page).toContain("<span>Browse More Scenes</span>");
    expect(page).toContain("<span>Back to Current Scene</span>");
    expect(scripts).toContain('["kicker", "title", "description", "section-head", "card"]');
    expect(page).toMatch(/<noscript>[\s\S]*\.gallery-skeleton[\s\S]*display: none !important;[\s\S]*<\/noscript>/);
  });
  it("reserves the same title, credit, description and footer space across scenes", () => {
    const rule = (selector: string) =>
      page
        .split(selector + " {")
        .slice(1)
        .map((block) => block.split("}")[0])
        .join("\n");
    const heading = rule("#scene-title");
    expect(heading).toContain("height: calc(2 * 1.25em)");
    expect(heading).toContain("line-height: 1.25");
    expect(heading).toContain("-webkit-line-clamp: 2");
    expect(heading).toContain("overflow: hidden");
    expect(rule(".showcase-description__header")).toContain("min-height: 2.15rem");
    const credit = rule(".showcase-description__attribution");
    expect(credit).toContain("text-overflow: ellipsis");
    expect(credit).toContain("white-space: nowrap");
    const description = rule(".showcase-description__text");
    expect(description).toContain("height: calc(4 * 1.5em)");
    expect(description).toContain("line-height: 1.5");
    expect(description).toContain("overflow: hidden");
    expect(rule("#description.is-clamped")).toContain("-webkit-line-clamp: 4");
    expect(rule("#description.is-expanded")).toContain("height: auto");
    expect(rule("#description.is-expanded")).toContain("min-height: calc(4 * 1.5em)");
    expect(rule("#description.is-expanded")).toContain("overflow: visible");
    expect(page).not.toMatch(/^\s*\.scene-paragraph \+ \.scene-paragraph\s*\{/m);
    expect(rule(".scene-name")).toContain("height: calc(2 * 1.25em)");
    expect(rule(".scene-excerpt")).toContain("height: calc(2 * 1.5em)");
    expect(rule(".scene-excerpt")).toContain("height: calc(2 * 1.4em)");
    expect(rule(".scene-byline")).toContain("height: 1.35em");
    expect(page).not.toContain(".scene-byline:empty");
    expect(rule(".showcase-description__footer")).toContain("min-height: 1.5rem");
    expect(rule(".showcase-description__standalone")).toContain("margin-left: auto");
    expect(page).toMatch(
      /@media \(max-width: 991.98px\), \(pointer: coarse\)\s*\{[^{}]*#share,[^{}]*#browse-toggle,[^{}]*#browse-close\s*\{[^}]*min-height: 2.75rem;/,
    );
  });
  it("uses responsive 16:9 cards in both grids with a selected eye and reduced motion", () => {
    expect(page).not.toMatch(/112px|\.showcase-gallery\s*\{[^}]*display: none/);
    expect(page).toMatch(/\.scene-cover\s*\{[^}]*width: 100%;[^}]*aspect-ratio: 16 \/ 9;/);
    expect(page).toMatch(/\.scene-name,\s*\.scene-excerpt,[^{]+\{[^}]*-webkit-line-clamp: 2;/);
    expect(page).toMatch(/\.scene-card\[aria-pressed="true"\] .scene-selected-indicator\s*\{[^}]*opacity: 1;/);
    expect(page).toMatch(/prefers-reduced-motion: reduce[^@]*\.scene-card:hover\s*\{[^}]*transform: none;/);
    expect(page).toContain("repeat(auto-fit, minmax(min(100%, 15rem), 1fr))");
    expect(page).toContain("linear-gradient(180deg, rgba(7, 11, 20, 0.94), rgba(7, 11, 20, 0.98))");
    const grids = [...page.matchAll(/\.showcase-gallery__grid\s*\{[^}]*grid-template-columns: ([^;]+);/g)];
    expect(grids.map((match) => match[1])).toEqual(["1fr", "repeat(2, 1fr)", "repeat(3, 1fr)", "1fr"]);
  });
  it("keeps the viewer and image embedding policies", () => {
    expect(scripts).toContain('image.crossOrigin = "anonymous"');
    expect(scripts).toContain('image.referrerPolicy = "no-referrer"');
    expect(scripts).toContain('"sandbox"');
    expect(scripts).toContain('frame.allow = "fullscreen"');
  });
  it("fills the entire stage in both enlarged modes without reserving a toolbar row", () => {
    expect(page).toMatch(
      /#player:fullscreen,\s*#showcase\[data-focus="true"\] #player\)\s*\{\s*width: 100%;\s*height: 100%;\s*aspect-ratio: auto;/,
    );
    expect(page).toMatch(/#showcase\[data-focus="true"\] #player\s*\{[^}]*position: fixed;[^}]*height: 100dvh;/);
    expect(page).toMatch(
      /#showcase #screen,[^{]*#showcase #browse\s*\{\s*position: absolute;\s*inset: 0;\s*width: 100%;\s*height: 100%;/,
    );
    expect(page).not.toMatch(/grid-row: 2|grid-template-rows: auto minmax\(0, 1fr\)/);
    expect(page).toContain("env(safe-area-inset-bottom)");
    expect(page).not.toContain("calc(100% - 2.75rem)");
  });
  it("floats safe-area aware glass controls above the scene and hides them behind Browse", () => {
    const pill = page.split("#showcase .stage-fullscreen-btn {")[1].split("}")[0];
    for (const style of [
      "position: absolute",
      "top: max(0.75rem, env(safe-area-inset-top))",
      "right: max(0.75rem, env(safe-area-inset-right))",
      "z-index: 20",
      "min-height: 2.5rem",
      "color: #f7faff",
      "background: rgb(23 26 33 / 0.78)",
      "border: 1px solid rgb(255 255 255 / 0.16)",
      "border-radius: var(--radius-pill)",
      "backdrop-filter: blur(18px) saturate(1.35)",
      "box-shadow:",
    ]) {
      expect(pill).toContain(style);
    }
    expect(page).toMatch(
      /@media \(max-width: 991.98px\), \(pointer: coarse\)\s*\{\s*#showcase .stage-fullscreen-btn,[^{]*\{[^}]*min-height: 2.75rem;/,
    );
    expect(page).toContain("top: max(0.75rem, env(safe-area-inset-top))");
    expect(page).toContain("right: max(0.75rem, env(safe-area-inset-right))");
    const enlarged = ':is(#showcase #player:fullscreen, #showcase[data-focus="true"] #player)';
    for (const selector of [
      "#showcase #exit-fullscreen",
      '#showcase:not([data-state="ready"]) #fullscreen',
      '#showcase[data-view="browse"] .stage-fullscreen-btn',
      enlarged + " #fullscreen",
    ]) {
      expect(page.split(selector)[1].split("}")[0]).toContain("display: none");
    }
    const exitRule = page
      .replace(/\s+/g, " ")
      .split(enlarged + " #exit-fullscreen")[1]
      .split("}")[0];
    expect(exitRule).toContain('[data-state="ready"][data-view="player"]');
    expect(exitRule).toContain("display: inline-flex");
    expect(page).toMatch(/#showcase #browse\s*\{[^}]*z-index: 30;/);
    expect(page).toMatch(/#showcase #browse\s*\{[^}]*z-index: 60;/);
  });
  it("links to the gallery alongside private sharing on the homepage", () => {
    const share = source("src/components/home/HomeShare.astro");
    expect(share).toContain('withBase(base, "/showcase/")');
    expect(share).toContain("Explore the gallery");
    expect(share).toContain("Open my scenes");
    expect(share).toContain("Capture by Simon Bethke, CC BY-SA 4.0.");
    expect(share).toContain("Embed a shared scene on your website.");
    expect(share).not.toContain("Every link has an embed code");
    expect(share).toContain("Scenes stay private until you create a link or publish them in the public gallery.");
  });
});

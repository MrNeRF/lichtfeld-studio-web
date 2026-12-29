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
      /SHOWCASE_SCENES|artist-studio|nessundet-bru|botanics|<Splat|playcanvas|innerHTML|set:html|insertAdjacentHTML/i,
    );
    for (const path of ["public/static/artist-studio", "public/static/nessundet-bru", "src/constants/scenes.ts"]) {
      expect(existsSync(path)).toBe(false);
    }
  });
  it("keeps actions outside the player and clears the poster on readiness", () => {
    const player = page.slice(page.indexOf('id="player"'), page.indexOf('id="rail"'));
    expect(player).toContain('id="screen"');
    expect(player).toContain('id="browse"');
    for (const id of ["share", "fullscreen", "standalone", "browse-toggle"]) {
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
    expect(page).toContain("calc(100dvh - var(--nav-height))");
    expect(page).toContain("calc(100svh - var(--nav-height) - 2rem)");
    expect(page).toContain("calc(100svh - var(--nav-height) - 4.25rem)");
    expect(page).toContain('data-state="empty"');
    expect(page).toContain('data-state="error"');
  });
  it("keeps navigation, stored size, description and keyboard help in reading order", () => {
    const ids = [
      "scene-size",
      "share",
      "share-fallback",
      "scene-stepper",
      "description",
      "description-toggle",
      "more",
      "shortcuts-help",
    ];
    const offsets = ids.map((id) => page.indexOf(`id="${id}"`));
    expect(offsets.every((offset, index) => offset >= 0 && (!index || offset > offsets[index - 1]))).toBe(true);
    expect(page).toContain('aria-labelledby="browse-heading"');
    expect(page).toContain('aria-controls="description"');
    expect(page).toMatch(/<noscript>[\s\S]*\.gallery-skeleton[\s\S]*display: none !important;[\s\S]*<\/noscript>/);
    expect(page).toContain("grid-template-columns: 112px minmax(0, 1fr)");
    expect(page).toContain("@media (max-width: 991.98px), (pointer: coarse)");
    expect(scripts).toContain('image.crossOrigin = "anonymous"');
    expect(scripts).toContain('image.referrerPolicy = "no-referrer"');
    expect(scripts).toContain('"sandbox"');
    expect(scripts).toContain('frame.allow = "fullscreen"');
  });
  it("provides intrinsic fullscreen and focus toolbars with safe area insets", () => {
    expect(page).toMatch(
      /#player:fullscreen,\s*#showcase\[data-focus="true"\] #player\)\s*\{[^}]*grid-template-rows: auto minmax\(0, 1fr\)/,
    );
    expect(page).toContain("grid-row: 2");
    expect(page).toContain("env(safe-area-inset-top)");
    expect(page).toContain("env(safe-area-inset-bottom)");
    expect(page).not.toContain("calc(100% - 2.75rem)");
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

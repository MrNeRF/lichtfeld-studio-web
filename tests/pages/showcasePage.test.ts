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
      /SHOWCASE_SCENES|artist-studio|nessundet-bru|botanics|<Splat|playcanvas|innerHTML|set:html/i,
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
    expect(page).toContain('data-state="empty"');
    expect(page).toContain('data-state="error"');
  });
  it("links to the gallery alongside private sharing on the homepage", () => {
    const share = source("src/components/home/HomeShare.astro");
    expect(share).toContain('withBase(base, "/showcase/")');
    expect(share).toContain("Explore the gallery");
    expect(share).toContain("Scenes stay private until you create a link or publish them in the public gallery.");
  });
});

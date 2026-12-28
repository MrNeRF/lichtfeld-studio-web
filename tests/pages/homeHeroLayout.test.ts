import { existsSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { MOBILE_SPLAT_MEDIA_QUERY } from "@/constants/splat-viewer";
import { sceneDownloadSize } from "@/utils/sceneDownloadSize";

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const homePageSource = readSource("src/pages/index.astro");
const workflowSource = readSource("src/components/home/HomeWorkflow.astro");
const editorSource = readSource("src/components/home/HomeEditor.astro");
const shareSource = readSource("src/components/home/HomeShare.astro");
const downloadSource = readSource("src/pages/download.astro");

describe("homepage and purchase navigation", () => {
  it("gives the scene its own space above the headline on phones", () => {
    const mobile = homePageSource.slice(homePageSource.indexOf("@media (max-width: 767.98px)"));
    expect(homePageSource.indexOf('class="hero__splat"')).toBeLessThan(homePageSource.indexOf('class="hero__content'));
    expect(mobile).toMatch(/\.hero__splat\s*\{[^}]*position: relative;[^}]*height: clamp\(/);
    expect(mobile).toMatch(/\.hero__actions\s*\{[^}]*display: grid;/);
  });

  it("uses the Meihogen timelapse assets in the workflow section", () => {
    expect(homePageSource).toContain("<HomeWorkflow");
    expect(workflowSource).toContain("<video");
    expect(workflowSource).toContain("src={`${base}videos/meihogen-homepage.mp4`}");
    expect(workflowSource).toContain("poster={`${base}videos/meihogen-homepage-poster.jpg`}");
    expect(workflowSource).toContain('type="video/mp4"');
    expect(workflowSource).not.toContain("SmartVideo");
  });

  it("keeps LCP splat preview eager while reduced-motion users get manual video playback", () => {
    expect(homePageSource).toContain('previewLoading="eager"');
    expect(homePageSource).toContain('previewFetchPriority="high"');
    expect(workflowSource).toContain('window.matchMedia("(prefers-reduced-motion: reduce)")');
    expect(workflowSource).not.toMatch(/<video[^>]*\sautoplay/);
    expect(workflowSource).toContain('preload="none"');
    expect(workflowSource).toContain("video.controls = true;");
  });

  it("keeps the section anchors other pages and shared links point to", () => {
    const sources = [
      homePageSource,
      editorSource,
      workflowSource,
      readSource("src/components/home/HomeRelease.astro"),
      shareSource,
    ].join("\n");

    ["tour", "editor", "workflow", "share", "get", "portal-sponsors"].forEach((id) =>
      expect(sources).toContain(`id="${id}"`),
    );
  });

  it("sends links to sections that moved to their new pages", () => {
    expect(homePageSource).toContain('"#specs": "/download/#specs"');
    expect(readSource("src/components/download/Specs.astro")).toContain('id="specs"');
    expect(workflowSource).toContain('id="about-3dgs"');
    expect(workflowSource).toContain('withBase(base, "/what-is-gaussian-splatting/")');
    expect(existsSync(resolve(process.cwd(), "src/pages/what-is-gaussian-splatting.astro"))).toBe(true);
    expect(homePageSource).toContain('"#whats-new": "/blog/"');
    expect(homePageSource).toContain('"#community": "/contribute/"');
  });

  it("starts the main menu with a Home link", () => {
    expect(readSource("src/components/NavMenu.astro")).toContain(
      'const items = [\n  { label: "Home", href: withBase(base, "/") },',
    );
  });

  it("includes the Contribute destination in the main menu", () => {
    const navMenuSource = readSource("src/components/NavMenu.astro");

    expect(navMenuSource).toContain('{ label: "Contribute", href: withBase(base, "/contribute/") }');
    expect(existsSync(resolve(process.cwd(), "src/pages/contribute/index.astro"))).toBe(true);
  });

  it("offers every selection tool in the editor stage as an accessible tab", () => {
    expect(editorSource).toContain("SELECTION_TOOLS.map(");
    expect(editorSource).toContain('role="tablist"');
    expect(editorSource).toContain('role="tabpanel"');
    expect(editorSource).toContain("ArrowDown: index + 1");
    expect(editorSource).toContain("ArrowUp: index - 1");
  });

  it("keeps the purchase link outside the collapsible navigation on every page", () => {
    const header = readSource("src/components/Header.astro");
    expect(readSource("src/layouts/Layout.astro")).toContain("<Header");
    expect(header).toMatch(/<\/nav>\s*<BuyWindows[^>]*variant="nav"/);
    expect(header).toMatch(/\.site-header\s*\{[^}]*position: fixed;/);
    expect(readSource("src/components/NavMenu.astro")).toContain('withBase(base, "/download/")');
  });

  it("links paid builds directly to signup and keeps the free source option available", () => {
    const buy = readSource("src/components/BuyWindows.astro");
    expect(buy).toContain("Buy Windows build");
    expect(buy).toContain("href={LICHTFELD_SIGNUP_URL}");
    expect(buy).toContain("from ${SOFTWARE_APP.offers.price}");
    expect(homePageSource).toMatch(/<BuyWindows[^>]*placement="home_hero"[^>]*showPrice/);
    expect(homePageSource).toContain("href={ROUTES.download}");
    expect(downloadSource).toContain('<BuyWindows placement="download_options"');
    expect(downloadSource).toContain("href={GITHUB_REPO_URL}");
    expect(readSource("src/pages/gaussian-splat-editor.astro")).toContain('<BuyWindows placement="editor_hero"');
  });

  it("says that the web space comes with a paid portal account", () => {
    expect(shareSource).toContain(
      "{PORTAL_WEB_SPACE} included with every portal account, from ${SOFTWARE_APP.offers.price}.",
    );
    expect(existsSync(resolve(process.cwd(), "public/static/home/shared-splat.webp"))).toBe(true);
    expect(downloadSource).toContain('id="account"');
  });

  it("shows phones a still picture and loads the 3D scene only on a tap", () => {
    const splatSource = readSource("src/components/Splat.astro");

    expect(homePageSource).toContain("loadOnTapOnMobile={true}");
    expect(homePageSource).toContain("static/botanics/preview-phone.webp");
    expect(statSync(resolve(process.cwd(), "public/static/botanics/preview-phone.webp")).size).toBeLessThan(200_000);

    // The viewer must stay a separate download: only its types may be imported up front.
    expect(splatSource).toContain('await import("../script/splat/SuperSplatViewer")');
    expect(splatSource).not.toMatch(/import \{[^}]*\} from "\.\.\/script\/splat\/SuperSplatViewer"/);

    // CSS cannot read the constant, so the literal condition has to match it.
    expect(splatSource).toContain(`@media ${MOBILE_SPLAT_MEDIA_QUERY} {`);
    expect(homePageSource).toContain("window.matchMedia(MOBILE_SPLAT_MEDIA_QUERY)");
  });

  it("states the size of the scene a tap downloads", () => {
    expect(homePageSource).toContain('const HERO_SCENE_SIZE = sceneDownloadSize("botanics");');
    expect(sceneDownloadSize("botanics")).toBe("14 MB");
  });

  it("reports scene loading in the hero chip instead of the viewer's own panel", () => {
    expect(homePageSource).toContain('class="hero__scene-cue" data-state="loading"');
    expect(homePageSource).toContain(".hero :global(.splat-loading .splat-loading__panel)");
    expect(homePageSource).toContain("SPLAT_EVT_FALLBACK");
  });
});

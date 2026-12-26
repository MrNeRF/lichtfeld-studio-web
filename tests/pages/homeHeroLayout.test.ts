import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { MOBILE_SPLAT_MEDIA_QUERY } from "@/constants/splat-viewer";

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const homePageSource = readSource("src/pages/index.astro");
const workflowSource = readSource("src/components/home/HomeWorkflow.astro");
const editorSource = readSource("src/components/home/HomeEditor.astro");
const shareSource = readSource("src/components/home/HomeShare.astro");
const downloadSource = readSource("src/pages/download.astro");

describe("homepage hero tablet layout", () => {
  it("keeps the hero compact across tablet and phone breakpoints", () => {
    expect(homePageSource).toContain("min-height: clamp(345px, 46vh, 600px);");
    expect(homePageSource).toContain("@media (min-width: 768px)");
    expect(homePageSource).toContain("@media (min-width: 992px) and (max-height: 840px)");
    expect(homePageSource).toContain("min-height: min(470px, calc(100svh - var(--nav-height) - 1.4rem));");
    expect(homePageSource).toContain(
      ".hero__content .container {\n      max-width: 72rem;\n      --hero-tablet-stack-width: 27rem;\n      --hero-tablet-cue-width: 10.75rem;",
    );
    expect(homePageSource).toContain(
      ".hero__stack {\n      width: min(100%, var(--hero-tablet-stack-width));\n      max-width: min(100%, var(--hero-tablet-stack-width));",
    );
    expect(homePageSource).toContain(
      "@media (max-width: 991.98px) {\n    .hero__actions {\n      gap: 0.5rem;\n    }\n\n    .hero__release-actions {\n      grid-template-columns: 1fr;\n      max-width: none;",
    );
    expect(homePageSource).toContain(
      "@media (min-width: 992px) {\n    .hero__actions {\n      gap: 0.5rem;\n    }\n\n    .hero__release-actions {\n      grid-template-columns: 1fr;\n      max-width: none;",
    );
    expect(homePageSource).toContain(
      ".hero__release-actions {\n      grid-template-columns: 1fr;\n      max-width: none;",
    );
    expect(homePageSource).not.toContain("min-height: min(710px, calc(100svh - var(--nav-height) + 1rem));");
    expect(homePageSource).toContain(".hero__stack {\n      width: min(100%, 24rem);");
    expect(homePageSource).toContain(".hero__scene-cue {\n      position: static;\n      width: min(100%, 24rem);");
    expect(homePageSource).toContain("@media (max-width: 575.98px)");
    expect(homePageSource).not.toContain("min-height: min(645px, calc(100svh - var(--nav-height) + 0.5rem));");
    expect(homePageSource).toContain(".hero__stack {\n      width: 100%;");
    expect(homePageSource).toContain(".hero__scene-cue {\n      width: 100%;\n      max-width: 100%;");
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
    expect(homePageSource).toContain('"#about-3dgs": "/what-is-gaussian-splatting/"');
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

  it("shows the price on the Windows card and leads to the download page", () => {
    expect(homePageSource).toContain("From {windowsPrice}");
    expect(homePageSource).toContain("const windowsPrice = `$${SOFTWARE_APP.offers.price}`;");
    expect(homePageSource).toContain("href={ROUTES.download}");
    expect(downloadSource).toContain("href={LICHTFELD_SIGNUP_URL}");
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
    expect(homePageSource).toContain(`@media ${MOBILE_SPLAT_MEDIA_QUERY} {`);
  });

  it("states the size of the scene a tap downloads", () => {
    const sceneDirectory = resolve(process.cwd(), "public/static/botanics");
    const sceneBytes = readdirSync(sceneDirectory)
      .filter((file) => !file.startsWith("preview"))
      .reduce((total, file) => total + statSync(resolve(sceneDirectory, file)).size, 0);
    const viewerBytes = 460_000; // gzipped

    expect(homePageSource).toContain(
      `const HERO_SCENE_SIZE = "${Math.round((sceneBytes + viewerBytes) / 1_000_000)} MB";`,
    );
  });

  it("reports scene loading in the hero chip instead of the viewer's own panel", () => {
    expect(homePageSource).toContain('class="hero__scene-cue" data-state="loading"');
    expect(homePageSource).toContain(".hero :global(.splat-loading .splat-loading__panel)");
    expect(homePageSource).toContain("SPLAT_EVT_FALLBACK");
  });
});

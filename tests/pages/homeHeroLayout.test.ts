import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

const readSource = (path: string) => readFileSync(resolve(process.cwd(), path), "utf8");
const homePageSource = readSource("src/pages/index.astro");
const workflowSource = readSource("src/components/home/HomeWorkflow.astro");
const editorSource = readSource("src/components/home/HomeEditor.astro");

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
    expect(homePageSource).toContain("@media (min-width: 576px) and (max-width: 767.98px)");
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
      readSource("src/components/home/HomeSpecs.astro"),
    ].join("\n");

    ["tour", "editor", "workflow", "specs", "whats-new", "about-3dgs", "community", "portal-sponsors", "get"].forEach(
      (id) => expect(sources).toContain(`id="${id}"`),
    );
  });

  it("offers every selection tool in the editor stage as an accessible tab", () => {
    expect(editorSource).toContain("SELECTION_TOOLS.map(");
    expect(editorSource).toContain('role="tablist"');
    expect(editorSource).toContain('role="tabpanel"');
    expect(editorSource).toContain("ArrowDown: index + 1");
    expect(editorSource).toContain("ArrowUp: index - 1");
  });

  it("shows the price on the Windows card and sends new users to sign-up", () => {
    expect(homePageSource).toContain("From {windowsPrice}");
    expect(homePageSource).toContain("const windowsPrice = `$${SOFTWARE_APP.offers.price}`;");
    expect(homePageSource).toContain("href={LICHTFELD_SIGNUP_URL}");
  });

  it("reports scene loading in the hero chip instead of the viewer's own panel", () => {
    expect(homePageSource).toContain('class="hero__scene-cue" data-state="loading"');
    expect(homePageSource).toContain(".hero :global(.splat-loading .splat-loading__panel)");
    expect(homePageSource).toContain("SPLAT_EVT_FALLBACK");
  });
});

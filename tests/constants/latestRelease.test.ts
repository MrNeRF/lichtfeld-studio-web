import { existsSync, readFileSync } from "node:fs";
import { resolve } from "node:path";

import { describe, expect, it } from "vitest";

import { SOFTWARE_APP } from "@/config/site.config";
import { LATEST_RELEASE } from "@/constants/project";

describe("latest release", () => {
  const postPath = resolve(process.cwd(), `src/content/blog/${LATEST_RELEASE.postSlug}.md`);

  it("has a release post about the same version and video", () => {
    expect(existsSync(postPath)).toBe(true);

    const post = readFileSync(postPath, "utf8");
    expect(post).toContain(`v${LATEST_RELEASE.version}`);
    expect(post).toContain(`/embed/${LATEST_RELEASE.videoId}`);
    expect(post).toContain("category: Release Notes");
  });

  it("serves the video still from the site itself", () => {
    expect(existsSync(resolve(process.cwd(), "public", LATEST_RELEASE.videoStill))).toBe(true);
  });

  it("is the fallback version in the structured data", () => {
    expect(SOFTWARE_APP.softwareVersion).toBe(LATEST_RELEASE.version);
  });
});

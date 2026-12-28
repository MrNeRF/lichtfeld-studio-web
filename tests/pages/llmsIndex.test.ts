import { describe, expect, it, vi } from "vitest";
import { GET } from "@/pages/llms.txt";
import { SOFTWARE_APP } from "@/config/site.config";
import { GITHUB_REPO_URL, LATEST_RELEASE, LICHTFELD_SIGNUP_URL } from "@/constants/project";

vi.mock("astro:content", () => ({
  getCollection(collection: string, filter?: (entry: { data: { draft: boolean } }) => boolean) {
    if (collection === "docs") {
      return [
        { slug: "reference/cli", data: { title: "CLI", section: "reference", description: "Command reference" } },
      ];
    }
    const posts = [
      { slug: "private", data: { draft: true, title: "Unpublished", date: new Date() } },
      { slug: "post", data: { draft: false, title: "New release", summary: "News", date: new Date("2026-11-01") } },
    ];
    return filter ? posts.filter(filter) : posts;
  },
}));

describe("public AI-readable index", () => {
  it("publishes current offers, documentation, and dated articles while excluding drafts", async () => {
    const response = await GET({ site: new URL("https://example.org/") } as Parameters<typeof GET>[0]);
    expect(response.headers.get("Content-Type")).toContain("text/plain");
    const output = await response.text();
    expect(output).toContain(LICHTFELD_SIGNUP_URL);
    expect(output).toContain(GITHUB_REPO_URL);
    expect(output).toContain(`${SOFTWARE_APP.offers.priceCurrency} ${SOFTWARE_APP.offers.price}`);
    expect(output).toContain(SOFTWARE_APP.offers.releaseLine);
    expect(output).toContain(`https://example.org/blog/${LATEST_RELEASE.postSlug}/`);
    expect(output).toContain("https://example.org/docs/reference/cli/");
    expect(output).toContain("https://example.org/blog/post/");
    expect(output).toContain("2026-11-01");
    expect(output).not.toContain("Unpublished");
    expect(output).not.toContain("undefined");
  });
});

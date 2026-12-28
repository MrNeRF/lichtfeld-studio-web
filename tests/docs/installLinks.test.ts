import { expect, it } from "vitest";
import remarkDocSnippets from "../../src/plugins/remark-doc-snippets.mjs";

it("directs v0.5.5 binary downloads to the website without rewriting release notes", () => {
  const release = {
    type: "link",
    url: "https://github.com/MrNeRF/LichtFeld-Studio/releases/tag/v0.5.5",
    children: [{ type: "text", value: "GitHub Releases" }],
  };
  const install = {
    type: "paragraph",
    children: [{ type: "text", value: " portable archive for Linux or Windows from " }, release],
  };
  const notes = { type: "paragraph", children: [release] };
  const transform = remarkDocSnippets({ basePath: "/preview/" });
  transform({ type: "root", children: [install, notes] }, { path: "/project/src/content/docs/getting-started/index.md" });
  expect(install.children).toContainEqual(expect.objectContaining({ type: "link", url: "/preview/download/" }));
  expect(install.children).toContainEqual(expect.objectContaining({ type: "link", url: "#building-from-source" }));
  expect(notes.children).toEqual([release]);
});

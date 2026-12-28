import type { APIRoute } from "astro";
import { getCollection } from "astro:content";
import { DOCS_SECTIONS, DOCS_VERSION, SITE, SOFTWARE_APP } from "@/config/site.config";
import {
  EDITING_PLAYLIST_URL,
  GITHUB_REPO_URL,
  LATEST_RELEASE,
  LICHTFELD_PORTAL_URL,
  LICHTFELD_SIGNUP_URL,
  PORTAL_WEB_SPACE,
} from "@/constants/project";
import { withBase } from "@/utils/navigation";

/** A plain-text guide to the same public pages, release and offers visitors see. */
export const GET: APIRoute = async ({ site }) => {
  const url = (path: string) => new URL(withBase(import.meta.env.BASE_URL, path), site).href;
  const [guides, posts] = await Promise.all([getCollection("docs"), getCollection("blog", ({ data }) => !data.draft)]);
  const { price, priceCurrency, releaseLine } = SOFTWARE_APP.offers;
  const docs = DOCS_SECTIONS.flatMap((section) =>
    guides
      .filter(({ data }) => data.section === section.id)
      .sort((a, b) => a.data.order - b.data.order)
      .map(({ slug, data }) => `- [${data.title}](${url(`/docs/${slug}/`)}) — ${data.summary ?? data.description}`),
  );
  const published = posts
    .sort((a, b) => b.data.date.getTime() - a.data.date.getTime())
    .map(
      ({ slug, data }) =>
        `- [${data.title}](${url(`/blog/${slug}/`)}) — ${data.date.toISOString().slice(0, 10)}. ${data.summary}`,
    );

  const index = `# ${SITE.name}

> LichtFeld Studio is an open-source desktop application for 3D Gaussian splatting (3DGS). It tracks cameras, trains 3D and animated 4D scenes, edits existing splats and renders them locally on NVIDIA GPUs.

The current release is [v${LATEST_RELEASE.version}](${url(`/blog/${LATEST_RELEASE.postSlug}/`)}). Capture inputs include standard, fisheye and 360° video, COLMAP or OPF datasets and LiDAR. The editor opens PLY, SOG, SSOG, SPZ, GLB, RAD, USD, ASOG, TRiGS and LCC2. Exports include a standalone HTML viewer.

## Downloads and requirements

- [Compare downloads](${url(SOFTWARE_APP.downloadUrl)}) — Check GPU support, installation options, formats and updates.
- [Buy Windows binaries](${LICHTFELD_SIGNUP_URL}) — Standard access starts at ${priceCurrency} ${price} once for ${releaseLine} releases. An NVIDIA RTX 20 series GPU or newer is required. Create an account, verify your email and pay to download from the dashboard.
- [Member sign-in](${LICHTFELD_PORTAL_URL}/) — Dashboard downloads and ${PORTAL_WEB_SPACE} of web space for sharing scenes in beta.
- [Source code](${GITHUB_REPO_URL}) — Free under GPLv3. Build locally for Windows or Linux with CUDA 12.8 or newer and an NVIDIA GTX 16 series GPU or newer.

## Gaussian splatting

- [LichtFeld Studio](${url("/")}) — Training, editing, sharing and automation.
- [What is Gaussian splatting?](${url("/what-is-gaussian-splatting/")}) — How 3DGS works, from video capture to a trained scene.
- [Gaussian splat editor](${url("/gaussian-splat-editor/")}) — Select, delete, remove floaters, crop, scale, align and export.
- [Editing tutorials](${EDITING_PLAYLIST_URL}) — Seven videos covering navigation through publishing.
- [Interactive gallery](${url("/showcase/")}) — Explore scenes in a browser.
- [Python plugins](${url("/plugins/")}) — Search plugins and check version compatibility.
- [Plugin registry](${url("/plugin-registry/index.json")}) — Machine-readable catalog.
- [Contribute](${url("/contribute/")}) — Development, issues and sponsorship.

## Documentation v${DOCS_VERSION}

- [Documentation index](${url("/docs/")}) — Search the guides and check verification results.
${docs.join("\n")}

## Release notes and articles

- [Blog](${url("/blog/")}) — All published posts.
${published.join("\n")}
`;

  return new Response(index, { headers: { "Content-Type": "text/plain; charset=utf-8" } });
};

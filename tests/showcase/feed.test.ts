import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchShowcaseFeed,
  formatPublishedDate,
  formatSceneFormat,
  parseShowcaseFeed,
  resolveShowcaseFeedUrl,
} from "@/script/showcase/feed";
import fixture from "../fixtures/showcase-v1.json";

const url = "https://portal.lichtfeld.io/gallery/showcase.json";
const local = "http://127.0.0.1:4173/mock/showcase.json";
const [first, other] = fixture.items;
const single = (patch: Record<string, unknown>) => ({ version: 1, items: [{ ...first, ...patch }] });

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("PUBLIC_PORTAL_SHOWCASE_URL", () => {
  it("defaults to the portal and accepts an origin or full feed URL", () => {
    expect(resolveShowcaseFeedUrl()).toBe(url);
    expect(resolveShowcaseFeedUrl("https://portal.lichtfeld.io/")).toBe(url);
    expect(resolveShowcaseFeedUrl(" http://localhost:8080 ")).toBe("http://localhost:8080/gallery/showcase.json");
    expect(resolveShowcaseFeedUrl(local)).toBe(local);
    const mock = JSON.parse(JSON.stringify(fixture).replaceAll(new URL(url).origin, new URL(local).origin));
    expect(parseShowcaseFeed(mock, local)).toEqual(mock);
  });
  it.each(["http://portal.lichtfeld.io", "file:///feed", "https://user:pw@localhost", "http://localhost.example"])(
    "rejects %s",
    (value) => {
      expect(() => resolveShowcaseFeedUrl(value)).toThrow();
    },
  );
});

describe("publications v1", () => {
  it("preserves order, null dimensions and empty feeds", () => {
    expect(parseShowcaseFeed(fixture, url)).toEqual(fixture);
    expect(parseShowcaseFeed({ version: 1, items: [] }, url).items).toEqual([]);
    expect(parseShowcaseFeed(single({ title: "  title  ", size_bytes: 0 }), url).items[0].title).toBe("title");
    expect(formatPublishedDate(first.published_at)).toBe("29 Dec 2026");
    expect(formatPublishedDate("invalid")).toBe("");
    expect(formatSceneFormat("licht")).toBe(".licht");
    expect(formatSceneFormat("ssog")).toBe("SSOG");
  });
  it.each([
    null,
    {},
    { version: "1", items: [] },
    { version: 2, items: [] },
    { version: 1, items: {} },
    { version: 1, items: [null] },
    { version: 1, items: [first, first] },
  ])("rejects malformed or duplicate records %#", (data) => {
    expect(() => parseShowcaseFeed(data, url)).toThrow();
  });
  it.each([
    { id: "artist-studio" },
    { id: first.id.toUpperCase() },
    { title: " " },
    { title: "x".repeat(121) },
    { title: "Bad\u0000Title" },
    { title: "Spoof\u202eTitle" },
    { description: null },
    { description: "x".repeat(5001) },
    { description: "Bad\u0000Description" },
    { credit: 1 },
    { credit: "x".repeat(161) },
    { credit: "Line1\nLine2" },
    { poster_width: 0 },
    { poster_height: 1.5 },
    { poster_height: undefined },
    { size_bytes: -1 },
    { size_bytes: 1.5 },
    { published_at: 0 },
    { published_at: "" },
    { published_at: "2026-12-29" },
    { published_at: "2026-12-29T12:00:00+02:00" },
    { published_at: "2026-02-30T12:00:00Z" },
    { updated_at: null },
    { updated_at: "not-a-date" },
    { format: undefined },
    { format: "licht\n" },
  ])("rejects invalid fields %#", (patch) => {
    expect(() => parseShowcaseFeed(single(patch), url)).toThrow();
  });
  it("rejects feeds exceeding 200 items", () => {
    const items = Array.from({ length: 201 }, (_, i) => {
      const hex = i.toString(16).padStart(12, "0");
      const id = `5e9af1b0-04c5-4d68-a349-${hex}`;
      return {
        ...first,
        id,
        poster_url: `https://portal.lichtfeld.io/gallery/showcase/${id}/poster/?v=0123`,
        embed_url: `https://portal.lichtfeld.io/gallery/showcase/${id}/embed/`,
        viewer_url: `https://portal.lichtfeld.io/gallery/showcase/${id}/`,
      };
    });
    expect(() => parseShowcaseFeed({ version: 1, items }, url)).toThrow();
  });
  for (const key of ["poster_url", "embed_url", "viewer_url"] as const) {
    it.each([
      "javascript:alert(1)",
      "data:text/plain,foo",
      "/relative",
      other[key],
      first[key].replace("https:", "http:"),
      first[key].replace("portal.", "other."),
      first[key].replace("portal.", "user:pw@portal."),
      first[key].replace(first.id, first.id + "0"),
      first[key].split("?")[0] + "../..",
      first[key].split("?")[0] + "extra",
      first[key] + "#frag",
      "blob:" + first[key],
    ])(`rejects unsafe ${key} %s`, (value) => {
      expect(() => parseShowcaseFeed(single({ [key]: value }), url)).toThrow();
    });
  }
});

describe("feed request", () => {
  it("requests a fresh credential-free feed", async () => {
    const fetch = vi.fn().mockResolvedValue(Response.json(fixture));
    vi.stubGlobal("fetch", fetch);
    await expect(fetchShowcaseFeed(url)).resolves.toEqual(fixture);
    expect(fetch).toHaveBeenCalledWith(url, {
      method: "GET",
      mode: "cors",
      credentials: "omit",
      cache: "no-cache",
      signal: expect.any(AbortSignal),
    });
  });
  it("rejects HTTP errors and malformed JSON", async () => {
    vi.stubGlobal(
      "fetch",
      vi
        .fn()
        .mockResolvedValueOnce(new Response(null, { status: 503 }))
        .mockResolvedValueOnce(new Response("{")),
    );
    await expect(fetchShowcaseFeed(url)).rejects.toThrow("503");
    await expect(fetchShowcaseFeed(url)).rejects.toThrow();
  });
  it("aborts a stalled request after ten seconds", async () => {
    vi.useFakeTimers();
    vi.stubGlobal(
      "fetch",
      (_: string, { signal }: RequestInit) =>
        new Promise((_, reject) => signal?.addEventListener("abort", () => reject(signal.reason))),
    );
    const pending = expect(fetchShowcaseFeed(url)).rejects.toMatchObject({ name: "AbortError" });
    await vi.advanceTimersByTimeAsync(10_000);
    await pending;
  });
});

import { afterEach, describe, expect, it, vi } from "vitest";
import {
  fetchShowcaseFeed,
  formatCompactSize,
  formatStoredSize,
  formatPublishedDate,
  formatSceneFormat,
  parseShowcaseFeed,
  resolveCanonicalShowcaseUrl,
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
    for (const host of ["localhost", "127.0.0.1", "[::1]"]) {
      const testUrl = `https://${host}:4173/mock/feed`;
      expect(resolveShowcaseFeedUrl(testUrl)).toBe(testUrl);
    }
    const mock = JSON.parse(JSON.stringify(fixture).replaceAll(new URL(url).origin, new URL(local).origin));
    expect(parseShowcaseFeed(mock, local)).toEqual(mock);
  });
  it.each([
    url + "?v=1",
    "http://127.0.0.1:4173/mock/feed?case=1",
    "https://localhost:4173/mock/feed?v=1",
    "https://portal.lichtfeld.io/?ct=1",
    "https://portal.lichtfeld.io/gallery/other.json",
    "http://portal.lichtfeld.io",
    "file:///feed",
    "https://user:pw@localhost",
    "http://localhost.example",
    "http://127.0.0.1:4173/" + "a".repeat(2050),
  ])("rejects %s", (value) => {
    expect(() => resolveShowcaseFeedUrl(value)).toThrow();
  });
  it("validates canonical showcase URLs and falls back safely", () => {
    expect(resolveCanonicalShowcaseUrl("https://lichtfeld.io/showcase/")).toBe("https://lichtfeld.io/showcase/");
    expect(resolveCanonicalShowcaseUrl("http://127.0.0.1:4173/showcase/?foo=1")).toBe(
      "http://127.0.0.1:4173/showcase/",
    );
    for (const unsafe of [
      "",
      "javascript:alert(1)",
      "http://evil.example/showcase/",
      "https://user:pw@lichtfeld.io/showcase/",
      "https://lichtfeld.io/showcase/#frag",
      "not a url",
    ]) {
      expect(resolveCanonicalShowcaseUrl(unsafe)).toBe("https://lichtfeld.io/showcase/");
    }
  });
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
    { poster_width: 0, poster_height: 720 },
    { poster_width: 1280, poster_height: null },
    { poster_width: null, poster_height: 720 },
    { poster_width: 4097, poster_height: 720 },
    { poster_width: 1280, poster_height: 4097 },
    { poster_width: 1280, poster_height: 1.5 },
    { poster_height: undefined },
    { size_bytes: -1 },
    { size_bytes: 1.5 },
    { size_bytes: 10 * 1024 ** 3 + 1 },
    { published_at: 0 },
    { published_at: "" },
    { published_at: "2026-12-29" },
    { published_at: "2026-12-29T12:00:00+02:00" },
    { published_at: "2026-02-30T12:00:00Z" },
    { updated_at: null },
    { updated_at: "not-a-date" },
    { format: undefined },
    { format: "" },
    { format: "   " },
    { format: "x".repeat(21) },
    { format: ".licht" },
    { format: "file format" },
    { format: "<licht>" },
    { format: "🌱" },
    { format: "licht\n" },
  ])("rejects invalid fields %#", (patch) => {
    expect(() => parseShowcaseFeed(single(patch), url)).toThrow();
  });
  it("accepts non-empty alphanumeric format labels up to 20 characters and bounded dimensions/sizes", () => {
    for (const format of ["licht", "ssog", "sog", "spz", "ply", "x".repeat(20)]) {
      expect(parseShowcaseFeed(single({ format: " " + format + " " }), url).items[0].format).toBe(format);
    }
    expect(
      parseShowcaseFeed(single({ poster_width: 4096, poster_height: 4096, size_bytes: 10 * 1024 ** 3 }), url).items[0]
        .poster_width,
    ).toBe(4096);
    expect(parseShowcaseFeed(single({ poster_width: null, poster_height: null }), url).items[0].poster_width).toBeNull();
  });
  it("accepts 100 items and rejects 101", () => {
    const items = Array.from({ length: 101 }, (_, i) => {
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
    expect(parseShowcaseFeed({ version: 1, items: items.slice(1) }, url).items).toHaveLength(100);
    expect(() => parseShowcaseFeed({ version: 1, items }, url)).toThrow();
  });
  for (const key of ["poster_url", "embed_url", "viewer_url"] as const) {
    it("strictly restricts query parameters on " + key, () => {
      const base = first[key].split("?")[0];
      const validPosterRevisions = ["v=0", "v=0123456789abcdef", "v=" + "a".repeat(64)];
      const invalid = [
        "t=private-token",
        "ct=2",
        "test=0",
        "v=0123&extra=1",
        "v=0123&v=4567",
        "v=",
        "v=ABCDEF",
        "v=abc_1",
        "v=%2F",
        "v=" + "a".repeat(65),
      ];
      if (key === "poster_url") {
        for (const rev of validPosterRevisions) {
          const value = base + "?" + rev;
          expect(parseShowcaseFeed(single({ [key]: value }), url).items[0][key]).toBe(value);
        }
      } else {
        invalid.push(...validPosterRevisions, "v=2");
      }
      expect(parseShowcaseFeed(single({ [key]: base }), url).items[0][key]).toBe(base);
      for (const query of invalid) {
        expect(() => parseShowcaseFeed(single({ [key]: base + "?" + query }), url)).toThrow();
      }
      expect(() => parseShowcaseFeed(single({ [key]: base + "?" + "a".repeat(2050) }), url)).toThrow();
    });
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
      redirect: "error",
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

it.each([
  [-1, ""],
  [0, ""],
  [999, "999 B"],
  [1000, "1 KB"],
  [148291584, "148.3 MB"],
  [1e9, "1 GB"],
  [1.25e12, "1.3 TB"],
] as const)("formats %i bytes for the rail and cards", (bytes, expected) => {
  expect(formatCompactSize(bytes)).toBe(expected);
  expect(formatStoredSize(bytes)).toBe(expected ? expected + " stored" : "");
});

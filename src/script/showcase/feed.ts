import { LICHTFELD_PORTAL_URL } from "@/constants/project";

export interface ShowcaseItem {
  id: string;
  title: string;
  description: string;
  credit: string;
  poster_url: string;
  poster_width: number | null;
  poster_height: number | null;
  embed_url: string;
  viewer_url: string;
  published_at: string;
  updated_at: string;
  format: string;
  size_bytes: number;
}

export interface ShowcaseFeed {
  version: 1;
  items: ShowcaseItem[];
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO_UTC = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?Z$/;
const MAX_FEED_ITEMS = 100;
const MAX_POSTER_DIMENSION = 4096;
const MAX_SIZE_BYTES = 10 * 1024 ** 3;
const MAX_URL_LENGTH = 2048;
const FORMAT_PATTERN = /^[a-z0-9]{1,20}$/i;
const POSTER_REVISION_QUERY = /^\?v=[0-9a-f]{1,64}$/;
const UNSAFE_SINGLE_LINE = /[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;
const UNSAFE_MULTILINE = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f\u202a-\u202e\u2066-\u2069]/;

function isLoopbackHost(hostname: string): boolean {
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

function validUtcTimestamp(value: unknown): value is string {
  if (typeof value !== "string") return false;
  const match = ISO_UTC.exec(value);
  if (!match) return false;
  const [, y, m, d, hh, mm, ss] = match.map(Number);
  const parsed = new Date(Date.UTC(y, m - 1, d, hh, mm, ss));
  return (
    !Number.isNaN(parsed.getTime()) &&
    parsed.getUTCFullYear() === y &&
    parsed.getUTCMonth() === m - 1 &&
    parsed.getUTCDate() === d &&
    parsed.getUTCHours() === hh &&
    parsed.getUTCMinutes() === mm &&
    parsed.getUTCSeconds() === ss
  );
}

export function resolveShowcaseFeedUrl(configured?: string): string {
  const url = new URL(configured?.trim() || LICHTFELD_PORTAL_URL);
  const local = isLoopbackHost(url.hostname);
  if (
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    url.href.length > MAX_URL_LENGTH ||
    !(url.protocol === "https:" || (local && url.protocol === "http:"))
  ) {
    throw new Error("Invalid portal feed URL");
  }
  if (!local && !["/", "/gallery/showcase.json"].includes(url.pathname)) {
    throw new Error("Invalid portal feed URL");
  }
  if (url.pathname === "/") url.pathname = "/gallery/showcase.json";
  return url.href;
}

export function resolveCanonicalShowcaseUrl(configured?: string): string {
  const fallback = "https://lichtfeld.io/showcase/";
  const raw = configured?.trim();
  if (!raw) return fallback;
  try {
    const url = new URL(raw);
    const local = isLoopbackHost(url.hostname);
    if (
      url.username ||
      url.password ||
      url.hash ||
      url.href.length > MAX_URL_LENGTH ||
      !(url.protocol === "https:" || (local && url.protocol === "http:"))
    ) {
      return fallback;
    }
    url.search = "";
    url.hash = "";
    return url.href;
  } catch {
    return fallback;
  }
}

function publicationUrl(value: unknown, origin: string, id: string, suffix: "" | "poster/" | "embed/"): string {
  if (typeof value !== "string" || value.length > MAX_URL_LENGTH) throw new Error("Missing publication URL");
  const url = new URL(value);
  const expectedPath = `/gallery/showcase/${id}/${suffix}`;
  const validSearch =
    url.search === "" || (suffix === "poster/" && POSTER_REVISION_QUERY.test(url.search));
  if (
    url.href.length > MAX_URL_LENGTH ||
    !["http:", "https:"].includes(url.protocol) ||
    url.origin !== origin ||
    url.username ||
    url.password ||
    url.hash ||
    url.pathname !== expectedPath ||
    !validSearch
  )
    throw new Error("Invalid publication URL");
  return url.href;
}

function validPosterDimensions(width: unknown, height: unknown): width is number | null {
  if (width === null && height === null) return true;
  return (
    typeof width === "number" &&
    typeof height === "number" &&
    Number.isSafeInteger(width) &&
    Number.isSafeInteger(height) &&
    width >= 1 &&
    width <= MAX_POSTER_DIMENSION &&
    height >= 1 &&
    height <= MAX_POSTER_DIMENSION
  );
}

function record(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export function parseShowcaseFeed(data: unknown, feedUrl: string): ShowcaseFeed {
  const { origin } = new URL(resolveShowcaseFeedUrl(feedUrl));
  if (!record(data) || data.version !== 1 || !Array.isArray(data.items) || data.items.length > MAX_FEED_ITEMS) {
    throw new Error("Invalid showcase feed");
  }

  const ids = new Set<string>();
  const items = data.items.map((item: unknown): ShowcaseItem => {
    if (!record(item)) throw new Error("Invalid publication");
    const {
      id,
      title,
      description,
      credit,
      poster_width,
      poster_height,
      published_at,
      updated_at,
      format,
      size_bytes,
    } = item;
    if (
      typeof id !== "string" ||
      !UUID.test(id) ||
      ids.has(id) ||
      typeof title !== "string" ||
      !title.trim() ||
      Array.from(title.trim()).length > 120 ||
      UNSAFE_SINGLE_LINE.test(title) ||
      typeof description !== "string" ||
      Array.from(description).length > 5000 ||
      UNSAFE_MULTILINE.test(description) ||
      typeof credit !== "string" ||
      Array.from(credit).length > 160 ||
      UNSAFE_SINGLE_LINE.test(credit) ||
      !validPosterDimensions(poster_width, poster_height) ||
      !validUtcTimestamp(published_at) ||
      !validUtcTimestamp(updated_at) ||
      typeof format !== "string" ||
      UNSAFE_SINGLE_LINE.test(format) ||
      !FORMAT_PATTERN.test(format.trim()) ||
      typeof size_bytes !== "number" ||
      !Number.isSafeInteger(size_bytes) ||
      size_bytes < 0 ||
      size_bytes > MAX_SIZE_BYTES
    )
      throw new Error("Invalid publication metadata");

    ids.add(id);
    return {
      id,
      title: title.trim(),
      description,
      credit,
      poster_url: publicationUrl(item.poster_url, origin, id, "poster/"),
      poster_width,
      poster_height: poster_height as number | null,
      embed_url: publicationUrl(item.embed_url, origin, id, "embed/"),
      viewer_url: publicationUrl(item.viewer_url, origin, id, ""),
      published_at,
      updated_at,
      format: format.trim(),
      size_bytes,
    };
  });
  return { version: 1, items };
}

export async function fetchShowcaseFeed(feedUrl: string, signal?: AbortSignal): Promise<ShowcaseFeed> {
  const url = resolveShowcaseFeedUrl(feedUrl);
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.throwIfAborted();
  signal?.addEventListener("abort", abort, { once: true });
  const timer = setTimeout(abort, 10_000);
  try {
    const response = await fetch(url, {
      method: "GET",
      credentials: "omit",
      mode: "cors",
      redirect: "error",
      cache: "no-cache",
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`Gallery returned HTTP ${response.status}`);
    return parseShowcaseFeed(await response.json(), url);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
  }
}

export function formatPublishedDate(value: string): string {
  const date = new Date(value);
  return Number.isNaN(date.getTime())
    ? ""
    : date.toLocaleDateString("en-GB", {
        day: "numeric",
        month: "short",
        year: "numeric",
        timeZone: "UTC",
      });
}

export function formatSceneFormat(value: string): string {
  return value.toLowerCase() === "licht" ? ".licht" : value.toUpperCase();
}

const sizeUnits = ["B", "KB", "MB", "GB", "TB"];
const sizeNumber = new Intl.NumberFormat("en", { maximumFractionDigits: 1 });

export function formatCompactSize(bytes: number): string {
  if (bytes <= 0) return "";
  let unit = 0;
  while (bytes >= 1000 && unit < sizeUnits.length - 1) {
    bytes /= 1000;
    unit++;
  }
  return `${sizeNumber.format(bytes)} ${sizeUnits[unit]}`;
}

export function formatStoredSize(bytes: number): string {
  return bytes > 0 ? `${formatCompactSize(bytes)} stored` : "";
}

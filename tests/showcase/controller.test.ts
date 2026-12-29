import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it, vi } from "vitest";
import { initShowcase } from "@/script/showcase/controller";
import { ANALYTICS_EVENTS } from "@/utils/analytics";
import fixture from "../fixtures/showcase-v1.json";

const [first, second, third] = fixture.items;
const origin = new URL(first.viewer_url).origin;
const page = readFileSync("src/pages/showcase.astro", "utf8");
const dispatch = (target: EventTarget, type: string, props = {}) =>
  target.dispatchEvent(Object.assign(new Event(type), props));

// Only the DOM operations used by the controller. Keep native EventTarget listener behavior.
class NodeStub extends EventTarget {
  children: NodeStub[] = [];
  parent?: NodeStub;
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  hidden = false;
  inert = false;
  tabIndex = 0;
  textContent = "";
  value = "";
  title = "";
  src = "";
  href = "";
  contentWindow = {};
  top = 0;
  isContentEditable = false;
  get tagName() {
    return this.tag.toUpperCase();
  }
  constructor(public tag = "div") {
    super();
  }
  set innerHTML(_: string) {
    throw new Error("Use textContent");
  }
  closest() {
    return null;
  }
  select() {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = value;
  }
  appendChild(child: NodeStub) {
    child.parent = this;
    this.children.push(child);
  }
  replaceChildren(...nodes: NodeStub[]) {
    this.children = [];
    nodes.forEach((node) => this.appendChild(node));
  }
  insertBefore(child: NodeStub, before: NodeStub) {
    child.parent = this;
    this.children.splice(this.children.indexOf(before), 0, child);
  }
  remove() {
    if (this.parent) this.parent.children = this.parent.children.filter((child) => child !== this);
  }
  querySelectorAll(selector: string): NodeStub[] {
    const tags = selector.split(",").map((part) => part.trim().split("[")[0]);
    return this.children.flatMap((child) => [
      ...(tags.includes(child.tag) ? [child] : []),
      ...child.querySelectorAll(selector),
    ]);
  }
  querySelector(selector: string) {
    return this.querySelectorAll(selector)[0];
  }
  contains(node: NodeStub | null): boolean {
    if (!node) return false;
    return this === node || this.children.some((child) => child.contains(node));
  }
  getBoundingClientRect() {
    return { top: this.top, bottom: this.top + 400 };
  }
  scrollIntoView() {}
  focus() {
    Object.assign(document, { activeElement: this });
  }
  click() {
    dispatch(this, "click");
  }
  requestFullscreen() {
    Object.assign(document, { fullscreenElement: this });
    dispatch(document, "fullscreenchange");
  }
}

async function setup({
  scene = "",
  items = fixture.items,
  mobile = false,
  saveData = false,
  offscreen = false,
  error = false,
} = {}) {
  vi.useFakeTimers();
  const nodes = Object.fromEntries([...page.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new NodeStub()]));
  nodes.browse.hidden = true;
  nodes["share-fallback"].hidden = true;
  nodes.browse.appendChild(nodes["browse-close"]);
  nodes.browse.appendChild(nodes["browse-grid"]);
  nodes["scene-stepper"].appendChild(nodes["scene-prev"]);
  nodes["scene-stepper"].appendChild(nodes["scene-next"]);
  nodes.screen.top = offscreen ? 1000 : 0;
  const root = Object.assign(nodes.showcase, {
    dataset: {
      feedUrl: origin + "/gallery/showcase.json",
      canonicalUrl: "https://lichtfeld.io/showcase/",
      state: "loading",
      view: "player",
    },
    querySelector: (selector: string) => nodes[selector.slice(1)],
  });
  const location = new URL("https://lichtfeld.io/showcase/");
  if (scene) location.searchParams.set("scene", scene);
  let drawerMatches = mobile;
  const drawerListeners: Array<() => void> = [];
  const win = Object.assign(new EventTarget(), {
    location,
    innerHeight: 900,
    matchMedia: (query: string) => ({
      get matches() {
        return query.includes("991.98") ? drawerMatches : mobile;
      },
      addEventListener: (_: string, fn: () => void) => drawerListeners.push(fn),
    }),
    setInterval,
    setTimeout,
    clearTimeout,
    IntersectionObserver: class {},
  });
  const body = new NodeStub("body");
  const doc = Object.assign(new EventTarget(), {
    body,
    createElement: (tag: string) => new NodeStub(tag),
    documentElement: { classList: { toggle: vi.fn() } },
    hidden: false,
    fullscreenEnabled: true,
    activeElement: null as NodeStub | null,
    fullscreenElement: null as NodeStub | null,
    exitFullscreen: vi.fn(async () => {
      doc.fullscreenElement = null;
      dispatch(doc, "fullscreenchange");
    }),
  });
  const pushState = vi.fn((_: unknown, __: string, url: URL) => {
    location.href = url.href;
  });
  const replaceState = vi.fn((_: unknown, __: string, url: URL) => {
    location.href = url.href;
  });
  const track = vi.fn();
  const writeText = vi.fn();
  const fetch = vi.fn(async (_url: string, _options: RequestInit) => Response.json({ version: 1, items }));
  if (error) fetch.mockResolvedValueOnce(new Response(null, { status: 500 }));
  let intersect: () => void = () => {};
  vi.stubGlobal(
    "IntersectionObserver",
    class {
      constructor(callback: (entries: { isIntersecting: boolean }[], observer: unknown) => void) {
        intersect = () => callback([{ isIntersecting: true }], this);
      }
      observe() {}
      disconnect() {}
    },
  );
  vi.stubGlobal("window", win);
  vi.stubGlobal("history", { pushState, replaceState });
  vi.stubGlobal("document", doc);
  vi.stubGlobal("navigator", { connection: { saveData }, clipboard: { writeText } });
  vi.stubGlobal("rybbit", { event: track });
  vi.stubGlobal("fetch", fetch);
  vi.stubGlobal("getComputedStyle", () => ({ gridTemplateColumns: "300px" }));
  await initShowcase(root as unknown as HTMLElement);
  const frame = () => nodes.screen.querySelector("iframe");
  const message = (event: string, id = first.id, source = frame().contentWindow) =>
    dispatch(win, "message", { source, origin, data: { type: "lichtfeld.showcase.v1", id, event } });
  const refresh = async (next: typeof items) => {
    fetch.mockResolvedValueOnce(Response.json({ version: 1, items: next }));
    await vi.advanceTimersByTimeAsync(15_000);
  };
  const setDrawer = (next: boolean) => {
    drawerMatches = next;
    drawerListeners.forEach((fn) => fn());
  };
  return {
    root,
    nodes,
    win,
    doc,
    track,
    writeText,
    fetch,
    frame,
    message,
    refresh,
    intersect,
    pushState,
    replaceState,
    setDrawer,
  };
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.useRealTimers();
});

describe("showcase runtime", () => {
  it("selects the deep link, pushes a card pick and follows browser history", async () => {
    const { nodes, win, frame, pushState, track } = await setup({ scene: second.id });
    expect(frame().src).toBe(second.embed_url);
    expect(frame().title).toBe("Interactive 3D scene: " + second.title);
    expect(nodes.description.children).toHaveLength(2);
    nodes["more-grid"].children[0].click();
    expect(pushState).toHaveBeenCalledOnce();
    expect(win.location.searchParams.get("scene")).toBe(first.id);
    expect(frame().src).toBe(first.embed_url);
    win.location.searchParams.set("scene", second.id);
    dispatch(win, "popstate");
    expect(frame().src).toBe(second.embed_url);
    expect(track).toHaveBeenLastCalledWith(ANALYTICS_EVENTS.showcaseSceneSelected, { scene: second.id });
    expect(pushState).toHaveBeenCalledOnce();
  });

  it.each(["artist-studio", "nessundet-bru", "botanics", third.id])(
    "shows a notice for retired scene %s",
    async (scene) => {
      const { nodes, frame } = await setup({ scene, items: [first] });
      expect(nodes.notice.children[0].textContent).toMatch(/no longer available/);
      expect(frame().src).toBe(first.embed_url);
      expect(nodes.more.hidden).toBe(true);
      expect(nodes["browse-toggle"].hidden).toBe(true);
    },
  );

  it("keeps the fallback selection and its notice when a retired link stays open", async () => {
    const { nodes, frame, refresh } = await setup({ scene: "botanics" });
    const viewer = frame();
    await refresh([second, first]);
    expect(frame()).toBe(viewer);
    expect(nodes.notice.children).toHaveLength(1);
  });

  it("renders empty and retired states together with no iframe", async () => {
    const { root, frame, nodes } = await setup({ items: [], scene: "artist-studio" });
    expect(root.dataset.state).toBe("empty");
    expect(frame()).toBeUndefined();
    expect(nodes["gallery-message"].querySelectorAll("p").at(-1)?.textContent).toContain("no longer available");
  });

  it("recovers on retry without a fallback scene", async () => {
    const { nodes, root, frame } = await setup({ error: true });
    expect(root.dataset.state).toBe("error");
    expect(frame()).toBeUndefined();
    nodes["gallery-message"].querySelector("button").click();
    await vi.advanceTimersByTimeAsync(0);
    expect(frame().src).toBe(first.embed_url);
  });

  it.each([{ mobile: true }, { saveData: true }])("requires exactly one tap on %o", async (options) => {
    const { nodes, frame } = await setup(options);
    expect(frame()).toBeUndefined();
    const explore = nodes.screen.querySelector("button");
    expect(explore.textContent).toBe("Explore in 3D");
    explore.click();
    expect(frame().src).toBe(first.embed_url);
    expect(nodes.screen.querySelectorAll("iframe")).toHaveLength(1);
  });

  it("waits until the desktop viewer enters the viewport and only counts verified first frames once", async () => {
    const { frame, intersect, message, nodes, track } = await setup({ offscreen: true });
    expect(frame()).toBeUndefined();
    intersect();
    const stale = frame();
    dispatch(stale, "load");
    message("loading");
    expect(nodes.screen.dataset.phase).toBe("loading");
    message("ready");
    message("ready");
    expect(nodes.screen.dataset.phase).toBe("ready");
    nodes["more-grid"].children[0].click();
    message("ready", first.id, stale.contentWindow);
    expect(nodes.screen.dataset.phase).toBe("loading");
    expect(track.mock.calls.filter(([name]) => name === ANALYTICS_EVENTS.viewerFirstFrame)).toHaveLength(1);
  });

  it("preserves the active viewer across reorders and edits, replaces changed embeds and removes unpublished scenes", async () => {
    const { nodes, root, frame, refresh } = await setup();
    const original = frame();
    const edited = { ...first, title: "<img src=x>" };
    await refresh([second, edited]);
    expect(frame()).toBe(original);
    expect(nodes["scene-title"].textContent).toBe(edited.title);
    const updated = { ...edited, embed_url: first.embed_url + "?v=2" };
    await refresh([second, updated]);
    expect(frame()).not.toBe(original);
    expect(frame().src).toBe(updated.embed_url);
    await refresh([second]);
    expect(frame().src).toBe(second.embed_url);
    expect(nodes.notice.children).toHaveLength(1);
    await refresh([]);
    expect(frame()).toBeUndefined();
    expect(root.dataset.state).toBe("empty");
  });

  it("uses native sharing on touch devices and keeps failed posters readable", async () => {
    const { nodes, writeText } = await setup({ mobile: true });
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share });
    nodes.share.click();
    expect(share).toHaveBeenCalledWith({ title: first.title, url: "https://lichtfeld.io/showcase/?scene=" + first.id });
    expect(writeText).not.toHaveBeenCalled();
    const poster = nodes.screen.querySelector("img");
    dispatch(poster, "error");
    expect(poster.parent?.children[0].textContent).toBe(first.title);
  });

  it("polls only while visible and revalidates on return and bfcache restore", async () => {
    const { doc, win, fetch } = await setup();
    doc.hidden = true;
    await vi.advanceTimersByTimeAsync(15_000);
    expect(fetch).toHaveBeenCalledTimes(1);
    doc.hidden = false;
    dispatch(doc, "visibilitychange");
    dispatch(win, "pageshow", { persisted: true });
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(fetch.mock.calls[1][1].signal?.aborted).toBe(true);
  });

  it("offers viewer retry and standalone access on timeout or a bridge failure", async () => {
    const { nodes, frame, message, track } = await setup();
    const old = frame();
    await vi.advanceTimersByTimeAsync(45_000);
    expect(nodes.screen.dataset.phase).toBe("failed");
    expect(nodes.screen.querySelector("a").href).toBe(first.viewer_url);
    nodes.screen.querySelector("button").click();
    message("ready", first.id, old.contentWindow);
    expect(nodes.screen.dataset.phase).toBe("loading");
    message("ready");
    message("unavailable");
    expect(frame()).toBeUndefined();
    expect(track.mock.calls.filter(([name]) => name === ANALYTICS_EVENTS.viewerError)).toEqual(
      Array(2).fill(["viewer_error", { scene: first.id }]),
    );
  });

  it("supports keyboard browse, restores focus and shares only the canonical link", async () => {
    const { nodes, root, doc, writeText, track } = await setup();
    nodes["browse-toggle"].click();
    expect(root.dataset.view).toBe("browse");
    expect(doc.activeElement).toBe(nodes["browse-close"]);
    const grid = nodes["browse-grid"];
    expect(grid.children[0].attributes["aria-pressed"]).toBe("true");
    const down = Object.assign(new Event("keydown"), { key: "ArrowDown" });
    Object.defineProperty(down, "target", { value: grid.children[0] });
    grid.dispatchEvent(down);
    expect(doc.activeElement).toBe(grid.children[1]);
    dispatch(doc, "keydown", { key: "Escape" });
    expect(doc.activeElement).toBe(nodes["browse-toggle"]);
    expect(nodes.browse.hidden).toBe(true);
    nodes.fullscreen.click();
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledWith("https://lichtfeld.io/showcase/?scene=" + first.id);
    expect(nodes.feedback.textContent).toBe("Link copied to clipboard!");
    for (const name of ["showcase_fullscreen_toggled", "showcase_shared", "showcase_browse_toggled"]) {
      expect(track).toHaveBeenCalledWith(name, { scene: first.id });
    }
  });

  it("supports prev/next scene stepper buttons and outer-page keyboard shortcuts", async () => {
    const { nodes, doc, frame } = await setup();
    expect(nodes["scene-counter"].textContent).toBe("1 / 3");
    expect(nodes["browse-heading"].textContent).toBe("All scenes (3)");
    nodes["scene-next"].click();
    expect(frame().src).toBe(second.embed_url);
    expect(nodes["scene-counter"].textContent).toBe("2 / 3");
    nodes["scene-prev"].click();
    expect(frame().src).toBe(first.embed_url);
    dispatch(doc, "keydown", { key: "ArrowRight" });
    expect(frame().src).toBe(second.embed_url);
    dispatch(doc, "keydown", { key: "ArrowLeft" });
    expect(frame().src).toBe(first.embed_url);
    // Modified arrows or unrelated nav links must NOT hijack navigation
    const navLink = new NodeStub("a");
    const navEvent = Object.assign(new Event("keydown"), { key: "ArrowRight" });
    Object.defineProperty(navEvent, "target", { value: navLink });
    doc.dispatchEvent(navEvent);
    expect(frame().src).toBe(first.embed_url);
    const modEvent = Object.assign(new Event("keydown"), { key: "ArrowRight", ctrlKey: true });
    doc.dispatchEvent(modEvent);
    expect(frame().src).toBe(first.embed_url);
    // Shift+F or repeated f must NOT toggle fullscreen
    dispatch(doc, "keydown", { key: "F", shiftKey: true });
    expect(doc.fullscreenElement).toBeNull();
    dispatch(doc, "keydown", { key: "f", repeat: true });
    expect(doc.fullscreenElement).toBeNull();
    dispatch(doc, "keydown", { key: "f" });
    expect(doc.fullscreenElement).toBe(nodes.player);
  });

  it("does not corrupt history or show stale fallback when clipboard fails after switching scenes", async () => {
    let rejectCopy!: (err: Error) => void;
    const { nodes, win, writeText, replaceState } = await setup();
    writeText.mockImplementationOnce(
      () =>
        new Promise((_, reject) => {
          rejectCopy = reject;
        }),
    );
    nodes.share.click();
    nodes["more-grid"].children[0].click();
    expect(win.location.searchParams.get("scene")).toBe(second.id);
    rejectCopy(new Error("denied"));
    await vi.advanceTimersByTimeAsync(0);
    expect(win.location.searchParams.get("scene")).toBe(second.id);
    expect(replaceState).not.toHaveBeenCalled();
    expect(nodes["share-fallback"].hidden).toBe(true);
  });

  it("shows a selectable read-only fallback without mutating history when clipboard fails on active scene", async () => {
    const { nodes, writeText, replaceState } = await setup();
    writeText.mockRejectedValueOnce(new Error("denied"));
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(replaceState).not.toHaveBeenCalled();
    expect(nodes["share-fallback"].hidden).toBe(false);
    expect(nodes["share-fallback-url"].value).toBe("https://lichtfeld.io/showcase/?scene=" + first.id);
    nodes["share-fallback-close"].click();
    expect(nodes["share-fallback"].hidden).toBe(true);
  });

  it("selects a previously missing requested publication when it reappears in the feed", async () => {
    const { nodes, frame, refresh } = await setup({ scene: third.id, items: [first, second] });
    expect(frame().src).toBe(first.embed_url);
    expect(nodes.notice.children).toHaveLength(1);
    await refresh([first, second, third]);
    expect(frame().src).toBe(third.embed_url);
    expect(nodes.notice.children).toHaveLength(0);
  });

  it("keeps mobile browse modal inert state synchronized and restores visible focus when feed shrinks", async () => {
    const { nodes, doc, refresh, setDrawer } = await setup({ mobile: true });
    nodes["browse-toggle"].click();
    expect(nodes.rail.inert).toBe(true);
    setDrawer(false);
    expect(nodes.rail.inert).toBe(false);
    setDrawer(true);
    expect(nodes.rail.inert).toBe(true);
    await refresh([]);
    expect(nodes.browse.hidden).toBe(true);
    expect(nodes.rail.inert).toBe(false);
    expect(doc.activeElement).toBe(nodes["gallery-message"].querySelector("h2"));
  });

  it("exits fullscreen if fullscreen completes after feed becomes empty", async () => {
    const { nodes, doc, refresh } = await setup();
    await refresh([]);
    doc.fullscreenElement = nodes.player;
    dispatch(doc, "fullscreenchange");
    expect(doc.exitFullscreen).toHaveBeenCalled();
  });
});

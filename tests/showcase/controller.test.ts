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
  get parentElement() {
    return this.parent;
  }
  get firstChild() {
    return this.children[0] ?? null;
  }
  get isConnected() {
    return document.body.contains(this as unknown as Node);
  }
  clientHeight = 0;
  scrollHeight = 0;
  namespaceURI = "";
  className = "";
  classList = {
    toggle: (name: string, on: boolean) => {
      const names = new Set(this.className.split(" ").filter(Boolean));
      if (on) names.add(name);
      else names.delete(name);
      this.className = [...names].join(" ");
    },
  };
  dataset: Record<string, string> = {};
  attributes: Record<string, string> = {};
  hidden = false;
  inert = false;
  tabIndex = 0;
  textContent = "";
  value = "";
  title = "";
  allow = "";
  allowFullscreen = false;
  crossOrigin = "";
  referrerPolicy = "";
  #src = "";
  srcSnapshot?: {
    crossOrigin: string;
    referrerPolicy: string;
    sandbox: string | null;
    allow: string;
    allowFullscreen: boolean;
  };
  get src() {
    return this.#src;
  }
  set src(next: string) {
    this.#src = next;
    this.srcSnapshot = {
      crossOrigin: this.crossOrigin,
      referrerPolicy: this.referrerPolicy,
      sandbox: this.attributes.sandbox ?? null,
      allow: this.allow,
      allowFullscreen: this.allowFullscreen,
    };
  }
  href = "";
  contentWindow = { postMessage: vi.fn() };
  top = 0;
  isContentEditable = false;
  get tagName() {
    return this.tag.toUpperCase();
  }
  constructor(public tag = "div") {
    super();
  }
  closest(selector: string): NodeStub | null {
    if (selector === "[hidden], [inert]" && (this.hidden || this.inert)) return this;
    return this.parent?.closest(selector) ?? null;
  }
  select() {}
  setAttribute(key: string, value: string) {
    this.attributes[key] = value;
  }
  getAttribute(key: string) {
    return this.attributes[key] ?? null;
  }
  removeAttribute(key: string) {
    delete this.attributes[key];
    if (key === "href") this.href = "";
  }
  appendChild(child: NodeStub) {
    this.insertBefore(child, null);
  }
  replaceChildren(...nodes: NodeStub[]) {
    this.textContent = "";
    for (const child of [...this.children]) child.remove();
    nodes.forEach((node) => this.appendChild(node));
  }
  replaceWith(node: NodeStub) {
    this.parent?.insertBefore(node, this);
    this.remove();
  }
  insertBefore(child: NodeStub, before: NodeStub | null) {
    child.remove();
    child.parent = this;
    this.children.splice(before ? this.children.indexOf(before) : this.children.length, 0, child);
  }
  remove() {
    if (!this.parent) return;
    if (this.contains(document.activeElement as unknown as NodeStub))
      Object.assign(document, { activeElement: document.body });
    this.parent.children = this.parent.children.filter((child) => child !== this);
    this.parent = undefined;
  }
  querySelectorAll(selector: string): NodeStub[] {
    const matches = (child: NodeStub) =>
      selector.split(",").some((part) => {
        const term = part.trim();
        if (term.startsWith(".")) return child.className.split(" ").includes(term.slice(1));
        if (term === '[aria-pressed="true"]') return child.attributes["aria-pressed"] === "true";
        return term.split("[")[0] === child.tag;
      });
    return this.children.flatMap((child) => [...(matches(child) ? [child] : []), ...child.querySelectorAll(selector)]);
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
  scrollIntoView = vi.fn();
  focus() {
    Object.assign(document, { activeElement: this });
    dispatch(this, "focus");
  }
  click() {
    dispatch(this, "click");
  }
  async requestFullscreen() {
    Object.assign(document, { fullscreenElement: this });
    dispatch(document, "fullscreenchange");
  }
}

async function setup({
  scene = "",
  query = "",
  feedUrl = origin + "/gallery/showcase.json",
  canonicalUrl = "https://lichtfeld.io/showcase/",
  items = fixture.items,
  mobile = false,
  saveData = false,
  offscreen = false,
  error = false,
  fullscreenEnabled = true,
  missingFullscreenMethod = "",
} = {}) {
  vi.useFakeTimers();
  const nodes = Object.fromEntries([...page.matchAll(/\bid="([^"]+)"/g)].map(([, id]) => [id, new NodeStub()]));
  nodes["browse-close"].tag = "button";
  nodes.browse.hidden = true;
  nodes["share-fallback"].hidden = true;
  nodes.browse.appendChild(nodes["browse-close"]);
  nodes.browse.appendChild(nodes["browse-grid"]);
  nodes.screen.top = offscreen ? 1000 : 0;
  const root = Object.assign(nodes.showcase, {
    dataset: {
      feedUrl,
      canonicalUrl,
      state: "loading",
      view: "player",
    },
    querySelector: (selector: string) => nodes[selector.slice(1)],
  });
  const location = new URL("https://lichtfeld.io/showcase/" + query);
  if (scene) location.searchParams.set("scene", scene);
  let drawerMatches = mobile;
  const drawerListeners: Array<() => void> = [];
  const resizeCallbacks: Array<() => void> = [];
  const win = Object.assign(new EventTarget(), {
    location,
    innerHeight: 900,
    matchMedia: (query: string) => ({
      get matches() {
        return query === "(max-width: 1199.98px)" ? drawerMatches : mobile;
      },
      addEventListener: (_: string, fn: () => void) => drawerListeners.push(fn),
    }),
    setInterval,
    setTimeout,
    clearTimeout,
    IntersectionObserver: class {},
    ResizeObserver: class {
      constructor(callback: () => void) {
        resizeCallbacks.push(callback);
      }
      observe() {}
      disconnect() {}
    },
  });
  const body = new NodeStub("body");
  const header = new NodeStub("header");
  header.className = "site-header";
  const main = new NodeStub("main");
  const inertSibling = new NodeStub();
  inertSibling.inert = true;
  for (const node of [header, main, inertSibling]) body.appendChild(node);
  main.appendChild(root);
  for (const id of ["rail", "player", "gallery-message", "announcement", "feedback"]) root.appendChild(nodes[id]);
  for (const id of ["fullscreen", "exit-fullscreen", "screen", "browse"]) nodes.player.appendChild(nodes[id]);
  for (const id of ["fullscreen", "exit-fullscreen"]) {
    nodes[id].appendChild(new NodeStub("svg"));
    nodes[id].appendChild(
      Object.assign(new NodeStub("span"), { textContent: id === "fullscreen" ? "Fullscreen" : "Exit fullscreen" }),
    );
  }
  for (const id of ["more-grid", "browse-toggle", "share", "description-toggle"]) {
    nodes.rail.appendChild(nodes[id]);
  }
  const doc = Object.assign(new EventTarget(), {
    title: "Original gallery title",
    querySelector: vi.fn((): NodeStub | null => null),
    body,
    createElement: (tag: string) => new NodeStub(tag),
    createElementNS: (namespaceURI: string, tag: string) => Object.assign(new NodeStub(tag), { namespaceURI }),
    documentElement: { classList: { toggle: vi.fn() } },
    hidden: false,
    fullscreenEnabled,
    activeElement: null as NodeStub | null,
    fullscreenElement: null as NodeStub | null,
    exitFullscreen: vi.fn(async () => {
      doc.fullscreenElement = null;
      dispatch(doc, "fullscreenchange");
    }),
  });
  if (missingFullscreenMethod === "request") Object.assign(nodes.player, { requestFullscreen: undefined });
  if (missingFullscreenMethod === "exit") Object.assign(doc, { exitFullscreen: undefined });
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
  const message = (event: string, id = first.id, source = frame().contentWindow, code?: string, progress?: number) =>
    dispatch(win, "message", {
      source,
      origin,
      data: {
        type: "lichtfeld.showcase.v1",
        id,
        event,
        ...(code === undefined ? {} : { code }),
        ...(progress === undefined ? {} : { progress }),
      },
    });
  const refresh = async (next: typeof items) => {
    fetch.mockResolvedValueOnce(Response.json({ version: 1, items: next }));
    await vi.advanceTimersByTimeAsync(15_000);
  };
  const setDrawer = (next: boolean) => {
    drawerMatches = next;
    drawerListeners.forEach((fn) => fn());
  };
  const triggerDescriptionResize = () => {
    resizeCallbacks.forEach((fn) => fn());
  };
  return {
    root,
    header,
    inertSibling,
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
    triggerDescriptionResize,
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
    const { nodes, root, frame, doc } = await setup({ error: true });
    expect(doc.title).toBe("Original gallery title");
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

  it("preserves the active viewer across reorders and edits, rejects smuggled embed queries and removes unpublished scenes", async () => {
    const { nodes, root, frame, refresh } = await setup();
    const original = frame();
    const edited = { ...first, title: "<img src=x>" };
    await refresh([second, edited]);
    expect(frame()).toBe(original);
    expect(nodes["scene-title"].textContent).toBe(edited.title);
    const smuggled = { ...edited, embed_url: first.embed_url + "?v=2" };
    await refresh([second, smuggled]);
    expect(frame()).toBe(original);
    expect(frame().src).toBe(first.embed_url);
    await refresh([second]);
    expect(frame()).not.toBe(original);
    expect(frame().src).toBe(second.embed_url);
    expect(nodes.notice.children).toHaveLength(1);
    await refresh([]);
    expect(frame()).toBeUndefined();
    expect(root.dataset.state).toBe("empty");
  });

  it("leaves a cancelled native share alone and ignores a late clipboard success", async () => {
    const { nodes, writeText, track } = await setup({ mobile: true });
    Object.assign(navigator, { share: vi.fn().mockRejectedValue(Object.assign(new Error(), { name: "AbortError" })) });
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).not.toHaveBeenCalled();
    Object.assign(navigator, { share: undefined });
    nodes.share.click();
    nodes["more-grid"].children[0].click();
    await vi.advanceTimersByTimeAsync(0);
    expect(writeText).toHaveBeenCalledOnce();
    expect(nodes.feedback.textContent).toBe("");
    expect(nodes.share.dataset.copied).toBeUndefined();
    expect(track).not.toHaveBeenCalledWith(ANALYTICS_EVENTS.showcaseShared, expect.anything());
  });

  it("uses native sharing on touch devices and keeps failed posters readable", async () => {
    const { nodes, writeText } = await setup({ mobile: true });
    const share = vi.fn().mockResolvedValue(undefined);
    Object.assign(navigator, { share });
    nodes.share.click();
    expect(share).toHaveBeenCalledWith({ title: first.title, url: "https://lichtfeld.io/showcase/?scene=" + first.id });
    expect(writeText).not.toHaveBeenCalled();
    const poster = nodes.screen.querySelector("img");
    const container = poster.parent;
    dispatch(poster, "error");
    expect(container?.children[0].textContent).toBe(first.title);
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

  it("extends loading on heartbeats without changing the live status or restarting after ready", async () => {
    const { nodes, frame, message } = await setup();
    const viewer = frame();
    const loading = nodes.screen.querySelector(".scene-loading");
    const status = loading.querySelector(".scene-loading-status");
    const progress = loading.querySelector(".scene-loading-progress");
    expect(status.attributes.role).toBe("status");
    expect(progress.attributes["aria-hidden"]).toBe("true");
    for (const value of [0, 1]) message("progress", first.id, viewer.contentWindow, undefined, value);
    expect(progress.textContent).toBe("");
    await vi.advanceTimersByTimeAsync(44_000);
    message("loading", first.id, viewer.contentWindow, undefined, 0.126);
    expect(progress.textContent).toBe("13%");
    await vi.advanceTimersByTimeAsync(44_000);
    message("progress", first.id, viewer.contentWindow, undefined, 0.75);
    await vi.advanceTimersByTimeAsync(44_000);
    expect(nodes.screen.dataset.phase).toBe("loading");
    expect(progress.textContent).toBe("75%");
    message("progress", first.id, viewer.contentWindow, undefined, 1);
    expect(progress.textContent).toBe("");
    expect(nodes.screen.querySelector(".scene-loading-status")).toBe(status);
    expect(status.textContent).toBe("Loading 3D scene…");
    message("ready");
    message("loading");
    message("progress", first.id, viewer.contentWindow, undefined, 0.99);
    await vi.advanceTimersByTimeAsync(300_000);
    expect(progress.textContent).toBe("");
    expect(nodes.screen.dataset.phase).toBe("ready");
    expect(frame()).toBe(viewer);
  });

  it("completes the ready transition and clears the timer even if host_state postMessage throws", async () => {
    const { nodes, frame, message, track } = await setup();
    const viewer = frame();
    viewer.contentWindow.postMessage.mockImplementation(() => {
      throw new Error("transport closed");
    });
    expect(() => message("loading", first.id, viewer.contentWindow, undefined, 0.4)).not.toThrow();
    expect(() => message("ready")).not.toThrow();
    expect(nodes.screen.dataset.phase).toBe("ready");
    expect(nodes.screen.querySelector(".scene-veil").inert).toBe(true);
    expect(track.mock.calls.filter(([name]) => name === ANALYTICS_EVENTS.viewerFirstFrame)).toHaveLength(1);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(nodes.screen.dataset.phase).toBe("ready");
    expect(frame()).toBe(viewer);
  });

  it("stops at five minutes despite continuing heartbeats and gives retry a fresh budget", async () => {
    const { nodes, frame, message } = await setup();
    const original = frame();
    for (let i = 0; i < 7; i++) {
      await vi.advanceTimersByTimeAsync(40_000);
      message(i % 2 ? "loading" : "progress");
    }
    await vi.advanceTimersByTimeAsync(19_999);
    expect(frame()).toBe(original);
    await vi.advanceTimersByTimeAsync(1);
    expect(frame()).toBeUndefined();
    expect(nodes.screen.dataset.phase).toBe("failed");
    nodes.screen.querySelector("button").click();
    await vi.advanceTimersByTimeAsync(44_999);
    message("progress", first.id, original.contentWindow);
    message("progress", first.id, frame().contentWindow, undefined, 1.1);
    message("loading", second.id);
    expect(nodes.screen.dataset.phase).toBe("loading");
    await vi.advanceTimersByTimeAsync(1);
    expect(nodes.screen.dataset.phase).toBe("failed");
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
    expect(nodes.screen.querySelector("button")).toBeUndefined();
    await vi.advanceTimersByTimeAsync(0);
    expect(nodes.screen.querySelector("button").textContent).toBe("Retry");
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

  it("supports outer-page keyboard shortcuts and wraps scene navigation", async () => {
    const { nodes, doc, frame } = await setup();
    expect(nodes["browse-heading"].textContent).toBe("Browse More Scenes (3)");
    dispatch(doc, "keydown", { key: "ArrowLeft" });
    expect(frame().src).toBe(third.embed_url);
    dispatch(doc, "keydown", { key: "ArrowRight" });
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
    for (const modifier of ["shiftKey", "ctrlKey", "metaKey", "altKey"]) {
      dispatch(doc, "keydown", { key: "F", [modifier]: true });
      expect(doc.fullscreenElement).toBeNull();
    }
    dispatch(doc, "keydown", { key: "f", repeat: true });
    expect(doc.fullscreenElement).toBeNull();
    dispatch(doc, "keydown", { key: "f" });
    expect(doc.fullscreenElement).toBe(nodes.player);
    await vi.advanceTimersByTimeAsync(0);
    dispatch(doc, "keydown", { key: "F" });
    expect(doc.fullscreenElement).toBeNull();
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

  it("turns the desktop overlay into a modal on narrower screens without changing the viewer", async () => {
    const { nodes, doc, header, frame, setDrawer } = await setup();
    const viewer = frame();
    nodes["browse-toggle"].click();
    expect(nodes.browse.attributes.role).toBe("region");
    expect(nodes.rail.inert).toBe(false);
    nodes.share.focus();
    setDrawer(true);
    expect(nodes.browse.attributes).toMatchObject({ role: "dialog", "aria-modal": "true" });
    expect(doc.activeElement).toBe(nodes["browse-close"]);
    expect(header.inert && nodes.rail.inert && nodes.screen.inert).toBe(true);
    dispatch(doc, "keydown", { key: "Escape" });
    expect(doc.activeElement).toBe(nodes["browse-toggle"]);
    expect(nodes["browse-toggle"].attributes["aria-expanded"]).toBe("false");
    expect(header.inert || nodes.rail.inert || nodes.screen.inert).toBe(false);
    expect(frame()).toBe(viewer);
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

describe("showcase fullscreen ownership", () => {
  const hostState = (immersive: boolean, id = first.id) => [
    { type: "lichtfeld.showcase.v1", id, event: "host_state", fullscreenOwner: "host", immersive },
    origin,
  ];

  it("advertises ownership on load, loading, ready and native changes while preserving viewer identity", async () => {
    const { nodes, doc, frame, message, root } = await setup();
    const viewer = frame();
    const post = viewer.contentWindow.postMessage;
    dispatch(viewer, "load");
    message("loading");
    message("ready");
    expect(post.mock.calls).toStrictEqual([hostState(false), hostState(false), hostState(false)]);
    nodes.fullscreen.focus();
    nodes.fullscreen.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
    expect(nodes.feedback.parent).toBe(nodes.player);
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("true");
    expect(post.mock.calls.at(-1)).toStrictEqual(hostState(true));
    message("fullscreen_enter");
    expect(doc.exitFullscreen).not.toHaveBeenCalled();
    nodes["exit-fullscreen"].click();
    expect(nodes.feedback.parent).toBe(root);
    expect(doc.activeElement).toBe(nodes.fullscreen);
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("false");
    expect(post.mock.calls.at(-1)).toStrictEqual(hostState(false));
    expect(frame()).toBe(viewer);
  });

  it("accepts commands only from the active viewer and handles idempotent CSS entry and exit", async () => {
    const { nodes, frame, message, root, win } = await setup({ fullscreenEnabled: false });
    const stale = frame();
    nodes["more-grid"].children[0].click();
    const viewer = frame();
    const post = viewer.contentWindow.postMessage;
    dispatch(stale, "load");
    message("fullscreen_toggle", second.id, stale.contentWindow);
    message("fullscreen_enter", first.id);
    message("fullscreen_enter", second.id, viewer.contentWindow, "timeout");
    dispatch(win, "message", {
      source: viewer.contentWindow,
      origin: origin + ".example",
      data: { type: "lichtfeld.showcase.v1", id: second.id, event: "fullscreen_toggle" },
    });
    message("fullscreen_exit", second.id);
    expect(root.dataset.focus).toBeUndefined();
    expect(post).not.toHaveBeenCalled();
    nodes["browse-toggle"].click();
    message("fullscreen_enter", second.id);
    message("fullscreen_toggle", second.id);
    expect(nodes.browse.hidden).toBe(false);
    expect(root.dataset.focus).toBeUndefined();
    nodes["browse-close"].click();
    message("fullscreen_enter", second.id);
    expect(root.dataset.focus).toBe("true");
    message("fullscreen_enter", second.id);
    expect(root.dataset.focus).toBe("true");
    message("ready", second.id);
    message("fullscreen_exit", second.id);
    message("fullscreen_exit", second.id);
    expect(root.dataset.focus).toBeUndefined();
    message("fullscreen_toggle", second.id);
    expect(root.dataset.focus).toBe("true");
    message("fullscreen_toggle", second.id);
    expect(post.mock.calls).toStrictEqual([true, true, false, true, false].map((value) => hostState(value, second.id)));
  });

  it.each([{ fullscreenEnabled: false }, { missingFullscreenMethod: "request" }, { missingFullscreenMethod: "exit" }])(
    "keeps both labels and icons with incomplete fullscreen support %o",
    async (options) => {
      const { root, nodes, doc } = await setup(options);
      nodes.fullscreen.click();
      expect(root.dataset.focus).toBe("true");
      expect(doc.fullscreenElement).toBeNull();
      nodes["exit-fullscreen"].click();
      expect(root.dataset.focus).toBeUndefined();
      for (const id of ["fullscreen", "exit-fullscreen"]) {
        expect(nodes[id].querySelector("svg")).toBeDefined();
        expect(nodes[id].querySelector("span").textContent).toBe(
          id === "fullscreen" ? "Fullscreen" : "Exit fullscreen",
        );
      }
    },
  );

  it.each(["throw", "reject"])(
    "falls back when native entry fails (%s) and clears CSS on native entry",
    async (failure) => {
      const { nodes, root, doc, frame, track } = await setup();
      const request = vi.spyOn(nodes.player, "requestFullscreen").mockImplementationOnce(() => {
        if (failure === "throw") throw new Error("unsupported");
        return Promise.reject(new Error("denied"));
      });
      nodes.fullscreen.click();
      await vi.advanceTimersByTimeAsync(0);
      expect(root.dataset.focus).toBe("true");
      expect(nodes.rail.inert).toBe(true);
      expect(nodes.feedback.textContent).toBe("");
      expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
      dispatch(doc, "fullscreenchange");
      expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("true");
      await nodes.player.requestFullscreen();
      expect(root.dataset.focus).toBeUndefined();
      expect(nodes.rail.inert).toBe(false);
      expect(request).toHaveBeenCalledTimes(2);
      expect(track.mock.calls.filter(([name]) => name === ANALYTICS_EVENTS.showcaseFullscreenToggled)).toHaveLength(1);
      expect(frame().contentWindow.postMessage.mock.calls).toStrictEqual([hostState(true), hostState(true)]);
    },
  );

  it("recognizes descendant fullscreen, handles exit rejection, and restores focus on browser exit", async () => {
    const { nodes, doc, frame, message } = await setup();
    nodes.player.focus();
    await frame().requestFullscreen();
    expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
    expect(nodes.feedback.parent).toBe(nodes.player);
    doc.exitFullscreen.mockRejectedValueOnce(new Error("denied"));
    nodes["exit-fullscreen"].click();
    nodes["exit-fullscreen"].click();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.exitFullscreen).toHaveBeenCalledOnce();
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("true");
    doc.body.focus();
    message("fullscreen_exit");
    expect(doc.fullscreenElement).toBeNull();
    expect(doc.activeElement).toBe(nodes.fullscreen);
  });

  it.each(["resolve", "reject"])("ignores duplicate and stale requests after a scene switch (%s)", async (result) => {
    const { root, nodes, doc, message } = await setup();
    let finish!: () => void;
    const request = vi.spyOn(nodes.player, "requestFullscreen").mockImplementation(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = () => {
            if (result === "reject") return reject(new Error("denied"));
            doc.fullscreenElement = nodes.player;
            dispatch(doc, "fullscreenchange");
            resolve();
          };
        }),
    );
    message("fullscreen_toggle");
    nodes.fullscreen.click();
    expect(request).toHaveBeenCalledOnce();
    nodes["more-grid"].children[0].click();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.fullscreenElement).toBeNull();
    expect(root.dataset.focus).toBeUndefined();
    expect(nodes.feedback.textContent).toBe("");
  });

  it.each([
    ["exit", "resolve"],
    ["exit", "reject"],
    ["escape", "resolve"],
    ["escape", "reject"],
    ["bridge_exit", "resolve"],
    ["bridge_exit", "reject"],
    ["browse", "resolve"],
    ["browse", "reject"],
  ] as const)("cancels a pending native fullscreen request on %s (%s)", async (cancelVia, result) => {
    const { root, nodes, doc, message } = await setup();
    let finish!: () => void;
    vi.spyOn(nodes.player, "requestFullscreen").mockImplementationOnce(
      () =>
        new Promise<void>((resolve, reject) => {
          finish = () => {
            if (result === "reject") return reject(new Error("denied"));
            doc.fullscreenElement = nodes.player;
            dispatch(doc, "fullscreenchange");
            resolve();
          };
        }),
    );
    nodes.fullscreen.click();
    if (cancelVia === "exit") nodes["exit-fullscreen"].click();
    else if (cancelVia === "escape") dispatch(doc, "keydown", { key: "Escape" });
    else if (cancelVia === "bridge_exit") message("fullscreen_exit");
    else nodes["browse-toggle"].click();
    finish();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.fullscreenElement).toBeNull();
    expect(root.dataset.focus).toBeUndefined();
  });

  it.each(["resolve", "reject"] as const)(
    "cancels a pending native fullscreen request across same-scene fail and retry (%s)",
    async (result) => {
      const { root, nodes, doc, message } = await setup();
      let finish!: () => void;
      vi.spyOn(nodes.player, "requestFullscreen").mockImplementationOnce(
        () =>
          new Promise<void>((resolve, reject) => {
            finish = () => {
              if (result === "reject") return reject(new Error("denied"));
              doc.fullscreenElement = nodes.player;
              dispatch(doc, "fullscreenchange");
              resolve();
            };
          }),
      );
      nodes.fullscreen.click();
      message("error", first.id, undefined, "viewer_unavailable");
      nodes.screen.querySelector("button").click();
      finish();
      await vi.advanceTimersByTimeAsync(0);
      expect(doc.fullscreenElement).toBeNull();
      expect(root.dataset.focus).toBeUndefined();
    },
  );

  it("moves focus inside fullscreen when triggered via F from the rail and restores it on exit", async () => {
    const { nodes, doc } = await setup();
    nodes.share.focus();
    dispatch(doc, "keydown", { key: "f" });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.fullscreenElement).toBe(nodes.player);
    expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
    nodes["exit-fullscreen"].click();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.fullscreenElement).toBeNull();
    expect(doc.activeElement).toBe(nodes.share);

    // Falls back to #fullscreen if the original rail invoker becomes hidden or detached.
    nodes["browse-toggle"].focus();
    dispatch(doc, "keydown", { key: "f" });
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
    nodes["browse-toggle"].hidden = true;
    nodes["exit-fullscreen"].click();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.activeElement).toBe(nodes.fullscreen);
  });

  it("ignores queued entry fullscreenchange and preserves new-scene focus when canceled request resolves first", async () => {
    const { root, nodes, doc, frame, track } = await setup();
    let resolveEnter!: () => void;
    let resolveExit!: () => void;
    vi.spyOn(nodes.player, "requestFullscreen").mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveEnter = () => {
            doc.fullscreenElement = nodes.player;
            resolve();
          };
        }),
    );
    doc.exitFullscreen.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          resolveExit = () => {
            doc.fullscreenElement = null;
            dispatch(doc, "fullscreenchange");
            resolve();
          };
        }),
    );

    nodes.share.focus();
    dispatch(doc, "keydown", { key: "f" });
    nodes["more-grid"].children[0].click();
    const replacement = frame();
    expect(doc.activeElement).toBe(nodes.player);

    // Promise resolves BEFORE queued entry fullscreenchange fires (WHATWG event ordering).
    resolveEnter();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.exitFullscreen).toHaveBeenCalledOnce();

    // Queued entry fullscreenchange fires while exit is already in flight.
    dispatch(doc, "fullscreenchange");
    expect(replacement.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(doc.activeElement).toBe(nodes.player);

    // Exit completes cleanly without firing analytics or restoring stale #share focus.
    resolveExit();
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.fullscreenElement).toBeNull();
    expect(root.dataset.focus).toBeUndefined();
    expect(replacement.contentWindow.postMessage).not.toHaveBeenCalled();
    expect(track).not.toHaveBeenCalledWith(ANALYTICS_EVENTS.showcaseFullscreenToggled, expect.anything());
    expect(doc.activeElement).toBe(nodes.player);
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("false");
  });
});

describe("showcase lifecycle and interaction", () => {
  it("excludes a removed publication immediately, even across stale feeds, and accepts a fresh publication", async () => {
    const { message, nodes, frame, fetch, refresh, doc } = await setup({ scene: first.id, items: [first] });
    nodes.fullscreen.click();
    message("unavailable", first.id, undefined, "publication_removed");
    expect(fetch).toHaveBeenCalledTimes(2);
    expect(frame()).toBeUndefined();
    expect(doc.fullscreenElement).toBeNull();
    expect(nodes.screen.children).toHaveLength(0);
    expect(nodes["scene-title"].title).toBe("");
    expect(nodes.credit.title).toBe("");
    expect(nodes.standalone.href).toBe("");
    expect(nodes["scene-title"].textContent).toBe("");
    await vi.advanceTimersByTimeAsync(0);
    expect(frame()).toBeUndefined();
    expect(nodes["gallery-message"].querySelector("button")).toBeUndefined();
    await refresh([first, second]);
    expect(frame().src).toBe(second.embed_url);
    expect(nodes["more-grid"].children).toHaveLength(0);
    await refresh([first, second, third]);
    expect(frame().src).toBe(second.embed_url);
    expect(nodes["more-grid"].children.map((card) => card.dataset.scene)).toEqual([third.id]);
  });

  it("removes an unpublished scene from both grids and exits Focus even with alternatives", async () => {
    const { nodes, root, message, frame } = await setup({ fullscreenEnabled: false });
    nodes["browse-toggle"].click();
    nodes["browse-close"].click();
    nodes.fullscreen.click();
    message("error", first.id, undefined, "publication_removed");
    await vi.advanceTimersByTimeAsync(0);
    expect(root.dataset.focus).toBeUndefined();
    expect(frame().src).toBe(second.embed_url);
    expect(nodes.standalone.href).toBe(second.viewer_url);
    for (const grid of [nodes["browse-grid"], nodes["more-grid"]]) {
      expect(grid.children.map((card) => card.dataset.scene)).not.toContain(first.id);
    }
  });

  it.each(["gone", "edited", "failed"])("revalidates before offering recovery on unavailable (%s)", async (result) => {
    const { message, nodes, frame, fetch, doc } = await setup();
    fetch.mockResolvedValueOnce(
      result === "failed"
        ? new Response(null, { status: 503 })
        : Response.json({ version: 1, items: result === "gone" ? [second] : [{ ...first, title: "Edited" }] }),
    );
    frame().focus();
    message("unavailable");
    expect(frame()).toBeUndefined();
    expect(nodes.screen.querySelector("button")).toBeUndefined();
    expect(fetch).toHaveBeenCalledTimes(2);
    await vi.advanceTimersByTimeAsync(0);
    if (result === "gone") {
      expect(frame().src).toBe(second.embed_url);
      expect(nodes.screen.querySelector("a")).toBeUndefined();
    } else {
      const retry = nodes.screen.querySelector("button");
      expect(retry.textContent).toBe("Retry");
      expect(doc.activeElement).toBe(retry);
      expect(nodes.screen.querySelector("a").href).toBe(first.viewer_url);
    }
  });

  it("preserves a healthy viewer on a failed background poll", async () => {
    const { frame, fetch, message, nodes } = await setup();
    const original = frame();
    message("ready");
    fetch.mockRejectedValueOnce(new Error("offline"));
    await vi.advanceTimersByTimeAsync(15000);
    expect(frame()).toBe(original);
    expect(nodes.screen.dataset.phase).toBe("ready");
  });

  it("moves focus from Explore to the stage and from the failed viewer to Retry", async () => {
    const { nodes, frame, doc, message } = await setup({ mobile: true });
    const explore = nodes.screen.querySelector("button");
    explore.focus();
    explore.click();
    expect(doc.activeElement).toBe(nodes.player);
    frame().focus();
    message("error", first.id, undefined, "viewer_unavailable");
    expect(doc.activeElement).toBe(nodes.screen.querySelector("button"));
    doc.activeElement?.click();
    frame().focus();
    doc.body.focus();
    message("error", first.id, undefined, "unsupported_device");
    expect(doc.activeElement).toBe(nodes.screen.querySelector("button"));
  });

  it("resets hidden metadata, actions, grids and title when the last publication disappears", async () => {
    const { nodes, doc, refresh, writeText } = await setup({ scene: "  " });
    expect(nodes.notice.children).toHaveLength(0);
    expect(doc.title).toBe(first.title + " | LichtFeld Gallery");
    expect(nodes["scene-title"].title).toBe(first.title);
    nodes["more-grid"].children[0].click();
    expect(doc.title).toBe(second.title + " | LichtFeld Gallery");
    await refresh([first, { ...second, title: "Renamed", description: "x".repeat(221) }]);
    expect(doc.title).toBe("Renamed | LichtFeld Gallery");
    nodes["browse-toggle"].click();
    nodes["browse-close"].click();
    writeText.mockRejectedValueOnce(new Error("no clipboard"));
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(nodes["share-fallback-url"].value).toContain(second.id);
    doc.hidden = false;
    const response = Response.json({ version: 1, items: [] });
    vi.mocked(fetch).mockResolvedValueOnce(response);
    dispatch(doc, "visibilitychange");
    await vi.advanceTimersByTimeAsync(0);
    expect(doc.title).toBe("Original gallery title");
    for (const id of ["scene-title", "credit", "description", "notice", "more-grid", "browse-grid", "feedback"]) {
      expect(nodes[id].children).toHaveLength(0);
      expect(nodes[id].textContent).toBe("");
    }
    expect(nodes["description-toggle"].hidden).toBe(true);
    expect(nodes["scene-title"].title).toBe("");
    expect(nodes.credit.title).toBe("");
    expect(nodes.standalone.href).toBe("");
    expect(nodes["share-fallback"].hidden).toBe(true);
    expect(nodes["share-fallback-url"].value).toBe("");
    expect(nodes.share.dataset.copied).toBeUndefined();
  });

  it("isolates Focus mode, handles Escape and F, and exits on empty", async () => {
    const { root, nodes, doc, header, inertSibling, refresh, track } = await setup({
      mobile: true,
      fullscreenEnabled: false,
    });
    expect(nodes.fullscreen.hidden).toBe(false);
    header.focus();
    dispatch(doc, "keydown", { key: "f" });
    expect(root.dataset.focus).toBeUndefined();
    nodes.player.focus();
    doc.querySelector.mockReturnValueOnce(new NodeStub("dialog"));
    dispatch(doc, "keydown", { key: "f" });
    expect(root.dataset.focus).toBeUndefined();
    dispatch(doc, "keydown", { key: "f" });
    expect(root.dataset.focus).toBe("true");
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("true");
    expect(doc.documentElement.classList.toggle).toHaveBeenCalledWith("showcase-focus-open", true);
    expect(nodes.rail.inert && header.inert).toBe(true);
    expect(nodes.player.inert).toBe(false);
    expect(doc.activeElement).toBe(nodes["exit-fullscreen"]);
    dispatch(doc, "keydown", { key: "Escape" });
    expect(root.dataset.focus).toBeUndefined();
    expect(doc.activeElement).toBe(nodes.fullscreen);
    expect(nodes.fullscreen.attributes["aria-pressed"]).toBe("false");
    expect(header.inert).toBe(false);
    expect(inertSibling.inert).toBe(true);
    expect(track.mock.calls.filter(([name]) => name === ANALYTICS_EVENTS.showcaseFullscreenToggled)).toHaveLength(2);
    nodes.fullscreen.click();
    await refresh([]);
    expect(root.dataset.focus).toBeUndefined();
    expect(header.inert || nodes.rail.inert).toBe(false);
    expect(doc.documentElement.classList.toggle).toHaveBeenCalledWith("showcase-focus-open", false);
  });

  it("isolates mobile Browse and restores a visible control if the invoker vanishes", async () => {
    const { nodes, doc, header, inertSibling, refresh } = await setup({ mobile: true });
    nodes["browse-toggle"].click();
    expect(nodes.browse.attributes).toMatchObject({ role: "dialog", "aria-modal": "true" });
    expect(header.inert && nodes.rail.inert && nodes.screen.inert).toBe(true);
    dispatch(doc, "keydown", { key: "Tab", shiftKey: true });
    expect(doc.activeElement).toBe(nodes["browse-grid"].children.at(-1));
    expect(nodes["browse-grid"].children.at(-1)?.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    dispatch(doc, "keydown", { key: "Tab" });
    expect(doc.activeElement).toBe(nodes["browse-close"]);
    expect(nodes["browse-close"].scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    await refresh([first]);
    expect(nodes.browse.attributes).toMatchObject({ role: "region", "aria-modal": "false" });
    expect(header.inert || nodes.rail.inert || nodes.screen.inert).toBe(false);
    expect(inertSibling.inert).toBe(true);
    expect(doc.activeElement).toBe(nodes.screen.querySelector("button"));
    await refresh([first, second]);
    nodes["browse-toggle"].click();
    nodes["browse-toggle"].remove();
    nodes["browse-close"].click();
    expect(doc.activeElement).toBe(nodes.screen.querySelector("button"));
  });

  it("builds Browse lazily and updates keyed cards without reloading unchanged thumbnails", async () => {
    const { nodes, refresh, doc } = await setup({ mobile: true });
    const rail = nodes["more-grid"];
    const grid = nodes["browse-grid"];
    expect(grid.children).toHaveLength(0);
    const row = rail.children[1];
    const thumb = row.querySelector("img");
    expect(row.querySelector(".scene-excerpt").textContent).toBe(third.description);
    expect(row.querySelector(".scene-byline").textContent).toBe("Source: " + third.credit);
    nodes["browse-toggle"].click();
    const [one, two, three] = grid.children;
    const photo = three.querySelector("img");
    expect(one.attributes["aria-pressed"]).toBe("true");
    for (const card of [one, row]) {
      const cover = card.querySelector(".scene-cover");
      expect(cover.querySelector(".scene-poster").querySelector("img").srcSnapshot).toMatchObject({
        crossOrigin: "anonymous",
        referrerPolicy: "no-referrer",
      });
      const eye = cover.querySelector(".scene-selected-indicator");
      expect(eye.attributes["aria-hidden"]).toBe("true");
      expect(eye.querySelector("svg").namespaceURI).toBe("http://www.w3.org/2000/svg");
      expect(eye.querySelector("circle").attributes.r).toBe("3");
      expect(eye.querySelector("path").attributes.d).toContain("M1 12");
      expect(card.querySelector(".scene-meta, .scene-format-badge, .pill")).toBeUndefined();
    }
    two.click();
    expect(doc.activeElement).toBe(nodes.screen.querySelector("button"));
    expect(rail.children[1]).toBe(row);
    expect(row.querySelector("img")).toBe(thumb);
    nodes["browse-toggle"].click();
    expect(two.scrollIntoView).toHaveBeenCalledWith({ block: "nearest" });
    expect(two.attributes["aria-pressed"]).toBe("true");
    expect(one.attributes["aria-pressed"]).toBe("false");
    const edit = {
      ...third,
      title: "Renamed",
      credit: "New credit",
      description: "New excerpt",
      format: "ssog",
      size_bytes: 2000,
    };
    await refresh([edit, second, first]);
    expect(grid.children[0]).toBe(three);
    expect(rail.children[0]).toBe(row);
    expect(three.querySelector("img")).toBe(photo);
    expect(row.querySelector("img")).toBe(thumb);
    for (const card of [three, row]) {
      expect(card.querySelector(".scene-name").textContent).toBe(edit.title);
      expect(card.querySelector(".scene-excerpt").textContent).toBe(edit.description);
      expect(card.querySelector(".scene-byline").textContent).toBe("Source: " + edit.credit);
    }
    await refresh([{ ...edit, poster_url: third.poster_url.split("?")[0] + "?v=2" }, second, first]);
    expect(three.querySelector("img")).not.toBe(photo);
    expect(row.querySelector("img")).not.toBe(thumb);
  });

  it("leaves single-scene arrows unconsumed", async () => {
    const { nodes, doc } = await setup({ items: [first] });
    nodes.player.focus();
    for (const key of ["ArrowLeft", "ArrowRight"]) {
      const event = Object.assign(new Event("keydown", { cancelable: true }), { key });
      expect(doc.dispatchEvent(event)).toBe(true);
    }
  });

  it.each(["x".repeat(221), "One\n\nTwo\n\nThree"])(
    "clamps long descriptions and resets on selection %#",
    async (description) => {
      const { nodes } = await setup({ items: [{ ...first, description }, second] });
      const toggle = nodes["description-toggle"];
      expect(toggle.hidden).toBe(false);
      expect(nodes.description.className).toContain("is-clamped");
      toggle.click();
      expect(toggle.textContent).toBe("Show less");
      expect(toggle.attributes["aria-expanded"]).toBe("true");
      expect(nodes.description.className).not.toContain("is-clamped");
      expect(nodes.description.className).toContain("is-expanded");
      toggle.click();
      expect(toggle.textContent).toBe("Read more");
      toggle.click();
      nodes["more-grid"].children[0].click();
      expect(toggle.hidden).toBe(true);
      expect(nodes.description.className).not.toContain("is-expanded");
      nodes["more-grid"].children[0].click();
      expect(toggle.attributes["aria-expanded"]).toBe("false");
      expect(nodes.description.className).toContain("is-clamped");
    },
  );

  it("keeps full titles and trims source labels, including blank credits", async () => {
    const title = "Very long scene name ".repeat(5).trim();
    const credit = "Capture team ".repeat(10).trim();
    const { nodes } = await setup({
      items: [
        { ...first, title, credit: "  " + credit + " " },
        { ...second, credit: "  " },
      ],
    });
    expect(nodes["scene-title"].textContent).toBe(title);
    expect(nodes["scene-title"].title).toBe(title);
    expect(nodes.credit.textContent).toBe("Source: " + credit);
    expect(nodes.credit.title).toBe(credit);
    expect(nodes.standalone.href).toBe(first.viewer_url);
    expect(nodes["more-grid"].querySelector(".scene-byline").textContent).toBe("");
    nodes["more-grid"].children[0].click();
    expect(nodes["scene-title"].title).toBe(second.title);
    expect(nodes.credit.textContent).toBe("");
    expect(nodes.credit.title).toBe("");
    expect(nodes["more-grid"].querySelector(".scene-byline").textContent).toBe("Source: " + credit);
  });

  it("measures wrapped text via layout metrics and ResizeObserver without false positives", async () => {
    const { nodes, win, triggerDescriptionResize } = await setup({
      items: [
        { ...first, description: "a".repeat(250) },
        { ...second, description: "b".repeat(181) },
      ],
    });
    const toggle = nodes["description-toggle"];
    // Headless fallback (clientHeight === 0) shows Read more for > 220 chars.
    expect(toggle.hidden).toBe(false);
    // Once layout metrics exist and text fits (e.g. wide tablet rail), no false positive!
    Object.assign(nodes.description, { clientHeight: 84, scrollHeight: 84 });
    triggerDescriptionResize();
    expect(toggle.hidden).toBe(true);
    expect(nodes.description.className).not.toContain("is-clamped");
    // Switching to another scene that overflows shows Read more.
    Object.assign(nodes.description, { clientHeight: 84, scrollHeight: 105 });
    nodes["more-grid"].children[0].click();
    expect(toggle.hidden).toBe(false);
    expect(nodes.description.className).toContain("is-clamped");
    // Within 1px subpixel tolerance, Read more hides on resize.
    nodes.description.scrollHeight = 85;
    dispatch(win, "resize");
    expect(toggle.hidden).toBe(true);
    expect(nodes.description.className).not.toContain("is-clamped");
    // Narrowing again via ResizeObserver (e.g. exiting fullscreen) restores Read more.
    nodes.description.scrollHeight = 105;
    triggerDescriptionResize();
    expect(toggle.hidden).toBe(false);
    toggle.click();
    nodes.description.scrollHeight = 84;
    dispatch(win, "resize");
    expect(nodes.description.className).toContain("is-expanded");
    toggle.click();
    expect(toggle.hidden).toBe(true);
  });

  it("ignores collapsed 0px auto-fit tracks and missing vertical rows in card arrow navigation", async () => {
    const { nodes, doc } = await setup();
    nodes["browse-toggle"].click();
    const grid = nodes["browse-grid"];
    vi.stubGlobal("getComputedStyle", () => ({ gridTemplateColumns: "260px 260px 260px 0px" }));
    grid.children[0].focus();
    const down = Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowDown" });
    Object.defineProperty(down, "target", { value: grid.children[0] });
    grid.dispatchEvent(down);
    expect(down.defaultPrevented).toBe(false);
    expect(doc.activeElement).toBe(grid.children[0]);
    const right = Object.assign(new Event("keydown", { cancelable: true }), { key: "ArrowRight" });
    Object.defineProperty(right, "target", { value: grid.children[0] });
    grid.dispatchEvent(right);
    expect(right.defaultPrevented).toBe(true);
    expect(doc.activeElement).toBe(grid.children[1]);
  });

  it("morphs Share to a checkmark for 2200ms and clears it on selection", async () => {
    const { nodes } = await setup();
    const svg = nodes.share.querySelector("svg");
    expect(svg.namespaceURI).toBe("http://www.w3.org/2000/svg");
    expect(svg.querySelectorAll("circle")).toHaveLength(3);
    expect(svg.querySelectorAll("line")).toHaveLength(2);
    expect(nodes.share.querySelector(".share-label").textContent).toBe("Share");
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(2199);
    expect(nodes.share.dataset.copied).toBe("true");
    expect(nodes.share.querySelector("svg").querySelector("path").attributes.d).toBe("M5 12l4 4L19 6");
    expect(nodes.share.querySelector(".share-label").textContent).toBe("Copied");
    expect(nodes.feedback.textContent).toBe("Link copied to clipboard!");
    await vi.advanceTimersByTimeAsync(1);
    expect(nodes.share.dataset.copied).toBeUndefined();
    expect(nodes.share.querySelector(".share-label").textContent).toBe("Share");
    expect(nodes.share.querySelectorAll("circle")).toHaveLength(3);
    nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    nodes["more-grid"].children[0].click();
    expect(nodes.share.dataset.copied).toBeUndefined();
    expect(nodes.feedback.textContent).toBe("");
  });

  it("hardens iframe sandbox, minimal allow, and anonymous crossOrigin poster before assigning src", async () => {
    const { nodes, frame } = await setup();
    const iframe = frame();
    expect(iframe.srcSnapshot).toEqual({
      crossOrigin: "",
      referrerPolicy: "no-referrer",
      sandbox: "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-pointer-lock",
      allow: "fullscreen",
      allowFullscreen: true,
    });
    expect(iframe.attributes.sandbox).not.toMatch(/allow-top-navigation|allow-modals|allow-forms|allow-downloads/);
    expect(iframe.allow).toBe("fullscreen");
    const poster = nodes.screen.querySelector("img");
    expect(poster.srcSnapshot).toMatchObject({
      crossOrigin: "anonymous",
      referrerPolicy: "no-referrer",
    });
    const railThumb = nodes["more-grid"].querySelector("img");
    expect(railThumb.srcSnapshot).toMatchObject({
      crossOrigin: "anonymous",
      referrerPolicy: "no-referrer",
    });
  });

  it("degrades gracefully on malformed runtime feedUrl and falls back on unsafe canonicalUrl", async () => {
    const bad = await setup({ feedUrl: "https://portal.lichtfeld.io/gallery/showcase.json?evil=1" });
    expect(bad.root.dataset.state).toBe("error");
    expect(bad.frame()).toBeUndefined();
    expect(bad.fetch).not.toHaveBeenCalled();

    const unsafeCanonical = await setup({ canonicalUrl: "javascript:alert(1)" });
    unsafeCanonical.nodes.share.click();
    await vi.advanceTimersByTimeAsync(0);
    expect(unsafeCanonical.writeText).toHaveBeenCalledWith("https://lichtfeld.io/showcase/?scene=" + first.id);
  });

  it("treats duplicate ?scene= query parameters deterministically as unavailable", async () => {
    const { nodes, frame } = await setup({ query: `?scene=${second.id}&scene=${third.id}` });
    expect(nodes.notice.children[0].textContent).toMatch(/no longer available/);
    expect(frame().src).toBe(first.embed_url);
  });
});

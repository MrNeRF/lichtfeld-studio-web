import { ANALYTICS_EVENTS, trackEvent } from "@/utils/analytics";
import { listenToShowcaseBridge } from "./bridge";
import {
  fetchShowcaseFeed,
  formatPublishedDate,
  formatSceneFormat,
  resolveShowcaseFeedUrl,
  type ShowcaseItem,
} from "./feed";
import {
  action,
  element,
  link,
  renderCard,
  renderDescription,
  renderPoster,
  renderRetiredNotice,
  renderStatus,
} from "./render";

const mobileQuery = "(max-width: 767.98px), (pointer: coarse)";
const drawerMediaQuery = "(max-width: 991.98px)";

function tapToLoad() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean } }).connection;
  return window.matchMedia(mobileQuery).matches || connection?.saveData;
}

function isEditableTarget(target: EventTarget | null): boolean {
  if (!target || typeof target !== "object") return false;
  const node = target as HTMLElement;
  if (node.isContentEditable) return true;
  if (["INPUT", "TEXTAREA", "SELECT"].includes(node.tagName)) return true;
  return Boolean(node.closest?.("input, textarea, select, [role='textbox']"));
}

function hasKeyboardModifier(event: KeyboardEvent): boolean {
  return Boolean(event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey);
}

function createPlayer(screen: HTMLElement, origin: string) {
  let item: ShowcaseItem | undefined;
  let frame: HTMLIFrameElement | undefined;
  let observer: IntersectionObserver | undefined;
  let detach: (() => void) | undefined;
  let timer: number | undefined;
  const veil = element("div", "scene-veil");
  const prompt = element("div", "scene-prompt");

  function stop() {
    observer?.disconnect();
    observer = undefined;
    window.clearTimeout(timer);
    detach?.();
    detach = undefined;
    frame?.remove();
    frame = undefined;
  }

  function clear() {
    stop();
    screen.replaceChildren();
    item = undefined;
    delete screen.dataset.phase;
  }

  function loading() {
    screen.dataset.phase = "loading";
    const label = element("span", "scene-loading", "Loading 3D scene…");
    label.setAttribute("role", "status");
    prompt.replaceChildren(label);
  }

  function fail(code?: string) {
    if (!item || !frame) return;
    stop();
    screen.dataset.phase = "failed";
    veil.inert = false;
    const message =
      code === "timeout"
        ? "The viewer took too long to start."
        : code === "unsupported_device"
          ? "This device can’t display the 3D scene."
          : code === "publication_removed"
            ? "This scene is no longer available."
            : "The 3D viewer is unavailable.";
    const alert = element("p", "scene-failure", message);
    alert.setAttribute("role", "alert");
    prompt.replaceChildren(alert, action("Retry", mount), link("Open in standalone viewer", item.viewer_url, true));
    trackEvent(ANALYTICS_EVENTS.viewerError, { scene: item.id });
  }

  function mount() {
    if (!item || frame) return;
    observer?.disconnect();
    observer = undefined;
    const focusViewer = prompt.contains(document.activeElement);
    loading();
    const { id, title, embed_url } = item;
    frame = element("iframe", "scene-frame");
    frame.title = `Interactive 3D scene: ${title}`;
    frame.allow = "fullscreen; xr-spatial-tracking";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "no-referrer";
    frame.src = embed_url;
    detach = listenToShowcaseBridge(origin, frame, id, ({ event, code }) => {
      if (event === "error" || event === "unavailable") {
        fail(code);
      } else if (event === "ready" && screen.dataset.phase !== "ready") {
        window.clearTimeout(timer);
        screen.dataset.phase = "ready";
        veil.inert = true;
        trackEvent(ANALYTICS_EVENTS.viewerFirstFrame, { scene: id });
      }
    });
    timer = window.setTimeout(() => fail("timeout"), 45_000);
    screen.insertBefore(frame, veil);
    if (focusViewer) frame.focus({ preventScroll: true });
  }

  function show(next: ShowcaseItem) {
    const previous = item;
    item = next;
    if (previous?.id === next.id && previous.embed_url === next.embed_url) {
      if (frame) frame.title = `Interactive 3D scene: ${next.title}`;
      if (previous.poster_url !== next.poster_url || previous.title !== next.title) {
        veil.firstElementChild?.replaceWith(renderPoster(next));
      }
      const standalone = prompt.querySelector("a");
      if (standalone) standalone.href = next.viewer_url;
      return;
    }

    const resume = previous?.id === next.id && !!frame;
    stop();
    veil.inert = false;
    veil.replaceChildren(renderPoster(next), prompt);
    screen.replaceChildren(veil);
    if (tapToLoad() && !resume) {
      screen.dataset.phase = "poster";
      prompt.replaceChildren(action("Explore in 3D", mount));
      return;
    }
    loading();
    const bounds = screen.getBoundingClientRect();
    if ((bounds.bottom > 0 && bounds.top < window.innerHeight) || !window.IntersectionObserver) {
      mount();
    } else {
      observer = new IntersectionObserver((entries, source) => {
        if (source === observer && entries.some((entry) => entry.isIntersecting)) mount();
      });
      observer.observe(screen);
    }
  }

  return { show, clear };
}

function navigateCards(event: KeyboardEvent) {
  if (hasKeyboardModifier(event) || isEditableTarget(event.target)) return;
  const grid = event.currentTarget as HTMLElement;
  const cards = Array.from(grid.querySelectorAll("button"));
  const index = cards.findIndex((card) => card === event.target);
  if (index < 0 || !event.key.startsWith("Arrow")) return;
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const step =
    event.key === "ArrowDown" ? columns : event.key === "ArrowUp" ? -columns : event.key === "ArrowLeft" ? -1 : 1;
  event.preventDefault();
  cards[Math.max(0, Math.min(index + step, cards.length - 1))]?.focus();
}

export function initShowcase(root: HTMLElement) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const feedUrl = resolveShowcaseFeedUrl(root.dataset.feedUrl);
  const canonicalBase = root.dataset.canonicalUrl || "https://lichtfeld.io/showcase/";
  const stage = get("player");
  const screen = get("screen");
  const player = createPlayer(screen, new URL(feedUrl).origin);
  const rail = get("rail");
  const browse = get("browse");
  const browseHeading = get("browse-heading");
  const toggle = get("browse-toggle");
  const close = get("browse-close");
  const prevBtn = get<HTMLButtonElement>("scene-prev");
  const nextBtn = get<HTMLButtonElement>("scene-next");
  const counter = get("scene-counter");
  const stepper = get("scene-stepper");
  const moreGrid = get("more-grid");
  const browseGrid = get("browse-grid");
  const toast = get("feedback");
  const shareFallback = get("share-fallback");
  const shareFallbackInput = get<HTMLInputElement>("share-fallback-url");
  const shareFallbackClose = get<HTMLButtonElement>("share-fallback-close");
  const fullscreen = get<HTMLButtonElement>("fullscreen");
  const drawerMedia = window.matchMedia(drawerMediaQuery);
  let request: AbortController | undefined;
  let items: ShowcaseItem[] = [];
  let active: ShowcaseItem | undefined;
  let retired = false;
  let toastTimer: number;
  let fullscreenPending = false;

  function notify(message: string) {
    window.clearTimeout(toastTimer);
    toast.textContent = message;
    toastTimer = window.setTimeout(() => {
      toast.textContent = "";
    }, 3200);
  }

  function hideCopyFallback() {
    shareFallback.hidden = true;
    shareFallbackInput.value = "";
  }

  function showCopyFallback(url: string) {
    shareFallbackInput.value = url;
    shareFallback.hidden = false;
    shareFallbackInput.focus({ preventScroll: true });
    shareFallbackInput.select?.();
    notify("Copy the scene link below.");
  }

  function syncBrowseModalState() {
    const open = !browse.hidden;
    const modal = open && drawerMedia.matches;
    rail.inert = modal;
    document.documentElement.classList?.toggle("showcase-browse-open", modal);
  }

  function setBrowse(open: boolean, restoreFocus = true) {
    if (open === !browse.hidden) return;
    root.dataset.view = open ? "browse" : "player";
    toggle.setAttribute("aria-expanded", String(open));
    browse.hidden = !open;
    screen.inert = open;
    syncBrowseModalState();
    if (open) {
      if (!drawerMedia.matches) stage.scrollIntoView({ block: "nearest" });
      browse.scrollTop = 0;
      close.focus({ preventScroll: true });
    } else if (restoreFocus && !toggle.hidden) {
      toggle.focus({ preventScroll: true });
    }
    if (active) trackEvent(ANALYTICS_EVENTS.showcaseBrowseToggled, { scene: active.id });
  }

  function stepScene(delta: -1 | 1) {
    if (items.length < 2 || !active) return;
    const index = items.findIndex((item) => item.id === active?.id);
    if (index < 0) return;
    const nextIndex = (index + delta + items.length) % items.length;
    const target = items[nextIndex];
    if (target) pick(target.id);
  }

  function pick(id: string) {
    const url = new URL(window.location.href);
    if (url.searchParams.get("scene") !== id) {
      url.searchParams.set("scene", id);
      history.pushState(null, "", url);
    }
    setBrowse(false, false);
    select(id);
    stage.scrollIntoView({ block: "nearest" });
    (screen.querySelector("button") ?? stage).focus({ preventScroll: true });
  }

  function select(id: string | null, keepNotice = false) {
    const match = items.find((item) => item.id === id);
    retired = keepNotice || (id !== null && !match);
    const next = match ?? items[0];
    const changed = active?.id !== next?.id;
    const focused = document.activeElement as HTMLElement | null;
    const focusId = focused?.dataset?.scene;
    const hadBrowseOrListFocus = Boolean(
      focused &&
        (browse.contains(focused) ||
          moreGrid.contains(focused) ||
          stepper.contains(focused) ||
          focused === toggle),
    );
    if (items.length < 2 || changed) setBrowse(false, false);
    active = next;
    const status = get("gallery-message");
    if (!next) {
      hideCopyFallback();
      const fsEl = document.fullscreenElement;
      if (fsEl && (fsEl === stage || stage.contains(fsEl))) {
        void document.exitFullscreen().catch(() => {});
      }
      player.clear();
      root.dataset.state = "empty";
      status.replaceChildren(renderStatus("empty", retired, retry));
      moreGrid.replaceChildren();
      browseGrid.replaceChildren();
      get("announcement").textContent = "No scenes published yet";
      if (hadBrowseOrListFocus || (focused && root.contains(focused))) {
        status.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
      }
      return;
    }

    root.dataset.state = "ready";
    status.replaceChildren();
    get("notice").replaceChildren(...(retired ? [renderRetiredNotice()] : []));
    get("scene-title").textContent = next.title;
    get("published").textContent = formatPublishedDate(next.published_at);
    get("credit").textContent = next.credit;
    get("format").textContent = formatSceneFormat(next.format);
    get<HTMLAnchorElement>("standalone").href = next.viewer_url;
    get("description").replaceChildren(...renderDescription(next.description));
    const activeIndex = items.findIndex((item) => item.id === next.id);
    const hasMultiple = items.length > 1;
    toggle.hidden = get("more").hidden = stepper.hidden = !hasMultiple;
    counter.textContent = hasMultiple ? `${activeIndex + 1} / ${items.length}` : "";
    browseHeading.textContent = hasMultiple ? `All scenes (${items.length})` : "All scenes";
    moreGrid.replaceChildren(
      ...items.filter((item) => item.id !== next.id).map((item) => renderCard(item, false, pick)),
    );
    browseGrid.replaceChildren(...items.map((item) => renderCard(item, item.id === next.id, pick)));
    if (changed) hideCopyFallback();
    if (focusId) {
      const grid = browse.hidden ? moreGrid : browseGrid;
      const replacement = Array.from(grid.querySelectorAll("button")).find((card) => card.dataset.scene === focusId);
      if (replacement) {
        replacement.focus({ preventScroll: true });
      } else if (!toggle.hidden) {
        toggle.focus({ preventScroll: true });
      } else {
        (screen.querySelector("button") ?? stage).focus({ preventScroll: true });
      }
    } else if (hadBrowseOrListFocus && !hasMultiple) {
      (screen.querySelector("button") ?? stage).focus({ preventScroll: true });
    }
    player.show(next);
    if (changed) {
      toast.textContent = "";
      rail.scrollTop = 0;
      get("announcement").textContent = `Showing ${next.title}`;
      trackEvent(ANALYTICS_EVENTS.showcaseSceneSelected, { scene: next.id });
    }
  }

  const requested = () => new URL(window.location.href).searchParams.get("scene");

  async function refresh() {
    request?.abort();
    const current = new AbortController();
    request = current;
    let feed;
    try {
      feed = await fetchShowcaseFeed(feedUrl, current.signal);
    } catch {
      // A transient refresh failure must not interrupt an interactive scene.
      if (!current.signal.aborted && !active && root.dataset.state !== "error") {
        root.dataset.state = "error";
        get("gallery-message").replaceChildren(renderStatus("error", false, retry));
        get("announcement").textContent = "Gallery temporarily unavailable";
      }
      return;
    }
    if (current.signal.aborted) return;
    if (root.dataset.state === "ready" && JSON.stringify(items) === JSON.stringify(feed.items)) return;
    if (root.dataset.state === "empty" && !feed.items.length) return;
    items = feed.items;
    const requestedId = requested();
    const previousId = active?.id;
    if (retired && requestedId && items.some((item) => item.id === requestedId)) {
      select(requestedId);
    } else if (previousId && items.some((item) => item.id === previousId)) {
      select(previousId, retired);
    } else {
      select(requestedId ?? previousId ?? null);
    }
  }

  function retry() {
    root.dataset.state = "loading";
    get("gallery-message").replaceChildren();
    void refresh();
  }

  function canonicalSceneUrl(id: string): string {
    const shareUrl = new URL(canonicalBase);
    shareUrl.search = "";
    shareUrl.hash = "";
    shareUrl.searchParams.set("scene", id);
    return shareUrl.href;
  }

  async function share() {
    if (!active) return;
    const { id, title } = active;
    const url = canonicalSceneUrl(id);
    if (window.matchMedia(mobileQuery).matches && navigator.share) {
      try {
        await navigator.share({ title, url });
        if (active?.id === id) trackEvent(ANALYTICS_EVENTS.showcaseShared, { scene: id });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    try {
      await navigator.clipboard.writeText(url);
      if (active?.id !== id) return;
      hideCopyFallback();
      notify("Link copied to clipboard!");
      trackEvent(ANALYTICS_EVENTS.showcaseShared, { scene: id });
    } catch {
      if (active?.id !== id) return;
      showCopyFallback(url);
    }
  }

  fullscreen.hidden = !document.fullscreenEnabled || !stage.requestFullscreen;
  async function toggleFullscreen() {
    if (fullscreenPending) return;
    fullscreenPending = true;
    try {
      if (document.fullscreenElement) await document.exitFullscreen();
      else if (active) await stage.requestFullscreen();
    } catch {
      notify("Fullscreen is unavailable on this device.");
    } finally {
      fullscreenPending = false;
    }
  }
  fullscreen.addEventListener("click", toggleFullscreen);
  get("exit-fullscreen").addEventListener("click", toggleFullscreen);
  document.addEventListener("fullscreenchange", () => {
    const entered = document.fullscreenElement === stage;
    if (entered && !active) {
      void document.exitFullscreen().catch(() => {});
      return;
    }
    fullscreen.setAttribute("aria-pressed", String(entered));
    if (active) trackEvent(ANALYTICS_EVENTS.showcaseFullscreenToggled, { scene: active.id });
  });

  drawerMedia.addEventListener?.("change", syncBrowseModalState);
  get("share").addEventListener("click", share);
  shareFallbackClose.addEventListener("click", () => {
    hideCopyFallback();
    get("share").focus({ preventScroll: true });
  });
  prevBtn.addEventListener("click", () => stepScene(-1));
  nextBtn.addEventListener("click", () => stepScene(1));
  toggle.addEventListener("click", () => setBrowse(browse.hidden));
  close.addEventListener("click", () => setBrowse(false));
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && !browse.hidden) {
      event.preventDefault();
      setBrowse(false);
      return;
    }
    if (!browse.hidden && drawerMedia.matches && event.key === "Tab") {
      const focusables = Array.from(browse.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])"));
      if (focusables.length) {
        const firstFocusable = focusables[0];
        const lastFocusable = focusables[focusables.length - 1];
        if (event.shiftKey && document.activeElement === firstFocusable) {
          event.preventDefault();
          lastFocusable.focus({ preventScroll: true });
        } else if (!event.shiftKey && document.activeElement === lastFocusable) {
          event.preventDefault();
          firstFocusable.focus({ preventScroll: true });
        }
      }
      return;
    }
    if (hasKeyboardModifier(event) || !browse.hidden || root.dataset.state !== "ready") return;
    if (isEditableTarget(event.target)) return;
    const target = event.target as HTMLElement | null;
    if (target && (moreGrid.contains(target) || browseGrid.contains(target))) return;
    const insideStepperOrStage = Boolean(
      !target ||
        target === (document as unknown) ||
        target === document.body ||
        target === root ||
        stage.contains(target) ||
        stepper.contains(target),
    );
    if (event.key === "ArrowLeft" && insideStepperOrStage) {
      event.preventDefault();
      stepScene(-1);
    } else if (event.key === "ArrowRight" && insideStepperOrStage) {
      event.preventDefault();
      stepScene(1);
    } else if (event.key === "f" && !event.repeat && !fullscreen.hidden) {
      event.preventDefault();
      void toggleFullscreen();
    }
  });
  moreGrid.addEventListener("keydown", navigateCards);
  browseGrid.addEventListener("keydown", navigateCards);
  window.addEventListener("popstate", () => {
    setBrowse(false);
    if (root.dataset.state === "ready" || root.dataset.state === "empty") select(requested());
  });
  document.addEventListener("visibilitychange", () => {
    if (!document.hidden) void refresh();
  });
  window.addEventListener("pageshow", (event) => {
    if (event.persisted) void refresh();
  });
  window.setInterval(() => {
    if (!document.hidden) void refresh();
  }, 15_000);
  return refresh();
}

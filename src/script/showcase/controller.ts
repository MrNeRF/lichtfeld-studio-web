import { ANALYTICS_EVENTS, trackEvent } from "@/utils/analytics";
import { listenToShowcaseBridge, postShowcaseHostState } from "./bridge";
import {
  fetchShowcaseFeed,
  formatPublishedDate,
  formatSceneFormat,
  formatStoredSize,
  resolveCanonicalShowcaseUrl,
  resolveShowcaseFeedUrl,
  type ShowcaseItem,
} from "./feed";
import {
  action,
  element,
  link,
  reconcileCards,
  syncPoster,
  renderDescription,
  renderPoster,
  renderRetiredNotice,
  renderStatus,
} from "./render";

const mobileQuery = "(max-width: 767.98px), (pointer: coarse)";
const drawerMediaQuery = "(max-width: 991.98px)";
const LOAD_INACTIVITY_TIMEOUT_MS = 45_000;
const LOAD_MAX_TIMEOUT_MS = 300_000;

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
  return Boolean(
    event.defaultPrevented || event.isComposing || event.metaKey || event.ctrlKey || event.altKey || event.shiftKey,
  );
}

function publicationKey(item: ShowcaseItem) {
  return `${item.id}:${item.embed_url}`;
}

function createPlayer(
  stage: HTMLElement,
  screen: HTMLElement,
  origin: string,
  unavailable: (item: ShowcaseItem, removed: boolean) => void,
  isImmersive: () => boolean,
  onFullscreen: (event: "fullscreen_toggle" | "fullscreen_enter" | "fullscreen_exit") => void,
  onStop: () => void,
) {
  let item: ShowcaseItem | undefined;
  let frame: HTMLIFrameElement | undefined;
  let observer: IntersectionObserver | undefined;
  let detach: (() => void) | undefined;
  let timer: number | undefined;
  let frameHadFocus = false;
  let restoreRecoveryFocus = false;
  const veil = element("div", "scene-veil");
  const prompt = element("div", "scene-prompt");
  const progressLabel = element("span", "scene-loading-progress");
  progressLabel.setAttribute("aria-hidden", "true");

  function syncHostState(immersive: boolean) {
    if (frame && item) postShowcaseHostState(origin, frame, item.id, { fullscreenOwner: "host", immersive });
  }

  function stop() {
    const hadFrame = Boolean(frame);
    observer?.disconnect();
    observer = undefined;
    window.clearTimeout(timer);
    detach?.();
    detach = undefined;
    restoreRecoveryFocus =
      !!frame && (document.activeElement === frame || (document.activeElement === document.body && frameHadFocus));
    frameHadFocus = false;
    frame?.remove();
    frame = undefined;
    if (hadFrame) onStop();
  }

  function clear() {
    stop();
    screen.replaceChildren();
    item = undefined;
    delete screen.dataset.phase;
  }

  function loading() {
    screen.dataset.phase = "loading";
    const label = element("span", "scene-loading");
    const status = element("span", "scene-loading-status", "Loading 3D scene…");
    status.setAttribute("role", "status");
    progressLabel.textContent = "";
    label.replaceChildren(status, progressLabel);
    prompt.replaceChildren(label);
  }

  function fail(code?: string) {
    if (!item || (!frame && screen.dataset.phase !== "revalidating")) return;
    if (frame) stop();
    screen.dataset.phase = "failed";
    veil.inert = false;
    const message =
      code === "timeout"
        ? "The viewer took too long to start."
        : code === "unsupported_device"
          ? "This device can’t display the 3D scene."
          : "The 3D viewer is unavailable.";
    const alert = element("p", "scene-failure", message);
    alert.setAttribute("role", "alert");
    prompt.replaceChildren(alert, action("Retry", mount), link("Open in standalone viewer", item.viewer_url, true));
    if (
      restoreRecoveryFocus &&
      !screen.inert &&
      (document.activeElement === document.body || document.activeElement === stage)
    ) {
      prompt.querySelector("button")?.focus({ preventScroll: true });
    }
    trackEvent(ANALYTICS_EVENTS.viewerError, { scene: item.id });
  }

  function mount() {
    if (!item || frame) return;
    const loadStartedAt = Date.now();
    function resetLoadTimer() {
      window.clearTimeout(timer);
      const remainingBudget = LOAD_MAX_TIMEOUT_MS - (Date.now() - loadStartedAt);
      if (remainingBudget <= 0) return fail("timeout");
      timer = window.setTimeout(() => fail("timeout"), Math.min(LOAD_INACTIVITY_TIMEOUT_MS, remainingBudget));
    }

    observer?.disconnect();
    observer = undefined;
    const focusViewer = prompt.contains(document.activeElement);
    loading();
    const { id, title, embed_url } = item;
    frame = element("iframe", "scene-frame");
    frame.addEventListener("load", (event) => {
      if (event.currentTarget === frame) syncHostState(isImmersive());
    });
    frame.addEventListener("focus", () => {
      frameHadFocus = true;
    });
    frame.title = `Interactive 3D scene: ${title}`;
    frame.setAttribute(
      "sandbox",
      "allow-scripts allow-same-origin allow-popups allow-popups-to-escape-sandbox allow-pointer-lock",
    );
    frame.allow = "fullscreen";
    frame.allowFullscreen = true;
    frame.referrerPolicy = "no-referrer";
    frame.src = embed_url;
    detach = listenToShowcaseBridge(origin, frame, id, ({ event, code, progress }) => {
      if (!item) return;
      if (event === "fullscreen_toggle" || event === "fullscreen_enter" || event === "fullscreen_exit") {
        onFullscreen(event);
      } else if (event === "loading" || event === "progress") {
        if (screen.dataset.phase !== "loading") return;
        resetLoadTimer();
        if (event === "loading") syncHostState(isImmersive());
        if (typeof progress === "number") {
          progressLabel.textContent = progress > 0 && progress < 1 ? `${Math.round(progress * 100)}%` : "";
        }
      } else if (code === "publication_removed") {
        unavailable(item, true);
      } else if (event === "unavailable" && !code) {
        stop();
        veil.inert = false;
        loading();
        screen.dataset.phase = "revalidating";
        if (restoreRecoveryFocus && !screen.inert) stage.focus({ preventScroll: true });
        unavailable(item, false);
      } else if (event === "error" || event === "unavailable") {
        fail(code);
      } else if (event === "ready") {
        if (screen.dataset.phase !== "ready") {
          window.clearTimeout(timer);
          screen.dataset.phase = "ready";
          veil.inert = true;
          trackEvent(ANALYTICS_EVENTS.viewerFirstFrame, { scene: id });
        }
        syncHostState(isImmersive());
      }
    });
    resetLoadTimer();
    screen.insertBefore(frame, veil);
    if (focusViewer) stage.focus({ preventScroll: true });
  }

  function show(next: ShowcaseItem) {
    const previous = item;
    item = next;
    if (previous?.id === next.id && previous.embed_url === next.embed_url) {
      if (frame) frame.title = `Interactive 3D scene: ${next.title}`;
      syncPoster(veil, next);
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

  function finishRevalidation() {
    // A different publication or revision will already have replaced this phase.
    if (screen.dataset.phase === "revalidating") fail();
  }

  return { show, clear, finishRevalidation, syncHostState };
}

function navigateCards(event: KeyboardEvent) {
  if (hasKeyboardModifier(event) || isEditableTarget(event.target)) return;
  const grid = event.currentTarget as HTMLElement;
  const cards = Array.from(grid.querySelectorAll("button"));
  const index = cards.findIndex((card) => card === event.target);
  if (cards.length < 2 || index < 0 || !event.key.startsWith("Arrow")) return;
  const columns = getComputedStyle(grid).gridTemplateColumns.split(" ").length;
  const step =
    event.key === "ArrowDown" ? columns : event.key === "ArrowUp" ? -columns : event.key === "ArrowLeft" ? -1 : 1;
  event.preventDefault();
  cards[Math.max(0, Math.min(index + step, cards.length - 1))]?.focus();
}

export function initShowcase(root: HTMLElement) {
  const get = <T extends HTMLElement = HTMLElement>(id: string) => root.querySelector<T>(`#${id}`)!;
  const initialTitle = document.title;
  const announcement = get("announcement");
  let feedUrl: string;
  try {
    feedUrl = resolveShowcaseFeedUrl(root.dataset.feedUrl);
  } catch {
    root.dataset.state = "error";
    get("gallery-message").replaceChildren(
      renderStatus("error", false, () => {
        void initShowcase(root);
      }),
    );
    announcement.textContent = "Gallery temporarily unavailable";
    return Promise.resolve();
  }
  const canonicalBase = resolveCanonicalShowcaseUrl(root.dataset.canonicalUrl);
  const stage = get("player");
  const screen = get("screen");
  const player = createPlayer(
    stage,
    screen,
    new URL(feedUrl).origin,
    handleUnavailable,
    isImmersive,
    (event) => {
      if (!browse.hidden) return;
      if (event === "fullscreen_exit") {
        exitImmersive();
      } else if (event === "fullscreen_toggle") {
        if (fullscreenAction === "entering" && !isImmersive()) exitImmersive();
        else void toggleFullscreen();
      } else if (!isImmersive() && fullscreenAction !== "entering") {
        void toggleFullscreen();
      }
    },
    () => {
      fullscreenSeq++;
      fullscreenInvoker = undefined;
    },
  );
  const removedKeys = new Set<string>();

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
  const exit = get("exit-fullscreen");
  const nativeFullscreen = Boolean(
    document.fullscreenEnabled &&
    typeof stage.requestFullscreen === "function" &&
    typeof document.exitFullscreen === "function",
  );
  const shareButton = get("share");
  const description = get("description");
  const descriptionToggle = get("description-toggle");
  const help = get<HTMLDetailsElement>("shortcuts-help");
  const drawerMedia = window.matchMedia(drawerMediaQuery);
  let request: AbortController | undefined;
  let items: ShowcaseItem[] = [];
  let active: ShowcaseItem | undefined;
  let retired = false;
  let toastTimer: number;
  let fullscreenAction: "entering" | "exiting" | null = null;
  let fullscreenSeq = 0;
  let enteringFullscreenSeq = 0;
  let fullscreenInvoker: HTMLElement | undefined;
  let browseInvoker: HTMLElement | undefined;
  let copiedTimer: number;
  let selectionVersion = 0;
  const isolated = new Set<HTMLElement>();

  function handleUnavailable(item: ShowcaseItem, removed: boolean) {
    if (removed) {
      removedKeys.add(publicationKey(item));
      trackEvent(ANALYTICS_EVENTS.viewerError, { scene: item.id });
      const hadViewerFocus = screen.contains(document.activeElement);
      player.clear();
      if (hadViewerFocus) stage.focus({ preventScroll: true });
      items = items.filter(isAvailable);
      select(item.id);
      if (hadViewerFocus && active) focusPlayer();
    }
    void refresh();
  }

  function isAvailable(item: ShowcaseItem) {
    return !removedKeys.has(publicationKey(item));
  }

  function setCopied(copied: boolean) {
    window.clearTimeout(copiedTimer);
    const nativeShare = window.matchMedia(mobileQuery).matches && typeof navigator.share === "function";
    const icon = element("i", copied ? "bi bi-check-lg" : nativeShare ? "bi bi-share" : "bi bi-link-45deg");
    icon.setAttribute("aria-hidden", "true");
    shareButton.replaceChildren(
      icon,
      element("span", "share-label", copied ? "Copied" : nativeShare ? "Share" : "Copy link"),
    );
    if (copied) {
      shareButton.dataset.copied = "true";
      copiedTimer = window.setTimeout(() => setCopied(false), 2200);
    } else {
      delete shareButton.dataset.copied;
    }
  }

  function resetShare() {
    selectionVersion++;
    fullscreenInvoker = undefined;
    hideCopyFallback();
    setCopied(false);
    window.clearTimeout(toastTimer);
    toast.textContent = "";
  }

  function setExpanded(expanded: boolean) {
    description.classList.toggle("is-clamped", !descriptionToggle.hidden && !expanded);
    descriptionToggle.setAttribute("aria-expanded", String(expanded));
    descriptionToggle.textContent = expanded ? "Show less" : "Read more";
  }

  descriptionToggle.addEventListener("click", () =>
    setExpanded(descriptionToggle.getAttribute("aria-expanded") !== "true"),
  );
  help.addEventListener("toggle", () => {
    if (help.open && active) trackEvent(ANALYTICS_EVENTS.showcaseHelpOpened, { scene: active.id });
  });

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

  function focusPlayer() {
    (screen.querySelector("button") ?? stage).focus({ preventScroll: true });
  }

  function syncBrowseModalState() {
    const open = !browse.hidden;
    const modal = open && drawerMedia.matches;
    browse.setAttribute("role", modal ? "dialog" : "region");
    browse.setAttribute("aria-modal", String(modal));
    document.documentElement.classList.toggle("showcase-browse-open", modal);

    // Walk up through the layout and main landmark, never making a player ancestor inert.
    const background = new Set<HTMLElement>();
    if (open) background.add(screen);
    if (modal || root.dataset.focus) {
      let child: HTMLElement = modal ? browse : stage;
      while (child !== document.body && child.parentElement) {
        for (const sibling of child.parentElement.children) {
          if (sibling !== child && sibling !== toast && sibling !== announcement && "inert" in sibling) {
            background.add(sibling as HTMLElement);
          }
        }
        child = child.parentElement;
      }
    }
    for (const node of isolated) {
      if (!background.has(node)) {
        node.inert = false;
        isolated.delete(node);
      }
    }
    for (const node of background) {
      if (!node.inert) {
        node.inert = true;
        isolated.add(node);
      }
    }
  }

  function syncBrowseCards() {
    if (active) reconcileCards(browseGrid, items, active.id, pick, "browse");
  }

  function setBrowse(open: boolean, restoreFocus = true, invoker?: HTMLElement) {
    if (open === !browse.hidden) return;
    if (open) fullscreenSeq++;
    root.dataset.view = open ? "browse" : "player";
    toggle.setAttribute("aria-expanded", String(open));
    browse.hidden = !open;
    syncBrowseModalState();
    if (open) {
      browseInvoker = invoker;
      syncBrowseCards();
      if (!drawerMedia.matches) stage.scrollIntoView({ block: "nearest" });
      close.focus({ preventScroll: true });
      browseGrid.querySelector('[aria-pressed="true"]')?.scrollIntoView?.({ block: "nearest" });
    } else {
      if (restoreFocus) {
        if (browseInvoker?.isConnected && !browseInvoker.closest("[hidden], [inert]")) {
          browseInvoker.focus({ preventScroll: true });
        } else focusPlayer();
      }
      browseInvoker = undefined;
    }
    if (active) trackEvent(ANALYTICS_EVENTS.showcaseBrowseToggled, { scene: active.id });
  }

  function stepScene(delta: -1 | 1, button?: HTMLElement) {
    if (items.length < 2 || !active) return;
    const index = items.findIndex((item) => item.id === active?.id);
    const target = items[(index + delta + items.length) % items.length];
    pick(target.id, button);
  }

  function pick(id: string, button?: HTMLElement) {
    const url = new URL(window.location.href);
    if (url.searchParams.get("scene") !== id) {
      url.searchParams.set("scene", id);
      history.pushState(null, "", url);
    }
    select(id, false, true);
    setBrowse(false, false);
    if (button) {
      button.focus({ preventScroll: true });
      button.scrollIntoView({ block: "nearest" });
    } else {
      stage.scrollIntoView({ block: "nearest" });
      focusPlayer();
    }
  }

  function clearSelection() {
    setBrowse(false, false);
    fullscreenInvoker = undefined;
    exitImmersive();
    player.clear();
    active = undefined;
    document.title = initialTitle;
    for (const id of [
      "scene-title",
      "credit",
      "format",
      "scene-size",
      "published",
      "description",
      "notice",
      "scene-counter",
    ]) {
      get(id).replaceChildren();
    }
    get("standalone").removeAttribute("href");
    descriptionToggle.hidden = true;
    setExpanded(false);
    toggle.hidden = get("more").hidden = stepper.hidden = true;
    browseHeading.textContent = "All scenes";
    resetShare();
    moreGrid.replaceChildren();
    browseGrid.replaceChildren();
  }

  function select(id: string | null, keepNotice = false, fromPick = false) {
    const match = items.find((item) => item.id === id);
    retired = keepNotice || (id !== null && !match);
    const next = match ?? items[0];
    const changed = active?.id !== next?.id;
    const focused = document.activeElement as HTMLElement | null;
    const focusId = focused?.dataset.scene;
    const status = get("gallery-message");
    if (!next) {
      const hadGalleryFocus = root.contains(focused);
      clearSelection();
      root.dataset.state = "empty";
      status.replaceChildren(renderStatus("empty", retired, retry));
      announcement.textContent = "No scenes published yet";
      if (hadGalleryFocus) status.querySelector<HTMLElement>("h2")?.focus({ preventScroll: true });
      return;
    }

    if (active && !items.some((item) => item.id === active?.id)) exitImmersive();
    const descriptionChanged = changed || active?.description !== next.description;
    active = next;
    document.title = `${next.title} | LichtFeld Gallery`;
    root.dataset.state = "ready";
    status.replaceChildren();
    get("notice").replaceChildren(...(retired ? [renderRetiredNotice()] : []));
    get("scene-title").textContent = next.title;
    get("published").textContent = formatPublishedDate(next.published_at);
    get("credit").textContent = next.credit;
    get("format").textContent = formatSceneFormat(next.format);
    get("scene-size").textContent = formatStoredSize(next.size_bytes);
    get<HTMLAnchorElement>("standalone").href = next.viewer_url;
    if (descriptionChanged) {
      const paragraphs = renderDescription(next.description);
      description.replaceChildren(...paragraphs);
      descriptionToggle.hidden = Array.from(next.description).length <= 220 && paragraphs.length <= 2;
      setExpanded(false);
    }
    const hasMultiple = items.length > 1;
    toggle.hidden = get("more").hidden = stepper.hidden = !hasMultiple;
    counter.textContent = hasMultiple ? `${items.indexOf(next) + 1} / ${items.length}` : "";
    browseHeading.textContent = hasMultiple ? `All scenes (${items.length})` : "All scenes";
    reconcileCards(
      moreGrid,
      items.filter((item) => item.id !== next.id),
      next.id,
      pick,
      "rail",
    );
    player.show(next);
    if (!browse.hidden) {
      syncBrowseCards();
      if (!hasMultiple || changed) setBrowse(false, !fromPick);
    } else {
      // Do not retain unpublished posters or metadata in the dormant grid.
      const ids = new Set(items.map((item) => item.id));
      for (const card of browseGrid.querySelectorAll<HTMLButtonElement>("button[data-scene]")) {
        if (!ids.has(card.dataset.scene!)) card.remove();
      }
    }
    if (focusId && !changed && !fromPick) {
      const grid = browse.hidden ? moreGrid : browseGrid;
      const replacement = Array.from(grid.querySelectorAll("button")).find((card) => card.dataset.scene === focusId);
      if (replacement) replacement.focus({ preventScroll: true });
      else if (!browse.hidden) close.focus({ preventScroll: true });
      else if (!toggle.hidden) toggle.focus({ preventScroll: true });
      else focusPlayer();
    } else if (!hasMultiple && (stepper.contains(focused) || focused === toggle)) {
      focusPlayer();
    }
    if (changed) {
      resetShare();
      rail.scrollTop = 0;
      announcement.textContent = `Showing ${next.title}`;
      trackEvent(ANALYTICS_EVENTS.showcaseSceneSelected, { scene: next.id });
    }
  }

  const requested = () => {
    const values = new URL(window.location.href).searchParams.getAll("scene");
    if (values.length === 0) return null;
    if (values.length > 1) return "__duplicate__";
    return values[0].trim() || null;
  };

  async function refresh() {
    request?.abort();
    const current = new AbortController();
    request = current;
    let feed;
    try {
      feed = await fetchShowcaseFeed(feedUrl, current.signal);
    } catch {
      // A transient refresh failure must not interrupt an interactive scene.
      if (current.signal.aborted) return;
      player.finishRevalidation();
      if (!active && root.dataset.state !== "error") {
        clearSelection();
        root.dataset.state = "error";
        get("gallery-message").replaceChildren(renderStatus("error", false, retry));
        announcement.textContent = "Gallery temporarily unavailable";
      }
      return;
    }
    if (current.signal.aborted) return;
    feed.items = feed.items.filter(isAvailable);
    if (root.dataset.state === "ready" && JSON.stringify(items) === JSON.stringify(feed.items)) {
      player.finishRevalidation();
      return;
    }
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
    player.finishRevalidation();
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
    const version = selectionVersion;
    const url = canonicalSceneUrl(id);
    if (window.matchMedia(mobileQuery).matches && navigator.share) {
      try {
        await navigator.share({ title, url });
        if (selectionVersion === version) trackEvent(ANALYTICS_EVENTS.showcaseShared, { scene: id });
        return;
      } catch (error) {
        if (error instanceof Error && error.name === "AbortError") return;
      }
    }
    if (selectionVersion !== version) return;
    try {
      await navigator.clipboard.writeText(url);
      if (selectionVersion !== version) return;
      hideCopyFallback();
      setCopied(true);
      notify("Link copied to clipboard!");
      trackEvent(ANALYTICS_EVENTS.showcaseShared, { scene: id });
    } catch {
      if (selectionVersion !== version) return;
      setCopied(false);
      showCopyFallback(url);
    }
  }

  function isNativeImmersive() {
    return Boolean(document.fullscreenElement && stage.contains(document.fullscreenElement));
  }

  function isImmersive() {
    return Boolean(root.dataset.focus === "true" || isNativeImmersive());
  }

  let immersiveScene: string | undefined;
  function syncImmersive(entered: boolean) {
    fullscreen.setAttribute("aria-pressed", String(entered));
    player.syncHostState(entered);
    if (entered === Boolean(immersiveScene)) return;
    const scene = active?.id ?? immersiveScene;
    immersiveScene = entered ? scene : undefined;
    if (scene) trackEvent(ANALYTICS_EVENTS.showcaseFullscreenToggled, { scene });
  }

  function setFocusLayout(entered: boolean) {
    if (entered) root.dataset.focus = "true";
    else delete root.dataset.focus;
    document.documentElement.classList.toggle("showcase-focus-open", entered);
    syncBrowseModalState();
  }

  function rememberFullscreenInvoker() {
    const focused = document.activeElement as HTMLElement | null;
    if (focused && focused !== document.body && focused !== stage && focused !== exit && root.contains(focused)) {
      fullscreenInvoker = focused;
    } else {
      fullscreenInvoker = undefined;
    }
  }

  function restoreFullscreenFocus() {
    const target = fullscreenInvoker;
    fullscreenInvoker = undefined;
    if (target?.isConnected && !target.closest("[hidden], [inert]")) {
      target.focus({ preventScroll: true });
    } else if (active && browse.hidden) {
      fullscreen.focus({ preventScroll: true });
    }
  }

  function setFocusMode(entered: boolean) {
    if (entered && !fullscreenInvoker) rememberFullscreenInvoker();
    setFocusLayout(entered);
    syncImmersive(entered);
    if (entered) exit.focus({ preventScroll: true });
    else restoreFullscreenFocus();
  }

  function exitImmersive() {
    fullscreenSeq++;
    if (!isImmersive()) fullscreenInvoker = undefined;
    if (root.dataset.focus === "true") setFocusMode(false);
    if (isNativeImmersive() && typeof document.exitFullscreen === "function") {
      if (fullscreenAction === "exiting") return;
      fullscreenAction = "exiting";
      void Promise.resolve(document.exitFullscreen())
        .catch(() => {})
        .finally(() => {
          if (fullscreenAction === "exiting") fullscreenAction = null;
        });
    }
  }

  async function toggleFullscreen() {
    if (!active) return;
    if (root.dataset.focus === "true") {
      setFocusMode(false);
      return;
    }
    if (isNativeImmersive()) {
      exitImmersive();
      return;
    }
    if (fullscreenAction !== null) return;
    setBrowse(false, false);
    rememberFullscreenInvoker();
    if (!nativeFullscreen) {
      setFocusMode(true);
      return;
    }
    const seq = ++fullscreenSeq;
    enteringFullscreenSeq = seq;
    fullscreenAction = "entering";
    const version = selectionVersion;
    try {
      await stage.requestFullscreen();
      if (seq !== fullscreenSeq || version !== selectionVersion || !active || !browse.hidden) {
        fullscreenInvoker = undefined;
        if (isNativeImmersive()) exitImmersive();
      }
    } catch {
      if (seq === fullscreenSeq && version === selectionVersion && active && browse.hidden) {
        setFocusMode(true);
      } else {
        fullscreenInvoker = undefined;
      }
    } finally {
      if (fullscreenAction === "entering" && enteringFullscreenSeq === seq) {
        fullscreenAction = null;
      }
    }
  }
  fullscreen.addEventListener("click", toggleFullscreen);
  exit.addEventListener("click", exitImmersive);
  document.addEventListener("fullscreenchange", () => {
    const entered = isNativeImmersive();
    if (entered && fullscreenAction === "exiting") return;
    if (
      entered &&
      (!active || !browse.hidden || (fullscreenAction === "entering" && enteringFullscreenSeq !== fullscreenSeq))
    ) {
      exitImmersive();
      return;
    }
    const focused = document.activeElement as HTMLElement | null;
    if (entered) {
      if (root.dataset.focus === "true") setFocusLayout(false);
      stage.appendChild(toast);
      syncImmersive(true);
      if (!focused || !stage.contains(focused) || focused === fullscreen || focused === stage) {
        exit.focus({ preventScroll: true });
      }
    } else {
      if (toast.parentElement === stage) root.appendChild(toast);
      if (root.dataset.focus !== "true") {
        const wasImmersive = Boolean(immersiveScene);
        if (wasImmersive) {
          syncImmersive(false);
          if (active && (!focused || focused === exit || focused === document.body || focused === stage)) {
            restoreFullscreenFocus();
          }
        } else {
          fullscreen.setAttribute("aria-pressed", "false");
        }
      }
    }
  });

  syncBrowseModalState();
  drawerMedia.addEventListener?.("change", () => {
    syncBrowseModalState();
    if (drawerMedia.matches && !browse.hidden && !browse.contains(document.activeElement)) {
      close.focus({ preventScroll: true });
    }
  });
  get("share").addEventListener("click", share);
  shareFallbackClose.addEventListener("click", () => {
    hideCopyFallback();
    get("share").focus({ preventScroll: true });
  });
  prevBtn.addEventListener("click", () => stepScene(-1, prevBtn));
  nextBtn.addEventListener("click", () => stepScene(1, nextBtn));
  toggle.addEventListener("click", (event) => setBrowse(browse.hidden, true, event.currentTarget as HTMLElement));
  close.addEventListener("click", () => setBrowse(false));
  document.addEventListener("keydown", (event) => {
    if (event.defaultPrevented || event.isComposing) return;
    if (event.key === "Escape" && (!browse.hidden || root.dataset.focus || fullscreenAction === "entering")) {
      event.preventDefault();
      if (!browse.hidden) setBrowse(false);
      else if (root.dataset.focus) setFocusMode(false);
      else exitImmersive();
      return;
    }
    if (!browse.hidden && drawerMedia.matches && event.key === "Tab") {
      const focusables = Array.from(
        browse.querySelectorAll<HTMLElement>("button, a[href], [tabindex]:not([tabindex='-1'])"),
      );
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
    const target =
      event.target === document || event.target === document.body
        ? (document.activeElement ?? document.body)
        : (event.target as HTMLElement);
    if (isEditableTarget(target) || (target !== document.body && !root.contains(target))) return;
    if (document.querySelector('dialog[open], [role="menu"]:not([hidden], [aria-hidden="true"]), #nav-content.is-open'))
      return;
    if (event.key.toLowerCase() === "f" && !event.repeat) {
      event.preventDefault();
      void toggleFullscreen();
      return;
    }
    if (items.length < 2 || (event.key !== "ArrowLeft" && event.key !== "ArrowRight")) return;
    if (target !== document.body && target !== root && !stage.contains(target) && !stepper.contains(target)) return;
    event.preventDefault();
    const button = target === prevBtn ? prevBtn : target === nextBtn ? nextBtn : undefined;
    stepScene(event.key === "ArrowLeft" ? -1 : 1, button);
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

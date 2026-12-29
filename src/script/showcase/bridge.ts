const protocol = "lichtfeld.showcase.v1";
const events = [
  "loading",
  "progress",
  "ready",
  "error",
  "unavailable",
  "fullscreen_toggle",
  "fullscreen_enter",
  "fullscreen_exit",
] as const;
const codes = ["timeout", "viewer_unavailable", "publication_removed", "unsupported_device"] as const;

interface ShowcaseMessage {
  type: typeof protocol;
  id: string;
  event: (typeof events)[number];
  code?: (typeof codes)[number];
  progress?: number;
}

export function postShowcaseHostState(
  origin: string,
  iframe: HTMLIFrameElement,
  sceneId: string,
  state: { fullscreenOwner: "host"; immersive: boolean },
) {
  const target = iframe.contentWindow;
  if (typeof target?.postMessage !== "function") return;
  if (state.fullscreenOwner !== "host" || typeof state.immersive !== "boolean") return;
  // The controller supplies the validated feed origin. Never accept an opaque or wildcard target.
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !["https:", "http:"].includes(url.protocol)) return;
  } catch {
    return;
  }
  try {
    target.postMessage(
      { type: protocol, id: sceneId, event: "host_state", fullscreenOwner: "host", immersive: state.immersive },
      origin,
    );
  } catch {
    // Detached or cross-origin restricted frames must never break host transitions.
  }
}

export function parseShowcaseBridgeMessage(
  event: MessageEvent<unknown>,
  expectedPortalOrigin: string,
  activeIframe: HTMLIFrameElement,
  activeSceneId: string,
): ShowcaseMessage | null {
  const activeWindow = activeIframe.contentWindow;
  if (!activeWindow || event.origin !== expectedPortalOrigin || event.source !== activeWindow) return null;
  if (!event.data || typeof event.data !== "object" || Array.isArray(event.data)) return null;
  const payload = event.data as Record<string, unknown>;
  if (
    payload.type !== protocol ||
    payload.id !== activeSceneId ||
    typeof payload.event !== "string" ||
    !(events as readonly string[]).includes(payload.event)
  )
    return null;
  const message: ShowcaseMessage = {
    type: protocol,
    id: activeSceneId,
    event: payload.event as ShowcaseMessage["event"],
  };
  if ("code" in payload) {
    if (
      (message.event !== "error" && message.event !== "unavailable") ||
      typeof payload.code !== "string" ||
      !(codes as readonly string[]).includes(payload.code)
    )
      return null;
    message.code = payload.code as (typeof codes)[number];
  }
  if ("progress" in payload) {
    if (
      (message.event !== "loading" && message.event !== "progress") ||
      typeof payload.progress !== "number" ||
      !Number.isFinite(payload.progress) ||
      payload.progress < 0 ||
      payload.progress > 1
    )
      return null;
    message.progress = payload.progress;
  }
  return message;
}

export function listenToShowcaseBridge(
  origin: string,
  iframe: HTMLIFrameElement,
  id: string,
  receive: (message: ShowcaseMessage) => void,
): () => void {
  const listener = (event: MessageEvent<unknown>) => {
    const message = parseShowcaseBridgeMessage(event, origin, iframe, id);
    if (message) receive(message);
  };
  window.addEventListener("message", listener);
  return () => window.removeEventListener("message", listener);
}

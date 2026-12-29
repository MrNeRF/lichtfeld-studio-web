const protocol = "lichtfeld.showcase.v1";
const events = ["loading", "ready", "error", "unavailable"] as const;
const codes = ["timeout", "viewer_unavailable", "publication_removed", "unsupported_device"] as const;

interface ShowcaseMessage {
  type: typeof protocol;
  id: string;
  event: (typeof events)[number];
  code?: (typeof codes)[number];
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
  const eventName = payload.event as (typeof events)[number];
  if (payload.code !== undefined) {
    if (
      eventName === "loading" ||
      eventName === "ready" ||
      typeof payload.code !== "string" ||
      !(codes as readonly string[]).includes(payload.code)
    )
      return null;
  }
  return {
    type: protocol,
    id: activeSceneId,
    event: eventName,
    code: payload.code as (typeof codes)[number] | undefined,
  };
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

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
  if (event.origin !== expectedPortalOrigin || !event.source || event.source !== activeIframe.contentWindow)
    return null;
  if (!event.data || typeof event.data !== "object" || Array.isArray(event.data)) return null;
  const payload = event.data as Partial<ShowcaseMessage>;
  if (
    payload.type !== protocol ||
    payload.id !== activeSceneId ||
    !payload.event ||
    !events.includes(payload.event) ||
    (payload.code !== undefined && !codes.includes(payload.code))
  )
    return null;
  return { type: protocol, id: activeSceneId, event: payload.event, code: payload.code };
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

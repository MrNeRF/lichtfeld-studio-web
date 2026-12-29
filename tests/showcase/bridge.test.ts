import { describe, expect, it, vi } from "vitest";
import { parseShowcaseBridgeMessage, postShowcaseHostState } from "@/script/showcase/bridge";
import fixture from "../fixtures/showcase-v1.json";

const [first, other] = fixture.items;
const origin = new URL(first.embed_url).origin;
const frame = { contentWindow: {} } as HTMLIFrameElement;
const payload = { type: "lichtfeld.showcase.v1", id: first.id, event: "ready" };
const fullscreenEvents = ["fullscreen_toggle", "fullscreen_enter", "fullscreen_exit"];
function parse(data: unknown, overrides = {}) {
  return parseShowcaseBridgeMessage(
    { data, origin, source: frame.contentWindow, ...overrides } as MessageEvent,
    origin,
    frame,
    first.id,
  );
}

describe("portal viewer bridge", () => {
  it.each(["loading", "progress", "ready", "error", "unavailable", ...fullscreenEvents])(
    "accepts %s from the current publication",
    (event) => {
      const data = { ...payload, event };
      expect(parse({ ...data, extra: "ignored" })).toStrictEqual(data);
    },
  );
  it.each(["timeout", "viewer_unavailable", "publication_removed", "unsupported_device"])(
    "allows bounded code %s",
    (code) => {
      for (const event of ["error", "unavailable"]) {
        const data = { ...payload, event, code };
        expect(parse(data)).toStrictEqual(data);
      }
    },
  );
  it.each(["loading", "progress"])("accepts only bounded numeric progress on %s", (event) => {
    for (const progress of [0, 0.1234, 1]) {
      const data = { ...payload, event, progress };
      expect(parse(data)).toStrictEqual(data);
    }
    for (const progress of [-0.001, 1.001, NaN, Infinity, -Infinity, "0.5", true, null, undefined, [], {}]) {
      expect(parse({ ...payload, event, progress })).toBeNull();
    }
  });
  it.each(["ready", "error", "unavailable", ...fullscreenEvents])("rejects progress on %s", (event) => {
    expect(parse({ ...payload, event, progress: 0.5 })).toBeNull();
  });
  it.each(["progress", ...fullscreenEvents])("rejects error codes on %s", (event) => {
    expect(parse({ ...payload, event, code: "timeout" })).toBeNull();
  });
  it("ignores a different origin or window, even for the same publication", () => {
    expect(parse(payload, { origin: origin + ".example" })).toBeNull();
    expect(parse(payload, { source: {} })).toBeNull();
    expect(parse(payload, { source: null })).toBeNull();
    const detached = { contentWindow: null } as unknown as HTMLIFrameElement;
    expect(
      parseShowcaseBridgeMessage(
        { data: payload, origin, source: null } as unknown as MessageEvent,
        origin,
        detached,
        first.id,
      ),
    ).toBeNull();
  });
  it.each([
    null,
    "",
    {},
    [],
    { ...payload, type: "other" },
    { ...payload, id: other.id },
    { ...payload, event: "load" },
    { ...payload, event: "host_state" },
    { ...payload, event: 123 },
    { ...payload, event: "ready", code: "timeout" },
    { ...payload, event: "loading", code: "viewer_unavailable" },
    { ...payload, event: "error", code: 404 },
    { ...payload, event: "unavailable", code: undefined },
    { ...payload, event: "error", code: "arbitrary" },
  ])("ignores invalid or stale messages %#", (data) => {
    expect(parse(data)).toBeNull();
  });

  it("posts only the host state to the exact portal origin and tolerates detached windows", () => {
    const postMessage = vi.fn();
    const iframe = { contentWindow: { postMessage } } as unknown as HTMLIFrameElement;
    const state = { fullscreenOwner: "host", immersive: true } as const;
    for (const invalid of ["*", "null", "", origin + "/", origin + "?x=1", "data:text/plain,hi", "file:///"]) {
      postShowcaseHostState(invalid, iframe, first.id, state);
    }
    postShowcaseHostState(origin, frame, first.id, state);
    postShowcaseHostState(origin, { contentWindow: null } as unknown as HTMLIFrameElement, first.id, state);
    expect(postMessage).not.toHaveBeenCalled();
    postShowcaseHostState(origin, iframe, first.id, { ...state, extra: true } as typeof state);
    expect(postMessage.mock.calls).toStrictEqual([[{ ...payload, event: "host_state", ...state }, origin]]);
    postMessage.mockImplementationOnce(() => {
      throw new Error("detached");
    });
    expect(() => postShowcaseHostState(origin, iframe, first.id, state)).not.toThrow();
  });
});

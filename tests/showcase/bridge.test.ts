import { describe, expect, it } from "vitest";
import { parseShowcaseBridgeMessage } from "@/script/showcase/bridge";
import fixture from "../fixtures/showcase-v1.json";

const [first, other] = fixture.items;
const origin = new URL(first.embed_url).origin;
const frame = { contentWindow: {} } as HTMLIFrameElement;
const payload = { type: "lichtfeld.showcase.v1", id: first.id, event: "ready" };
function parse(data: unknown, overrides = {}) {
  return parseShowcaseBridgeMessage(
    { data, origin, source: frame.contentWindow, ...overrides } as MessageEvent,
    origin,
    frame,
    first.id,
  );
}

describe("portal viewer bridge", () => {
  it.each(["loading", "ready", "error", "unavailable"])("accepts %s from the current publication", (event) => {
    const data = { ...payload, event };
    expect(parse(data)).toEqual(data);
  });
  it.each(["timeout", "viewer_unavailable", "publication_removed", "unsupported_device"])(
    "allows bounded code %s",
    (code) => {
      expect(parse({ ...payload, event: "error", code })?.code).toBe(code);
    },
  );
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
    { ...payload, type: "other" },
    { ...payload, id: other.id },
    { ...payload, event: "load" },
    { ...payload, event: 123 },
    { ...payload, event: "ready", code: "timeout" },
    { ...payload, event: "loading", code: "viewer_unavailable" },
    { ...payload, event: "error", code: 404 },
    { ...payload, event: "error", code: "arbitrary" },
  ])("ignores invalid or stale messages %#", (data) => {
    expect(parse(data)).toBeNull();
  });
});

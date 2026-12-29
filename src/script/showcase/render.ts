import { LICHTFELD_PORTAL_URL } from "@/constants/project";
import { withBase } from "@/utils/navigation";
import type { ShowcaseItem } from "./feed";

// Rendered by Astro before the client has requested the feed.
export const skeletonRows = ["kicker", "title", "description", "section-head", "card"];

function svgElement(tag: "svg" | "circle" | "line" | "path", attributes: Record<string, string>) {
  const node = document.createElementNS("http://www.w3.org/2000/svg", tag);
  for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
  return node;
}

function icon(size: string, ...shapes: SVGElement[]) {
  const svg = svgElement("svg", {
    width: size,
    height: size,
    viewBox: "0 0 24 24",
    fill: "none",
    stroke: "currentColor",
    "stroke-width": "2",
    "stroke-linecap": "round",
    "stroke-linejoin": "round",
    "aria-hidden": "true",
  });
  for (const shape of shapes) svg.appendChild(shape);
  return svg;
}

export function shareIcon(copied: boolean) {
  if (copied) return icon("16", svgElement("path", { d: "M5 12l4 4L19 6" }));
  return icon(
    "16",
    svgElement("circle", { cx: "18", cy: "5", r: "3" }),
    svgElement("circle", { cx: "6", cy: "12", r: "3" }),
    svgElement("circle", { cx: "18", cy: "19", r: "3" }),
    svgElement("line", { x1: "8.59", y1: "13.51", x2: "15.42", y2: "17.49" }),
    svgElement("line", { x1: "15.41", y1: "6.51", x2: "8.59", y2: "10.49" }),
  );
}

export function sourceLabel(credit: string) {
  const source = credit.trim();
  return source ? `Source: ${source}` : "";
}

function appendNodes(parent: HTMLElement, ...children: HTMLElement[]) {
  for (const child of children) parent.appendChild(child);
}

export function element<K extends keyof HTMLElementTagNameMap>(tag: K, className: string, text?: string) {
  const node = document.createElement(tag);
  node.className = className;
  if (text) node.textContent = text;
  return node;
}

export function action(text: string, onClick: () => void) {
  const button = element("button", "action-btn action-btn--primary", text);
  button.type = "button";
  button.addEventListener("click", onClick);
  return button;
}

export function link(text: string, href: string, external = false) {
  const anchor = element("a", "action-btn action-btn--secondary", text);
  anchor.href = href;
  if (external) {
    anchor.target = "_blank";
    anchor.rel = "noopener noreferrer";
  }
  return anchor;
}

export function renderDescription(description: string) {
  return description
    .trim()
    .split(/\r?\n\s*\n/)
    .filter(Boolean)
    .map((text) => element("p", "scene-paragraph", text));
}

export function renderPoster(item: ShowcaseItem, thumbnail = false) {
  const poster = element("span", "scene-poster");
  poster.dataset.posterUrl = item.poster_url;
  poster.dataset.title = item.title;
  poster.setAttribute("aria-hidden", "true");
  const image = element("img", "scene-image");
  image.alt = "";
  image.loading = thumbnail ? "lazy" : "eager";
  image.crossOrigin = "anonymous";
  image.referrerPolicy = "no-referrer";
  if (item.poster_width && item.poster_height) {
    image.width = item.poster_width;
    image.height = item.poster_height;
  }
  image.addEventListener("error", () =>
    poster.replaceChildren(element("span", "poster-fallback", poster.dataset.title)),
  );
  image.src = item.poster_url;
  appendNodes(poster, image);
  return poster;
}

export function syncPoster(host: HTMLElement, item: ShowcaseItem, thumbnail = false) {
  const poster = host.querySelector<HTMLElement>(".scene-poster");
  if (!poster || poster.dataset.posterUrl !== item.poster_url) {
    const next = renderPoster(item, thumbnail);
    if (poster) poster.replaceWith(next);
    else host.insertBefore(next, host.firstChild);
  } else if (poster.dataset.title !== item.title) {
    poster.dataset.title = item.title;
    const fallback = poster.querySelector(".poster-fallback");
    if (fallback) fallback.textContent = item.title;
  }
}

type PickScene = (id: string) => void;

function syncCard(card: HTMLButtonElement, item: ShowcaseItem, selected: boolean) {
  const cover = card.querySelector<HTMLElement>(".scene-cover")!;
  syncPoster(cover, item, true);
  card.setAttribute("aria-pressed", String(selected));
  const set = (selector: string, text: string) => {
    const node = card.querySelector(selector)!;
    if (node.textContent !== text) node.textContent = text;
  };
  set(".scene-name", item.title);
  set(".scene-excerpt", item.description);
  set(".scene-byline", sourceLabel(item.credit));
}

export function renderCard(item: ShowcaseItem, selected: boolean, pick: PickScene) {
  const card = element("button", "scene-card");
  card.type = "button";
  const { id } = item;
  card.dataset.scene = id;
  card.addEventListener("click", () => pick(id));
  const cover = element("span", "scene-cover");
  const copy = element("span", "scene-copy");
  const indicator = element("span", "scene-selected-indicator");
  indicator.setAttribute("aria-hidden", "true");
  indicator.appendChild(
    icon(
      "20",
      svgElement("path", { d: "M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8z" }),
      svgElement("circle", { cx: "12", cy: "12", r: "3" }),
    ),
  );
  cover.appendChild(indicator);
  appendNodes(copy, element("strong", "scene-name"), element("span", "scene-excerpt"), element("span", "scene-byline"));
  appendNodes(card, cover, copy);
  syncCard(card, item, selected);
  return card;
}

export function reconcileCards(grid: HTMLElement, items: ShowcaseItem[], selectedId: string, pick: PickScene) {
  const wanted = new Set(items.map(({ id }) => id));
  const existing = new Map<string, HTMLButtonElement>();
  for (const card of grid.querySelectorAll<HTMLButtonElement>("button[data-scene]")) {
    const id = card.dataset.scene!;
    if (wanted.has(id)) existing.set(id, card);
    else card.remove();
  }
  items.forEach((item, index) => {
    const selected = item.id === selectedId;
    let card = existing.get(item.id);
    if (card) syncCard(card, item, selected);
    else card = renderCard(item, selected, pick);
    const current = grid.children[index];
    if (card !== current) grid.insertBefore(card, current ?? null);
  });
}

export function renderRetiredNotice() {
  return element("p", "scene-notice", "The requested scene is no longer available in this gallery.");
}

export function renderStatus(state: "empty" | "error", retired: boolean, retry: () => void) {
  const empty = state === "empty";
  const card = element("section", "gallery-status");
  const actions = element("div", "gallery-links");
  if (empty) {
    const learn = link("Learn about LichtFeld Studio", withBase(import.meta.env.BASE_URL, "/"));
    learn.className = "action-btn action-btn--primary";
    appendNodes(actions, learn, link("Open LichtFeld Portal", LICHTFELD_PORTAL_URL, true));
  } else {
    appendNodes(actions, action("Retry", retry));
  }
  const heading = element("h2", "section-title", empty ? "No scenes published yet" : "Gallery temporarily unavailable");
  heading.tabIndex = -1;
  const mark = element("span", "gallery-mark");
  mark.setAttribute("aria-hidden", "true");
  appendNodes(
    card,
    mark,
    element("p", "kicker", "LichtFeld Gallery"),
    heading,
    element(
      "p",
      "section-copy",
      empty
        ? "Public scenes will appear here as soon as they’re published."
        : "We couldn’t load the scenes. Check your connection and try again.",
    ),
  );
  if (retired) appendNodes(card, renderRetiredNotice());
  appendNodes(card, actions);
  return card;
}

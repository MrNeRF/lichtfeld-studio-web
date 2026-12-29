import { LICHTFELD_PORTAL_URL } from "@/constants/project";
import { withBase } from "@/utils/navigation";
import type { ShowcaseItem } from "./feed";

// Rendered by Astro before the client has requested the feed.
export const skeletonRows = ["kicker", "title", "credit", "actions", "line", "line", "short", "card", "card"];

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
  poster.setAttribute("aria-hidden", "true");
  const image = element("img", "scene-image");
  image.alt = "";
  image.loading = thumbnail ? "lazy" : "eager";
  image.referrerPolicy = "no-referrer";
  if (item.poster_width && item.poster_height) {
    image.width = item.poster_width;
    image.height = item.poster_height;
  }
  image.addEventListener("error", () => poster.replaceChildren(element("span", "poster-fallback", item.title)));
  image.src = item.poster_url;
  appendNodes(poster, image);
  return poster;
}

export function renderCard(item: ShowcaseItem, selected: boolean, pick: (id: string) => void) {
  const card = element("button", "scene-card");
  card.type = "button";
  card.dataset.scene = item.id;
  card.setAttribute("aria-pressed", String(selected));
  card.addEventListener("click", () => pick(item.id));
  const cover = element("span", "scene-cover");
  appendNodes(cover, renderPoster(item, true));
  if (selected) appendNodes(cover, element("span", "pill scene-badge", "Selected"));
  const copy = element("span", "scene-copy");
  appendNodes(copy, element("strong", "scene-name", item.title));
  if (item.description) appendNodes(copy, element("span", "scene-excerpt", item.description));
  if (item.credit) appendNodes(copy, element("span", "scene-byline", item.credit));
  appendNodes(card, cover, copy);
  return card;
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
  appendNodes(
    card,
    element("span", "gallery-mark"),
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

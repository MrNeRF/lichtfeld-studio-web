/**
 * project.ts
 *
 * Single source of truth for project identity, repository info, and external links.
 * All other modules should import from here to avoid magic strings and duplication.
 */

// =============================================================================
// Core Identity
// =============================================================================

/** GitHub username / organization name */
export const REPO_OWNER = "MrNeRF";

/** Main repository name */
export const REPO_NAME = "LichtFeld-Studio";

/** Twitter/X handle (without @) */
export const TWITTER_HANDLE = "MrNeRF";

// =============================================================================
// GitHub URLs (derived from core identity)
// =============================================================================

/** GitHub profile URL */
export const GITHUB_PROFILE_URL = `https://github.com/${REPO_OWNER}`;

/** Main repository URL */
export const GITHUB_REPO_URL = `${GITHUB_PROFILE_URL}/${REPO_NAME}`;

/** Project wiki: hardware requirements, build guides, and dataset preparation */
export const GITHUB_WIKI_URL = `${GITHUB_REPO_URL}/wiki`;

/** Evergreen download portal for LichtFeld Studio binaries (opens on the member sign-in) */
export const LICHTFELD_PORTAL_URL = "https://portal.lichtfeld.io";

/** Where new users pick a tier and create an account. Signed-in members are sent to their dashboard. */
export const LICHTFELD_SIGNUP_URL = `${LICHTFELD_PORTAL_URL}/signup/`;

/** Signed-in members manage and share their hosted splats here. */
export const LICHTFELD_GALLERY_URL = `${LICHTFELD_PORTAL_URL}/gallery/`;

/** Web space every portal account includes. Mirrors the portal's gallery quota; update both together. */
export const PORTAL_WEB_SPACE = "300 MB";

/** Public contact address, the same one the portal lists in its legal pages */
export const CONTACT_EMAIL = "support@lichtfeld.io";

// =============================================================================
// Social & Community
// =============================================================================

/** Discord server invite link */
export const DISCORD_URL = "https://discord.gg/NqwTqVYVmj";

/** Official YouTube channel */
export const YOUTUBE_CHANNEL_URL = "https://www.youtube.com/@lichtfeldstudio";

/** The newest release, as the homepage presents it. The still is served from
 * public/, so nothing reaches YouTube until a visitor clicks play. A new
 * release needs all of these replaced together, plus its blog post. */
export const LATEST_RELEASE = {
  version: "0.5.5",
  videoId: "v_sRyB7LboA",
  videoTitle: "LichtFeld Studio 0.5.5 - Official Release Overview",
  /** Base-relative path, 1280 x 720. */
  videoStill: "static/blog/lichtfeld-studio-v0-5-5-release.jpg",
  postSlug: "release-lichtfeld-studio-v0-5-5",
} as const;

/** The editing tutorial series, in order. */
export const EDITING_PLAYLIST_URL = "https://www.youtube.com/playlist?list=PLHGFphDuz1bk";

/** Gold sponsor website */
export const VOLINGA_URL = "https://www.volinga.ai/";

/** Hardware sponsor website */
export const TERSUS_URL = "https://www.tersus-gnss.com/";

// =============================================================================
// Donations
// =============================================================================

/** GitHub Sponsors page */
export const GITHUB_SPONSORS_URL = `https://github.com/sponsors/${REPO_OWNER}`;

/** PayPal.me link */
export const PAYPAL_URL = "https://www.paypal.com/paypalme/MrNeRF";

/** Donorbox campaign */
export const DONORBOX_URL = "https://donorbox.org/lichtfeld-studio";

/** Bitcoin wallet address */
export const CRYPTO_WALLET_BITCOIN = "bc1qz7z4c2cn46t7rkgsh7mr8tw9ssgctepzxrtqfw";

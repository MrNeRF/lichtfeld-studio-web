/**
 * site.config.ts
 *
 * Centralized site configuration for SEO, branding, and metadata.
 * This file contains all the constants and configuration needed for:
 * - Meta tags (title, description, author)
 * - Open Graph / Twitter Card metadata
 * - JSON-LD structured data (Organization, SoftwareApplication)
 * - PWA manifest configuration
 *
 * References:
 * - https://developers.google.com/search/docs/appearance/structured-data/software-app
 * - https://schema.org/SoftwareApplication
 * - https://ogp.me/
 */

import {
  REPO_OWNER,
  TWITTER_HANDLE,
  GITHUB_PROFILE_URL,
  GITHUB_REPO_URL,
  DISCORD_URL,
  LATEST_RELEASE,
} from "@/constants/project";

// ============================================================================
// Site Identity
// ============================================================================

/**
 * Core site identity and branding configuration.
 */
export const SITE = {
  /** Primary site name used in titles and branding */
  name: "LichtFeld Studio",

  /** Short name for PWA and mobile bookmarks */
  shortName: "LFS",

  /** Primary tagline / slogan */
  tagline: "Open-Source 3D Gaussian Splatting Studio for Training, Editing, Plugins, and MCP",

  /** Default meta description for pages without a custom description.
   * Keywords ("3D Gaussian Splatting", "3DGS") lead, and it stays near
   * Google's ~160-character snippet limit. */
  description:
    "Free, open-source 3D Gaussian Splatting (3DGS) software. Train, edit, and render Gaussian Splats locally on your GPU — Python plugins, MCP, Windows & Linux.",

  /** Production site URL (without trailing slash) */
  url: "https://lichtfeld.io",

  /** Default locale for the site */
  locale: "en_US",

  /** Twitter handle for Twitter Cards (without @) */
  twitterHandle: TWITTER_HANDLE,

  /** Author name for meta tags */
  author: REPO_OWNER,

  /** Theme color for browser chrome and PWA */
  themeColor: "#1a1a2e",

  /** Background color for PWA splash screens */
  backgroundColor: "#0b0c10",
} as const;

// ============================================================================
// Social Image
// ============================================================================

/**
 * Default social sharing image configuration.
 * This image is used for Open Graph and Twitter Cards when no page-specific image is provided.
 */
export const SOCIAL_IMAGE = {
  /** Relative path from site root */
  path: "/static/social-preview.png",

  /** Image alt text for accessibility */
  alt: "LichtFeld Studio — open-source 3D Gaussian Splatting software",

  /** Image dimensions (recommended: 1200x630 for OG, 1200x600 for Twitter) */
  width: 1280,
  height: 640,
} as const;

// ============================================================================
// Software Application Schema
// ============================================================================

/**
 * SoftwareApplication structured data for Google rich results.
 * This schema helps search engines understand LichtFeld Studio as a software product.
 *
 * Reference: https://developers.google.com/search/docs/appearance/structured-data/software-app
 */
export const SOFTWARE_APP = {
  /** Schema.org type - using SoftwareApplication for desktop software */
  type: "SoftwareApplication",

  /** Application name */
  name: "LichtFeld Studio",

  /** Application category from schema.org */
  applicationCategory: "DeveloperApplication",

  /** Supported operating systems */
  operatingSystem: ["Windows", "Linux"],

  /**
   * Software version placeholder.
   * Note: The actual version is fetched dynamically from GitHub releases/tags
   * at build time via `getLatestVersion()` in the Seo.astro component.
   * This value is used as a fallback if the API call fails.
   */
  softwareVersion: LATEST_RELEASE.version,

  /**
   * Pricing. Source is free under GPLv3; the prebuilt Windows binary is sold
   * through the LichtFeld portal to fund development, with a $30 minimum
   * contribution. `price` reflects that entry price for rich results.
   */
  offers: {
    price: "30",
    priceCurrency: "USD",
    /** Releases a purchase covers. Mirrors the portal's access window; update both together. */
    releaseLine: "v0.5.x",
  },

  /** Download/source URL */
  downloadUrl: GITHUB_REPO_URL,

  /** Screenshot for rich results */
  screenshot: "/static/editor/hero-2400.webp",

  /** Feature list for rich snippets (matches homepage features) */
  featureList: [
    "Camera tracking from video, 360° recordings and LiDAR captures",
    "Training of 3D Gaussian splats and animated 4D Gaussian splats",
    "Python plugin system for panels, tools, overlays, and workflow extensions",
    "MCP integration for controllable editor, camera, render, and sequencer workflows",
    "High-performance C++23 and CUDA core for 3D Gaussian Splatting",
    "Full editing suite with brush, lasso, polygon, masking, and alignment tools",
    "Desktop workflow that runs locally on your GPU",
    "Save and resume training sessions",
    "Interactive desktop viewer and rendering modes",
    "GPL-3.0 open source license",
  ],

  /** Hardware requirements */
  memoryRequirements: "8 GB VRAM or more recommended",
  processorRequirements: "NVIDIA GPU (Compute Capability 7.5+)",

  /** License */
  license: "https://opensource.org/licenses/GPL-3.0",
} as const;

// ============================================================================
// Organization Schema
// ============================================================================

/**
 * Organization structured data for the project maintainer/author.
 * This establishes entity identity in Google's Knowledge Graph.
 */
export const ORGANIZATION = {
  /** Organization/author name */
  name: REPO_OWNER,

  /** Organization URL (GitHub profile as primary presence) */
  url: GITHUB_PROFILE_URL,

  /** Logo path (relative to site root) */
  logoPath: "/static/favicon.svg",

  /** Social/authority links for entity verification */
  sameAs: [GITHUB_REPO_URL, DISCORD_URL, GITHUB_PROFILE_URL],
} as const;

// ============================================================================
// Analytics
// ============================================================================

/**
 * Analytics provider configuration.
 * Rybbit's tracking script reads the site ID from the script tag in `Layout.astro`.
 */
export const ANALYTICS = {
  rybbit: {
    /** Rybbit cloud origin used for the script and tracking API. */
    origin: "https://app.rybbit.io",

    /** Rybbit tracking script URL. */
    scriptUrl: "https://app.rybbit.io/api/script.js",

    /** Rybbit site ID for lichtfeld.io. */
    rybbitSiteId: "ad1d3666db14",
  },
} as const;

// ============================================================================
// External Origins (for Preconnect)
// ============================================================================

/**
 * External origins that the browser connects to at runtime.
 * Used for dns-prefetch and preconnect hints to improve page load performance.
 *
 * Note: Build-time origins (api.github.com, raw.githubusercontent.com) are not
 * included here since those requests happen during Astro's static build, not
 * in the browser.
 */
export const EXTERNAL_ORIGINS = {
  /** GitHub avatars (loaded in browser for contributor images) */
  githubAvatars: "https://avatars.githubusercontent.com",

  /** Rybbit analytics script and event collection endpoint */
  rybbit: ANALYTICS.rybbit.origin,
} as const;

// ============================================================================
// Navigation & Breadcrumbs
// ============================================================================

/**
 * Site navigation structure for breadcrumb generation.
 * Maps URL paths to human-readable names.
 */
export const NAVIGATION = {
  "/": "Home",
  "/download/": "Download",
  "/what-is-gaussian-splatting/": "What is 3D Gaussian Splatting?",
  "/blog/": "Blog",
  "/showcase/": "Gallery",
  "/gaussian-splat-editor/": "Gaussian Splat Editor",
  "/plugins/": "Plugins",
  "/docs/": "Docs",
  "/contribute/": "Contribute",
  "/bounty/": "Bounties",
} as const;

// ============================================================================
// Documentation Sections & Metadata
// ============================================================================

export type DocsSectionId = "getting-started" | "workflows" | "reference" | "python-plugins";

export interface DocsSectionMeta {
  id: DocsSectionId;
  title: string;
  description: string;
  order: number;
}

export const DOCS_VERSION = "0.5.5";

export const DOCS_SECTIONS: readonly DocsSectionMeta[] = [
  {
    id: "getting-started",
    title: "Getting Started",
    description: "Install LichtFeld Studio, verify your GPU environment, and work with .licht projects and splat formats.",
    order: 1,
  },
  {
    id: "workflows",
    title: "Core Workflows",
    description: "Capture & native GPU SLAM, 3DGS training and LiDAR priors, temporal 4DGS, and interactive editing.",
    order: 2,
  },
  {
    id: "reference",
    title: "Reference",
    description: "Complete CLI subcommands and flags, MCP server tools and resources, and configuration schemas.",
    order: 3,
  },
  {
    id: "python-plugins",
    title: "Python & Plugins",
    description: "Embedded Python scripting, zero-copy CUDA tensors, RmlUI panels, and the v1 plugin API.",
    order: 4,
  },
] as const;

// ============================================================================
// PWA Manifest Configuration
// ============================================================================

// ============================================================================
// Type Exports
// ============================================================================

/** Type for page-specific SEO props */
export interface SeoProps {
  /** Page title (will be appended with site name) */
  title: string;

  /** Page meta description */
  description: string;

  /** Custom social sharing image (absolute or relative URL) */
  image?: string;

  /** Custom social sharing image alt text */
  imageAlt?: string;

  /** Content keywords for structured data and article tags */
  keywords?: string[];

  /** Article section/category */
  section?: string;

  /** Canonical URL override */
  canonicalURL?: URL;

  /** Open Graph type: website (default) or article */
  ogType?: "website" | "article";

  /** Published date for articles */
  publishedDate?: Date;

  /** Modified date for articles */
  modifiedDate?: Date;

  /** Set to true to add noindex directive */
  noindex?: boolean;

  /** Set to true to add nofollow directive */
  nofollow?: boolean;
}

/** Type for breadcrumb items */
export interface BreadcrumbItem {
  /** Display name for this breadcrumb */
  name: string;

  /** URL path (will be converted to absolute) */
  url: string;
}

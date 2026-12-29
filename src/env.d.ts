/// <reference types="astro/client" />

/**
 * Defines the shape of the environment variables available through `import.meta.env`.
 * This provides type safety and autocompletion for environment variables.
 */
interface ImportMetaEnv {
  /**
   * Optional override for the public showcase JSON feed URL (takes precedence over PUBLIC_PORTAL_BASE_URL).
   */
  readonly PUBLIC_PORTAL_SHOWCASE_URL?: string;

  /**
   * Optional override for the LichtFeld portal base origin (used to derive /gallery/showcase.json).
   */
  readonly PUBLIC_PORTAL_BASE_URL?: string;

  /**
   * A GitHub Personal Access Token (PAT) used for authenticating with the GitHub API.
   * Required for fetching data like repository issues and contributors at build time.
   */
  readonly GITHUB_TOKEN: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

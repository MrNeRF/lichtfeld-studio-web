import { readdirSync, statSync } from "node:fs";
import { resolve } from "node:path";

/** Transferred size of the viewer code, which arrives together with the first scene. */
const VIEWER_BYTES = 460_000;

/**
 * What a visitor downloads to see a scene from `public/static/` in 3D, as a
 * label such as "14 MB". Build-time only: it measures the files on disk.
 */
export function sceneDownloadSize(folderName: string): string {
  const sceneDirectory = resolve(process.cwd(), "public/static", folderName);
  const sceneBytes = readdirSync(sceneDirectory)
    .filter((file) => !file.startsWith("preview"))
    .reduce((total, file) => total + statSync(resolve(sceneDirectory, file)).size, 0);

  return `${Math.round((sceneBytes + VIEWER_BYTES) / 1_000_000)} MB`;
}

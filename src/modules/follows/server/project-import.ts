import { readFileSync, statSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { listActiveTechnologies } from "@/modules/catalog/server";
import type { Database } from "@/modules/db/server";
import { latestStableVersion, upgradeStartRejection } from "@/modules/releases";
import { listReleases } from "@/modules/releases/server";
import {
  type ImportEntry,
  type Imported,
  type ImportPreview,
  type ImportRow,
  matchManifest,
  rangeFloor,
} from "../domain/manifest-import";
import { readFollows, writeCurrentVersion, writeFollows } from "./follows";

const MAX_MANIFEST_BYTES = 1_000_000;

// The preview of issue #69: the server is the reader's own machine (ADR 0011), so it reads the
// project folder they name. Nothing is written here, and the manifest is dropped once matched.
export async function previewImport(db: Database, folder: string): Promise<ImportPreview> {
  const root = resolve(folder);
  const manifest = readJson(join(root, "package.json"));
  if (manifest === undefined) return { ok: false, error: "missing" };
  const catalog = (await listActiveTechnologies(db)).flatMap(({ id, name, sources }) =>
    sources.flatMap((source) =>
      source.role === "detection" && source.kind === "npm"
        ? [{ technologyId: id, name, packageName: source.package }]
        : [],
    ),
  );
  const match = matchManifest(manifest, catalog);
  if (match === null) return { ok: false, error: "invalid" };

  const follows = new Map((await readFollows(db)).map((follow) => [follow.technologyId, follow]));
  const rows = await Promise.all(
    match.recognized.map(async ({ technologyId, name, packageName, range }): Promise<ImportRow> => {
      const installed = installedVersion(root, packageName);
      const version = installed ?? rangeFloor(range);
      const follow = follows.get(technologyId);
      const releases = await listReleases(db, technologyId);
      return {
        technologyId,
        name,
        packageName,
        version,
        origin: installed !== null ? "installed" : version !== null ? "range" : null,
        followed: follow !== undefined,
        declared: follow?.currentVersion?.version ?? null,
        latest: latestStableVersion(releases.map((release) => release.version)),
        rejection: version === null ? null : upgradeStartRejection(releases, version),
      };
    }),
  );
  return { ok: true, rows, unrecognized: match.unrecognized };
}

// What the reader confirmed: the Technologies not followed yet are followed, then each Version
// goes through the same rule as one typed on the Technology page.
export async function applyImport(db: Database, entries: readonly ImportEntry[]): Promise<Imported> {
  if (entries.length === 0) return { declared: 0 };
  if (writeFollows(db, entries.map((entry) => entry.technologyId), true) !== null) return { declared: 0 };
  let declared = 0;
  for (const { technologyId, version } of entries) {
    if ((await writeCurrentVersion(db, technologyId, version)).ok) declared += 1;
  }
  return { declared };
}

// The package name comes from the Catalog, never from the manifest, so it names no path of its own.
// Node's own lookup: the nearest `node_modules` up the tree, which is where a workspace hoists it.
function installedVersion(root: string, packageName: string): string | null {
  for (let folder = root; ; folder = dirname(folder)) {
    const found = readJson(join(folder, "node_modules", packageName, "package.json"));
    if (found !== undefined) {
      return typeof found === "object" && found !== null && "version" in found && typeof found.version === "string"
        ? found.version
        : null;
    }
    if (dirname(folder) === folder) return null;
  }
}

function readJson(file: string): unknown {
  try {
    if (statSync(file).size > MAX_MANIFEST_BYTES) return undefined;
    return JSON.parse(readFileSync(file, "utf8"));
  } catch {
    return undefined;
  }
}

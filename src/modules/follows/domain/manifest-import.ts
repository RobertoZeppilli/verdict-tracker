import { z } from "zod";
import type { InvalidFrom } from "@/modules/releases";

// The package.json import of issue #69 (docs/DECISIONI.md): only what fills the Version in use.
// The manifest is read and dropped, so nothing of it outlives the preview.

export type CatalogPackage = { technologyId: string; name: string; packageName: string };

export type Recognized = CatalogPackage & { range: string };

export type ManifestMatch = { recognized: Recognized[]; unrecognized: string[] };

const ManifestSchema = z.object({
  dependencies: z.record(z.string(), z.string()).optional(),
  devDependencies: z.record(z.string(), z.string()).optional(),
});

// A package is a Technology only by the exact name of its npm detection Source: `@types/react`
// is not React. Both dependency lists count, since TypeScript and Vitest live in the dev one.
export function matchManifest(manifest: unknown, catalog: readonly CatalogPackage[]): ManifestMatch | null {
  const parsed = ManifestSchema.safeParse(manifest);
  if (!parsed.success) return null;
  const ranges = new Map(Object.entries({ ...parsed.data.devDependencies, ...parsed.data.dependencies }));
  const byPackage = new Map(catalog.map((entry) => [entry.packageName, entry]));
  const recognized: Recognized[] = [];
  const unrecognized: string[] = [];
  for (const [name, range] of [...ranges].sort(([a], [b]) => a.localeCompare(b))) {
    const entry = byPackage.get(name);
    if (entry) recognized.push({ ...entry, range });
    else unrecognized.push(name);
  }
  return { recognized, unrecognized };
}

// The lowest Version a range allows, for a package that is not installed: `^18.2.0` → `18.2.0`,
// `~5` → `5.0.0`. Null for what names no Version (`*`, `latest`, `workspace:*`, a git URL).
// shortcut: takes the first number of the range, so `>=1 <2 || 3` reads 1.0.0; upgrade to the
// `semver` package's minVersion if real manifests show ranges this gets wrong.
export function rangeFloor(range: string): string | null {
  const match = /^\s*(?:[\^~]|[<>]?=?|v)*\s*(\d+)(?:\.(\d+|[xX*]))?(?:\.(\d+|[xX*]))?(-[0-9A-Za-z.-]+)?/.exec(range);
  if (!match) return null;
  const part = (value: string | undefined) => (value === undefined || /[xX*]/.test(value) ? "0" : value);
  return `${match[1]}.${part(match[2])}.${part(match[3])}${match[4] ?? ""}`;
}

// Where a Version came from: what `node_modules` holds, or the floor of the manifest's range.
export type VersionOrigin = "installed" | "range";

// One recognized Technology of the preview. The types live here and not beside the server, since
// the client that draws the preview may not import a `server` folder (ADR 0006).
export type ImportRow = {
  technologyId: string;
  name: string;
  packageName: string;
  version: string | null;
  origin: VersionOrigin | null;
  followed: boolean;
  declared: string | null;
  latest: string | null;
  rejection: InvalidFrom | null;
};

export type ImportPreview =
  | { ok: true; rows: ImportRow[]; unrecognized: string[] }
  | { ok: false; error: "missing" | "invalid" };

export type ImportEntry = { technologyId: string; version: string };

export type Imported = { declared: number };

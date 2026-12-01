import { randomUUID } from "node:crypto";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { applyImport, previewImport, readFollows, writeCurrentVersion, writeFollows } from "@/modules/follows/server";
import { clearFollows, seedTechnology, testDatabase } from "./database";

// The package.json import of issue #69, against a real project folder and the real migrations.
const db = testDatabase();
let project: string;
let react: string;
let typescript: string;

function npm(packageName: string) {
  return [{ role: "detection" as const, kind: "npm", config: { package: packageName } }];
}

function release(technologyId: string, version: string) {
  db.prepare(
    "insert into releases (id, technology_id, version, significance, origin, published_at) values (?, ?, ?, 'featured', 'imported', ?)",
  ).run(randomUUID(), technologyId, version, new Date().toISOString());
}

function writeJson(file: string, value: unknown) {
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, JSON.stringify(value));
}

beforeAll(() => {
  react = seedTechnology(db, { slug: "react", name: "React", sources: npm("react") });
  typescript = seedTechnology(db, { slug: "typescript", name: "TypeScript", sources: npm("typescript") });
  for (const version of ["18.2.0", "19.0.0", "19.1.0"]) release(react, version);
  for (const version of ["5.6.0", "5.7.0"]) release(typescript, version);

  project = mkdtempSync(join(tmpdir(), "verdict-import-"));
  writeJson(join(project, "package.json"), {
    dependencies: { react: "^18.2.0", "@types/react": "^18.2.0", zod: "^4.0.0" },
    devDependencies: { typescript: "~5.6.0" },
  });
  // Installed further than the range says: the import takes what is installed.
  writeJson(join(project, "node_modules", "react", "package.json"), { name: "react", version: "19.0.0" });
});

afterAll(() => rmSync(project, { recursive: true, force: true }));

describe("previewImport", () => {
  afterEach(() => clearFollows(db));

  it("recognizes the Catalog's packages, takes the installed Version and counts the rest", async () => {
    const preview = await previewImport(db, project);
    expect(preview).toMatchObject({
      ok: true,
      rows: [
        { name: "React", version: "19.0.0", origin: "installed", followed: false, rejection: null },
        { name: "TypeScript", version: "5.6.0", origin: "range", followed: false, rejection: null },
      ],
      unrecognized: ["@types/react", "zod"],
    });
  });

  it("shows a Version already declared, and writes nothing", async () => {
    writeFollows(db, [react], true);
    await writeCurrentVersion(db, react, "18.2.0");
    const preview = await previewImport(db, project);
    expect(preview.ok && preview.rows[0]).toMatchObject({ followed: true, declared: "18.2.0", version: "19.0.0" });
    expect((await readFollows(db)).map((follow) => follow.currentVersion?.version)).toEqual(["18.2.0"]);
  });

  it("says when the folder has no package.json", async () => {
    expect(await previewImport(db, join(project, "node_modules"))).toEqual({ ok: false, error: "missing" });
  });
});

describe("applyImport", () => {
  afterEach(() => clearFollows(db));

  it("follows what was not followed and declares each confirmed Version", async () => {
    expect(await applyImport(db, [{ technologyId: react, version: "19.0.0" }, { technologyId: typescript, version: "5.6.0" }])).toEqual({
      declared: 2,
    });
    const follows = await readFollows(db);
    expect(follows.map((follow) => [follow.technologyId, follow.currentVersion?.version]).sort()).toEqual(
      [
        [react, "19.0.0"],
        [typescript, "5.6.0"],
      ].sort(),
    );
  });

  it("refuses a Version past the latest Release, as the Technology page does", async () => {
    expect(await applyImport(db, [{ technologyId: typescript, version: "9.0.0" }])).toEqual({ declared: 0 });
  });
});

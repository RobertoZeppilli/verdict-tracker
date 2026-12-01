import { describe, expect, it } from "vitest";
import { matchManifest, rangeFloor } from "./manifest-import";

const catalog = [
  { technologyId: "r", name: "React", packageName: "react" },
  { technologyId: "p", name: "Playwright", packageName: "@playwright/test" },
  { technologyId: "t", name: "TypeScript", packageName: "typescript" },
];

describe("matchManifest", () => {
  it("recognizes only the exact package name of the Catalog, in both dependency lists", () => {
    const match = matchManifest(
      {
        dependencies: { react: "^19.0.0", "@types/react": "^19.0.0", zod: "^4.0.0" },
        devDependencies: { typescript: "~5.6.0", "@axe-core/playwright": "^4.10.0" },
      },
      catalog,
    );
    expect(match?.recognized.map(({ name, range }) => [name, range])).toEqual([
      ["React", "^19.0.0"],
      ["TypeScript", "~5.6.0"],
    ]);
    expect(match?.unrecognized).toEqual(["@axe-core/playwright", "@types/react", "zod"]);
  });

  it("refuses what is not a manifest", () => {
    expect(matchManifest({ dependencies: ["react"] }, catalog)).toBeNull();
    expect(matchManifest("react", catalog)).toBeNull();
  });

  it("reads a manifest without dependencies as nothing to import", () => {
    expect(matchManifest({ name: "empty" }, catalog)).toEqual({ recognized: [], unrecognized: [] });
  });
});

describe("rangeFloor", () => {
  it.each([
    ["^18.2.0", "18.2.0"],
    ["~5.6", "5.6.0"],
    [">=4", "4.0.0"],
    ["1.x", "1.0.0"],
    ["v2.1.3", "2.1.3"],
    ["16.0.0-canary.1", "16.0.0-canary.1"],
  ])("%s → %s", (range, floor) => {
    expect(rangeFloor(range)).toBe(floor);
  });

  it.each(["*", "latest", "workspace:*", "github:owner/repo"])("%s names no Version", (range) => {
    expect(rangeFloor(range)).toBeNull();
  });
});

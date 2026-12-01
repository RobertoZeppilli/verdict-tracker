"use server";

import { revalidatePath } from "next/cache";
import { z } from "zod";
import { defaultStateFile, getDatabase } from "@/modules/db/server";
import type { Imported, ImportPreview } from "@/modules/follows";
import { applyImport, previewImport, saveFollows } from "@/modules/follows/server";

// The package.json import of `/settings` (issue #69). Validated here, since an action can be
// called without the page.
const Folder = z.string().trim().min(1).max(1000);
const Entries = z.array(z.object({ technologyId: z.uuid(), version: z.string().min(1).max(100) })).max(500);

export async function readProject(folder: unknown): Promise<ImportPreview> {
  const parsed = Folder.safeParse(folder);
  if (!parsed.success) return { ok: false, error: "missing" };
  return previewImport(getDatabase(), parsed.data);
}

export async function importVersions(entries: unknown): Promise<Imported> {
  const parsed = Entries.safeParse(entries);
  if (!parsed.success) return { declared: 0 };
  const db = getDatabase();
  const imported = await applyImport(db, parsed.data);
  // `verdict.json` is the authority (issue #217): what reached the table goes to the file.
  saveFollows(db, defaultStateFile());
  revalidatePath("/[locale]", "layout");
  return imported;
}

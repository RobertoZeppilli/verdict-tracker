"use client";

import { useState, useTransition } from "react";
import type { Translator } from "@/modules/i18n";
import { useTranslator } from "@/modules/i18n/ui";
import { invalidMessage, SeverityLabel, VERSION_BUTTON_CLASS, VERSION_INPUT_CLASS } from "@/modules/releases/ui";
import type { Imported, ImportEntry, ImportPreview, ImportRow } from "../domain/manifest-import";

const FIELD_ID = "project-folder";

type Read = (folder: string) => Promise<ImportPreview>;
type Apply = (entries: ImportEntry[]) => Promise<Imported>;

// A row that cannot be imported: no Version, the rule refused it, or it is the one already there.
function blocked(row: ImportRow): boolean {
  return row.version === null || row.rejection !== null || row.declared === row.version;
}

// A Version declared before and different is never replaced unless the reader checks it (#69).
function checkedAtFirst(rows: readonly ImportRow[]): Set<string> {
  return new Set(rows.filter((row) => !blocked(row) && row.declared === null).map((row) => row.technologyId));
}

function note(row: ImportRow, t: Translator): string {
  if (row.version === null) return t("settings.import.noVersion");
  if (row.rejection !== null) return invalidMessage(row.rejection, row.version, row.latest, t);
  if (row.declared === row.version) return t("settings.import.same");
  if (row.declared !== null) return t("settings.import.replaces", { declared: row.declared });
  return row.followed ? "" : t("settings.import.follow");
}

// The package.json zone of `/settings` (issue #69): read a project folder, show what it would
// declare, and declare only what the reader confirms. The actions are handed in by the page.
export function ProjectImport({ read, apply }: { read: Read; apply: Apply }) {
  const t = useTranslator();
  // React resets a form after its action: the folder read last is what the field returns to.
  const [folder, setFolder] = useState("");
  const [preview, setPreview] = useState<ImportPreview | null>(null);
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [done, setDone] = useState<Imported | null>(null);
  const [pending, start] = useTransition();

  function onRead(form: FormData) {
    const typed = form.get("folder");
    const named = typeof typed === "string" ? typed : "";
    setFolder(named);
    start(async () => {
      const next = await read(named);
      setPreview(next);
      setChecked(next.ok ? checkedAtFirst(next.rows) : new Set());
      setDone(null);
    });
  }

  function onApply(rows: readonly ImportRow[]) {
    const entries = rows.flatMap((row) =>
      checked.has(row.technologyId) && row.version !== null ? [{ technologyId: row.technologyId, version: row.version }] : [],
    );
    start(async () => {
      setDone(await apply(entries));
      setPreview(null);
    });
  }

  function toggle(technologyId: string) {
    const next = new Set(checked);
    if (!next.delete(technologyId)) next.add(technologyId);
    setChecked(next);
  }

  return (
    <div className="mt-4">
      <form action={onRead} className="flex flex-wrap items-end gap-3">
        <div className="w-full max-w-measure">
          <label htmlFor={FIELD_ID} className="font-mono text-diagnostic text-text-muted">
            {t("settings.import.label")}
          </label>
          <input
            id={FIELD_ID}
            name="folder"
            type="text"
            required
            defaultValue={folder}
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            className={`${VERSION_INPUT_CLASS} mt-1 w-full max-w-measure stacked:w-full`}
          />
        </div>
        <button type="submit" disabled={pending} aria-label={t("settings.import.readName")} className={VERSION_BUTTON_CLASS}>
          {t("settings.import.read")}
        </button>
      </form>

      {preview !== null && !preview.ok && (
        <p role="alert" className="mt-2 max-w-prose font-mono text-diagnostic text-breaking">
          <SeverityLabel tone="breaking" label="error:" />{" "}
          <span className="inline-block">{t(preview.error === "missing" ? "settings.import.missing" : "settings.import.invalid")}</span>
        </p>
      )}

      {preview?.ok && (
        <div className="mt-4">
          <p role="status" className="font-mono text-meta text-text-muted">
            {t("settings.import.count", { recognized: preview.rows.length, unrecognized: preview.unrecognized.length })}
          </p>
          {preview.rows.length > 0 && (
            <fieldset className="mt-3">
              <legend className="sr-only">{t("settings.import.applyName")}</legend>
              <ul className="divide-y divide-rule border-y border-rule">
                {preview.rows.map((row) => (
                  <li key={row.technologyId} className="py-2">
                    <label className="flex flex-wrap items-baseline gap-x-3 gap-y-1 font-sans text-body text-text">
                      <input
                        type="checkbox"
                        checked={checked.has(row.technologyId)}
                        disabled={blocked(row)}
                        onChange={() => toggle(row.technologyId)}
                        className="size-4 accent-current"
                      />
                      <span className="font-medium">{row.name}</span>
                      <span className="font-mono text-meta">{row.version ?? row.packageName}</span>
                      {row.origin !== null && (
                        <span className="font-mono text-meta text-text-faint">
                          {t(row.origin === "installed" ? "settings.import.installed" : "settings.import.range")}
                        </span>
                      )}
                      <span className="font-sans text-meta text-text-muted">{note(row, t)}</span>
                    </label>
                  </li>
                ))}
              </ul>
              <button
                type="button"
                disabled={pending || checked.size === 0}
                onClick={() => onApply(preview.rows)}
                className={`${VERSION_BUTTON_CLASS} mt-3`}
              >
                {t("settings.import.apply")}
              </button>
            </fieldset>
          )}
          {preview.unrecognized.length > 0 && (
            <details className="mt-3">
              <summary className="cursor-pointer font-sans text-meta text-text-muted">{t("settings.import.others")}</summary>
              <p className="mt-2 font-mono text-meta text-text-faint">{preview.unrecognized.join(" · ")}</p>
            </details>
          )}
        </div>
      )}

      {done !== null && (
        <p role="status" className="mt-2 font-mono text-meta text-text-muted">
          {t("settings.import.done", { count: done.declared })}
        </p>
      )}
    </div>
  );
}

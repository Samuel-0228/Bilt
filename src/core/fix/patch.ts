// ─── Patch Builder ────────────────────────────────────────────────────────────
// Turns planned fix actions into machine-readable unified diffs so coding
// agents can inspect (and optionally apply) the exact edit Bilt proposes,
// instead of guessing from prose. Diffs are computed by running the fix
// against an in-memory copy of the working tree captured before application:
// `preview()` describes the change; `apply()` mutates files. We snapshot the
// affected files, apply, diff, then restore — leaving the tree untouched.
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs/promises";
import path from "node:path";
import type { Fix } from "../../types/index.js";

export interface FindingPatch {
  /** Unified diff text, or null when the fix produces no file diff. */
  patch: string | null;
  filesTouched: string[];
  /** Steps from the fix preview (human-readable plan). */
  steps: string[];
  risk: string;
  appliesCleanly: boolean;
  note?: string;
}

interface FileSnapshot {
  absolutePath: string;
  relativePath: string;
  existed: boolean;
  content: string;
}

async function snapshotTree(rootDir: string, files: string[]): Promise<FileSnapshot[]> {
  const snapshots: FileSnapshot[] = [];
  for (const file of files) {
    const absolutePath = path.resolve(rootDir, file);
    try {
      const content = await fs.readFile(absolutePath, "utf-8");
      snapshots.push({ absolutePath, relativePath: file, existed: true, content });
    } catch {
      snapshots.push({ absolutePath, relativePath: file, existed: false, content: "" });
    }
  }
  return snapshots;
}

async function restoreTree(snapshots: FileSnapshot[]): Promise<void> {
  for (const snap of snapshots) {
    try {
      if (snap.existed) {
        await fs.mkdir(path.dirname(snap.absolutePath), { recursive: true });
        await fs.writeFile(snap.absolutePath, snap.content, "utf-8");
      } else {
        await fs.rm(snap.absolutePath, { force: true });
      }
    } catch {
      // Best-effort restore; caller surfaces appliesCleanly=false on failure.
    }
  }
}

/** Minimal unified diff (LCS-free, line-based with 3 lines of context). */
export function createUnifiedDiff(filePath: string, before: string, after: string): string {
  const a = before.length ? before.split("\n") : [];
  const b = after.length ? after.split("\n") : [];
  if (a.join("\n") === b.join("\n")) return "";

  // Simple prefix/suffix trim — sufficient for the small, localized edits
  // Bilt's safe strategies produce, and fully deterministic.
  let start = 0;
  while (start < a.length && start < b.length && a[start] === b[start]) start++;
  let endA = a.length;
  let endB = b.length;
  while (endA > start && endB > start && a[endA - 1] === b[endB - 1]) {
    endA--;
    endB--;
  }

  const context = 3;
  const hunkStart = Math.max(0, start - context);
  const hunkEndA = Math.min(a.length, endA + context);
  const hunkEndB = Math.min(b.length, endB + context);

  const oldCount = hunkEndA - hunkStart;
  const newCount = oldCount - (endA - start) + (endB - start);
  const lines: string[] = [
    `--- a/${filePath}`,
    `+++ b/${filePath}`,
    `@@ -${hunkStart + 1},${oldCount} +${hunkStart + 1},${newCount} @@`,
  ];
  for (let i = hunkStart; i < start; i++) lines.push(` ${a[i]}`);
  for (let i = start; i < endA; i++) lines.push(`-${a[i]}`);
  for (let i = start; i < endB; i++) lines.push(`+${b[i]}`);
  for (let i = endA; i < hunkEndA; i++) lines.push(` ${a[i]}`);
  return lines.join("\n") + "\n";
}

async function listTouchedFiles(
  rootDir: string,
  before: FileSnapshot[],
  candidates: string[],
): Promise<{ filesTouched: string[]; after: Map<string, string> }> {
  const filesTouched: string[] = [];
  const after = new Map<string, string>();
  for (const file of candidates) {
    const absolutePath = path.resolve(rootDir, file);
    let content = "";
    try {
      content = await fs.readFile(absolutePath, "utf-8");
    } catch {
      content = "";
    }
    after.set(file, content);
    const snap = before.find((s) => s.relativePath === file);
    if (!snap || snap.content !== content || !snap.existed) filesTouched.push(file);
  }
  return { filesTouched, after };
}

/**
 * Build a unified-diff patch for one planned fix without leaving changes
 * behind. The fix is applied, diffed against the pre-fix snapshot, and the
 * working tree is restored.
 */
export async function buildFixPatch(
  rootDir: string,
  fix: Fix,
  candidateFiles: string[],
): Promise<FindingPatch> {
  const plan = await fix.preview().catch(() => null);
  const steps = plan?.steps ?? [];
  const risk = plan?.risk ?? fix.type;

  const uniqueCandidates = [...new Set(candidateFiles.filter(Boolean))];
  const before = await snapshotTree(rootDir, uniqueCandidates);

  let appliesCleanly = true;
  let note: string | undefined;
  try {
    const result = await fix.apply();
    if (!result.success) {
      appliesCleanly = false;
      note = result.error || "Fix apply() reported failure during patch generation.";
    }
  } catch (err) {
    appliesCleanly = false;
    note = err instanceof Error ? err.message : String(err);
  }

  try {
    const { filesTouched, after } = await listTouchedFiles(rootDir, before, uniqueCandidates);
    const diffs: string[] = [];
    for (const file of filesTouched) {
      const snap = before.find((s) => s.relativePath === file);
      const diff = createUnifiedDiff(file, snap?.content ?? "", after.get(file) ?? "");
      if (diff) diffs.push(diff);
    }
    await restoreTree(before);
    return {
      patch: diffs.length > 0 ? diffs.join("\n") : null,
      filesTouched,
      steps,
      risk,
      appliesCleanly,
      ...(note ? { note } : {}),
      ...(diffs.length === 0 && appliesCleanly
        ? { note: note ?? "Fix produced no file diff (command/config-only change). See steps." }
        : {}),
    };
  } catch (err) {
    await restoreTree(before).catch(() => undefined);
    return {
      patch: null,
      filesTouched: [],
      steps,
      risk,
      appliesCleanly: false,
      note: err instanceof Error ? err.message : String(err),
    };
  }
}

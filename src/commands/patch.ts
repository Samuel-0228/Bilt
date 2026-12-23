// ─── Command: bilt patch ──────────────────────────────────────────────────────
// Print the exact unified diff Bilt would apply for a finding (or all
// fixable findings), without leaving changes behind.
//
//   bilt patch --format agent            # patches for all fixable findings
//   bilt patch <fingerprint> --format agent
//   bilt patch --fingerprint <fp> --apply --safe   # apply just this one fix
// ─────────────────────────────────────────────────────────────────────────────

import path from "node:path";
import { validateProjectDirectory } from "../core/safety/index.js";
import { executeScan } from "./scan.js";
import { generateFixActions } from "./fix/plan.js";
import { createPreFixSnapshot, runSafeFixes } from "./fix/apply.js";
import { buildFixPatch } from "../core/fix/patch.js";
import { VERSION } from "../version.js";
import type { Fix } from "../types/index.js";

export interface PatchCommandOptions {
  fingerprint?: string;
  format?: "human" | "agent" | "json";
  apply?: boolean;
  safe?: boolean;
}

interface PlannedPatch {
  fingerprint: string;
  findingId: string;
  fixId: string;
  fixType: string;
  patch: string | null;
  filesTouched: string[];
  steps: string[];
  risk: string;
  appliesCleanly: boolean;
  note?: string;
}

export async function executePatch(
  fingerprintArg: string | undefined,
  dir: string = ".",
  options: PatchCommandOptions = {},
): Promise<number> {
  const rootDir = path.resolve(await validateProjectDirectory(dir));
  const format = options.format || "agent";
  const targetFingerprint = fingerprintArg || options.fingerprint;

  const scanResult = await executeScan(rootDir, { silent: true, retainSecrets: true });
  const actions = await generateFixActions(rootDir, scanResult.findings, {});

  // Map fix -> scan finding fingerprint (fix.findingId references ScanFinding.id)
  const findingById = new Map(scanResult.findings.map((f) => [f.id, f]));
  const planned: Array<{ fix: Fix; fingerprint: string }> = [];
  for (const fix of actions) {
    const finding = findingById.get(fix.findingId);
    const fingerprint = finding?.fingerprint || fix.findingId;
    if (targetFingerprint && fingerprint !== targetFingerprint && fix.findingId !== targetFingerprint) {
      continue;
    }
    planned.push({ fix, fingerprint });
  }

  if (targetFingerprint && planned.length === 0) {
    console.log(
      JSON.stringify(
        {
          schemaVersion: "1",
          toolVersion: VERSION,
          status: "error",
          projectRoot: rootDir,
          error: `No planned fix for fingerprint "${targetFingerprint}". Run "npx bilt check --format agent" and pick a fixable finding.`,
        },
        null,
        2,
      ),
    );
    return 3;
  }

  // ── Apply mode: apply the single targeted safe fix ─────────────────────────
  if (options.apply) {
    if (!targetFingerprint) {
      console.log(JSON.stringify({ schemaVersion: "1", toolVersion: VERSION, status: "error", error: "--apply requires a fingerprint." }, null, 2));
      return 3;
    }
    await createPreFixSnapshot(rootDir, scanResult.findings, planned.length);
    const safe = planned.filter((p) => p.fix.type === "safe");
    await runSafeFixes(
      safe.map((p) => p.fix),
      { quiet: true },
    );
    console.log(
      JSON.stringify(
        {
          schemaVersion: "1",
          toolVersion: VERSION,
          status: "applied",
          projectRoot: rootDir,
          applied: safe.map((p) => p.fingerprint),
          skipped: planned.filter((p) => p.fix.type !== "safe").map((p) => p.fingerprint),
          rollbackCommand: "npx bilt undo",
          nextAction: 'Re-run "npx bilt check --format agent" to verify.',
        },
        null,
        2,
      ),
    );
    return 0;
  }

  // ── Patch mode: diff without persisting ────────────────────────────────────
  const patches: PlannedPatch[] = [];
  for (const { fix, fingerprint } of planned) {
    const finding = findingById.get(fix.findingId);
    const candidates = finding?.file ? [finding.file, ".gitignore", ".env.example"] : [".gitignore", ".env.example"];
    const built = await buildFixPatch(rootDir, fix, candidates);
    patches.push({
      fingerprint,
      findingId: fix.findingId,
      fixId: fix.id,
      fixType: fix.type,
      patch: built.patch,
      filesTouched: built.filesTouched,
      steps: built.steps,
      risk: built.risk,
      appliesCleanly: built.appliesCleanly,
      ...(built.note ? { note: built.note } : {}),
    });
  }

  if (format === "human") {
    if (patches.length === 0) {
      console.log("  No automated fixes planned for the current findings.");
    }
    for (const p of patches) {
      console.log(`\n--- ${p.fingerprint} (${p.fixType}, ${p.risk}) ---`);
      console.log(p.patch ?? "(no file diff — see steps)");
      if (p.steps.length) console.log(p.steps.map((s) => `  • ${s}`).join("\n"));
    }
    return 0;
  }

  console.log(
    JSON.stringify(
      {
        schemaVersion: "1",
        toolVersion: VERSION,
        status: patches.length > 0 ? "ok" : "no-fixes",
        projectRoot: rootDir,
        count: patches.length,
        patches,
        nextAction: 'Apply one patch with: npx bilt patch <fingerprint> --apply --safe, then re-run "npx bilt check --format agent".',
      },
      null,
      2,
    ),
  );
  return 0;
}

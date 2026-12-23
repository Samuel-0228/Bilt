// ─── Command: bilt evidence ───────────────────────────────────────────────────
// Record answers to guided (needs-review) finding questions into
// `.bilt/evidence.json`. `bilt check` consumes complete evidence and clears
// the review gate for that finding (with audit trail).
//
//   bilt evidence <fingerprint> --answer authorization-required=true \
//       --answer owner-check-present=true \
//       --answer evidence-location=src/docs.ts:42 --note "verified handler"
//   bilt evidence --list --format agent
//   bilt evidence <fingerprint> --format agent   # show one record
// ─────────────────────────────────────────────────────────────────────────────

import path from "node:path";
import { validateProjectDirectory } from "../core/safety/index.js";
import {
  loadEvidence,
  recordEvidenceAnswer,
  isEvidenceComplete,
  type EvidenceRecord,
} from "../core/readiness/evidence-store.js";
import { getGuidedQuestions } from "../core/readiness/questions.js";
import { runChecks } from "../core/readiness/check-runner.js";
import { VERSION } from "../version.js";

export interface EvidenceCommandOptions {
  /** Repeatable `--answer <question-id>=<value>` values (commander collects). */
  answer?: string[];
  note?: string;
  by?: string;
  list?: boolean;
  format?: "human" | "agent" | "json";
  dir?: string;
}

function parseAnswer(raw: string): { questionId: string; answer: string | boolean } {
  const eq = raw.indexOf("=");
  if (eq <= 0) {
    throw new Error(`Invalid --answer "${raw}". Expected <question-id>=<value>, e.g. authorization-required=true`);
  }
  const questionId = raw.slice(0, eq).trim();
  const value = raw.slice(eq + 1).trim();
  if (value === "true") return { questionId, answer: true };
  if (value === "false") return { questionId, answer: false };
  return { questionId, answer: value };
}

function findFindingRuleId(
  findings: Array<{ fingerprint: string; ruleId: string; category: string; mode: "guided" | "automated" }>,
  fingerprint: string,
): { ruleId: string; category: string; mode: "guided" | "automated" } | undefined {
  return findings.find((f) => f.fingerprint === fingerprint);
}

export async function executeEvidence(
  fingerprintArg: string | undefined,
  options: EvidenceCommandOptions = {},
): Promise<number> {
  const rootDir = path.resolve(await validateProjectDirectory(options.dir || "."));
  const format = options.format || "human";
  const isAgent = format === "agent" || format === "json";

  const emit = (payload: Record<string, unknown>) => {
    if (isAgent) {
      console.log(JSON.stringify(payload, null, 2));
    } else {
      console.log(JSON.stringify(payload, null, 2));
    }
  };

  // ── List mode ──────────────────────────────────────────────────────────────
  if (options.list || !fingerprintArg) {
    const manifest = await loadEvidence(rootDir);
    const records = Object.values(manifest.records);
    if (fingerprintArg && !options.list) {
      const record = records.find((r) => r.fingerprint === fingerprintArg);
      emit({
        schemaVersion: "1",
        toolVersion: VERSION,
        command: "evidence",
        projectRoot: rootDir,
        record: record ?? null,
        found: Boolean(record),
      });
      return record ? 0 : 2;
    }
    emit({
      schemaVersion: "1",
      toolVersion: VERSION,
      command: "evidence --list",
      projectRoot: rootDir,
      count: records.length,
      records,
    });
    return 0;
  }

  const answers = (options.answer ?? []).map(parseAnswer);
  if (answers.length === 0) {
    const manifest = await loadEvidence(rootDir);
    const record = manifest.records[fingerprintArg];
    emit({
      schemaVersion: "1",
      toolVersion: VERSION,
      command: `evidence ${fingerprintArg}`,
      projectRoot: rootDir,
      record: record ?? null,
      found: Boolean(record),
      usage:
        "Record answers with: bilt evidence <fingerprint> --answer <question-id>=<value> [--answer ...] [--note \"...\"]",
    });
    return record ? 0 : 2;
  }

  // Resolve the finding so we know its rule/category and validate questions.
  const result = await runChecks({ dir: rootDir, format: "agent" });
  const match = findFindingRuleId(
    result.findings as Array<{ fingerprint: string; ruleId: string; category: string; mode: "guided" | "automated" }>,
    fingerprintArg,
  );
  if (!match) {
    emit({
      schemaVersion: "1",
      toolVersion: VERSION,
      status: "error",
      projectRoot: rootDir,
      error: `No finding with fingerprint "${fingerprintArg}" in the current check. Run "npx bilt check --format agent" first.`,
    });
    return 3;
  }

  const questions = getGuidedQuestions(match as never);
  const knownIds = new Set(questions.map((q) => q.id));
  const unknown = answers.filter((a) => !knownIds.has(a.questionId));
  if (unknown.length > 0) {
    emit({
      schemaVersion: "1",
      toolVersion: VERSION,
      status: "error",
      projectRoot: rootDir,
      error: `Unknown question id(s): ${unknown.map((u) => u.questionId).join(", ")}. Valid: ${[...knownIds].join(", ")}`,
      questions,
    });
    return 3;
  }

  let record: EvidenceRecord | undefined;
  for (const a of answers) {
    record = await recordEvidenceAnswer(rootDir, {
      fingerprint: fingerprintArg,
      ruleId: match.ruleId,
      questionId: a.questionId,
      answer: a.answer,
      note: options.note,
      answeredBy: options.by,
      questions,
    });
  }
  // Recompute completeness with the full question set (recordEvidenceAnswer
  // already does this per-answer; final record reflects all answers).
  const complete = record ? isEvidenceComplete(record, questions) : false;

  emit({
    schemaVersion: "1",
    toolVersion: VERSION,
    status: complete ? "satisfied" : "partial",
    command: `evidence ${fingerprintArg}`,
    projectRoot: rootDir,
    record,
    complete,
    missingQuestionIds: questions
      .filter((q) => q.required && !record?.answers.some((a) => a.questionId === q.id))
      .map((q) => q.id),
    nextAction: complete
      ? 'Evidence complete. Re-run "npx bilt check --format agent" to refresh the gate.'
      : "Answer the remaining questions with additional `bilt evidence` calls.",
  });
  return 0;
}

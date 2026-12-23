// ─── Guided Evidence Store ────────────────────────────────────────────────────
// Persists answers to guided `needs-review` questions in
// `.bilt/evidence.json`, keyed by finding fingerprint. `bilt check` consumes
// complete, expected answers and marks the finding `evidenceStatus: satisfied`
// (with an audit trail) instead of leaving agents stuck at exit code 2.
// ─────────────────────────────────────────────────────────────────────────────

import fs from "node:fs/promises";
import path from "node:path";
import type { BiltCheckFinding } from "./finding.js";
import { getGuidedQuestions, type GuidedQuestion } from "./questions.js";

export interface EvidenceAnswer {
  questionId: string;
  /** Recorded answer: boolean for confirm, string otherwise. */
  answer: string | boolean;
  /** Optional free-text justification supplied with `--note`. */
  note?: string;
  answeredBy: string;
  timestamp: string;
}

export interface EvidenceRecord {
  fingerprint: string;
  ruleId: string;
  answers: EvidenceAnswer[];
  /** True when every required question was answered with its expected value. */
  complete: boolean;
  firstAnsweredAt: string;
  lastAnsweredAt: string;
}

export interface EvidenceManifest {
  version: 1;
  records: Record<string, EvidenceRecord>;
}

export function getEvidencePath(rootDir: string): string {
  return path.join(path.resolve(rootDir), ".bilt", "evidence.json");
}

export async function loadEvidence(rootDir: string): Promise<EvidenceManifest> {
  try {
    const raw = await fs.readFile(getEvidencePath(rootDir), "utf-8");
    const parsed = JSON.parse(raw) as EvidenceManifest;
    if (parsed && typeof parsed === "object" && parsed.records && typeof parsed.records === "object") {
      return { version: 1, records: parsed.records };
    }
  } catch {
    // Missing/corrupt manifest simply means "no evidence yet".
  }
  return { version: 1, records: {} };
}

export async function saveEvidence(rootDir: string, manifest: EvidenceManifest): Promise<void> {
  const evidencePath = getEvidencePath(rootDir);
  await fs.mkdir(path.dirname(evidencePath), { recursive: true });
  await fs.writeFile(evidencePath, JSON.stringify(manifest, null, 2) + "\n", "utf-8");
}

function answersEqual(a: string | boolean, b: string | boolean): boolean {
  if (typeof a === "boolean" && typeof b === "boolean") return a === b;
  return String(a).trim().toLowerCase() === String(b).trim().toLowerCase();
}

/** Is a record complete against the question set derived for its finding? */
export function isEvidenceComplete(
  record: EvidenceRecord,
  questions: GuidedQuestion[],
): boolean {
  if (questions.length === 0) return false;
  return questions
    .filter((q) => q.required)
    .every((q) => {
      const answer = record.answers.find((a) => a.questionId === q.id);
      if (!answer) return false;
      if (q.expected !== undefined) return answersEqual(answer.answer, q.expected);
      return String(answer.answer).trim().length > 0;
    });
}

/**
 * Record (or replace) one answer for a finding fingerprint.
 * Recomputes completeness against the finding's guided questions when known.
 */
export async function recordEvidenceAnswer(
  rootDir: string,
  input: {
    fingerprint: string;
    ruleId: string;
    questionId: string;
    answer: string | boolean;
    note?: string;
    answeredBy?: string;
    questions?: GuidedQuestion[];
  },
): Promise<EvidenceRecord> {
  const manifest = await loadEvidence(rootDir);
  const now = new Date().toISOString();
  const existing = manifest.records[input.fingerprint];

  const record: EvidenceRecord = existing ?? {
    fingerprint: input.fingerprint,
    ruleId: input.ruleId,
    answers: [],
    complete: false,
    firstAnsweredAt: now,
    lastAnsweredAt: now,
  };
  record.ruleId = input.ruleId;
  record.lastAnsweredAt = now;

  const answer: EvidenceAnswer = {
    questionId: input.questionId,
    answer: input.answer,
    ...(input.note ? { note: input.note } : {}),
    answeredBy: input.answeredBy || process.env.BILT_AGENT_NAME || "agent",
    timestamp: now,
  };
  const idx = record.answers.findIndex((a) => a.questionId === input.questionId);
  if (idx >= 0) record.answers[idx] = answer;
  else record.answers.push(answer);

  record.complete = isEvidenceComplete(record, input.questions ?? []);
  manifest.records[input.fingerprint] = record;
  await saveEvidence(rootDir, manifest);
  return record;
}

export interface FindingEvidenceStatus {
  status: "satisfied" | "partial" | "none";
  record?: EvidenceRecord;
  answeredQuestionIds: string[];
  missingQuestionIds: string[];
}

/**
 * Evaluate stored evidence for one finding. `satisfied` requires every
 * required question answered with its expected value (or a non-empty
 * file-path/text answer where no expected value is defined).
 */
export function evaluateFindingEvidence(
  finding: Pick<BiltCheckFinding, "fingerprint" | "ruleId" | "category" | "mode">,
  manifest: EvidenceManifest,
): FindingEvidenceStatus {
  const record = manifest.records[finding.fingerprint];
  const questions = getGuidedQuestions(finding);
  if (!record || questions.length === 0) {
    return { status: "none", answeredQuestionIds: [], missingQuestionIds: questions.map((q) => q.id) };
  }
  const answered = record.answers.map((a) => a.questionId);
  const missing = questions.filter((q) => q.required && !answered.includes(q.id)).map((q) => q.id);
  const complete = isEvidenceComplete(record, questions);
  return {
    status: complete ? "satisfied" : "partial",
    record,
    answeredQuestionIds: answered,
    missingQuestionIds: missing,
  };
}

// ─── Agent Loop P0 Tests ──────────────────────────────────────────────────────
// Covers: compact/fields shaping, lifecycle annotation, guided questions,
// evidence store, unified-diff builder, repro templates, MCP v2 tools.
// ─────────────────────────────────────────────────────────────────────────────

import { describe, it, expect, beforeEach, afterEach } from "vitest";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  shapeAgentResponse,
  annotateLifecycle,
  COMPACT_FINDING_FIELDS,
} from "../../src/core/agent/output-options.js";
import { getGuidedQuestions } from "../../src/core/readiness/questions.js";
import {
  loadEvidence,
  recordEvidenceAnswer,
  evaluateFindingEvidence,
} from "../../src/core/readiness/evidence-store.js";
import { createUnifiedDiff } from "../../src/core/fix/patch.js";
import { getRuleReproTemplate } from "../../src/core/finding/repro-templates.js";
import { buildAgentResponse } from "../../src/core/agent/protocol.js";
import { MCP_TOOLS, handleMcpToolCall } from "../../src/mcp/server.js";
import type { CheckResult } from "../../src/core/readiness/check-runner.js";
import type { BiltCheckFinding } from "../../src/core/readiness/finding.js";
import { generateCheckFingerprint } from "../../src/core/readiness/finding.js";

function makeFinding(overrides: Partial<BiltCheckFinding> = {}): BiltCheckFinding {
  return {
    id: "abc123",
    ruleId: "AUTHZ-GUIDED-002",
    category: "authorization" as never,
    mode: "guided",
    severity: "medium",
    precision: "low",
    maturity: "stable",
    status: "needs-review",
    lifecycleStatus: "open",
    title: "Verify authorization guards",
    whyItMatters: "Private routes must be protected.",
    technicalDetail: "Discovered endpoints without visible guards.",
    agentAction: "Confirm authorization middleware exists.",
    evidenceRequired: true,
    fixable: false,
    fingerprint: generateCheckFingerprint("AUTHZ-GUIDED-002", "routes"),
    ...overrides,
  };
}

function makeResult(findings: BiltCheckFinding[]): CheckResult {
  return {
    findings,
    duration: 12,
    gate: {
      status: "not-ready-needs-review",
      summary: {
        totalFindings: findings.length,
        critical: 0,
        high: 0,
        medium: findings.length,
        low: 0,
        info: 0,
        needsReview: findings.length,
        acceptedRisk: 0,
      },
      categorySummary: {} as never,
      blockingFindings: [],
      reviewFindings: findings,
      passedCategories: [],
      mandatoryCategoriesMet: true,
    },
  } as unknown as CheckResult;
}

describe("agent output shaping", () => {
  it("compact projection keeps only essential fields", () => {
    const finding = makeFinding();
    const response = buildAgentResponse({
      result: makeResult([finding]),
      toolVersion: "1.1.9",
      command: "bilt check --format agent",
      projectRoot: process.cwd(),
      previousFingerprints: [],
    });
    const shaped = shapeAgentResponse(response, { compact: true });
    const keys = Object.keys(shaped.findings[0] as object);
    for (const k of keys) expect(COMPACT_FINDING_FIELDS).toContain(k as never);
    expect(shaped.view?.compact).toBe(true);
  });

  it("fields projection + limit + view block", () => {
    const a = makeFinding({ fingerprint: "aaaaaaaaaaaaaaaa", id: "a" });
    const b = makeFinding({ fingerprint: "bbbbbbbbbbbbbbbb", id: "b" });
    const response = buildAgentResponse({
      result: makeResult([a, b]),
      toolVersion: "1.1.9",
      command: "bilt check --format agent",
      projectRoot: process.cwd(),
      previousFingerprints: [],
    });
    const shaped = shapeAgentResponse(response, {
      fields: "ruleId,severity",
      limit: 1,
    });
    expect(shaped.findings).toHaveLength(1);
    expect(Object.keys(shaped.findings[0] as object).sort()).toEqual(["ruleId", "severity"]);
    expect((shaped.view as { totalFindings: number }).totalFindings).toBe(2);
  });

  it("lifecycle: new vs persisted vs regressed", () => {
    const f1 = { fingerprint: "1111111111111111" } as never;
    const f2 = { fingerprint: "2222222222222222" } as never;
    const f3 = { fingerprint: "3333333333333333" } as never;
    const out = annotateLifecycle([f1, f2, f3] as never, ["2222222222222222"], ["3333333333333333"]) as Array<{ lifecycle: string }>;
    expect(out[0]!.lifecycle).toBe("new");
    expect(out[1]!.lifecycle).toBe("persisted");
    expect(out[2]!.lifecycle).toBe("regressed");
  });

  it("minPrecision filter drops low-precision findings", () => {
    const low = makeFinding({ precision: "low", fingerprint: "aaaaaaaaaaaaaaaa" });
    const high = makeFinding({ precision: "high", fingerprint: "bbbbbbbbbbbbbbbb" });
    const response = buildAgentResponse({
      result: makeResult([low, high]),
      toolVersion: "1.1.9",
      command: "bilt check --format agent",
      projectRoot: process.cwd(),
      previousFingerprints: [],
    });
    const shaped = shapeAgentResponse(response, { minPrecision: "high" });
    expect(shaped.findings).toHaveLength(1);
    expect((shaped.findings[0] as { fingerprint: string }).fingerprint).toBe("bbbbbbbbbbbbbbbb");
  });
});

describe("guided questions", () => {
  it("AUTHZ-GUIDED-002 yields answerable questions", () => {
    const qs = getGuidedQuestions({ ruleId: "AUTHZ-GUIDED-002", category: "authorization" as never, mode: "guided" });
    const ids = qs.map((q) => q.id);
    expect(ids).toContain("authorization-required");
    expect(ids).toContain("owner-check-present");
    expect(ids).toContain("evidence-location");
    expect(ids).toContain("tenant-isolation");
  });

  it("automated findings get no questions", () => {
    const qs = getGuidedQuestions({ ruleId: "RULE-SEC-001", category: "secrets-and-env" as never, mode: "automated" });
    expect(qs).toHaveLength(0);
  });

  it("protocol builder attaches questions + evidenceStatus to guided findings", () => {
    const response = buildAgentResponse({
      result: makeResult([makeFinding()]),
      toolVersion: "1.1.9",
      command: "bilt check --format agent",
      projectRoot: process.cwd(),
      previousFingerprints: [],
    });
    const f = response.findings[0]!;
    expect(f.questions?.length).toBeGreaterThan(0);
    expect(f.evidenceStatus).toBe("none");
    expect(f.evidenceCommand).toContain("bilt evidence");
    expect(f.lifecycle).toBe("new");
  });
});

describe("evidence store", () => {
  let tmp: string;
  beforeEach(async () => {
    tmp = await fs.mkdtemp(path.join(os.tmpdir(), "bilt-evidence-"));
  });
  afterEach(async () => {
    await fs.rm(tmp, { recursive: true, force: true });
  });

  it("records answers and evaluates satisfied only when complete", async () => {
    const finding = makeFinding();
    const questions = getGuidedQuestions(finding);
    await recordEvidenceAnswer(tmp, {
      fingerprint: finding.fingerprint,
      ruleId: finding.ruleId,
      questionId: "authorization-required",
      answer: true,
      questions,
    });
    let manifest = await loadEvidence(tmp);
    let eval1 = evaluateFindingEvidence(finding, manifest);
    expect(eval1.status).toBe("partial");

    await recordEvidenceAnswer(tmp, {
      fingerprint: finding.fingerprint,
      ruleId: finding.ruleId,
      questionId: "owner-check-present",
      answer: true,
      questions,
    });
    await recordEvidenceAnswer(tmp, {
      fingerprint: finding.fingerprint,
      ruleId: finding.ruleId,
      questionId: "evidence-location",
      answer: "src/docs.ts:42",
      questions,
    });
    await recordEvidenceAnswer(tmp, {
      fingerprint: finding.fingerprint,
      ruleId: finding.ruleId,
      questionId: "tenant-isolation",
      answer: true,
      questions,
    });
    manifest = await loadEvidence(tmp);
    const eval2 = evaluateFindingEvidence(finding, manifest);
    expect(eval2.status).toBe("satisfied");
    expect(manifest.records[finding.fingerprint]?.complete).toBe(true);
  });

  it("wrong expected answer stays partial", async () => {
    const finding = makeFinding();
    const questions = getGuidedQuestions(finding);
    for (const q of questions) {
      await recordEvidenceAnswer(tmp, {
        fingerprint: finding.fingerprint,
        ruleId: finding.ruleId,
        questionId: q.id,
        answer: q.id === "evidence-location" ? "src/x.ts:1" : false,
        questions,
      });
    }
    const manifest = await loadEvidence(tmp);
    expect(evaluateFindingEvidence(finding, manifest).status).toBe("partial");
  });
});

describe("unified diff builder", () => {
  it("produces a valid hunk with correct counts", () => {
    const before = "line1\nline2\nline3\nline4\nline5\n";
    const after = "line1\nline2 changed\nline3\nline4\nline5\nline6\n";
    const diff = createUnifiedDiff("app.js", before, after);
    expect(diff).toContain("--- a/app.js");
    expect(diff).toContain("+++ b/app.js");
    expect(diff).toContain("-line2");
    expect(diff).toContain("+line2 changed");
    expect(diff).toContain("+line6");
    const header = diff.match(/@@ -(\d+),(\d+) \+(\d+),(\d+) @@/);
    expect(header).not.toBeNull();
    const [, , oldCount, , newCount] = header!;
    const minus = diff.split("\n").filter((l) => l.startsWith("-") && !l.startsWith("---")).length;
    const plus = diff.split("\n").filter((l) => l.startsWith("+") && !l.startsWith("+++")).length;
    const ctx = diff.split("\n").filter((l) => l.startsWith(" ") && !l.startsWith("@@")).length;
    expect(Number(oldCount)).toBe(minus + ctx);
    expect(Number(newCount)).toBe(plus + ctx);
  });

  it("returns empty string for identical content", () => {
    expect(createUnifiedDiff("a.js", "x\n", "x\n")).toBe("");
  });
});

describe("repro templates", () => {
  it("returns repro + verification for known rules", () => {
    const t = getRuleReproTemplate("RULE-SEC-001");
    expect(t?.repro).toContain("sk_live_"); // prefix only — no real-shaped secret in fixtures
    expect(t?.verificationTest).toContain("process.env");
  });
  it("prefix-matches guided authz rules", () => {
    expect(getRuleReproTemplate("AUTHZ-GUIDED-001")?.ruleId).toBe("AUTHZ-GUIDED-001");
  });
  it("returns undefined for unknown rules", () => {
    expect(getRuleReproTemplate("NOPE-999")).toBeUndefined();
  });
});

describe("MCP server v2", () => {
  it("exposes the expanded tool surface with annotations", () => {
    const names = MCP_TOOLS.map((t) => t.name);
    expect(names).toContain("bilt_patch");
    expect(names).toContain("bilt_evidence");
    expect(names).toContain("bilt_verify");
    expect(MCP_TOOLS.length).toBe(8);
    const check = MCP_TOOLS.find((t) => t.name === "bilt_check")!;
    expect(check.annotations?.readOnlyHint).toBe(true);
  });

  it("bilt_explain includes reproTest when available", async () => {
    const res = await handleMcpToolCall("bilt_explain", { rule_id: "RULE-SEC-001" });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent).toBeDefined();
    expect((res.structuredContent as { reproTest?: unknown }).reproTest).toBeDefined();
    const parsed = JSON.parse(res.content[0]!.text);
    expect(parsed.reproTest).toBeDefined();
  });

  it("bilt_evidence lists recorded evidence", async () => {
    const res = await handleMcpToolCall("bilt_evidence", { list: true, dir: os.tmpdir() });
    expect(res.isError).toBeFalsy();
    expect(res.structuredContent?.count).toBeGreaterThanOrEqual(0);
  });
});

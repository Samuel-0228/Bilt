// ─── Agent Output Shaping ─────────────────────────────────────────────────────
// Pure transformations over AgentResponse: compact mode, field projection,
// precision/severity filtering, pagination, and per-finding lifecycle
// annotation. Keeps token cost per agent turn low without changing the
// underlying gate semantics (status/summary always reflect the full run).
// ─────────────────────────────────────────────────────────────────────────────

import type { AgentFinding, AgentResponse } from "./protocol.js";

export type FindingLifecycle = "new" | "persisted" | "regressed";

export interface AgentOutputOptions {
  compact?: boolean;
  /** Comma-separated finding field names to keep (projection). */
  fields?: string;
  minPrecision?: "high" | "medium" | "low";
  /** Comma-separated severities to keep, e.g. "critical,high". */
  severities?: string;
  limit?: number;
  offset?: number;
  /** Return only findings new since the previous session run. */
  onlyNew?: boolean;
}

const PRECISION_RANK: Record<string, number> = { high: 3, medium: 2, low: 1 };
const SEVERITY_RANK: Record<string, number> = {
  critical: 5,
  high: 4,
  medium: 3,
  warning: 3,
  low: 2,
  info: 1,
};

/** Canonical compact projection: identity + location + action pointers only. */
export const COMPACT_FINDING_FIELDS = [
  "id",
  "fingerprint",
  "ruleId",
  "category",
  "mode",
  "severity",
  "precision",
  "maturity",
  "status",
  "lifecycle",
  "title",
  "fixable",
  "locations",
  "objective",
  "verification",
] as const;

export function annotateLifecycle(
  findings: AgentFinding[],
  previousFingerprints: string[] | undefined,
  regressedFingerprints: string[],
): AgentFinding[] {
  const previous = new Set(previousFingerprints ?? []);
  const regressed = new Set(regressedFingerprints);
  const hasPrevious = previousFingerprints !== undefined;
  return findings.map((f) => {
    const lifecycle: FindingLifecycle = regressed.has(f.fingerprint)
      ? "regressed"
      : hasPrevious && previous.has(f.fingerprint)
        ? "persisted"
        : "new";
    return { ...f, lifecycle } as AgentFinding & { lifecycle: FindingLifecycle };
  });
}

function projectFinding(finding: AgentFinding, fields: string[]): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const field of fields) {
    if (field in finding) out[field] = (finding as unknown as Record<string, unknown>)[field];
  }
  return out;
}

/**
 * Apply shaping options to an agent response. Summary/status/nextAction are
 * preserved from the full run; only `findings` is filtered/projected, and a
 * `view` block describes exactly what was returned.
 */
export function shapeAgentResponse(
  response: AgentResponse,
  options: AgentOutputOptions = {},
): AgentResponse {
  let findings = [...response.findings];

  if (options.onlyNew) {
    findings = findings.filter((f) => (f as AgentFinding & { lifecycle?: string }).lifecycle === "new");
  }
  if (options.minPrecision) {
    const min = PRECISION_RANK[options.minPrecision] ?? 0;
    findings = findings.filter((f) => (PRECISION_RANK[f.precision] ?? 0) >= min);
  }
  if (options.severities) {
    const allowed = new Set(options.severities.split(",").map((s) => s.trim().toLowerCase()).filter(Boolean));
    findings = findings.filter((f) => allowed.has(f.severity.toLowerCase()));
  }

  const totalReturned = findings.length;
  const offset = Math.max(0, options.offset ?? 0);
  if (offset > 0 || options.limit !== undefined) {
    findings = findings.slice(offset, options.limit !== undefined ? offset + options.limit : undefined);
  }

  let projected: AgentFinding[] = findings;
  if (options.fields) {
    const fields = options.fields.split(",").map((f) => f.trim()).filter(Boolean);
    projected = findings.map((f) => projectFinding(f, fields)) as unknown as AgentFinding[];
  } else if (options.compact) {
    projected = findings.map(
      (f) => projectFinding(f, [...COMPACT_FINDING_FIELDS]) as unknown as AgentFinding,
    );
  }

  const view: Record<string, unknown> = {
    totalFindings: response.findings.length,
    returned: totalReturned,
    offset,
    ...(options.limit !== undefined ? { limit: options.limit } : {}),
    ...(options.compact ? { compact: true } : {}),
    ...(options.fields ? { fields: options.fields.split(",").map((f) => f.trim()).filter(Boolean) } : {}),
    ...(options.minPrecision ? { minPrecision: options.minPrecision } : {}),
    ...(options.severities ? { severities: options.severities } : {}),
    ...(options.onlyNew ? { onlyNew: true } : {}),
  };

  return { ...response, findings: projected, view } as AgentResponse;
}

export { SEVERITY_RANK };

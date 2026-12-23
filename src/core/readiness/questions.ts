// ─── Guided Questions ─────────────────────────────────────────────────────────
// Structured, answerable questions attached to `needs-review` findings so an
// AI agent (or human) can record evidence through a deterministic channel
// instead of free-text chat. Answers are persisted by the evidence store
// (src/core/readiness/evidence-store.ts) and consumed on the next `check` run.
// ─────────────────────────────────────────────────────────────────────────────

import type { BiltCheckFinding } from "./finding.js";

export type GuidedQuestionType = "confirm" | "select" | "file-path" | "text";

export interface GuidedQuestion {
  /** Stable question ID within the finding, e.g. "authz-required". */
  id: string;
  type: GuidedQuestionType;
  prompt: string;
  /** Allowed answers for `select` questions. */
  options?: string[];
  /** Answer this question should be recorded with to satisfy the finding. */
  expected?: string | boolean;
  required: boolean;
}

const CONFIRM: GuidedQuestionType = "confirm";

/**
 * Derive structured questions for a guided finding from its rule/category.
 * Deterministic and repo-content free: prompts never embed untrusted snippets.
 */
export function getGuidedQuestions(finding: Pick<BiltCheckFinding, "ruleId" | "category" | "mode">): GuidedQuestion[] {
  if (finding.mode !== "guided") return [];

  const rule = finding.ruleId.toUpperCase();
  const category = finding.category;

  const authzQuestions: GuidedQuestion[] = [
    {
      id: "authorization-required",
      type: CONFIRM,
      prompt: "Does this endpoint require an authenticated session (server-side) before it can be accessed?",
      expected: true,
      required: true,
    },
    {
      id: "owner-check-present",
      type: CONFIRM,
      prompt: "Does the handler verify the authenticated user owns (or is permitted to access) the requested resource?",
      expected: true,
      required: true,
    },
    {
      id: "evidence-location",
      type: "file-path",
      prompt: "Where is the authorization/ownership check implemented? Answer as file:line.",
      required: true,
    },
  ];

  if (rule.startsWith("AUTHZ-GUIDED-001")) return authzQuestions;

  if (rule.startsWith("AUTHZ-GUIDED-002")) {
    return [
      ...authzQuestions,
      {
        id: "tenant-isolation",
        type: CONFIRM,
        prompt: "Are tenant/user scopes enforced on every query (e.g. WHERE userId/tenantId from the session, never from client input)?",
        expected: true,
        required: true,
      },
    ];
  }

  if (category === "api-abuse-and-cost" || rule.includes("API-ABUSE") || rule.includes("COST")) {
    return [
      {
        id: "authentication-required",
        type: CONFIRM,
        prompt: "Does this endpoint require authentication before processing the request?",
        expected: true,
        required: true,
      },
      {
        id: "rate-limited",
        type: CONFIRM,
        prompt: "Is a rate limit (per user/IP) applied to this endpoint?",
        expected: true,
        required: true,
      },
      {
        id: "size-limited",
        type: CONFIRM,
        prompt: "Are request/payload sizes bounded (body limit, upload limit, pagination caps)?",
        expected: true,
        required: true,
      },
      {
        id: "cost-controlled",
        type: CONFIRM,
        prompt: "Are expensive operations (LLM calls, emails, exports) capped or metered per user?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where are the rate/size/cost controls implemented? Answer as file:line.",
        required: true,
      },
    ];
  }

  if (category === "payments" || rule.includes("PAY")) {
    return [
      {
        id: "webhook-verified",
        type: CONFIRM,
        prompt: "Are payment webhooks verified with the provider signature (and timestamp tolerance) before processing?",
        expected: true,
        required: true,
      },
      {
        id: "server-side-verification",
        type: CONFIRM,
        prompt: "Is the payment amount/status re-verified server-side with the provider API instead of trusting the client?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where is webhook/payment verification implemented? Answer as file:line.",
        required: true,
      },
    ];
  }

  if (category === "file-uploads" || rule.includes("UPLOAD")) {
    return [
      {
        id: "type-validation",
        type: CONFIRM,
        prompt: "Are uploaded file types validated server-side (allowlist + content sniffing, not just extension)?",
        expected: true,
        required: true,
      },
      {
        id: "size-limit",
        type: CONFIRM,
        prompt: "Is a maximum upload size enforced server-side?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where is upload validation implemented? Answer as file:line.",
        required: true,
      },
    ];
  }

  if (category === "database" || rule.includes("DB")) {
    return [
      {
        id: "backup-strategy",
        type: "select",
        prompt: "What is the database backup / point-in-time recovery strategy?",
        options: ["managed-pitr", "scheduled-backup", "manual", "none"],
        expected: "managed-pitr",
        required: true,
      },
      {
        id: "migration-rollback",
        type: CONFIRM,
        prompt: "Do migrations have a tested rollback path?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where is the backup/migration configuration? Answer as file:line or a provider settings reference.",
        required: true,
      },
    ];
  }

  if (category === "privacy-and-pii" || rule.includes("PRIVACY") || rule.includes("PII")) {
    return [
      {
        id: "data-necessary",
        type: CONFIRM,
        prompt: "Is every collected personal-data field necessary for the stated purpose?",
        expected: true,
        required: true,
      },
      {
        id: "retention-policy",
        type: CONFIRM,
        prompt: "Is a retention/deletion policy implemented for stored personal data?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where is the data handling/retention logic? Answer as file:line.",
        required: true,
      },
    ];
  }

  if (category === "monitoring-rollback" || rule.includes("LOG") || rule.includes("MONITOR")) {
    return [
      {
        id: "error-monitoring",
        type: CONFIRM,
        prompt: "Is error monitoring/ alerting configured for production?",
        expected: true,
        required: true,
      },
      {
        id: "rollback-capability",
        type: CONFIRM,
        prompt: "Can a bad deploy be rolled back quickly (previous release retained, migrations reversible)?",
        expected: true,
        required: true,
      },
      {
        id: "evidence-location",
        type: "file-path",
        prompt: "Where is monitoring/rollback configured? Answer as file:line.",
        required: true,
      },
    ];
  }

  // Generic guided fallback — still answerable, still evidence-backed.
  return [
    {
      id: "verified",
      type: CONFIRM,
      prompt: "Have you inspected the flagged code and confirmed the concern is addressed?",
      expected: true,
      required: true,
    },
    {
      id: "evidence-location",
      type: "file-path",
      prompt: "Where is the safeguard implemented? Answer as file:line.",
      required: true,
    },
    {
      id: "notes",
      type: "text",
      prompt: "Optional: describe what you verified.",
      required: false,
    },
  ];
}

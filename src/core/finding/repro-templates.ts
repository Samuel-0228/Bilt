// ─── Rule Reproduction Templates ──────────────────────────────────────────────
// Minimal failing/verifying snippets keyed by rule ID (prefix match), so
// `bilt explain --format agent` can hand an agent a concrete repro test and a
// verification assertion instead of prose alone. Static strings only — never
// derived from scanned repo content (prompt-injection safe).
// ─────────────────────────────────────────────────────────────────────────────

export interface RuleReproTemplate {
  ruleId: string;
  /** Minimal code pattern that triggers the rule. */
  repro: string;
  /** Assertion / behavior that proves the fix (run after remediation). */
  verificationTest: string;
}

const TEMPLATES: Array<{ prefix: string; template: RuleReproTemplate }> = [
  {
    prefix: "RULE-SEC-001",
    template: {
      ruleId: "RULE-SEC-001",
      repro: `// FAILING: hardcoded secret committed to source
const apiKey = "sk_live_" + "EXAMPLE_FAKE_KEY_DO_NOT_USE"; // fake placeholder`,
      verificationTest: `// PASSING: secret read from environment, never committed
const apiKey = process.env.PAYMENT_API_KEY;
if (!apiKey) throw new Error("PAYMENT_API_KEY is required");`,
    },
  },
  {
    prefix: "RULE-ENV-001",
    template: {
      ruleId: "RULE-ENV-001",
      // NOTE: no credential-shaped URI here — even a fake one trips secret
      // scanners (including Bilt's own self-check). Describe it in prose.
      repro: `# FAILING: .env committed / secret in client-prefixed var
NEXT_PUBLIC_DATABASE_URL=<your-database-url-with-embedded-credentials>`,
      verificationTest: `# PASSING: .env gitignored, only public-safe values prefixed
# .gitignore contains: .env
NEXT_PUBLIC_APP_NAME=MyApp`,
    },
  },
  {
    prefix: "RULE-AUTH-001",
    template: {
      ruleId: "RULE-AUTH-001",
      repro: `// FAILING: sensitive handler without auth middleware
app.get("/api/admin/users", async (req, res) => { /* returns all users */ });`,
      verificationTest: `// PASSING: authentication + authorization enforced server-side
app.get("/api/admin/users", requireAuth, requireRole("admin"), async (req, res) => { /* ... */ });`,
    },
  },
  {
    prefix: "RULE-INPUT-001",
    template: {
      ruleId: "RULE-INPUT-001",
      repro: `// FAILING: raw body used directly
const user = await db.users.create(req.body);`,
      verificationTest: `// PASSING: schema-validated, unknown keys stripped
const input = CreateUserSchema.parse(req.body);
const user = await db.users.create(input);`,
    },
  },
  {
    prefix: "RULE-HTTP-001",
    template: {
      ruleId: "RULE-HTTP-001",
      repro: `// FAILING: wildcard handler accepts every method
app.all("/api/items", handler);`,
      verificationTest: `// PASSING: explicit method bindings only
app.get("/api/items", listItems);
app.post("/api/items", requireAuth, createItem);`,
    },
  },
  {
    prefix: "RULE-IDOR-001",
    template: {
      ruleId: "RULE-IDOR-001",
      repro: `// FAILING: client-supplied id used without ownership check
const doc = await db.documents.findById(req.params.id);`,
      verificationTest: `// PASSING: ownership scoped to authenticated session
const doc = await db.documents.findFirst({ where: { id: req.params.id, ownerId: req.session.userId } });
if (!doc) return res.status(404).json({ error: "Not found" });`,
    },
  },
  {
    prefix: "AUTHZ-GUIDED-001",
    template: {
      ruleId: "AUTHZ-GUIDED-001",
      repro: `// FAILING: parameterized route, no ownership check in handler
GET /api/documents/:id -> db.documents.findById(id)`,
      verificationTest: `// PASSING: handler scopes query by session user + evidence recorded
bilt evidence <fingerprint> --answer authorization-required=true --answer owner-check-present=true --answer evidence-location=src/docs.ts:42`,
    },
  },
  {
    prefix: "AUTHZ-AUTO-002",
    template: {
      ruleId: "AUTHZ-AUTO-002",
      repro: `// FAILING: privilege taken from client body
const { isAdmin } = req.body;`,
      verificationTest: `// PASSING: role derived only from server-side session/record
const isAdmin = req.session.user.role === "admin";`,
    },
  },
];

/** Look up a repro template by exact rule ID, then by longest prefix match. */
export function getRuleReproTemplate(ruleId: string): RuleReproTemplate | undefined {
  const upper = ruleId.trim().toUpperCase();
  const exact = TEMPLATES.find((t) => t.template.ruleId === upper);
  if (exact) return exact.template;
  const prefixed = TEMPLATES.filter((t) => upper.startsWith(t.prefix)).sort(
    (a, b) => b.prefix.length - a.prefix.length,
  )[0];
  return prefixed?.template;
}

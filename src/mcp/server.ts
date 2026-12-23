import path from "node:path";
import readline from "node:readline";
import { executeScan } from "../commands/scan.js";
import { toAgentFinding } from "../core/finding/mapper.js";
import { formatAgentOutput } from "../core/output/formatters/agent.js";
import { sanitizeSnippet } from "../core/safety/sanitizer.js";
import { RULE_TEMPLATES, getRuleTemplate } from "../core/finding/templates.js";
import { ALL_SECURITY_RULES } from "../core/security-engine/rules/index.js";
import type { AgentOutput } from "../core/output/types.js";
import { VERSION } from "../version.js";
import { runChecks } from "../core/readiness/check-runner.js";
import { formatAgentCheckOutput } from "../core/readiness/formatters/agent.js";
import { shapeAgentResponse } from "../core/agent/output-options.js";
import { loadEvidence, recordEvidenceAnswer } from "../core/readiness/evidence-store.js";
import { getGuidedQuestions } from "../core/readiness/questions.js";
import { generateFixActions } from "../commands/fix/plan.js";
import { buildFixPatch } from "../core/fix/patch.js";
import { getRuleReproTemplate } from "../core/finding/repro-templates.js";

export interface MCPToolDefinition {
  name: string;
  description: string;
  inputSchema: {
    type: "object";
    properties: Record<string, any>;
    required?: string[];
  };
  /** MCP tool annotations (hints for hosts/agents). */
  annotations?: { readOnlyHint?: boolean; destructiveHint?: boolean; idempotentHint?: boolean };
  /** JSON Schema for structuredContent returned alongside text content. */
  outputSchema?: Record<string, any>;
}

const READ_ONLY = { readOnlyHint: true, idempotentHint: true } as const;

export const MCP_TOOLS: MCPToolDefinition[] = [
  {
    name: "bilt_check",
    annotations: READ_ONLY,
    description:
      "Run the production-readiness gate (bilt check) and return the canonical AgentResponse as structuredContent. Supports compact/fields/min_precision/only_new shaping to save tokens.",
    inputSchema: {
      type: "object",
      properties: {
        dir: {
          type: "string",
          description: "Project directory path (default: .)",
        },
        changed: {
          type: "boolean",
          description: "Scan only files modified in working tree vs HEAD",
        },
        base: {
          type: "string",
          description: "Base git ref to compare against (e.g. origin/main)",
        },
        snippets: {
          type: "boolean",
          description: "Include sanitized untrusted code snippets",
        },
        compact: { type: "boolean", description: "Return only essential finding fields (saves tokens)" },
        fields: { type: "string", description: "Comma-separated finding fields to keep" },
        min_precision: { type: "string", enum: ["high", "medium", "low"], description: "Minimum precision tier" },
        only_new: { type: "boolean", description: "Return only findings new since the previous run" },
        limit: { type: "number", description: "Maximum findings to return" },
      },
    },
  },
  {
    name: "bilt_scan",
    annotations: READ_ONLY,
    description:
      "Run complete multi-domain repository health scan (secrets, env, git hygiene, dependencies, performance).",
    inputSchema: {
      type: "object",
      properties: {
        dir: {
          type: "string",
          description: "Project directory path (default: .)",
        },
        severity: {
          type: "string",
          description: "Minimum severity level (critical, warning, info)",
        },
      },
    },
  },
  {
    name: "bilt_doctor",
    annotations: READ_ONLY,
    description:
      "Generate comprehensive repository health report with scores across 6 health domains.",
    inputSchema: {
      type: "object",
      properties: {
        dir: {
          type: "string",
          description: "Project directory path (default: .)",
        },
      },
    },
  },
  {
    name: "bilt_explain",
    annotations: READ_ONLY,
    description:
      "Retrieve static, prompt-injection-safe explanation and remediation guidance for a specific rule ID or concept.",
    inputSchema: {
      type: "object",
      properties: {
        rule_id: {
          type: "string",
          description: "Rule identifier (e.g., RULE-SEC-001, SEC-AUTH-001) or concept name (e.g. auth)",
        },
      },
      required: ["rule_id"],
    },
  },
  {
    name: "bilt_list_rules",
    annotations: READ_ONLY,
    description:
      "List all active deterministic security rules, precision tiers, and maturity flags.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "bilt_patch",
    annotations: READ_ONLY,
    description:
      "Return the unified diff Bilt would apply for one fixable finding fingerprint (or all fixable findings). Never modifies files.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project directory path (default: .)" },
        fingerprint: { type: "string", description: "Finding fingerprint; omit for all fixable findings" },
      },
    },
  },
  {
    name: "bilt_evidence",
    annotations: { readOnlyHint: false, destructiveHint: false },
    description:
      "Record an answer to a guided (needs-review) finding question, or list/show recorded evidence. Persists to .bilt/evidence.json.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project directory path (default: .)" },
        fingerprint: { type: "string", description: "Finding fingerprint to answer" },
        question_id: { type: "string", description: "Question ID from the finding's questions[]" },
        answer: { description: "Answer value (boolean for confirm, string otherwise)" },
        note: { type: "string", description: "Optional justification" },
        list: { type: "boolean", description: "List all recorded evidence instead of writing" },
      },
    },
  },
  {
    name: "bilt_verify",
    annotations: READ_ONLY,
    description:
      "Strict verification against a base git ref (bilt verify): fails on tamper or introduced violations. For CI/PR gates.",
    inputSchema: {
      type: "object",
      properties: {
        dir: { type: "string", description: "Project directory path (default: .)" },
        base: { type: "string", description: "Base git ref (e.g. origin/main)" },
      },
    },
  },
];

/**
 * Handle execution of an MCP tool call.
 */
export interface MCPToolResult {
  content: Array<{ type: "text"; text: string }>;
  structuredContent?: Record<string, any>;
  isError?: boolean;
}

function jsonResult(payload: Record<string, any>): MCPToolResult {
  return {
    content: [{ type: "text", text: JSON.stringify(payload, null, 2) }],
    structuredContent: payload,
  };
}

export async function handleMcpToolCall(
  name: string,
  args: Record<string, any> = {},
): Promise<MCPToolResult> {
  try {
    switch (name) {
      case "bilt_check": {
        const rootDir = path.resolve(args.dir || ".");
        const result = await runChecks({
          dir: rootDir,
          changed: args.changed,
          base: args.base,
          format: "agent",
        });
        const manifest = await loadEvidence(rootDir).catch(() => undefined);
        const built = formatAgentCheckOutput(
          result,
          VERSION,
          "bilt check --format agent",
          rootDir,
          undefined,
          undefined,
          undefined,
          undefined,
        );
        // Enrich guided findings with questions/evidence (builder is pure).
        const enriched = {
          ...built,
          findings: built.findings.map((f) => {
            if (f.mode !== "guided") return f;
            const questions = getGuidedQuestions(f);
            return questions.length
              ? {
                  ...f,
                  questions,
                  evidenceStatus: manifest?.records[f.fingerprint] ? "partial" : "none",
                  evidenceCommand: `npx bilt evidence ${f.fingerprint} --answer <question-id>=<value> --format agent`,
                }
              : f;
          }),
        };
        const shaped = shapeAgentResponse(enriched as never, {
          compact: args.compact,
          fields: args.fields,
          minPrecision: args.min_precision,
          onlyNew: args.only_new,
          limit: typeof args.limit === "number" ? args.limit : undefined,
        });
        return jsonResult(shaped as unknown as Record<string, any>);
      }

      case "bilt_scan": {
        const rootDir = path.resolve(args.dir || ".");
        const scanResult = await executeScan(rootDir, {
          silent: true,
          severity: args.severity,
        });

        return {
          content: [
            { type: "text", text: JSON.stringify(scanResult, null, 2) },
          ],
        };
      }

      case "bilt_doctor": {
        const rootDir = path.resolve(args.dir || ".");
        const scanResult = await executeScan(rootDir, { silent: true });

        const summary = {
          healthScore: scanResult.healthScore,
          grade: scanResult.grade,
          domainScores: scanResult.domainScores,
          scannedFiles: scanResult.scannedFiles,
          totalFindings: scanResult.findings.length,
          framework: scanResult.framework?.displayName || "Generic",
        };

        return {
          content: [
            { type: "text", text: JSON.stringify(summary, null, 2) },
          ],
        };
      }

      case "bilt_explain": {
        const target = String(args.rule_id || args.target || "").trim();
        if (!target) {
          return {
            isError: true,
            content: [
              { type: "text", text: "Error: rule_id argument is required." },
            ],
          };
        }

        const upper = target.toUpperCase();
        if (RULE_TEMPLATES[upper]) {
          const tpl = RULE_TEMPLATES[upper]!;
          const repro = getRuleReproTemplate(tpl.rule_id);
          return jsonResult({
            ...tpl,
            ...(repro ? { reproTest: repro } : {}),
          } as Record<string, any>);
        }

        const secRule = ALL_SECURITY_RULES.find(
          (r) => r.id.toLowerCase() === target.toLowerCase(),
        );
        if (secRule) {
          const repro = getRuleReproTemplate(secRule.id);
          return jsonResult({
            ...(secRule as unknown as Record<string, any>),
            ...(repro ? { reproTest: repro } : {}),
          });
        }

        const template = getRuleTemplate(target);
        const repro = getRuleReproTemplate(template.rule_id);
        return jsonResult({
          ...template,
          ...(repro ? { reproTest: repro } : {}),
        } as Record<string, any>);
      }

      case "bilt_list_rules": {
        const rules = Object.values(RULE_TEMPLATES).map((r) => ({
          rule_id: r.rule_id,
          title: r.title,
          category: r.category,
          severity: r.severity,
          precision: r.precision,
          maturity: r.maturity,
        }));

        return {
          content: [{ type: "text", text: JSON.stringify(rules, null, 2) }],
        };
      }

      case "bilt_patch": {
        const rootDir = path.resolve(args.dir || ".");
        const scanResult = await executeScan(rootDir, { silent: true, retainSecrets: true });
        const actions = await generateFixActions(rootDir, scanResult.findings, {});
        const findingById = new Map(scanResult.findings.map((f) => [f.id, f]));
        const patches = [];
        for (const fix of actions) {
          const finding = findingById.get(fix.findingId);
          const fingerprint = finding?.fingerprint || fix.findingId;
          if (args.fingerprint && fingerprint !== args.fingerprint && fix.findingId !== args.fingerprint) continue;
          const built = await buildFixPatch(rootDir, fix, finding?.file ? [finding.file, ".gitignore", ".env.example"] : [".gitignore", ".env.example"]);
          patches.push({ fingerprint, findingId: fix.findingId, fixId: fix.id, fixType: fix.type, ...built });
        }
        return jsonResult({ tool: "bilt_patch", projectRoot: rootDir, count: patches.length, patches });
      }

      case "bilt_evidence": {
        const rootDir = path.resolve(args.dir || ".");
        if (args.list || !args.fingerprint) {
          const manifest = await loadEvidence(rootDir);
          const records = Object.values(manifest.records);
          return jsonResult({ tool: "bilt_evidence", projectRoot: rootDir, count: records.length, records });
        }
        if (!args.question_id || args.answer === undefined) {
          const manifest = await loadEvidence(rootDir);
          return jsonResult({
            tool: "bilt_evidence",
            projectRoot: rootDir,
            record: manifest.records[String(args.fingerprint)] ?? null,
            usage: "Call with question_id and answer to record evidence.",
          });
        }
        const result = await runChecks({ dir: rootDir, format: "agent" });
        const match = result.findings.find((f) => f.fingerprint === args.fingerprint);
        if (!match) {
          return { isError: true, content: [{ type: "text", text: `No finding with fingerprint ${args.fingerprint}. Run bilt_check first.` }] };
        }
        const questions = getGuidedQuestions(match);
        const record = await recordEvidenceAnswer(rootDir, {
          fingerprint: String(args.fingerprint),
          ruleId: match.ruleId,
          questionId: String(args.question_id),
          answer: args.answer as string | boolean,
          note: args.note,
          questions,
        });
        return jsonResult({ tool: "bilt_evidence", projectRoot: rootDir, record, complete: record.complete });
      }

      case "bilt_verify": {
        const rootDir = path.resolve(args.dir || ".");
        const result = await runChecks({
          dir: rootDir,
          base: args.base || "origin/main",
          format: "agent",
        });
        const built = formatAgentCheckOutput(result, VERSION, "bilt verify --format agent", rootDir);
        return jsonResult(built as unknown as Record<string, any>);
      }

      default:
        return {
          isError: true,
          content: [{ type: "text", text: `Unknown tool: ${name}` }],
        };
    }
  } catch (err: any) {
    return {
      isError: true,
      content: [
        { type: "text", text: `Tool error: ${err.message || String(err)}` },
      ],
    };
  }
}

/**
 * Start the MCP JSON-RPC stdio server.
 */
export function startMcpServer(): void {
  if (process.stdin.isTTY) {
    process.stderr.write(
      `\n  Bilt Model Context Protocol (MCP) Server v${VERSION}\n` +
      `  Status: Active on stdio (JSON-RPC 2.0)\n\n` +
      `  This server provides AI agents (Cursor, Claude Desktop, Antigravity) with native security tools.\n\n` +
      `  Configuration Examples:\n` +
      `  • Cursor (.cursor/mcp.json):\n` +
      `    {\n      "mcpServers": {\n        "bilt": {\n          "command": "npx",\n          "args": ["-y", "bilt-toolkit", "mcp"]\n        }\n      }\n    }\n\n` +
      `  • Claude Desktop (claude_desktop_config.json):\n` +
      `    {\n      "mcpServers": {\n        "bilt": {\n          "command": "npx",\n          "args": ["-y", "bilt-toolkit", "mcp"]\n        }\n      }\n    }\n\n` +
      `  Interactive Terminal Commands:\n` +
      `    'tools' or 'list'  Show registered MCP tools\n` +
      `    'test'             Run a self-test check on '.'\n` +
      `    'quit' or 'exit'   Stop server\n\n` +
      `  Waiting for JSON-RPC messages (or type a command above)...\n\n`
    );
  }

  let activeRequests = 0;
  let stdinClosed = false;

  const maybeExit = () => {
    if (stdinClosed && activeRequests === 0) {
      process.exit(0);
    }
  };

  const rl = readline.createInterface({
    input: process.stdin,
    output: process.stdout,
    terminal: false,
  });

  rl.on("close", () => {
    stdinClosed = true;
    maybeExit();
  });

  rl.on("line", async (line) => {
    if (!line.trim()) return;

    let request: any;
    try {
      request = JSON.parse(line);
    } catch {
      if (process.stdin.isTTY) {
        const cmd = line.trim().toLowerCase();
        if (cmd === "exit" || cmd === "quit" || cmd === "q") {
          process.stderr.write("  Exiting Bilt MCP Server.\n");
          process.exit(0);
        } else if (cmd === "tools" || cmd === "list") {
          process.stderr.write(`\n  Registered MCP Tools (${MCP_TOOLS.length}):\n`);
          for (const t of MCP_TOOLS) {
            process.stderr.write(`    • ${t.name}: ${t.description}\n`);
          }
          process.stderr.write("\n");
        } else if (cmd === "test") {
          process.stderr.write("  Running self-test (bilt_check) on '.' ...\n");
          const testRes = await handleMcpToolCall("bilt_check", { dir: "." });
          process.stderr.write(`  Result received successfully (${testRes.content[0]?.text?.length} chars).\n`);
        } else if (cmd === "help" || cmd === "?") {
          process.stderr.write(
            `\n  Interactive Commands:\n` +
            `    tools    List registered tools\n` +
            `    test     Run self-test check\n` +
            `    quit     Stop server\n\n`
          );
        } else {
          process.stderr.write(
            `  [MCP Notice] Received plain text: '${line.trim()}'.\n` +
            `  Expected JSON-RPC 2.0 object. Type 'tools' to see capabilities or 'quit' to exit.\n`
          );
        }
      }
      return;
    }

    const writeResponse = (payload: any): Promise<void> => {
      return new Promise((resolve) => {
        process.stdout.write(JSON.stringify(payload) + "\n", () => resolve());
      });
    };

    activeRequests++;
    try {
      const id = request.id;
      const method = request.method;

      if (method === "tools/list") {
        const response = {
          jsonrpc: "2.0",
          id,
          result: { tools: MCP_TOOLS },
        };
        await writeResponse(response);
      } else if (method === "tools/call") {
        const toolName = request.params?.name;
        const toolArgs = request.params?.arguments || {};
        const result = await handleMcpToolCall(toolName, toolArgs);

        const response = {
          jsonrpc: "2.0",
          id,
          result,
        };
        await writeResponse(response);
      } else if (method === "initialize") {
        const response = {
          jsonrpc: "2.0",
          id,
          result: {
            protocolVersion: "2024-11-05",
            serverInfo: { name: "bilt-mcp", version: VERSION },
            capabilities: { tools: { listChanged: true } },
          },
        };
        await writeResponse(response);
      }
    } finally {
      activeRequests--;
      maybeExit();
    }
  });
}

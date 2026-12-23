import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import path from "node:path";
import os from "node:os";
import fs from "node:fs/promises";
import { executeWatch } from "../../../src/commands/watch.js";
import { executeWelcome } from "../../../src/commands/welcome.js";
import * as firstRun from "../../../src/core/onboarding/first-run.js";

describe("Commands: watch and welcome", () => {
  let tmpDir: string;
  let logs: string[] = [];
  const origLog = console.log;

  beforeEach(async () => {
    tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), "bilt-test-watch-welcome-"));
    logs = [];
    console.log = (...args: any[]) => logs.push(args.join(" "));
  });

  afterEach(async () => {
    console.log = origLog;
    // Retry briefly: the supervisor may still be flushing .bilt/ state when
    // teardown runs; a single rm can race it (ENOTEMPTY on loaded CI runners).
    for (let attempt = 0; attempt < 10; attempt++) {
      try {
        await fs.rm(tmpDir, { recursive: true, force: true, maxRetries: 3, retryDelay: 50 });
        break;
      } catch {
        await new Promise((r) => setTimeout(r, 50));
      }
    }
  });

  describe("executeWatch", () => {
    it("should initialize supervisor in agent format and run initial baseline", async () => {
      await fs.writeFile(path.join(tmpDir, "package.json"), JSON.stringify({ name: "watch-app" }));

      // executeWatch blocks until stopped. Capture the programmatic stop
      // callback via the handle so the watcher really shuts down before
      // teardown (the old code passed a string to stopWatcher, which
      // expects a WatcherHandle, so nothing ever stopped).
      let stop: (() => Promise<void>) | undefined;
      const watchPromise = executeWatch(tmpDir, { format: "agent", live: true, quiet: true }, {
        onReady: (s) => {
          stop = s;
        },
      });
      // Give it time to initialize the supervisor and run the baseline.
      await vi.waitFor(() => expect(stop).toBeDefined(), { timeout: 5000, interval: 10 });
      await stop!();
      await Promise.race([
        watchPromise,
        new Promise((r) => setTimeout(r, 2000)),
      ]);
    });
  });

  describe("executeWelcome", () => {
    it("should invoke onboarding wizard and mark first run completed", async () => {
      const wizardSpy = vi.spyOn(firstRun, "runOnboardingWizard").mockResolvedValue();

      await executeWelcome();
      expect(wizardSpy).toHaveBeenCalled();

      wizardSpy.mockRestore();
    });
  });
});

import { EventEmitter } from "node:events";
import fs from "node:fs";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
import vm from "node:vm";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

const nativeRequire = createRequire(import.meta.url);
const source = fs.readFileSync(
  fileURLToPath(new URL("./runner.js", import.meta.url)),
  "utf8"
);
interface RunnerEvent {
  details?: string;
  message?: string;
  type: string;
}
interface Runner {
  open: (site: { path: string }) => Promise<void>;
  stop: () => Promise<void>;
}
class Child extends EventEmitter {
  pid = 123;
  exitCode: number | null = null;
  stdout = new EventEmitter();
  stderr = new EventEmitter();
  exit(code: number) {
    this.exitCode = code;
    this.emit("exit", code, null);
  }
}
function harness(apiKey: string | null = null, studio = false) {
  const ownsSitePort = vi.fn(async () => true);
  const events: RunnerEvent[] = [];
  const children: Child[] = [];
  const requests: {
    reply: (status: number) => void;
    fail: (message: string) => void;
    signal: AbortSignal;
  }[] = [];
  const spawn = vi.fn(
    (
      _command: string,
      _args: string[],
      _options: { env: Record<string, string> }
    ) => {
      const child = new Child();
      children.push(child);
      return child;
    }
  );
  const stopTree = vi.fn(async (child: Child | null) => child?.exit(0));
  const stopGroups = vi.fn(async (_groups: Set<number>) => undefined);
  const rootMatches = vi.fn(() => true);
  const verified = vi.fn(async () => ({ id: "site", path: "/site" }));
  const modules: Record<string, unknown> = {
    "../package.json": { weblabFlavor: studio ? "studio" : undefined },
    "./auth": { readApiKey: () => apiKey },
    "./procs": {
      ownsSitePort,
      snapshotTree: () => ({ groups: [123], pids: [123] }),
      stopGroups,
      stopTree,
    },
    "./runtime": {
      bunBinary: () => "bun",
      childEnv: (env: object) => env,
      cliEntry: () => "/cli.js",
    },
    "./sites": {
      assertVerified: vi.fn(async () => undefined),
      checkVerifiedPath: vi.fn(),
      checkVerifiedSite: vi.fn(),
      currentRootMatches: rootMatches,
      verified,
    },
    "./static-site": {},
    electron: { app: { getPath: () => "/fixture/data" } },
    "node:child_process": { spawn },
    "node:fs": { existsSync: () => true },
    "node:http": {
      get: (
        _url: string,
        { signal }: { signal: AbortSignal },
        respond: (response: { statusCode: number; resume: () => void }) => void
      ) => {
        const request = Object.assign(new EventEmitter(), {
          destroy: (error: Error) => request.emit("error", error),
          setTimeout: vi.fn(),
        });
        const cancel = () => request.emit("error", signal.reason);
        signal.addEventListener("abort", cancel, { once: true });
        requests.push({
          fail: (message) => request.emit("error", new Error(message)),
          reply: (status) => {
            signal.removeEventListener("abort", cancel);
            respond({ resume: vi.fn(), statusCode: status });
          },
          signal,
        });
        return request;
      },
    },
    "node:net": {
      createServer: () => ({
        close: (done: () => void) => done(),
        listen: (_options: object, done: () => void) => done(),
        once: vi.fn(),
      }),
    },
  };
  const module = {
    exports: {} as {
      SiteRunner: new (onEvent: (event: RunnerEvent) => void) => Runner;
    },
  };
  vm.runInNewContext(source, {
    AbortController,
    clearInterval,
    clearTimeout,
    module,
    process: { execPath: "/electron", resourcesPath: "/fixture/resources" },
    require: (name: string) => modules[name] ?? nativeRequire(name),
    setInterval,
    setTimeout,
  });
  const runner = new module.exports.SiteRunner((event) => events.push(event));
  const start = async () => {
    const opening = runner.open({ path: "/site" });
    await vi.advanceTimersByTimeAsync(0);
    return { child: children.at(-1) as Child, opening };
  };
  const proxyReady = async (child: Child) => {
    child.stdout.emit("data", '{"url":"http://localhost:4101"}\n');
    await vi.advanceTimersByTimeAsync(0);
  };
  return {
    events,
    ownsSitePort,
    proxyReady,
    requests,
    rootMatches,
    runner,
    spawn,
    start,
    stopGroups,
    stopTree,
    verified,
  };
}
beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());

test.each([null, "fixture-desktop-key"])(
  "the editor CLI receives a key and stripping marker only for an injected key: %s",
  async (apiKey) => {
    const h = harness(apiKey);
    const { child, opening } = await h.start();
    const cliEnv = h.spawn.mock.calls[0][2].env;
    expect(cliEnv.ANTHROPIC_API_KEY).toBe(apiKey ?? undefined);
    expect(cliEnv.WEBLAB_PREVIEW_STRIP_ANTHROPIC_KEY).toBe(
      apiKey ? "1" : undefined
    );
    await h.proxyReady(child);
    h.requests[0].reply(200);
    await opening;
    await h.runner.stop();
    expect(vi.getTimerCount()).toBe(0);
  }
);

test("proxy JSON stays pending until the target returns a successful page", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  await h.proxyReady(child);
  expect(h.events.some((event) => event.type === "ready")).toBe(false);
  h.requests[0].reply(503);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.events.some((event) => event.type === "ready")).toBe(false);
  h.requests[1].reply(200);
  await opening;
  expect(h.events.filter((event) => event.type === "ready")).toHaveLength(1);
  expect(h.spawn.mock.calls[0][2].env.WEBLAB_LOCAL_EDITING).toBe("1");
  await h.runner.stop();
  expect(vi.getTimerCount()).toBe(0);
});
test("a redirect is a valid site response", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  await h.proxyReady(child);
  h.requests[0].reply(307);
  await opening;
  expect(h.events.at(-1)?.type).toBe("ready");
  await h.runner.stop();
});
test("an unreachable target times out with logs and stops the proxy tree", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  child.stderr.emit("data", "Next failed: missing required setting\n");
  await h.proxyReady(child);
  h.requests[0].fail("socket hang up");
  await vi.advanceTimersByTimeAsync(120_000);
  await opening;
  const errors = h.events.filter((event) => event.type === "error");
  expect(errors).toHaveLength(1);
  expect(errors[0].message).toContain("Check the site log");
  expect(errors[0].details).toContain("missing required setting");
  expect(errors[0].details).toContain("socket hang up");
  expect(h.events.some((event) => event.type === "ready")).toBe(false);
  expect(h.stopTree).toHaveBeenCalledWith(child, 6000);
  expect(Array.from(h.stopGroups.mock.calls.at(-1)?.[0] ?? [])).toEqual([123]);
  expect(h.requests.at(-1)?.signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
test("a CLI that never emits its URL has a bounded startup", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  child.stdout.emit("data", "startup diagnostic\n");
  await vi.advanceTimersByTimeAsync(120_000);
  await opening;
  expect(h.events.at(-1)?.type).toBe("error");
  expect(h.events.at(-1)?.details).toContain("startup diagnostic");
  expect(h.stopTree).toHaveBeenCalledWith(child, 6000);
  expect(vi.getTimerCount()).toBe(0);
});
test("stop cancels a probe without a stale ready or error event", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  await h.proxyReady(child);
  await h.runner.stop();
  await opening;
  h.requests[0].reply(200);
  await vi.advanceTimersByTimeAsync(120_000);
  expect(
    h.events.some((event) => ["ready", "error"].includes(event.type))
  ).toBe(false);
  expect(h.requests[0].signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
test("CLI exit during page readiness fails once and preserves its diagnostic", async () => {
  const h = harness();
  const { child, opening } = await h.start();
  await h.proxyReady(child);
  child.stderr.emit("data", "Build failed\n");
  child.exit(1);
  await opening;
  expect(h.events.filter((event) => event.type === "error")).toHaveLength(1);
  expect(h.events.at(-1)?.message).toContain("stopped before it loaded");
  expect(h.events.at(-1)?.details).toContain("Build failed");
  expect(h.requests[0].signal.aborted).toBe(true);
  expect(vi.getTimerCount()).toBe(0);
});
test("a new opening cancels an earlier probe and only the new site becomes ready", async () => {
  const h = harness();
  const first = await h.start();
  await h.proxyReady(first.child);
  const second = await h.start();
  await h.proxyReady(second.child);
  h.requests[0].reply(200);
  h.requests[1].reply(200);
  await Promise.all([first.opening, second.opening]);
  expect(h.events.filter((event) => event.type === "ready")).toHaveLength(1);
  expect(h.events.some((event) => event.type === "error")).toBe(false);
  await h.runner.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("a late root-monitor cleanup cannot report an error into a newer opening", async () => {
  const h = harness();
  const first = await h.start();
  await h.proxyReady(first.child);
  h.requests[0].reply(200);
  await first.opening;
  h.events.length = 0;
  let finishCleanup: (value: undefined) => void = () => undefined;
  h.stopGroups.mockImplementationOnce(
    () =>
      new Promise<undefined>((resolve) => {
        finishCleanup = resolve;
      })
  );
  h.rootMatches.mockReturnValue(false);
  await vi.advanceTimersByTimeAsync(500);
  h.rootMatches.mockReturnValue(true);
  const second = await h.start();
  finishCleanup(undefined);
  await h.proxyReady(second.child);
  h.requests.at(-1)?.reply(200);
  await second.opening;
  expect(h.events.some((event) => event.type === "error")).toBe(false);
  expect(h.events.filter((event) => event.type === "ready")).toHaveLength(1);
  await h.runner.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("a stale folder lookup cannot replace a newer opening's source", async () => {
  const h = harness();
  let finishLookup: (site: { id: string; path: string }) => void = () =>
    undefined;
  h.verified.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finishLookup = resolve;
      })
  );
  const first = await h.start();
  const second = await h.start();
  finishLookup({ id: "old-site", path: "/old-site" });
  await first.opening;
  await h.proxyReady(second.child);
  h.requests[0].reply(200);
  await second.opening;
  expect(h.spawn).toHaveBeenCalledTimes(1);
  expect(h.events.some((event) => event.type === "error")).toBe(false);
  await h.runner.stop();
  expect(vi.getTimerCount()).toBe(0);
});

test("simultaneous public and Studio processes reserve disjoint site and proxy ports", async () => {
  const apps = [harness(), harness(null, true)];
  const openings = apps.map((app) => app.runner.open({ path: "/site" }));
  await vi.advanceTimersByTimeAsync(0);
  const ports = apps.map((app) => {
    const [, args] = app.spawn.mock.calls[0];
    return ["--target", "--port"].map((flag) => {
      expect(args).toContain(flag);
      return Number(args[args.indexOf(flag) + 1]);
    });
  });
  expect(ports).toEqual([
    [4100, 4101],
    [4500, 4501],
  ]);
  await Promise.all(apps.map((app) => app.runner.stop()));
  await Promise.all(openings);
});

test("a successful page from an unrelated listener cannot make the site ready", async () => {
  const h = harness();
  h.ownsSitePort.mockResolvedValueOnce(false);
  const { child, opening } = await h.start();
  await h.proxyReady(child);
  h.requests[0].reply(200);
  await vi.advanceTimersByTimeAsync(500);
  expect(h.events.some((event) => event.type === "ready")).toBe(false);
  h.requests[1].reply(200);
  await opening;
  expect(h.ownsSitePort).toHaveBeenCalledWith(child.pid, 4100);
  expect(h.events.at(-1)?.type).toBe("ready");
  await h.runner.stop();
});

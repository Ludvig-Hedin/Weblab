// The regular server test command also runs on public builds without the
// Studio parser pin. This separate suite runs against the packaged engine.
import { execFileSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { expect, test, vi } from "vitest";
import { WebSocket } from "ws";

const { run } = vi.hoisted(() => ({ run: vi.fn() }));
vi.mock("@airship/core", async (original) => ({
  ...(await original()),
  runEdit: run,
}));

import { startServer } from "../src/index";

test("queued direct Save preserves an in-flight Studio agent edit; opt-out goes through the agent", async () => {
  const temp = mkdtempSync(join(tmpdir(), "studio-cooperative-"));
  const cwd = join(temp, "site");
  const profile = join(temp, "profile");
  mkdirSync(join(cwd, "app"), { recursive: true });
  mkdirSync(profile);
  const file = "app/page.tsx";
  const path = join(cwd, file);
  const src = 'export default () => <main className="flex"/>\n';
  writeFileSync(path, src);
  writeFileSync(
    join(cwd, "package.json"),
    '{"devDependencies":{"tailwindcss":"4"}}'
  );
  let server, socket, release, agentServer, agentSocket;
  try {
    const git = (args) =>
      execFileSync("git", ["-c", "core.hooksPath=/dev/null", ...args], { cwd });
    git(["init", "-q"]);
    git(["add", "--", file]);
    git([
      "-c",
      "user.name=Fixture",
      "-c",
      "user.email=fixture@localhost",
      "commit",
      "-qm",
      "base",
    ]);
    vi.stubEnv("HOME", temp);
    vi.stubEnv("XDG_CONFIG_HOME", temp);
    vi.stubEnv("GIT_CONFIG_GLOBAL", "/dev/null");
    vi.stubEnv("WEBLAB_STUDIO_HISTORY", join(profile, "history"));
    vi.stubEnv(
      "WEBLAB_STUDIO_ENGINE",
      fileURLToPath(
        new URL(
          "../../../apps/desktop/.runtime/studio/planner.mjs",
          import.meta.url
        )
      )
    );
    const result = {
      checkpointId: null,
      diffs: [],
      followUps: [],
      ok: true,
      sessionId: null,
      summary: "Agent finished",
      timeline: [],
    };
    run
      .mockImplementationOnce(async () => {
        await new Promise((resolve) => {
          release = resolve;
        });
        writeFileSync(path, `${src}// agent saved\n`);
        return result;
      })
      .mockResolvedValue(result);
    server = await startServer({ cwd, port: 0, targetPort: 1 });
    socket = new WebSocket(
      `${server.url.replace("http:", "ws:")}/__airship/ws`,
      { origin: server.url }
    );
    const events = [];
    socket.on("message", (raw) => events.push(JSON.parse(String(raw))));
    const send = (m) => socket.send(JSON.stringify(m));
    const wait = (callback) => vi.waitFor(callback, { timeout: 8000 });
    await wait(() => expect(events.some((e) => e.type === "hello")).toBe(true));
    const source = { file, line: 1, studioPreview: randomUUID() };
    const element = { classes: ["flex"], tagName: "main" };
    const edit = {
      request: {
        visualChanges: [
          {
            changes: [{ from: "flex", property: "display", to: "grid" }],
            element,
            source,
          },
        ],
      },
      type: "edit",
    };
    send({ element, source, type: "studio:preview", utility: "flex" });
    agentServer = await startServer({ cwd, port: 0, targetPort: 1 });
    agentSocket = new WebSocket(
      `${agentServer.url.replace("http:", "ws:")}/__airship/ws`,
      { origin: agentServer.url }
    );
    await new Promise((resolve, reject) => {
      agentSocket.once("open", resolve);
      agentSocket.once("error", reject);
    });
    agentSocket.send(
      JSON.stringify({ request: { prompt: "agent task" }, type: "edit" })
    );
    await wait(() => expect(release).toBeTypeOf("function"));
    send(edit);
    send({ type: "history" });
    await wait(() =>
      expect(events.some((e) => e.type === "history")).toBe(true)
    );
    expect(readFileSync(path, "utf8")).toBe(src);
    expect(events.filter((e) => e.type === "job:created")).toHaveLength(0);
    release();
    await wait(() =>
      expect(events.filter((e) => e.type === "job:done")).toHaveLength(1)
    );
    expect(run).toHaveBeenCalledTimes(1);
    expect(readFileSync(path, "utf8")).toBe(
      `${src.replace("flex", "grid")}// agent saved\n`
    );
    writeFileSync(join(profile, "save-through-agent"), "");
    send(edit);
    await wait(() => expect(run).toHaveBeenCalledTimes(2));
    await wait(() =>
      expect(events.filter((e) => e.type === "job:done")).toHaveLength(2)
    );
    expect(
      events.filter((e) => e.type === "job:done")[1].bundle.summary
    ).toContain("Save through agent is on");
    rmSync(join(profile, "save-through-agent"));
    const dynamic = src.replace('className="flex"', "className={layout}");
    writeFileSync(path, dynamic);
    send({ element, source, type: "studio:preview", utility: "flex" });
    send(edit);
    await wait(() =>
      expect(events.filter((e) => e.type === "job:done")).toHaveLength(3)
    );
    expect(run).toHaveBeenCalledTimes(3);
    expect(
      events.filter((e) => e.type === "job:done")[2].bundle.summary
    ).toContain("dynamic");
    expect(readFileSync(path, "utf8")).toBe(dynamic);

    // A Studio-dispatched turn can move the selected JSX to a different
    // component while this visual save is queued on another daemon.
    const before = [
      "function A() {",
      '  return <main className="flex"/>;',
      "}",
      "function B() {",
      '  return <main className="block"/>;',
      "}",
    ].join("\n");
    const moved = before
      .replace('"flex"', '"block"')
      .replace(
        'function B() {\n  return <main className="block"',
        'function B() {\n  return <main className="flex"'
      );
    writeFileSync(path, before);
    const selected = { ...source, line: 2, studioPreview: randomUUID() };
    send({
      element,
      source: selected,
      type: "studio:preview",
      utility: "flex",
    });
    const histories = events.filter((e) => e.type === "history").length;
    send({ type: "history" });
    await wait(() =>
      expect(events.filter((e) => e.type === "history")).toHaveLength(
        histories + 1
      )
    );
    release = undefined;
    run.mockImplementationOnce(async () => {
      await new Promise((resolve) => {
        release = resolve;
      });
      writeFileSync(path, moved);
      return result;
    });
    agentSocket.send(
      JSON.stringify({ request: { prompt: "move the markup" }, type: "edit" })
    );
    await wait(() => expect(release).toBeTypeOf("function"));
    send({
      ...edit,
      request: {
        visualChanges: [{ ...edit.request.visualChanges[0], source: selected }],
      },
    });
    release();
    await wait(() =>
      expect(events.filter((e) => e.type === "job:done")).toHaveLength(4)
    );
    expect(
      events.filter((e) => e.type === "job:done")[3].bundle.summary
    ).toContain("component A");
    expect(run).toHaveBeenCalledTimes(5);
    const [fallback] = run.mock.lastCall;
    expect(fallback.prompt).toContain("component A");
    expect(fallback.source).toBeNull();
    expect(fallback.visualChanges).toBeUndefined();
    expect(readFileSync(path, "utf8")).toBe(moved);
  } finally {
    release?.();
    agentSocket?.terminate();
    await agentServer?.close();
    socket?.terminate();
    await server?.close();
    vi.unstubAllEnvs();
    rmSync(temp, { force: true, recursive: true });
  }
}, 20_000);

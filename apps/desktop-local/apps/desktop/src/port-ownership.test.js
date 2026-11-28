import { spawn } from "node:child_process";
import { once } from "node:events";
import { createServer } from "node:net";
import { expect, test } from "vitest";
import { ownsSitePort } from "./procs";

test("readiness distinguishes the spawned listener from another live local server", {
  skip: process.platform !== "darwin",
  timeout: 10_000,
}, async () => {
  const other = createServer();
  const child = spawn(
    process.execPath,
    [
      "-e",
      "const s = require('node:net').createServer(); s.listen(0, '127.0.0.1', () => process.send(s.address().port));",
    ],
    { stdio: ["ignore", "ignore", "ignore", "ipc"] }
  );
  const port = once(child, "message");
  try {
    other.listen(0, "127.0.0.1");
    await once(other, "listening");
    expect(await ownsSitePort(child.pid, (await port)[0])).toBe(true);
    expect(await ownsSitePort(child.pid, other.address().port)).toBe(false);
  } finally {
    other.close();
    const stopped = once(child, "exit");
    child.kill();
    await stopped;
  }
});

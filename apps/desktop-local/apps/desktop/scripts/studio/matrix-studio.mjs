// The matrix runs the shipped Electron runtime with a disposable user directory.
import assert from "node:assert/strict";
import { execFileSync, spawn } from "node:child_process";
import { closeSync, openSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { setTimeout as delay } from "node:timers/promises";
const contents = process.env.STUDIO_MATRIX_APP
  ? join(process.env.STUDIO_MATRIX_APP, "Contents")
  : fileURLToPath(
      new URL(
        "../../dist-studio/mac-arm64/Weblab Studio.app/Contents/",
        import.meta.url
      )
    );

// Save Git's actual output to the disposable test profile. Under machine pressure
// Bun's synchronous pipe can intermittently return an empty branch or diff.
export function gitReader(root, profile) {
  const output = join(profile, "git-read.txt");
  return (...args) => {
    const fd = openSync(output, "w", 0o600);
    try {
      execFileSync("git", ["-C", root, ...args], {
        stdio: ["ignore", fd, "pipe"],
      });
    } finally {
      closeSync(fd);
    }
    return readFileSync(output, "utf8").trim();
  };
}

export async function startStudio(root, profile, port) {
  for (const n of [port, port + 1]) {
    const { createServer } = await import("node:net");
    await new Promise((ok, fail) => {
      const probe = createServer();
      probe.once("error", fail);
      probe.listen(n, "127.0.0.1", () => probe.close(ok));
    });
  }
  const resources = join(contents, "Resources");
  const backend = spawn(
    join(contents, "MacOS/Weblab Studio"),
    [
      join(resources, "cli/dist/index.js"),
      "--cwd",
      root,
      "--exec",
      "bun run dev --hostname 127.0.0.1",
      "--target",
      String(port),
      "--port",
      String(port + 1),
      "--agent",
      "claude",
      "--json",
    ],
    {
      cwd: root,
      env: {
        HOME: profile,
        PATH: join(resources, "bun") + ":/opt/homebrew/bin:/usr/bin:/bin",
        ELECTRON_RUN_AS_NODE: "1",
        NEXT_TELEMETRY_DISABLED: "1",
        PORT: String(port),
        WEBLAB_STUDIO_ENGINE: join(resources, "studio/planner.mjs"),
        WEBLAB_STUDIO_HISTORY: join(profile, "history"),
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );
  let readyLog = "";
  backend.stdout.on("data", (b) => {
    readyLog = (readyLog + b.toString()).slice(-8192);
  });
  backend.stderr.on("data", (b) => {
    if (process.env.STUDIO_MATRIX_VERBOSE) process.stderr.write(b);
  });

  try {
    const limit = Date.now() + 150000;
    while (!readyLog.includes('"targetPort"')) {
      assert.equal(
        backend.exitCode,
        null,
        "Editor process exited before startup"
      );
      assert(Date.now() < limit, "Timed out waiting for Studio");
      await delay(100);
    }
    return {
      stop: () => backend.kill("SIGTERM"),
      siteUrl: "http://localhost:" + port,
      editorUrl: "http://localhost:" + (port + 1),
    };
  } catch (error) {
    backend.kill("SIGTERM");
    throw error;
  }
}

// Use the same scoped preview -> edit -> undo messages as the editor. The
// native control smoke test additionally exercises the actual buttons and fields.
export async function connectEditor(editorUrl) {
  const socket = new WebSocket(
    editorUrl.replace("http:", "ws:") + "/__airship/ws",
    {
      headers: { Origin: editorUrl },
    }
  );
  await new Promise((resolve, reject) => {
    socket.addEventListener("open", resolve, { once: true });
    socket.addEventListener(
      "error",
      () => reject(Error("Studio control socket unavailable")),
      { once: true }
    );
  });
  function exchange(messages, responseType) {
    if (socket.readyState !== WebSocket.OPEN) {
      return Promise.reject(
        Error("Studio disconnected before " + responseType)
      );
    }
    return new Promise((resolve, reject) => {
      function finish(error, value) {
        clearTimeout(timer);
        socket.removeEventListener("message", read);
        socket.removeEventListener("close", closed);
        if (error) reject(error);
        else resolve(value);
      }
      function closed() {
        finish(Error("Studio disconnected during edit"));
      }
      function read(event) {
        const msg = JSON.parse(event.data);
        if (msg.type === "error") finish(Error(msg.message));
        else if (msg.type === responseType) finish(null, msg);
      }
      const timer = setTimeout(
        () => finish(Error("Timed out waiting for " + responseType)),
        360000
      );
      socket.addEventListener("message", read);
      socket.addEventListener("close", closed);
      for (const message of messages) socket.send(JSON.stringify(message));
    });
  }
  return {
    close: () => socket.close(),
    async save(location, element, request) {
      const source = { ...location, studioPreview: crypto.randomUUID() };
      for (const target of request.visualChanges ?? []) target.source = source;
      for (const op of request.studioSource ?? []) op.target.source = source;
      const response = await exchange(
        [
          { type: "studio:preview", source, element },
          { type: "edit", request: { ...request, source, element } },
        ],
        "job:done"
      );
      if (response.bundle.status !== "done")
        throw Error(response.bundle.summary ?? "Studio refused the edit");
      return response.bundle;
    },
    async undo(result) {
      const response = await exchange(
        [{ type: "undo", jobId: result.jobId }],
        "undo:result"
      );
      if (!response.ok) throw Error(response.error ?? "Studio refused Undo");
    },
  };
}

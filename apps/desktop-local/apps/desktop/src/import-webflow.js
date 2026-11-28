// biome-ignore-all lint/correctness/noGlobalDirnameFilename: Electron loads this file as CommonJS.
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { join } = require("node:path");
const { Worker } = require("node:worker_threads");

class ImportError extends Error {}

function friendlyError(error, fallback) {
  if (error instanceof ImportError) {
    return error;
  }
  if (error.code === "ENOSPC" || error.code === "EDQUOT") {
    return new ImportError("The disk is full. Free up space and try again.");
  }
  return new ImportError(fallback, { cause: error });
}

const complexityMessage = "This export is too complex to import.";
const cancelledMessage = "The import was cancelled.";

async function convertInWorker(
  file,
  directory,
  { maxExpandedBytes, signal, timeoutMs }
) {
  const runtime = process.resourcesPath
    ? join(process.resourcesPath, "studio")
    : join(__dirname, "../.runtime/studio");
  const worker = new Worker(join(runtime, "import-webflow-worker.cjs"), {
    resourceLimits: {
      maxOldGenerationSizeMb: 256,
      maxYoungGenerationSizeMb: 32,
      stackSizeMb: 4,
    },
    workerData: { directory, file, maxExpandedBytes },
  });
  let timer;
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      worker.once("message", (result) => {
        if (result.error) {
          reject(new ImportError(result.error));
        } else {
          resolve(result);
        }
      });
      worker.once("error", (error) => {
        reject(
          new ImportError(
            error.code === "ERR_WORKER_OUT_OF_MEMORY"
              ? complexityMessage
              : "Studio couldn’t start the Webflow importer.",
            { cause: error }
          )
        );
      });
      worker.once("exit", () => reject(new ImportError(complexityMessage)));
      timer = setTimeout(
        () => reject(new ImportError(complexityMessage)),
        timeoutMs
      );
      abort = () => reject(new ImportError(cancelledMessage));
      signal?.addEventListener("abort", abort, { once: true });
      if (signal?.aborted) {
        abort();
      }
    });
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener("abort", abort);
    await worker.terminate();
  }
}

async function prepareExport(
  file,
  { maxExpandedBytes, signal, tempParent = tmpdir(), timeoutMs = 60_000 } = {}
) {
  let directory;
  try {
    if (signal?.aborted) {
      throw new ImportError(cancelledMessage);
    }
    directory = await fs.mkdtemp(join(tempParent, "weblab-webflow-"));
    const result = await convertInWorker(file, directory, {
      maxExpandedBytes,
      signal,
      timeoutMs,
    });
    const staged = join(directory, "project");
    const report = JSON.parse(
      await fs.readFile(join(staged, "weblab-import-report.json"), "utf8")
    );
    if (signal?.aborted) {
      throw new ImportError(cancelledMessage);
    }
    let disposal;
    return {
      ...result,
      dispose: () => {
        disposal ??= fs.rm(directory, { force: true, recursive: true });
        return disposal;
      },
      report,
      staged,
    };
  } catch (error) {
    if (directory) {
      await fs.rm(directory, { force: true, recursive: true });
    }
    throw friendlyError(error, "Studio couldn’t prepare this Webflow export.");
  }
}

async function importProject(
  { dispose, name, parent, staged, widths, writeFile = fs.writeFile },
  start
) {
  let root;
  let identity;
  try {
    root = join(await fs.realpath(parent), name);
    await fs.mkdir(root, { mode: 0o700 });
    identity = await fs.lstat(root, { bigint: true });
    for (const entry of await fs.readdir(staged)) {
      // biome-ignore lint/performance/noAwaitInLoops: Finish each copy before starting the next or rolling back.
      await fs.cp(join(staged, entry), join(root, entry), {
        errorOnExist: true,
        force: false,
        recursive: true,
      });
    }
    await writeFile(
      join(root, ".gitignore"),
      "/node_modules/\n/.next/\n/out/\n.env*\n",
      { flag: "wx" }
    );
    await dispose();
    return await start({ name, path: root, widths });
  } catch (error) {
    if (identity) {
      const current = await fs.lstat(root, { bigint: true }).catch(() => null);
      if (
        current?.dev === identity.dev &&
        current.ino === identity.ino &&
        current.birthtimeNs === identity.birthtimeNs &&
        (await fs.realpath(root).catch(() => null)) === root
      ) {
        await fs.rm(root, { force: true, recursive: true });
      }
    } else if (error.code === "EEXIST") {
      throw new ImportError(
        "A folder with this site’s name already exists. Choose a different location.",
        { cause: error }
      );
    }
    throw friendlyError(error, "Studio couldn’t create the imported site.");
  } finally {
    await dispose();
  }
}

module.exports = { ImportError, importProject, prepareExport };

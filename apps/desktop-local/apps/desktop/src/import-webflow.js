/** biome-ignore-all lint/suspicious/noBitwiseOperators: ZIP and filesystem modes are bit fields. */
// biome-ignore-all lint/correctness/noGlobalDirnameFilename: Electron loads this file as CommonJS.
const { constants, createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const { tmpdir } = require("node:os");
const { basename, extname, join } = require("node:path");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { pathToFileURL } = require("node:url");
const { crc32 } = require("node:zlib");

const ARCHIVE_LIMIT = 64 * 1024 * 1024;
const EXPANDED_LIMIT = 128 * 1024 * 1024;
const FILE_LIMIT = 32 * 1024 * 1024;
const ENTRY_LIMIT = 5000;
const unsafePath = /[\\:\p{Cc}]/u;
const webflowSuffix = /\.webflow$/i;
const blankName = /^\.*$/;
const unsafeName = /[/\\:*?"<>|\p{Cc}]/gu;
const zipPathError = /relative path|absolute path|invalid characters/i;

class ImportError extends Error {}

const damaged = () =>
  new ImportError("This ZIP is damaged or uses an unsupported format.");
const oversized = () =>
  new ImportError("This ZIP is too large to import into Studio.");
const unsafe = () =>
  new ImportError("This ZIP contains an unsafe file path or file type.");
const notWebflow = () =>
  new ImportError("This ZIP doesn’t look like a Webflow code export.");

function friendlyError(error, fallback) {
  if (error instanceof ImportError) {
    return error;
  }
  if (error.code === "ENOSPC" || error.code === "EDQUOT") {
    return new ImportError("The disk is full. Free up space and try again.");
  }
  return new ImportError(fallback, { cause: error });
}

function fromCallback(run) {
  return new Promise((resolve, reject) => {
    run((error, result) => (error ? reject(error) : resolve(result)));
  });
}

async function readArchive(file) {
  const source = await fs.open(
    file,
    constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK
  );
  try {
    const stat = await source.stat();
    if (!(stat.isFile() && extname(file).toLowerCase() === ".zip")) {
      throw damaged();
    }
    if (stat.size > ARCHIVE_LIMIT) {
      throw oversized();
    }
    const bytes = Buffer.alloc(stat.size);
    const result = await source.read({ buffer: bytes });
    if (result.bytesRead !== stat.size) {
      throw damaged();
    }
    return bytes;
  } finally {
    await source.close();
  }
}

function entryPath(entry) {
  const isDirectory = entry.fileName.endsWith("/");
  const name = isDirectory ? entry.fileName.slice(0, -1) : entry.fileName;
  const parts = name.split("/");
  const type = (entry.externalFileAttributes >>> 16) & 0o17_0000;
  const expected = isDirectory ? 0o04_0000 : 0o10_0000;
  if (
    unsafePath.test(name) ||
    parts.length > 24 ||
    parts.some((part) => !part || part === "." || part === "..") ||
    (type !== 0 && type !== expected)
  ) {
    throw unsafe();
  }
  return { isDirectory, parts };
}

async function extractFile(zip, entry, target) {
  const stream = await fromCallback((callback) =>
    zip.openReadStream(entry, callback)
  );
  let checksum = 0;
  const check = new Transform({
    transform(chunk, _encoding, callback) {
      checksum = crc32(chunk, checksum);
      callback(null, chunk);
    },
  });
  await pipeline(stream, check, createWriteStream(target, { flags: "wx" }));
  if (checksum !== entry.crc32) {
    throw damaged();
  }
}

async function extractArchive(zip, directory, limit) {
  if (zip.entryCount > ENTRY_LIMIT) {
    throw oversized();
  }
  let size = 0;
  const seen = new Set();
  const extractEntry = async (entry) => {
    const { isDirectory, parts } = entryPath(entry);
    const key = parts.join("/").normalize("NFC").toLowerCase();
    if (seen.has(key)) {
      throw unsafe();
    }
    seen.add(key);
    size += entry.uncompressedSize;
    if (size > limit || entry.uncompressedSize > FILE_LIMIT) {
      throw oversized();
    }
    const target = join(directory, ...parts);
    if (isDirectory) {
      if (entry.uncompressedSize !== 0) {
        throw damaged();
      }
      await fs.mkdir(target, { recursive: true });
    } else {
      await fs.mkdir(join(directory, ...parts.slice(0, -1)), {
        recursive: true,
      });
      await extractFile(zip, entry, target);
    }
  };
  await new Promise((resolve, reject) => {
    zip.once("error", (error) => {
      reject(zipPathError.test(error.message) ? unsafe() : damaged());
    });
    zip.once("end", resolve);
    zip.on("entry", (entry) => {
      extractEntry(entry).then(() => zip.readEntry(), reject);
    });
    zip.readEntry();
  });
}

const artifact = (name) => name.startsWith(".") || name === "__MACOSX";

async function exportRoot(directory, parse) {
  const entries = (await fs.readdir(directory, { withFileTypes: true })).filter(
    (entry) => !artifact(entry.name)
  );
  const [first] = entries;
  const root =
    entries.length === 1 && first.isDirectory()
      ? join(directory, first.name)
      : directory;
  const html = await fs.readFile(join(root, "index.html"), "utf8").catch(() => {
    throw notWebflow();
  });
  const document = parse(html);
  const attrs = document.childNodes.find(
    (node) => node.tagName === "html"
  )?.attrs;
  if (
    !["data-wf-page", "data-wf-site"].every((name) =>
      attrs?.some((attr) => attr.name === name && attr.value.trim())
    )
  ) {
    throw notWebflow();
  }
  return root;
}

async function prepareExport(
  file,
  {
    tempParent = tmpdir(),
    maxExpandedBytes = EXPANDED_LIMIT,
    bundle = process.resourcesPath
      ? join(process.resourcesPath, "studio", "webflow-import.mjs")
      : join(__dirname, "../.runtime/studio/webflow-import.mjs"),
  } = {}
) {
  let directory;
  let zip;
  try {
    const { fromBuffer, importWebflowExport, parse } = await import(
      pathToFileURL(bundle).href
    );
    const bytes = await readArchive(file);
    directory = await fs.mkdtemp(join(tempParent, "weblab-webflow-"));
    zip = await fromCallback((callback) =>
      fromBuffer(
        bytes,
        { lazyEntries: true, strictFileNames: true, validateEntrySizes: true },
        callback
      )
    );
    await extractArchive(zip, directory, maxExpandedBytes);
    const { files, frames, report } = await importWebflowExport(
      await exportRoot(directory, parse)
    );
    if (report.refused.length > 0) {
      throw new ImportError(report.refused[0].reason);
    }
    const name = basename(file, extname(file))
      .replace(webflowSuffix, "")
      .replace(unsafeName, " ")
      .trim()
      .slice(0, 80);
    return {
      files,
      name: !name || blankName.test(name) ? "Webflow site" : name,
      report,
      // Start at desktop, then show the three narrower breakpoints and
      // remaining wider suggestions using the converter's exact widths.
      widths: [...new Set([1440, ...frames.map(({ width }) => width)])],
    };
  } catch (error) {
    if (error.code === "ERR_MODULE_NOT_FOUND") {
      throw new ImportError(
        "The Webflow importer is missing from this Studio build.",
        { cause: error }
      );
    }
    throw friendlyError(error, damaged().message);
  } finally {
    zip?.close();
    if (directory) {
      await fs.rm(directory, { force: true, recursive: true });
    }
  }
}

async function importProject(
  { files, name, parent, widths, writeFile = fs.writeFile },
  start
) {
  const root = join(await fs.realpath(parent), name);
  let identity;
  try {
    await fs.mkdir(root, { mode: 0o700 });
    identity = await fs.lstat(root, { bigint: true });
    for (const { path, content } of files) {
      const parts = path.split("/");
      const target = join(root, ...parts);
      // biome-ignore lint/performance/noAwaitInLoops: Keep writes bounded and stop before cleanup on the first failure.
      await fs.mkdir(join(root, ...parts.slice(0, -1)), { recursive: true });
      await writeFile(target, content, { flag: "wx" });
    }
    await writeFile(
      join(root, ".gitignore"),
      "/node_modules/\n/.next/\n/out/\n.env*\n",
      { flag: "wx" }
    );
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
  }
}

module.exports = { ImportError, importProject, prepareExport };

/** biome-ignore-all lint/suspicious/noBitwiseOperators: ZIP and filesystem modes are bit fields. */
"use strict";
const { constants, createWriteStream } = require("node:fs");
const fs = require("node:fs/promises");
const { basename, extname, join } = require("node:path");
const { Transform } = require("node:stream");
const { pipeline } = require("node:stream/promises");
const { parentPort, workerData } = require("node:worker_threads");
const { crc32 } = require("node:zlib");

const ARCHIVE_LIMIT = 64 * 1024 * 1024;
const EXPANDED_LIMIT = 128 * 1024 * 1024;
const FILE_LIMIT = 32 * 1024 * 1024;
const ENTRY_LIMIT = 5000;
const unsafePath = /[\\:\p{Cc}]/u;
const webflowSuffix = /\.webflow$/i;
const blankName = /^\.*$/;
const unsafeName = /[/\\:*?"<>|\p{Cc}]/gu;
const htmlPath = /\.html?$/i;
const zipPathError = /relative path|absolute path|invalid characters/i;

class ImportError extends Error {}

const damaged = () =>
  new ImportError("This ZIP is damaged or uses an unsupported format.");
const oversized = () =>
  new ImportError("This ZIP is too large to import into Studio.");
const unsafe = () =>
  new ImportError("This ZIP contains an unsafe file path or file type.");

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
  let size = 0;
  const invalidSize = () =>
    new ImportError("A file in this ZIP does not match its declared size.");
  const check = new Transform({
    transform(chunk, _encoding, callback) {
      size += chunk.length;
      if (size > entry.uncompressedSize) {
        callback(invalidSize());
        return;
      }
      checksum = crc32(chunk, checksum);
      callback(null, chunk);
    },
  });
  await pipeline(stream, check, createWriteStream(target, { flags: "wx" }));
  if (size !== entry.uncompressedSize) {
    throw invalidSize();
  }
  if (checksum !== entry.crc32) {
    throw damaged();
  }
}

async function extractArchive(zip, directory, limit) {
  if (zip.entryCount > ENTRY_LIMIT) {
    throw oversized();
  }
  let size = 0;
  const seen = new Map();
  const extractEntry = async (entry) => {
    const { isDirectory, parts } = entryPath(entry);
    const key = parts.join("/").normalize("NFC").toLowerCase();
    const prior = seen.get(key);
    if (prior !== undefined) {
      if (!isDirectory && prior !== entry.fileName && htmlPath.test(key)) {
        throw new ImportError(
          `The page names ${prior} and ${entry.fileName} differ only by capitalization or Unicode spelling. Rename one and export again.`
        );
      }
      throw unsafe();
    }
    seen.set(key, entry.fileName);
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

async function exportRoot(directory) {
  const entries = (await fs.readdir(directory, { withFileTypes: true })).filter(
    (entry) => !artifact(entry.name)
  );
  const [first] = entries;
  return entries.length === 1 && first.isDirectory()
    ? join(directory, first.name)
    : directory;
}

async function convert({ directory, file, maxExpandedBytes = EXPANDED_LIMIT }) {
  const { fromBuffer, importWebflowExport } = await import(
    "./webflow-import.mjs"
  );
  const bytes = await readArchive(file);
  const extracted = join(directory, "export");
  const project = join(directory, "project");
  await fs.mkdir(extracted);
  const zip = await fromCallback((callback) =>
    fromBuffer(
      bytes,
      { lazyEntries: true, strictFileNames: true, validateEntrySizes: false },
      callback
    )
  );
  try {
    await extractArchive(zip, extracted, maxExpandedBytes);
  } finally {
    zip.close();
  }
  const { files, frames, report } = await importWebflowExport(
    await exportRoot(extracted),
    { requireWebflowHome: true }
  );
  if (report.refused.length > 0) {
    throw new ImportError(report.refused[0].reason);
  }
  await fs.rm(extracted, { force: true, recursive: true });
  await fs.mkdir(project);
  let generatedBytes = 0;
  for (const { path, content } of files) {
    const bytesWritten = Buffer.byteLength(content);
    generatedBytes += bytesWritten;
    if (
      generatedBytes > 256 * 1024 * 1024 ||
      (path === "weblab-import-report.json" && bytesWritten > 1024 * 1024)
    ) {
      throw new ImportError("This export is too complex to import.");
    }
    const parts = path.split("/");
    // biome-ignore lint/performance/noAwaitInLoops: Keep staging writes bounded and ordered.
    await fs.mkdir(join(project, ...parts.slice(0, -1)), { recursive: true });
    await fs.writeFile(join(project, ...parts), content, { flag: "wx" });
  }
  const name = basename(file, extname(file))
    .replace(webflowSuffix, "")
    .replace(unsafeName, " ")
    .trim()
    .slice(0, 80);
  return {
    name: !name || blankName.test(name) ? "Webflow site" : name,
    widths: [...new Set([1440, ...frames.map(({ width }) => width)])],
  };
}

convert(workerData).then(
  (result) => parentPort.postMessage(result),
  (error) => {
    const fallback =
      error instanceof RangeError
        ? "This export is too complex to import."
        : damaged().message;
    parentPort.postMessage({ error: friendlyError(error, fallback).message });
  }
);

import { createHash } from "node:crypto";
import { open, stat } from "node:fs/promises";
import type { FileHasher } from "../types/graph.js";

/** Stream the bytes. Size and timestamps alone cannot detect a same-path replacement. */
export const fingerprintFile: FileHasher = async (path) => {
  const before = await stat(path);
  if (!before.isFile()) throw new Error(`Expected a regular file: ${path}`);
  const file = await open(path, "r");
  try {
    const hash = createHash("sha256");
    let byteSize = 0;
    for await (const chunk of file.createReadStream({ autoClose: false })) {
      hash.update(chunk);
      byteSize += chunk.length;
    }
    const after = await stat(path);
    if (before.ino !== after.ino || before.dev !== after.dev || before.mtimeMs !== after.mtimeMs ||
        before.ctimeMs !== after.ctimeMs || before.size !== byteSize || after.size !== byteSize) {
      throw new Error(`File changed while being read: ${path}`);
    }
    return { sha256: hash.digest("hex"), byteSize };
  } finally {
    await file.close();
  }
};

const fs = require('node:fs/promises');
const path = require('node:path');
const { randomUUID } = require('node:crypto');

async function read(file) {
  try {
    return await fs.readFile(file);
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
}

function matches(current, expected) {
  return current === null ? expected === null : expected !== null && current.equals(expected);
}

// Keep the original intact until the completed sibling file is ready to publish.
async function write(file, expected, bytes) {
  if (!matches(await read(file), expected)) return false;
  const temporary = path.join(path.dirname(file), '.local-diagram-' + randomUUID());
  const original = expected === null ? null : await fs.lstat(file);
  if (original && !original.isFile()) throw new Error('일반 파일만 교체할 수 있습니다.');
  const handle = await fs.open(temporary, 'wx', original?.mode ?? 0o600);
  try {
    try {
      await handle.writeFile(bytes);
      if (original) await handle.chmod(original.mode & 0o777);
      await handle.sync();
    } finally {
      await handle.close();
    }
    if (!matches(await read(file), expected)) return false;
    if (expected === null) {
      // Linking fails without replacing a file created after our last read.
      try {
        await fs.link(temporary, file);
      } catch (error) {
        if (error.code === 'EEXIST') return false;
        throw error;
      }
    } else {
      await fs.rename(temporary, file);
    }
    return true;
  } finally {
    await fs.rm(temporary, { force: true });
  }
}

module.exports = { read, matches, write };

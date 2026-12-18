import { execFileSync } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

const work = await mkdtemp(path.join(os.tmpdir(), 'local-diagram-native-test-'));
try {
  const binary = path.join(work, 'file-store-tests');
  execFileSync('swiftc', ['-swift-version', '5', '-target', 'arm64-apple-macos13.0', '-o', binary,
    'macos/FileStore.swift', 'tests/native/main.swift'], { stdio: 'inherit' });
  execFileSync(binary, { stdio: 'inherit' });
} finally {
  await rm(work, { recursive: true, force: true });
}

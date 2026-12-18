// Compiled with macos/FileStore.swift by scripts/test-native.mjs.
import Foundation

func check(_ condition: Bool, _ message: String, line: Int = #line) {
  if !condition { FileHandle.standardError.write("FAIL line \(line): \(message)\n".data(using: .utf8)!); exit(1) }
}

let dir = FileManager.default.temporaryDirectory.appendingPathComponent("diagram-files-" + UUID().uuidString).path
try FileManager.default.createDirectory(atPath: dir, withIntermediateDirectories: true)
defer { try? FileManager.default.removeItem(atPath: dir) }
let file = dir + "/기획 도식.excalidraw"
let old = Data("original".utf8), edited = Data("new bytes".utf8)

// Stale, missing and concurrently created files keep their bytes.
check(try FileStore.write(file, expected: nil, bytes: old), "creates a new file")
check(try !FileStore.write(file, expected: nil, bytes: edited), "does not replace a file created after the read")
check(try !FileStore.write(file, expected: Data("stale".utf8), bytes: edited), "rejects stale expected bytes")
check(try FileStore.read(file) == old, "keeps the original bytes")
chmod(file, 0o640)
check(try FileStore.write(file, expected: old, bytes: edited), "replaces matching bytes")
var info = stat(); stat(file, &info)
check(info.st_mode & 0o777 == 0o640, "keeps the file mode")
check(try FileStore.read(file) == edited, "publishes the new bytes")
unlink(file)
check(try !FileStore.write(file, expected: old, bytes: edited), "does not recreate a removed file")
check(try FileStore.read(file) == nil, "missing file reads as nil")

let group = DispatchGroup()
let lock = NSLock()
var results: [Bool] = []
for bytes in [old, edited] {
  DispatchQueue.global().async(group: group) {
    let result = (try? FileStore.write(file, expected: nil, bytes: bytes)) ?? false
    lock.lock(); results.append(result); lock.unlock()
  }
}
group.wait()
check(results.filter { $0 }.count == 1, "exactly one concurrent creation wins")
check(try FileManager.default.contentsOfDirectory(atPath: dir) == [(file as NSString).lastPathComponent], "leaves no temporary files")

// Only regular files are replaced.
let alias = dir + "/링크.excalidraw"
symlink(file, alias)
var refused = false
do { _ = try FileStore.write(alias, expected: try FileStore.read(alias), bytes: edited) } catch { refused = true }
check(refused, "refuses to replace a symbolic link")

// Unreadable files are errors, not missing files.
chmod(file, 0o000)
var unreadable = false
do { _ = try FileStore.read(file) } catch { unreadable = true }
chmod(file, 0o644)
check(unreadable || getuid() == 0, "permission errors surface")

print("FileStore: all checks passed")

import Foundation

/// Disk access for documents. A write publishes new bytes only while the file
/// still holds the bytes the editor last read.
enum FileStore {
  struct Failure: LocalizedError, Sendable {
    let errorDescription: String?
    init(_ message: String) { errorDescription = message }
    static func posix(_ call: String, _ path: String, _ code: Int32 = errno) -> Failure {
      Failure("\(String(cString: strerror(code))) (\(call) \(path))")
    }
  }

  /// Returns nil when the file does not exist.
  static func read(_ path: String) throws -> Data? {
    let fd = open(path, O_RDONLY)
    if fd < 0 {
      if errno == ENOENT { return nil }
      throw Failure.posix("open", path)
    }
    defer { close(fd) }
    var data = Data()
    var buffer = [UInt8](repeating: 0, count: 1 << 16)
    while true {
      let count = Darwin.read(fd, &buffer, buffer.count)
      if count < 0 { throw Failure.posix("read", path) }
      if count == 0 { return data }
      data.append(buffer, count: count)
    }
  }

  static func matches(_ current: Data?, _ expected: Data?) -> Bool {
    guard let current else { return expected == nil }
    return expected == current
  }

  struct Identity: Equatable, Sendable { let device: dev_t; let inode: ino_t }

  /// Returns nil when the path does not exist.
  static func identity(_ path: String) throws -> Identity? {
    var info = stat()
    if stat(path, &info) != 0 {
      if errno == ENOENT { return nil }
      throw Failure.posix("stat", path)
    }
    return Identity(device: info.st_dev, inode: info.st_ino)
  }

  /// Keep the original intact until the completed sibling file is ready to publish.
  static func write(_ path: String, expected: Data?, bytes: Data) throws -> Bool {
    guard matches(try read(path), expected) else { return false }
    let directory = (path as NSString).deletingLastPathComponent
    let temporary = (directory as NSString).appendingPathComponent(".local-diagram-" + UUID().uuidString.lowercased())
    var mode: mode_t = 0o600
    if expected != nil {
      var info = stat()
      if lstat(path, &info) != 0 { throw Failure.posix("lstat", path) }
      if info.st_mode & S_IFMT != S_IFREG { throw Failure("일반 파일만 교체할 수 있습니다.") }
      mode = info.st_mode & 0o777
    }
    let fd = open(temporary, O_WRONLY | O_CREAT | O_EXCL, mode)
    if fd < 0 { throw Failure.posix("open", temporary) }
    defer { unlink(temporary) }
    do {
      defer { close(fd) }
      try bytes.withUnsafeBytes { raw in
        var offset = 0
        while offset < raw.count {
          let written = Darwin.write(fd, raw.baseAddress! + offset, raw.count - offset)
          if written < 0 { throw Failure.posix("write", temporary) }
          offset += written
        }
      }
      if expected != nil, fchmod(fd, mode) != 0 { throw Failure.posix("chmod", temporary) }
      if fsync(fd) != 0 { throw Failure.posix("fsync", temporary) }
    }
    guard matches(try read(path), expected) else { return false }
    if expected == nil {
      // Linking fails without replacing a file created after our last read.
      if Darwin.link(temporary, path) != 0 {
        if errno == EEXIST { return false }
        throw Failure.posix("link", path)
      }
    } else if Darwin.rename(temporary, path) != 0 {
      throw Failure.posix("rename", path)
    }
    return true
  }
}

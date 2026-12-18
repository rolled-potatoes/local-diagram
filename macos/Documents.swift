import AppKit
import WebKit

struct EditorFailure: LocalizedError {
  let errorDescription: String?
  init(_ message: String) { errorDescription = message }
}

final class Document {
  let id: Int
  var title: String?
  var file: String?
  var original: Data?
  var placeholder: Bool
  init(id: Int, title: String?, file: String? = nil, original: Data? = nil, placeholder: Bool = false) {
    self.id = id; self.title = title; self.file = file; self.original = original; self.placeholder = placeholder
  }
}

enum Target { case none, path(String), id(Int) }

/// Document lifecycle for the single editor window. The web page renders and
/// edits; this controller owns files, tabs, and the order of file operations.
@MainActor
final class Documents: NSObject {
  weak var window: NSWindow?
  var web: EditorWebView!
  private(set) var ready = false, busy = false, closing = false
  private var documentID = 1, untitledNumber = 1
  private var active: Document
  private var documents: [Document]
  private var queue: [(name: String, target: Target)] = []

  override init() {
    active = Document(id: 1, title: "제목 없음", placeholder: true)
    documents = [active]
  }

  // MARK: Editor requests

  @discardableResult
  func editor(_ name: String, _ args: Any...) async throws -> Any? {
    let answer = try await web.callAsyncJavaScript("return await window.__localDiagramRequest(name, args)",
      arguments: ["name": name, "args": args.map { $0 is NSNull ? NSNull() : $0 }], in: nil, contentWorld: .page)
    guard let answer = answer as? [String: Any] else { throw EditorFailure("편집기가 응답하지 않았습니다.") }
    if let error = answer["error"] as? String { throw EditorFailure(error) }
    return answer["value"]
  }
  private func dirty(_ doc: Document) async throws -> Bool { try await editor("dirty", doc.id) as? Bool ?? false }
  private func clean(_ doc: Document) async throws -> Bool { !(try await dirty(doc)) }
  private func ask(_ title: String, _ detail: String, _ choices: [String]...) async throws -> String {
    try await editor("ask", title, detail, [["cancel", "취소"]] + choices) as? String ?? "cancel"
  }
  private func notice(_ message: String) async throws { try await editor("notice", message) }

  // Disk work runs off the main thread so a slow or offline volume cannot freeze the window.
  private func off<T: Sendable>(_ work: @escaping @Sendable () throws -> T) async throws -> T {
    try await Task.detached(priority: .userInitiated) { try work() }.value
  }
  private func read(_ path: String) async throws -> Data? { try await off { try FileStore.read(path) } }

  /// Gives up on the page (its process ended) so a quit request is no longer routed through it.
  func abandon() {
    closing = true
    queue.removeAll()
  }

  private func errorAt(_ location: String, _ error: Error) -> Error {
    EditorFailure(location + "\n" + error.localizedDescription)
  }

  // MARK: Messages from the page

  func received(_ body: Any) {
    guard let message = body as? [String: Any], let type = message["type"] as? String else { return }
    if type == "ready" {
      ready = true
      pump()
    } else if type == "command", let name = message["name"] as? String, !busy {
      if ["new", "open", "save", "copy", "trash"].contains(name) { enqueue(name) }
      else if ["select-tab", "close-tab"].contains(name), let id = (message["id"] as? NSNumber)?.intValue,
              documents.contains(where: { $0.id == id }) { enqueue(name, .id(id)) }
    }
  }

  // MARK: Documents

  private func replace(_ doc: Document, _ target: String?, _ bytes: Data?) async throws {
    if let target, bytes == nil { throw errorAt(target, EditorFailure("파일을 찾을 수 없습니다.")) }
    do {
      let text: Any = bytes.map { String(decoding: $0, as: UTF8.self) } ?? NSNull()
      try await editor("replace", doc.id, text)
    } catch { throw errorAt(target ?? "새 도식", error) }
    doc.file = target
    doc.original = bytes
    doc.placeholder = false
  }

  private func syncTabs() async throws {
    window?.representedFilename = active.file ?? ""
    let tabs: [[String: Any]] = documents.map { ["id": $0.id, "file": $0.file ?? NSNull(), "title": $0.title ?? NSNull()] }
    try await editor("tabs", tabs, active.id)
  }

  private func activate(_ doc: Document) async throws {
    if doc === active { return }
    try await editor("select", doc.id)
    active = doc
  }

  @discardableResult
  private func addDocument(_ target: String? = nil, _ bytes: Data? = nil, placeholder: Bool = false) async throws -> Document {
    documentID += 1
    var title: String? = nil
    if target == nil { untitledNumber += 1; title = "제목 없음 \(untitledNumber)" }
    let doc = Document(id: documentID, title: title)
    try await replace(doc, target, bytes)
    doc.placeholder = placeholder
    documents.append(doc)
    try await activate(doc)
    return doc
  }

  private func findOpen(_ target: String) async throws -> Document? {
    if let exact = documents.first(where: { $0.file == target }) { return exact }
    let candidates = documents.filter { $0.file != nil }
    if candidates.isEmpty { return nil }
    let files = candidates.map { $0.file! }
    let match = try await off { () throws -> Int? in
      guard let identity = try FileStore.identity(target) else { return nil }
      for (index, file) in files.enumerated() {
        var info = stat()
        if stat(file, &info) == 0 {
          if FileStore.Identity(device: info.st_dev, inode: info.st_ino) == identity { return index }
        } else if ![ENOENT, ENOTDIR, EACCES, EPERM].contains(errno) {
          // An inaccessible background document must not prevent other file operations.
          throw FileStore.Failure.posix("stat", file)
        }
      }
      return nil
    }
    return match.map { candidates[$0] }
  }

  private func openFile(_ target: String) async throws {
    if let existing = try await findOpen(target) {
      try await activate(existing)
      try await syncTabs()
      _ = try await reconcile(existing)
      return
    }
    let bytes = try await read(target)
    if active.placeholder, try await clean(active) { try await replace(active, target, bytes) }
    else { try await addDocument(target, bytes) }
  }

  private func chooseDestination(_ doc: Document, copy: Bool) async throws -> String? {
    guard let window else { return nil }
    let panel = NSSavePanel()
    panel.title = copy ? "다른 이름으로 저장" : "도식 저장"
    panel.allowedContentTypes = [.excalidraw]
    if let file = doc.file {
      let url = URL(fileURLWithPath: file)
      panel.directoryURL = url.deletingLastPathComponent()
      panel.nameFieldStringValue = url.deletingPathExtension().lastPathComponent + " 사본.excalidraw"
    } else {
      panel.nameFieldStringValue = (doc.title ?? "제목 없음") + ".excalidraw"
    }
    guard await panel.beginSheetModal(for: window) == .OK, let url = panel.url else { return nil }
    let filePath = url.path
    if url.pathExtension.lowercased() != "excalidraw" { throw errorAt(filePath, EditorFailure(".excalidraw 확장자를 사용하세요.")) }
    if let opened = try await findOpen(filePath) {
      let message = opened === doc ? "현재 문서와 다른 사본 위치를 선택하세요." : "다른 탭에서 열려 있는 파일입니다. 다른 위치를 선택하세요."
      throw errorAt(filePath, EditorFailure(message))
    }
    return filePath
  }

  @discardableResult
  private func save(_ doc: Document, copy: Bool = false) async throws -> Bool {
    let file = doc.file, original = doc.original
    let chosen: String?
    if let file, !copy { chosen = file } else { chosen = try await chooseDestination(doc, copy: copy) }
    guard let target = chosen else { return false }
    let expected = target == file ? original : try await read(target)
    // Never publish anything but the editor's serialized scene.
    guard let content = try await editor("snapshot", doc.id) as? String, !content.isEmpty else {
      throw errorAt(target, EditorFailure("편집기에서 도식 내용을 받지 못했습니다."))
    }
    let bytes = Data(content.utf8)
    let written: Bool
    do { written = try await off { try FileStore.write(target, expected: expected, bytes: bytes) } } catch { throw errorAt(target, error) }
    if written {
      doc.file = target
      doc.original = bytes
      doc.placeholder = false
      try await editor("saved", doc.id, content)
      return true
    }
    if target == file { return try await reconcile(doc, saving: true) }
    throw errorAt(target, EditorFailure("저장 중 대상 파일이 바뀌었습니다. 다시 위치를 선택하세요."))
  }

  private func reconcile(_ doc: Document, saving: Bool = false) async throws -> Bool {
    guard let file = doc.file else { return false }
    let current = try await read(file)
    if FileStore.matches(current, doc.original) { return false }
    guard let current else {
      let answer = try await ask("현재 경로에서 파일을 찾을 수 없습니다", file, ["copy", "다른 이름으로 저장…"])
      return answer == "copy" ? try await save(doc, copy: true) : false
    }
    if try await clean(doc) {
      try await replace(doc, file, current)
      try await notice("디스크의 최신 도식을 열었습니다.")
      return saving
    }
    let answer = try await ask("디스크와 내 편집이 모두 변경되었습니다", file,
      ["copy", "내 편집을 다른 이름으로 저장"], ["disk", "디스크본 열기…"])
    if answer == "copy" { return try await save(doc, copy: true) }
    if answer == "disk", try await ask("내 편집을 폐기하고 디스크본을 열까요?", file, ["discard", "폐기하고 열기"]) == "discard" {
      try await replace(doc, file, try await read(file))
      try await notice("디스크의 최신 도식을 열었습니다.")
    }
    return false
  }

  private func mayLeave(_ doc: Document) async throws -> Bool {
    if try await clean(doc) { return true }
    let answer = try await ask("변경 사항을 저장할까요?", doc.file ?? doc.title ?? "", ["discard", "폐기"], ["save", "저장"])
    if answer == "discard" { return true }
    return answer == "save" ? try await save(doc) : false
  }

  private func removeDocument(_ doc: Document) async throws {
    guard let index = documents.firstIndex(where: { $0 === doc }) else { return }
    let wasActive = doc === active
    if wasActive {
      let next = index + 1 < documents.count ? documents[index + 1] : index > 0 ? documents[index - 1] : nil
      if let next { try await activate(next) } else { try await addDocument(placeholder: true) }
    }
    documents.removeAll { $0 === doc }
    try await editor("remove", doc.id)
    if wasActive, active.file != nil {
      try await syncTabs()
      _ = try await reconcile(active)
    }
  }

  private func run(_ name: String, _ target: Target) async throws {
    let doc = active
    switch name {
    case "open":
      if case .path(let path) = target { return try await openFile(path) }
      guard let window else { return }
      let panel = NSOpenPanel()
      panel.allowsMultipleSelection = true
      panel.canChooseDirectories = false
      panel.allowedContentTypes = [.excalidraw]
      if await panel.beginSheetModal(for: window) == .OK {
        queue.insert(contentsOf: panel.urls.map { (name: "open", target: Target.path($0.path)) }, at: 0)
      }
    case "new":
      try await addDocument()
    case "select-tab":
      if case .id(let id) = target, let selected = documents.first(where: { $0.id == id }), selected !== active {
        try await activate(selected)
        try await syncTabs()
        _ = try await reconcile(selected)
      }
    case "focus":
      _ = try await reconcile(doc)
    case "save", "copy":
      try await save(doc, copy: name == "copy")
    case "trash":
      guard let file = doc.file else { return }
      let isDirty = try await dirty(doc)
      let detail = isDirty ? file + "\n저장하지 않은 캔버스 편집도 폐기합니다." : file
      let answer = try await ask("이 파일을 휴지통으로 이동할까요?", detail, ["trash", isDirty ? "편집 폐기 및 이동" : "휴지통으로 이동"])
      guard answer == "trash" else { return }
      guard let current = try await read(file) else { throw errorAt(file, EditorFailure("파일을 찾을 수 없습니다.")) }
      if !FileStore.matches(current, doc.original) { _ = try await reconcile(doc); return }
      do { try FileManager.default.trashItem(at: URL(fileURLWithPath: file), resultingItemURL: nil) }
      catch { throw errorAt(file, error) }
      try await removeDocument(doc)
      try await notice("파일을 휴지통으로 이동했습니다.")
    case "close-tab":
      var selected: Document? = doc
      if case .id(let id) = target { selected = documents.first { $0.id == id } }
      if let selected, try await mayLeave(selected) { try await removeDocument(selected) }
    case "close":
      for item in [doc] + documents.filter({ $0 !== doc }) {
        if !(try await mayLeave(item)) { return }
      }
      closing = true
      window?.close()
    default:
      break
    }
  }

  // MARK: Queue

  func enqueue(_ name: String, _ target: Target = .none) {
    if closing || (name == "focus" && (busy || !ready)) || (name == "close" && queue.contains { $0.name == "close" }) { return }
    queue.append((name, target))
    pump()
  }

  private func pump() {
    guard ready, !busy, !closing else { return }
    busy = true
    Task { @MainActor in
      defer { busy = false }
      while !queue.isEmpty, !closing {
        let (name, target) = queue.removeFirst()
        var locked = false
        do {
          // A focus change without a disk change must leave an active IME alone.
          if name == "focus" {
            guard let file = active.file else { continue }
            if FileStore.matches(try await read(file), active.original) { continue }
          }
          try await editor("lock")
          locked = true
          try await run(name, target)
        } catch {
          _ = try? await editor("ask", "파일 작업을 완료하지 못했습니다", error.localizedDescription, [["ok", "확인"]])
        }
        if locked, !closing {
          _ = try? await syncTabs()
          _ = try? await editor("unlock")
        }
      }
    }
  }
}

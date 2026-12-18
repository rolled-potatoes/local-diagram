import AppKit
import UniformTypeIdentifiers
import WebKit

let editorOrigin = "diagram://editor"

/// Serves the bundled editor from `Resources/dist` under `diagram://editor/`.
final class EditorAssets: NSObject, WKURLSchemeHandler {
  let root: URL
  init(root: URL) { self.root = root.standardizedFileURL }

  private static let types = [
    "html": "text/html", "js": "text/javascript", "mjs": "text/javascript", "css": "text/css",
    "json": "application/json", "wasm": "application/wasm", "svg": "image/svg+xml", "png": "image/png",
    "woff2": "font/woff2", "woff": "font/woff", "ttf": "font/ttf",
  ]

  func webView(_ webView: WKWebView, start task: WKURLSchemeTask) {
    let url = task.request.url!
    let target = root.appendingPathComponent(url.path).standardizedFileURL
    guard url.host == "editor", target.path.hasPrefix(root.path + "/"), let data = FileManager.default.contents(atPath: target.path) else {
      task.didReceive(HTTPURLResponse(url: url, statusCode: 403, httpVersion: "HTTP/1.1", headerFields: [:])!)
      task.didFinish()
      return
    }
    let type = Self.types[target.pathExtension.lowercased()] ?? "application/octet-stream"
    task.didReceive(HTTPURLResponse(url: url, statusCode: 200, httpVersion: "HTTP/1.1",
      headerFields: ["Content-Type": type, "Content-Length": String(data.count)])!)
    task.didReceive(data)
    task.didFinish()
  }

  func webView(_ webView: WKWebView, stop task: WKURLSchemeTask) {}
}

/// `window.desktop` for the editor page: the same contract the editor used with Electron's preload.
let bridgeScript = """
(() => {
  let listener;
  const post = message => window.webkit.messageHandlers.desktop.postMessage(message);
  Object.defineProperty(window, 'desktop', { value: Object.freeze({
    ready: () => post({ type: 'ready' }),
    command: (name, id) => post({ type: 'command', name, id: id ?? null }),
    onRequest: callback => { listener = callback; },
  }) });
  Object.defineProperty(window, '__localDiagramRequest', { value: async (name, args) => {
    try { return { value: await listener(name, ...args) }; }
    catch (error) { return { error: String(error?.message || error) }; }
  } });
})();
"""

/// Blocks every remote request as defense in depth behind the page CSP.
let networkRules = """
[{"trigger":{"url-filter":"^https?://"},"action":{"type":"block"}},
 {"trigger":{"url-filter":"^wss?://"},"action":{"type":"block"}},
 {"trigger":{"url-filter":"^ftp://"},"action":{"type":"block"}}]
"""

final class EditorWebView: WKWebView {
  /// Returns true when the key event was a document shortcut and must not reach the page.
  var shortcut: ((NSEvent) -> Bool)?

  // WebKit sends key equivalents to the page before the menu. Route document
  // shortcuts first so Excalidraw's own Cmd+S and Cmd+O handlers never run.
  override func performKeyEquivalent(with event: NSEvent) -> Bool {
    if let shortcut, shortcut(event) { return true }
    return super.performKeyEquivalent(with: event)
  }

  // Electron showed no browser context menu (Reload, Inspect...); Excalidraw draws its own.
  override func willOpenMenu(_ menu: NSMenu, with event: NSEvent) {
    menu.removeAllItems()
  }

  var composing: Bool { (self as AnyObject).hasMarkedText?() ?? false }
}

/// Maps a key event to a document command, as the Electron build did.
func documentCommand(for event: NSEvent) -> String? {
  let flags = event.modifierFlags.intersection(.deviceIndependentFlagsMask)
  guard event.type == .keyDown, flags.contains(.command), !flags.contains(.control), !flags.contains(.option) else { return nil }
  var key = event.charactersIgnoringModifiers?.lowercased() ?? ""
  if !(key.count == 1 && key.first!.isASCII && key.first!.isLetter) {
    // Non-Latin input sources: fall back to the physical key.
    key = [0x2D: "n", 0x1F: "o", 0x01: "s", 0x0D: "w", 0x0C: "q"][event.keyCode] ?? ""
  }
  if flags.contains(.shift) { return ["s": "copy", "w": "close"][key] }
  return ["n": "new", "o": "open", "s": "save", "w": "close-tab", "q": "close"][key]
}

extension UTType {
  static let excalidraw = UTType(importedAs: "com.excalidraw.scene", conformingTo: .json)
}

import AppKit
import WebKit

/// Forwards page messages without the content controller retaining the app.
final class MessageProxy: NSObject, WKScriptMessageHandler {
  weak var target: AppDelegate?
  init(_ target: AppDelegate) { self.target = target }
  func userContentController(_ controller: WKUserContentController, didReceive message: WKScriptMessage) {
    MainActor.assumeIsolated { target?.received(message) }
  }
}

@MainActor
final class AppDelegate: NSObject, NSApplicationDelegate, NSWindowDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
  let documents = Documents()
  var window: NSWindow!
  var web: EditorWebView!
  private var titleObservation: NSKeyValueObservation?
  private var loaded = false
  private var downloads: [ObjectIdentifier: (temporary: URL, target: URL)] = [:]

  func received(_ message: WKScriptMessage) {
    // Only the bundled editor's main frame may drive document operations.
    let origin = message.frameInfo.securityOrigin
    guard message.webView === web, message.frameInfo.isMainFrame, origin.protocol == "diagram", origin.host == "editor", origin.port == 0 else { return }
    documents.received(message.body)
  }

  func applicationWillFinishLaunching(_ notification: Notification) {
    NSApp.mainMenu = makeMenu()
  }

  func applicationDidFinishLaunching(_ notification: Notification) {
    let configuration = WKWebViewConfiguration()
    let dist = Bundle.main.resourceURL!.appendingPathComponent("dist")
    configuration.setURLSchemeHandler(EditorAssets(root: dist), forURLScheme: "diagram")
    configuration.userContentController.addUserScript(WKUserScript(source: bridgeScript, injectionTime: .atDocumentStart, forMainFrameOnly: true))
    configuration.userContentController.add(MessageProxy(self), name: "desktop")
    if #available(macOS 14.0, *) {
      // Electron ran with backgroundThrottling disabled; keep file requests answered while hidden.
      configuration.preferences.inactiveSchedulingPolicy = .none
    }

    window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1200, height: 800),
      styleMask: [.titled, .closable, .miniaturizable, .resizable], backing: .buffered, defer: false)
    window.minSize = NSSize(width: 720, height: 500)
    window.backgroundColor = .white
    window.isReleasedWhenClosed = false
    window.title = "Local Diagram"
    window.collectionBehavior.insert(.fullScreenPrimary)
    window.delegate = self
    web = EditorWebView(frame: window.contentView!.bounds, configuration: configuration)
    web.autoresizingMask = [.width, .height]
    web.navigationDelegate = self
    web.uiDelegate = self
    web.shortcut = { [unowned self] event in
      guard let command = documentCommand(for: event), !web.composing else { return false }
      if !documents.busy, !event.isARepeat { documents.enqueue(command) }
      return true
    }
    #if AUTOMATION
    Automation.start(self)
    #endif
    window.contentView!.addSubview(web)
    titleObservation = web.observe(\.title, options: [.new]) { [weak self] web, _ in
      MainActor.assumeIsolated { if let title = web.title, !title.isEmpty { self?.window.title = title } }
    }
    documents.window = window
    documents.web = web
    window.center()
    window.makeKeyAndOrderFront(nil)
    NSApp.activate(ignoringOtherApps: true)

    WKContentRuleListStore.default().compileContentRuleList(forIdentifier: "local-diagram-offline", encodedContentRuleList: networkRules) { [weak self] rules, error in
      guard let self else { return }
      guard let rules else {
        // Without the network block the editor must not load.
        fail("편집기를 시작하지 못했습니다", error?.localizedDescription ?? "네트워크 차단 규칙을 준비하지 못했습니다.")
        return
      }
      configuration.userContentController.add(rules)
      web.load(URLRequest(url: URL(string: editorOrigin + "/index.html")!))
    }
  }

  // Launch Services can deliver documents before the editor is ready; the queue waits for it.
  func application(_ application: NSApplication, open urls: [URL]) {
    window?.makeKeyAndOrderFront(nil)
    for url in urls where url.isFileURL { documents.enqueue("open", .path(url.path)) }
  }

  func applicationShouldTerminate(_ sender: NSApplication) -> NSApplication.TerminateReply {
    if documents.closing || !documents.ready { return .terminateNow }
    documents.enqueue("close")
    return .terminateCancel
  }

  func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }

  func windowShouldClose(_ sender: NSWindow) -> Bool {
    if documents.closing || !documents.ready { return true }
    documents.enqueue("close")
    return false
  }

  func windowDidBecomeKey(_ notification: Notification) { documents.enqueue("focus") }

  // MARK: Web content policy

  func webView(_ webView: WKWebView, decidePolicyFor action: WKNavigationAction, decisionHandler: @escaping @MainActor (WKNavigationActionPolicy) -> Void) {
    let initial = !loaded && action.targetFrame?.isMainFrame == true && action.request.url?.absoluteString == editorOrigin + "/index.html"
    // Excalidraw saves library and image exports as <a download> links to in-page data.
    let pageDownload = loaded && action.shouldPerformDownload && ["blob", "data"].contains(action.request.url?.scheme ?? "")
    decisionHandler(initial ? .allow : pageDownload ? .download : .cancel)
  }

  func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) {
    download.delegate = self
  }

  // MARK: Files chosen or saved by the page (image insert, library import/export)

  func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping @MainActor ([URL]?) -> Void) {
    let panel = NSOpenPanel()
    panel.allowsMultipleSelection = parameters.allowsMultipleSelection
    panel.canChooseDirectories = false
    panel.beginSheetModal(for: window) { response in
      MainActor.assumeIsolated { completionHandler(response == .OK ? panel.urls : nil) }
    }
  }

  func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping @MainActor (URL?) -> Void) {
    let panel = NSSavePanel()
    panel.nameFieldStringValue = suggestedFilename
    panel.beginSheetModal(for: window) { [weak self] result in
      MainActor.assumeIsolated {
        guard let self, result == .OK, let target = panel.url else { return completionHandler(nil) }
        // WebKit refuses an existing destination; write beside it and replace once complete.
        let temporary = FileManager.default.temporaryDirectory.appendingPathComponent("local-diagram-" + UUID().uuidString)
        self.downloads[ObjectIdentifier(download)] = (temporary, target)
        completionHandler(temporary)
      }
    }
  }

  func downloadDidFinish(_ download: WKDownload) {
    guard let (temporary, target) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
    do {
      if FileManager.default.fileExists(atPath: target.path) {
        _ = try FileManager.default.replaceItemAt(target, withItemAt: temporary)
      } else {
        try FileManager.default.moveItem(at: temporary, to: target)
      }
    } catch {
      try? FileManager.default.removeItem(at: temporary)
      report("파일을 저장하지 못했습니다", target.path + "\n" + error.localizedDescription)
    }
  }

  func download(_ download: WKDownload, didFailWithError error: Error, resumeData: Data?) {
    guard let (temporary, target) = downloads.removeValue(forKey: ObjectIdentifier(download)) else { return }
    try? FileManager.default.removeItem(at: temporary)
    report("파일을 저장하지 못했습니다", target.path + "\n" + error.localizedDescription)
  }

  private func report(_ title: String, _ detail: String) {
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = detail
    alert.beginSheetModal(for: window)
  }

  private func fail(_ title: String, _ detail: String) {
    documents.abandon()
    let alert = NSAlert()
    alert.messageText = title
    alert.informativeText = detail
    alert.runModal()
    NSApp.terminate(nil)
  }

  func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) { loaded = true }

  func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration, for action: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? { nil }

  func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping @MainActor (WKPermissionDecision) -> Void) {
    decisionHandler(.deny)
  }

  func webViewWebContentProcessDidTerminate(_ webView: WKWebView) {
    // Unsaved canvas state lived in the terminated page; report it rather than silently reloading.
    fail("편집기 프로세스가 종료되었습니다", "저장하지 않은 편집은 복구할 수 없습니다. 앱을 다시 실행하세요.")
  }

  // MARK: Menu

  @objc private func menuCommand(_ sender: NSMenuItem) {
    if !documents.busy, let name = sender.representedObject as? String { documents.enqueue(name) }
  }

  private func makeMenu() -> NSMenu {
    func item(_ title: String, _ action: Selector?, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let item = NSMenuItem(title: title, action: action, keyEquivalent: key)
      item.keyEquivalentModifierMask = modifiers
      return item
    }
    func command(_ title: String, _ name: String, _ key: String = "", _ modifiers: NSEvent.ModifierFlags = .command) -> NSMenuItem {
      let entry = item(title, #selector(menuCommand(_:)), key, modifiers)
      entry.target = self
      entry.representedObject = name
      return entry
    }
    func submenu(_ title: String, _ items: [NSMenuItem]) -> NSMenuItem {
      let menu = NSMenu(title: title)
      items.forEach(menu.addItem)
      let holder = NSMenuItem(title: title, action: nil, keyEquivalent: "")
      holder.submenu = menu
      return holder
    }
    let name = "Local Diagram"
    let main = NSMenu()
    main.addItem(submenu(name, [
      item("\(name)에 관하여", #selector(NSApplication.orderFrontStandardAboutPanel(_:))), .separator(),
      item("\(name) 가리기", #selector(NSApplication.hide(_:)), "h"),
      item("기타 가리기", #selector(NSApplication.hideOtherApplications(_:)), "h", [.command, .option]),
      item("모두 보기", #selector(NSApplication.unhideAllApplications(_:))), .separator(),
      item("\(name) 종료", #selector(NSApplication.terminate(_:)), "q"),
    ]))
    main.addItem(submenu("파일", [
      command("새 도식", "new", "n"), command("열기…", "open", "o"),
      command("저장", "save", "s"), command("다른 이름으로 저장…", "copy", "s", [.command, .shift]), .separator(),
      command("파일을 휴지통으로 이동…", "trash"), .separator(),
      command("탭 닫기", "close-tab", "w"), command("창 닫기", "close", "w", [.command, .shift]),
    ]))
    main.addItem(submenu("편집", [
      item("실행 취소", Selector(("undo:")), "z"), item("실행 복귀", Selector(("redo:")), "z", [.command, .shift]), .separator(),
      item("오려두기", #selector(NSText.cut(_:)), "x"), item("복사하기", #selector(NSText.copy(_:)), "c"),
      item("붙여넣기", #selector(NSText.paste(_:)), "v"), item("삭제", #selector(NSText.delete(_:))),
      item("모두 선택", #selector(NSText.selectAll(_:)), "a"),
    ]))
    let windowMenu = submenu("윈도우", [
      item("최소화", #selector(NSWindow.performMiniaturize(_:)), "m"), item("확대/축소", #selector(NSWindow.performZoom(_:))), .separator(),
      item("모두 앞으로 가져오기", #selector(NSApplication.arrangeInFront(_:))),
    ])
    main.addItem(windowMenu)
    NSApp.windowsMenu = windowMenu.submenu
    return main
  }
}

MainActor.assumeIsolated {
  let app = NSApplication.shared
  let delegate = AppDelegate()
  app.delegate = delegate
  app.setActivationPolicy(.regular)
  app.run()
}

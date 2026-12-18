#if AUTOMATION
import AppKit
import WebKit

/// Test-only control channel (built with `-D AUTOMATION`, never in release builds).
/// Reads one JSON request per stdin line and answers one JSON line on stdout:
/// `{"id":1,"js":"return document.title"}` evaluates an async function body in the page,
/// `{"id":2,"window":true}` returns the window number and the page origin on screen.
@MainActor
enum Automation {
  static func start(_ app: AppDelegate) {
    Thread.detachNewThread {
      while let line = readLine() {
        guard let data = line.data(using: .utf8),
              let request = try? JSONSerialization.jsonObject(with: data) as? [String: Any],
              let id = request["id"] as? Int else { continue }
        let script = request["js"] as? String
        DispatchQueue.main.async {
          MainActor.assumeIsolated {
            if request["window"] != nil {
              // Web content origin in global display coordinates (top-left origin), for real input events.
              let content = app.window.convertToScreen(app.web.convert(app.web.bounds, to: nil))
              let top = NSScreen.screens[0].frame.maxY - content.maxY
              return reply(id, ["value": ["number": app.window.windowNumber, "x": content.minX, "y": top]])
            }
            guard let script else { return reply(id, ["error": "missing js"]) }
            Task { @MainActor in
              do {
                let value = try await app.web.callAsyncJavaScript(script, arguments: [:], in: nil, contentWorld: .page)
                reply(id, ["value": value ?? NSNull()])
              } catch {
                reply(id, ["error": String(describing: error)])
              }
            }
          }
        }
      }
    }
  }

  static func reply(_ id: Int, _ body: [String: Any]) {
    var body = body
    body["id"] = id
    if let data = try? JSONSerialization.data(withJSONObject: body, options: [.fragmentsAllowed]), let text = String(data: data, encoding: .utf8) {
      print("AUTOMATION " + text)
      fflush(stdout)
    }
  }
}
#endif

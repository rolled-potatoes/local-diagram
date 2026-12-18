// Real input for native end-to-end checks.
//   input drag x1 y1 x2 y2   left-button drag in global display points
//   input click x y
//   input source <id>        select a keyboard input source, e.g. com.apple.keylayout.ABC
import Carbon
import CoreGraphics
import Foundation

let args = CommandLine.arguments.dropFirst().map { $0 }
func post(_ type: CGEventType, _ point: CGPoint) {
  CGEvent(mouseEventSource: nil, mouseType: type, mouseCursorPosition: point, mouseButton: .left)!.post(tap: .cghidEventTap)
  usleep(12_000)
}
switch args.first {
case "drag":
  let v = args.dropFirst().compactMap(Double.init)
  let from = CGPoint(x: v[0], y: v[1]), to = CGPoint(x: v[2], y: v[3])
  post(.mouseMoved, from)
  post(.leftMouseDown, from)
  for step in 1...10 {
    let t = Double(step) / 10
    post(.leftMouseDragged, CGPoint(x: from.x + (to.x - from.x) * t, y: from.y + (to.y - from.y) * t))
  }
  post(.leftMouseUp, to)
case "click":
  let v = args.dropFirst().compactMap(Double.init)
  let point = CGPoint(x: v[0], y: v[1])
  post(.mouseMoved, point)
  post(.leftMouseDown, point)
  post(.leftMouseUp, point)
case "source":
  let filter = [kTISPropertyInputSourceID as String: args[1]] as CFDictionary
  guard let list = TISCreateInputSourceList(filter, false)?.takeRetainedValue() as? [TISInputSource], let source = list.first else {
    FileHandle.standardError.write("input source not found\n".data(using: .utf8)!); exit(1)
  }
  TISSelectInputSource(source)
default:
  FileHandle.standardError.write("usage: input drag|click|source\n".data(using: .utf8)!); exit(2)
}

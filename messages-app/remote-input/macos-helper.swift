import CoreGraphics
import Foundation

let source = CGEventSource(stateID: .hidSystemState)

func postMouse(_ type: CGEventType, at point: CGPoint, button: CGMouseButton) {
    guard let event = CGEvent(mouseEventSource: source, mouseType: type, mouseCursorPosition: point, mouseButton: button) else { return }
    event.post(tap: .cghidEventTap)
}

func mainDisplaySize() -> CGSize {
    let bounds = CGDisplayBounds(CGMainDisplayID())
    return CGSize(width: max(1, bounds.width), height: max(1, bounds.height))
}

func normalizePoint(_ nx: Double, _ ny: Double) -> CGPoint {
    let size = mainDisplaySize()
    let x = min(1.0, max(0.0, nx)) * (size.width - 1.0)
    let y = min(1.0, max(0.0, ny)) * (size.height - 1.0)
    return CGPoint(x: x, y: y)
}

func mouseButton(_ raw: Int) -> CGMouseButton {
    if raw == 1 { return .center }
    if raw == 2 { return .right }
    return .left
}

func windowsVkToMacKey(_ vk: Int) -> CGKeyCode? {
    let map: [Int: CGKeyCode] = [
        8: 51, 9: 48, 13: 36, 16: 56, 17: 59, 18: 58, 19: 62, 20: 57,
        27: 53, 32: 49, 33: 116, 34: 121, 35: 119, 36: 115, 37: 123,
        38: 126, 39: 124, 40: 125, 45: 114, 46: 117, 91: 55, 92: 55,
        93: 55, 112: 122, 113: 120, 114: 99, 115: 118, 116: 96,
        117: 97, 118: 98, 119: 100, 120: 101, 121: 109, 122: 103,
        123: 107, 144: 71, 186: 41, 187: 24, 188: 43, 189: 27,
        190: 47, 191: 44, 192: 50, 219: 33, 220: 42, 221: 30,
        222: 39,
        48: 29, 49: 18, 50: 19, 51: 20, 52: 21, 53: 23, 54: 22,
        55: 26, 56: 28, 57: 25,
        65: 0, 66: 11, 67: 8, 68: 2, 69: 14, 70: 3, 71: 5, 72: 4,
        73: 34, 74: 38, 75: 40, 76: 37, 77: 46, 78: 45, 79: 31,
        80: 35, 81: 12, 82: 15, 83: 1, 84: 17, 85: 32, 86: 9,
        87: 13, 88: 7, 89: 16, 90: 6
    ]
    return map[vk]
}

func handleLine(_ line: String) {
    let parts = line.split(separator: " ").map(String.init)
    guard parts.count >= 2 else { return }
    switch parts[0] {
    case "m":
        guard parts.count >= 3, let nx = Double(parts[1]), let ny = Double(parts[2]) else { return }
        let point = normalizePoint(nx, ny)
        postMouse(.mouseMoved, at: point, button: .left)
    case "d":
        guard let raw = Int(parts[1]) else { return }
        let point = CGEvent(source: nil)?.location ?? .zero
        postMouse(raw == 2 ? .rightMouseDown : (raw == 1 ? .otherMouseDown : .leftMouseDown), at: point, button: mouseButton(raw))
    case "u":
        guard let raw = Int(parts[1]) else { return }
        let point = CGEvent(source: nil)?.location ?? .zero
        postMouse(raw == 2 ? .rightMouseUp : (raw == 1 ? .otherMouseUp : .leftMouseUp), at: point, button: mouseButton(raw))
    case "w":
        guard let delta = Int(parts[1]), let event = CGEvent(scrollWheelEvent2Source: source, units: .pixel, wheelCount: 1, wheel1: Int32(delta), wheel2: 0, wheel3: 0) else { return }
        event.post(tap: .cghidEventTap)
    case "k":
        guard parts.count >= 3, let vk = Int(parts[2]), let key = windowsVkToMacKey(vk) else { return }
        let down = parts[1] == "d"
        if let event = CGEvent(keyboardEventSource: source, virtualKey: key, keyDown: down) {
            event.post(tap: .cghidEventTap)
        }
    case "c":
        guard let code = UInt16(parts[1]), let scalar = UnicodeScalar(Int(code)), let event = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: true) else { return }
        var units = Array(String(Character(scalar)).utf16)
        event.keyboardSetUnicodeString(stringLength: units.count, unicodeString: &units)
        event.post(tap: .cghidEventTap)
        if let up = CGEvent(keyboardEventSource: source, virtualKey: 0, keyDown: false) {
            up.keyboardSetUnicodeString(stringLength: units.count, unicodeString: &units)
            up.post(tap: .cghidEventTap)
        }
    default:
        return
    }
}

print("READY")
fflush(stdout)

while let line = readLine(strippingNewline: true) {
    if line == "quit" { break }
    handleLine(line)
}

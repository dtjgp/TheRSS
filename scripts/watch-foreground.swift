// Watches, without changing anything, whether tests disturb the person at this Mac. Every 100 ms it
// checks whether the tested Electron is in front, in the Dock, or has a visible window. It says
// nothing about the other applications: what the person uses is not recorded.
//
//   swift scripts/watch-foreground.swift <part of the path of the tested Electron> <seconds>
//
// It ends early when its standard input closes. The last line is the summary; exit code 1 means
// that a tested application was in front, in the Dock, or visible.
import AppKit

setvbuf(stdout, nil, _IOLBF, 0)
let arguments = CommandLine.arguments
guard arguments.count == 3, let seconds = Double(arguments[2]) else {
  print("usage: watch-foreground.swift <path part> <seconds>")
  exit(2)
}
let part = arguments[1]
var isEnded = false
Thread.detachNewThread {
  while let _ = readLine() {}
  isEnded = true
}

func path(_ pid: pid_t) -> String {
  var buffer = [CChar](repeating: 0, count: 4096)
  return proc_pidpath(pid, &buffer, 4096) > 0 ? String(cString: buffer) : ""
}
let clock = DateFormatter()
clock.dateFormat = "HH:mm:ss.SSS"
var reported = Set<String>()
func report(_ text: String) {
  if reported.insert(text).inserted { print(clock.string(from: Date()), text) }
}

let end = Date().addingTimeInterval(seconds)
var samples = 0, sampled = 0, inFront = 0, inDock = 0, visible = 0
while !isEnded && Date() < end {
  RunLoop.current.run(until: Date().addingTimeInterval(0.1))
  samples += 1
  if let front = NSWorkspace.shared.frontmostApplication, path(front.processIdentifier).contains(part) {
    inFront += 1
    report("PROBLEM in front: pid \(front.processIdentifier)")
  }
  for app in NSWorkspace.shared.runningApplications
  where app.activationPolicy == .regular && path(app.processIdentifier).contains(part) {
    inDock += 1
    report("PROBLEM in the Dock: pid \(app.processIdentifier)")
  }
  let windows = CGWindowListCopyWindowInfo([.optionOnScreenOnly], kCGNullWindowID) as? [[String: Any]]
  var isRunning = false
  for window in windows ?? [] {
    guard let pid = window[kCGWindowOwnerPID as String] as? pid_t, path(pid).contains(part) else { continue }
    isRunning = true
    let alpha = window[kCGWindowAlpha as String] as? Double ?? 1
    if alpha > 0.01 {
      visible += 1
      report("PROBLEM visible: pid \(pid) alpha \(alpha) \(window[kCGWindowBounds as String] ?? "")")
    }
  }
  if isRunning { sampled += 1 }
}
print("samples \(samples), with a tested window \(sampled); problems: in front \(inFront), in the Dock \(inDock), visible \(visible)")
exit(inFront + inDock + visible == 0 ? 0 : 1)

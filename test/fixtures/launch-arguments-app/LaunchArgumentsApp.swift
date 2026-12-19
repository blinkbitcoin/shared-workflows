// The smallest iOS app that shows what its launch arguments put into
// NSUserDefaults: scripts/self/test-launch-arguments.sh builds it with swiftc
// (no Xcode project), launches it the way the E2E scripts launch an app, and
// reads this one line back with Maestro. React Native's Settings.get on iOS is
// a read of the same NSUserDefaults, so what shows here is what an app reads.
import SwiftUI

@main
struct LaunchArgumentsApp: App {
  var body: some Scene {
    WindowGroup {
      Text(ports())
        .accessibilityIdentifier("ports")
    }
  }

  private func ports() -> String {
    let defaults = UserDefaults.standard
    let value = { (key: String) in defaults.string(forKey: key) ?? "" }
    return "mock=\(value("WORKFLOWS_MOCK_API_PORT")) metro=\(value("WORKFLOWS_METRO_PORT")) js=\(value("RCT_jsLocation"))"
  }
}

// Gloam: the app that carries the Safari extension.
import SwiftUI

@main
struct GloamApp: App {
    @NSApplicationDelegateAdaptor private var delegate: QuitWithWindow

    var body: some Scene {
        Window("Gloam", id: "main") { ContentView() }
            .windowResizability(.contentSize)
            .commandsRemoved()
    }
}

final class QuitWithWindow: NSObject, NSApplicationDelegate {
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
}

// The only window: says whether Gloam is on in Safari, and opens the right settings pane.
import OSLog
import SafariServices
import SwiftUI

private let appID = Bundle.main.bundleIdentifier ?? "gloam"
private let extensionID = appID + ".Extension"
private let log = Logger(subsystem: appID, category: "status")

struct ContentView: View {
    private enum Status { case checking, on, off, unseen }
    @State private var status = Status.checking
    @State private var problem: String?
    @State private var misses = 0

    var body: some View {
        VStack(spacing: 0) {
            Image(nsImage: NSApp.applicationIconImage)
                .resizable()
                .frame(width: 96, height: 96)
                .accessibilityHidden(true)
            Text(headline)
                .font(.title2.weight(.semibold))
                .padding(.top, 10)

            Group {
                if status == .on {
                    Text("Use the Gloam button in Safari’s toolbar to change the theme or switch a site off.")
                        .multilineTextAlignment(.center)
                } else {
                    VStack(alignment: .leading, spacing: 7) {
                        Text("1.  Open Safari’s extension settings.")
                        Text("2.  Tick Gloam in the list.")
                        Text("3.  Choose “Always Allow on Every Website”.")
                    }
                }
            }
            .foregroundStyle(.secondary)
            .padding(.top, 10)

            Button("Open Safari’s Extension Settings", action: openSettings)
                .controlSize(.large)
                .keyboardShortcut(.defaultAction)
                .padding(.top, 20)

            Text(problem ?? "If pages stay light, check that Gloam is allowed on every website.")
                .font(.callout)
                .foregroundStyle(.secondary)
                .multilineTextAlignment(.center)
                .padding(.top, 12)
        }
        .padding(.horizontal, 36)
        .padding(.top, 20)
        .padding(.bottom, 28)
        .frame(width: 420)
        .task {
            // Keep the window honest while the switch is flipped in Safari.
            while !Task.isCancelled {
                await check()
                try? await Task.sleep(for: .seconds(2))
            }
        }
    }

    private var headline: String {
        switch status {
        case .checking: "Gloam"
        case .on: "Gloam is on in Safari"
        case .off: "Turn on Gloam in Safari"
        case .unseen: "Safari can’t see Gloam yet"
        }
    }

    private func check() async {
        let before = status
        do {
            let state = try await SFSafariExtensionManager.stateOfSafariExtension(withIdentifier: extensionID)
            status = state.isEnabled ? .on : .off
            problem = nil
            misses = 0
        } catch {
            // Safari answers "not found" now and then while it rescans its extensions.
            // Believe it only when it keeps saying so; that is not the same as being switched off.
            misses += 1
            if misses >= 6 {
                status = .unseen
                problem = "Quit Safari and open it again. (\(error.localizedDescription))"
                if before != .unseen { log.error("Safari cannot see the extension: \(error, privacy: .public)") }
            }
        }
        if before != status { log.notice("Safari reports the extension as \(String(describing: status), privacy: .public)") }
    }

    private func openSettings() {
        SFSafariApplication.showPreferencesForExtension(withIdentifier: extensionID) { error in
            guard error != nil else { return }
            Task { @MainActor in problem = "Safari didn’t open its settings. Open Safari, then choose Settings and Extensions." }
        }
    }
}

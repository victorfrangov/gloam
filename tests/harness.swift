// Loads the real extension into an off-screen WebKit window (the engine Safari uses), opens pages,
// and saves screenshots. Usage: harness plan.json
import AppKit
import WebKit

@MainActor final class Tab: NSObject, WKWebExtensionTab {
    let web: WKWebView
    weak var owner: Win?
    init(_ web: WKWebView) { self.web = web }
    func window(for context: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { owner }
    func webView(for context: WKWebExtensionContext) -> WKWebView? { web }
    func url(for context: WKWebExtensionContext) -> URL? { web.url }
    func isSelected(for context: WKWebExtensionContext) -> Bool { true }
}
@MainActor final class Win: NSObject, WKWebExtensionWindow {
    var list: [Tab] = []
    func tabs(for context: WKWebExtensionContext) -> [any WKWebExtensionTab] { list }
    func activeTab(for context: WKWebExtensionContext) -> (any WKWebExtensionTab)? { list.last }
}

@MainActor final class Runner: NSObject, WKWebExtensionControllerDelegate, WKNavigationDelegate, WKUIDelegate {
    let plan: [String: Any]
    let controller = WKWebExtensionController(configuration: .nonPersistent())
    var context: WKWebExtensionContext!
    let win = Win()
    var window: NSWindow!
    var finished: CheckedContinuation<String, Never>?

    init(plan: [String: Any]) { self.plan = plan }

    func webExtensionController(_ c: WKWebExtensionController, openWindowsFor e: WKWebExtensionContext) -> [any WKWebExtensionWindow] { [win] }
    func webExtensionController(_ c: WKWebExtensionController, focusedWindowFor e: WKWebExtensionContext) -> (any WKWebExtensionWindow)? { win }
    func webView(_ w: WKWebView, didFinish n: WKNavigation!) { finished?.resume(returning: "ok"); finished = nil }
    func webView(_ w: WKWebView, didFail n: WKNavigation!, withError e: Error) { finished?.resume(returning: "fail: \(e.localizedDescription)"); finished = nil }
    func webView(_ w: WKWebView, didFailProvisionalNavigation n: WKNavigation!, withError e: Error) { finished?.resume(returning: "fail: \(e.localizedDescription)"); finished = nil }

    func say(_ o: [String: Any]) {
        let d = try! JSONSerialization.data(withJSONObject: o, options: [.sortedKeys, .withoutEscapingSlashes])
        print(String(data: d, encoding: .utf8)!); fflush(stdout)
    }

    func makeWeb(_ config: WKWebViewConfiguration, _ size: NSSize) -> WKWebView {
        let web = WKWebView(frame: NSRect(origin: .zero, size: size), configuration: config)
        web.navigationDelegate = self
        web.uiDelegate = self
        // Keep animation frames running even though the window is parked off-screen.
        web.setValue(false, forKey: "windowOcclusionDetectionEnabled")
        window.setContentSize(size)
        window.contentView = web
        window.orderBack(nil)
        return web
    }

    func js(_ web: WKWebView, _ code: String) async -> Any? {
        do { return try await web.callAsyncJavaScript(code, arguments: [:], in: nil, contentWorld: .page) } catch { return "JS error: \((error as NSError).userInfo["WKJavaScriptExceptionMessage"] ?? error.localizedDescription)" }
    }

    func shot(_ web: WKWebView, _ path: String, full: Bool) async {
        let c = WKSnapshotConfiguration()
        c.afterScreenUpdates = true
        if full, let h = await js(web, "return Math.min(document.documentElement.scrollHeight, 6000)") as? Double {
            c.rect = NSRect(x: 0, y: 0, width: web.bounds.width, height: CGFloat(h))
        }
        c.snapshotWidth = NSNumber(value: Double(web.bounds.width))
        guard let img = try? await web.takeSnapshot(configuration: c), let t = img.tiffRepresentation, let r = NSBitmapImageRep(data: t) else { say(["snapshot": "failed", "path": path]); return }
        try? r.representation(using: .png, properties: [:])?.write(to: URL(fileURLWithPath: path))
    }

    func run() async {
        let w = plan["width"] as? Double ?? 1280, h = plan["height"] as? Double ?? 800
        let size = NSSize(width: w, height: h)
        window = NSWindow(contentRect: NSRect(x: -20000, y: -20000, width: w, height: h), styleMask: [.borderless], backing: .buffered, defer: false)
        window.appearance = NSAppearance(named: (plan["appearance"] as? String) == "light" ? .aqua : .darkAqua)
        controller.delegate = self
        do {
            let ext = try await WKWebExtension(resourceBaseURL: URL(fileURLWithPath: plan["ext"] as! String))
            for e in ext.errors { say(["extension": "\(e.localizedDescription)"]) }
            context = WKWebExtensionContext(for: ext)
            context.hasAccessToPrivateData = true // pages use a throwaway data store, which counts as private browsing
            for p in ext.requestedPermissions { context.setPermissionStatus(.grantedExplicitly, for: p) }
            context.setPermissionStatus(.grantedExplicitly, for: WKWebExtension.MatchPattern.allHostsAndSchemes())
            try controller.load(context)
            for e in context.errors { say(["context": "\(e.localizedDescription)"]) }
        } catch { say(["load": "failed: \(error)"]); exit(1) }

        for job in plan["jobs"] as! [[String: Any]] {
            let name = job["name"] as! String
            if let s = job["settings"] as? [String: Any] {
                let page = makeWeb(context.webViewConfiguration!, size)
                page.load(URLRequest(url: context.baseURL.appendingPathComponent("settings/settings.html")))
                _ = await withCheckedContinuation { finished = $0 }
                let d = String(data: try! JSONSerialization.data(withJSONObject: s), encoding: .utf8)!
                let r = await js(page, "await browser.storage.local.set({settings: \(d)}); return 'saved'")
                if (r as? String) != "saved" { say(["job": name, "settings": "\(r ?? "nil")"]) }
            }
            let config: WKWebViewConfiguration
            let url: URL
            if let p = job["page"] as? String {
                config = context.webViewConfiguration!
                url = URL(string: p, relativeTo: context.baseURL)!.absoluteURL
            } else {
                config = WKWebViewConfiguration()
                config.webExtensionController = (job["plain"] as? Bool) == true ? nil : controller
                config.websiteDataStore = .nonPersistent()
                config.applicationNameForUserAgent = "Version/27.0 Safari/605.1.15"
                url = URL(string: job["url"] as! String)!
            }
            let js0 = job["width"] as? Double ?? w, js1 = job["height"] as? Double ?? h
            let web = makeWeb(config, NSSize(width: js0, height: js1))
            let tab = Tab(web); tab.owner = win
            if job["page"] == nil { win.list = [tab]; controller.didOpenTab(tab); controller.didActivateTab(tab, previousActiveTab: nil) }
            let t0 = Date()
            let timeout = DispatchWorkItem { [weak self] in self?.finished?.resume(returning: "timeout"); self?.finished = nil }
            DispatchQueue.main.asyncAfter(deadline: .now() + 25, execute: timeout)
            if job["frames"] != nil { web.setValue(false, forKey: "drawsBackground") }
            web.load(URLRequest(url: url))
            var early: [String] = []
            if let marks = job["frames"] as? [Double] { // screenshots while the page is still loading
                for (i, m) in marks.enumerated() {
                    let left = m - Date().timeIntervalSince(t0)
                    if left > 0 { try? await Task.sleep(for: .seconds(left)) }
                    let p = "\(plan["out"] as! String)/\(name)-f\(i).png"
                    if let img = try? await web.takeSnapshot(configuration: nil), let t = img.tiffRepresentation, let r = NSBitmapImageRep(data: t) {
                        var sum = 0.0, n = 0.0, seen = 0.0
                        for x in stride(from: 4, to: r.pixelsWide, by: r.pixelsWide / 24) { for y in stride(from: 4, to: r.pixelsHigh, by: r.pixelsHigh / 16) { if let c = r.colorAt(x: x, y: y)?.usingColorSpace(.sRGB) { seen += 1; if c.alphaComponent > 0.5 { sum += 0.2126 * c.redComponent + 0.7152 * c.greenComponent + 0.0722 * c.blueComponent; n += 1 } } } }
                        early.append(n < seen / 4 ? "·" : String(format: "%.2f", sum / n)) // · nothing painted yet
                    }; _ = p
                }
            }
            var status = "ok"
            if web.isLoading { status = await withCheckedContinuation { finished = $0 } }
            timeout.cancel()
            try? await Task.sleep(for: .seconds(job["wait"] as? Double ?? 2))
            var out: [String: Any] = ["job": name, "status": status, "seconds": (Date().timeIntervalSince(t0) * 10).rounded() / 10]
            for (i, step) in ((job["steps"] as? [[String: Any]]) ?? []).enumerated() {
                if let code = step["js"] as? String { out[(step["as"] as? String) ?? "js\(i)"] = await js(web, code) ?? NSNull() }
                if let code = step["tab"] as? String, let site = win.list.last?.web { out[(step["as"] as? String) ?? "tab\(i)"] = await js(site, code) ?? NSNull() }
                if let id = step["command"] as? String { if let c = context.commands.first(where: { $0.id == id }) { context.performCommand(c) } else { out["command\(i)"] = "missing" } }
                if let s = step["wait"] as? Double { try? await Task.sleep(for: .seconds(s)) }
                if let p = step["shot"] as? String { await shot(web, "\(plan["out"] as! String)/\(p).png", full: false) }
            }
            if !early.isEmpty { out["brightness"] = early }
            if let dbg = await js(web, "return document.documentElement.getAttribute('data-gloam-debug')") as? String, let d = try? JSONSerialization.jsonObject(with: Data(dbg.utf8)) { out["gloam"] = d }
            if (job["noshot"] as? Bool) != true { await shot(web, "\(plan["out"] as! String)/\(name).png", full: (job["full"] as? Bool) == true) }
            for e in context.errors { out["errors"] = "\(e.localizedDescription)" }
            say(out)
            if job["page"] == nil, (job["keep"] as? Bool) != true { controller.didCloseTab(tab, windowIsClosing: false) }
        }
        exit(0)
    }
}

let app = NSApplication.shared
app.setActivationPolicy(.accessory)
let plan = try! JSONSerialization.jsonObject(with: Data(contentsOf: URL(fileURLWithPath: CommandLine.arguments[1]))) as! [String: Any]
Task { @MainActor in
    let runner = Runner(plan: plan)
    await runner.run()
}
app.run()

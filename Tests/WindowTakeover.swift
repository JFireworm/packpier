import Foundation

@main enum WindowTakeover {
    static func main() async throws {
        var cadence = WindowPolling()
        for expected in [2, 2, 5, 5] {
            precondition(cadence.delay(healthy: true) == .seconds(expected))
        }
        precondition(cadence.delay(healthy: false) == .seconds(2))
        let paused = cadence.pause(healthy: true)
        cadence.wake()
        precondition(paused.isCancelled && cadence.delay(healthy: true) == .seconds(2))
        await paused.value
        let args = CommandLine.arguments
        guard let url = URL(string: args[1]), url.scheme == "ws", url.host == "127.0.0.1" else {
            throw WireError.message("Expected an isolated browser fixture")
        }
        let bundle = try String(contentsOfFile: args[2], encoding: .utf8)
        let page = CDPPage(targetID: "fixture", url: url)
        defer { page.close() }
        page.onBinding = { request in
            guard jsonString(request["plugin"]) == "prism", let id = jsonInt(request["id"]) else { return }
            Task {
                _ = try await page.evaluate("""
                    __packpierResolve(\(id),true,{account:"test",projects:[],threads:[],language:"en",
                    preferences:{mode:"all",colors:{"codex:thread:local:sample":"#FF79A9"},order:[]}})
                    """)
            }
        }
        try await page.open()
        _ = try await page.evaluate("""
            document.body.innerHTML = `<nav data-app-navigation-rail><div><div><div><button aria-haspopup="menu">Usage</button></div><div>Profile</div></div></div></nav>
                <aside data-sidebar-navigation-root><section data-app-action-sidebar-section data-app-action-sidebar-section-heading="Recents">
                <div data-app-action-sidebar-thread-row data-app-action-sidebar-thread-id="sample" data-app-action-sidebar-thread-kind="local">Sample chat</div>
                </section></aside><main></main>`;
            globalThis.oldClosed = 0;
            document.querySelector("main").innerHTML = '<div class="packpier-p-sign" data-old-effect></div>';
            const orphan = document.createElement("style");
            orphan.id = "legacy-psign";
            orphan.textContent = ".packpier-p-sign { position-anchor: --packpier-profile; transform: translate(-50%, -50%); }";
            document.head.append(orphan);
            globalThis.__PACKPIER__ = { version: "packpier-window-5", close() {
                document.querySelector("[data-old-effect]").remove();
                globalThis.oldClosed++;
                throw new Error("fixture legacy stylesheet cleanup failed");
            }};
            1
            """)
        let host = WindowInjection(page: page)
        var logs: [String] = []
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign", "prism"]) {
            logs.append($0)
        }
        precondition(logs.map { $0.split(separator: " ").first! } == ["probe", "closeOld", "addBinding", "bundle", "apply"])
        precondition(logs[0].contains("oldVersion=packpier-window-5"))
        precondition(logs[1].contains("fixture legacy stylesheet cleanup failed"))
        precondition(host.connected && host.mounted == ["p-sign", "prism"])
        var rendered = false
        for _ in 0..<40 {
            let ready = try await page.evaluate("""
                __PACKPIER__.version === 'packpier-window-10' && oldClosed === 1
                && document.querySelectorAll('.packpier-p-sign').length === 1
                && !document.querySelector('#legacy-psign')
                && getComputedStyle(document.querySelector('.packpier-p-sign')).transform === 'none'
                && document.querySelector('[data-app-action-sidebar-thread-row]').style.getPropertyValue('--prism-native-color') === '#FF79A9'
                """)
            if jsonBool(ready) == true { rendered = true; break }
            try await Task.sleep(for: .milliseconds(50))
        }
        precondition(rendered, "Takeover did not restore Prism color")
        // A getter counts actual probes, including those with no log entry.
        _ = try await page.evaluate("""
            globalThis.probes = 0
            const runtime = globalThis.__PACKPIER__
            Object.defineProperty(globalThis, "__PACKPIER__", {
              configurable: true, get() { probes++; return runtime }
            })
            1
            """)
        for _ in 0..<3 {
            try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign", "prism"]) { _ in }
        }
        let idle = try await page.evaluate("probes")
        precondition(jsonInt(idle) == 0)
        try await host.apply(bundle: bundle, version: "packpier-window-10",
                             packages: ["p-sign", "prism"], forceProbe: true) { _ in }
        let retried = try await page.evaluate("""
            Object.defineProperty(globalThis, "__PACKPIER__", { configurable:true, writable:true, value:runtime })
            probes
            """)
        precondition((jsonInt(retried) ?? 0) > 0)
        let blocked = WindowInjection.Renderer(version: "1.3.4", code: "globalThis.badSignRan = true;")
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign", "prism"],
                             renderers: ["p-sign": blocked]) { _ in }
        let avoided = try await page.evaluate("!globalThis.badSignRan")
        precondition(jsonBool(avoided) == true && host.errors["p-sign"]?.contains("1.3.4") == true)
        precondition(host.mounted == ["p-sign", "prism"])
        _ = try await page.evaluate("globalThis.signBeforePluginUpdate = document.querySelector('.packpier-p-sign'); 1")
        let replacement = WindowInjection.Renderer(version: "1.0.0", code: """
            __PACKPIER__.setRenderer("prism",{activate({root}) { root.dataset.updatedPrism = "true"; }});
            """)
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign", "prism"],
                             renderers: ["prism": replacement]) { _ in }
        let updated = try await page.evaluate("""
            document.querySelector('.packpier-p-sign') === signBeforePluginUpdate &&
            document.querySelectorAll('[data-packpier-plugin="prism"]').length === 1 &&
            !!document.querySelector('[data-updated-prism]')
            """)
        precondition(jsonBool(updated) == true)
        let invalid = WindowInjection.Renderer(version: "1.0.1", code: """
            __PACKPIER__.setRenderer("prism",{activate() { throw new Error("fixture mount failure"); }});
            """)
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign", "prism"],
                             renderers: ["prism": invalid]) { _ in }
        precondition(host.errors["prism"] == "fixture mount failure" && host.mounted == ["p-sign", "prism"])
        let restored = try await page.evaluate("""
            document.querySelector('.packpier-p-sign') === signBeforePluginUpdate &&
            !!document.querySelector('[data-updated-prism]')
            """)
        precondition(jsonBool(restored) == true)
        try await host.close()
        let cleaned = try await page.evaluate("""
            !globalThis.__PACKPIER__ && !document.querySelector('.packpier-p-sign,[data-prism-accent],style[data-packpier-style]')
            """)
        precondition(jsonBool(cleaned) == true)
        // Reload only the disposable fixture. A new document in the same
        // socket must bypass the idle heartbeat without changing the plan.
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign"]) { _ in }
        let generation = page.contextGeneration
        _ = try await page.send("Page.reload", [:])
        for _ in 0..<80 {
            try await Task.sleep(for: .milliseconds(50))
            if page.contextGeneration != generation,
               let ready = try? await page.evaluate("document.readyState === 'complete' && !globalThis.__PACKPIER__"),
               jsonBool(ready) == true { break }
        }
        precondition(page.contextGeneration != generation)
        var reloadStages: [String] = []
        try await host.apply(bundle: bundle, version: "packpier-window-10", packages: ["p-sign"]) {
            reloadStages.append($0)
        }
        precondition(reloadStages.contains { $0.hasPrefix("bundle ok") } && host.connected)
        try await host.close()
        do {
            try await host.apply(bundle: "throw new Error('fixture bundle failure')", version: "packpier-window-10",
                                 packages: ["prism"]) { _ in }
            preconditionFailure("Expected bundle stage error")
        } catch {
            precondition(error.localizedDescription.hasPrefix("bundle:") &&
                         error.localizedDescription.contains("fixture bundle failure"))
        }
        precondition(!host.connected && host.mounted.isEmpty)
        print("PASS window-5 → window-10, Prism color and isolated renderer swap, mount rollback, teardown, staged error detail")
    }
}

import AppKit
import ImageIO
import SQLite3

@main struct NativeServiceTests {
    static func check(_ matches: Bool, _ reason: String) throws {
        guard matches else { throw WireError.message(reason) }
    }

    static func rejected(_ message: String? = nil, _ operation: () async throws -> Void) async throws {
        do { try await operation() } catch {
            if let message { try check(error.localizedDescription == message, "Unexpected rejection: " + error.localizedDescription) }
            return
        }
        throw WireError.message("Expected the operation to fail")
    }

    static func database(_ url: URL, sql: String) throws {
        var db: OpaquePointer?
        defer { sqlite3_close(db) }
        guard sqlite3_open(url.path, &db) == SQLITE_OK,
              sqlite3_exec(db, sql, nil, nil, nil) == SQLITE_OK else { throw WireError.message("Invalid fixture database") }
    }

    static func testPrismSQLiteState(_ home: URL) async throws {
        let root = home.appendingPathComponent("sqlite-state")
        let data = root.appendingPathComponent("prefs")
        let file = root.appendingPathComponent(".codex-global-state.sqlite")
        let json = root.appendingPathComponent(".codex-global-state.json")
        let client = "client-new-thread:pending"
        let real = "codex:thread:local:actual"
        try writeJSONObject(["electron-renderer-content-owner": "a", "electron-owner-atoms:a":
            ["client-thread-bindings-v1": [client: "stale"]]], to: json)
        try database(root.appendingPathComponent("state_5.sqlite"), sql: """
            CREATE TABLE threads(id TEXT PRIMARY KEY, title TEXT, archived INTEGER);
            INSERT INTO threads VALUES('actual','Project chat',0);
            """)
        try database(file, sql: """
            CREATE TABLE settings(scope TEXT, key TEXT, value TEXT, PRIMARY KEY(scope,key)) WITHOUT ROWID;
            INSERT INTO settings VALUES
              ('global','electron-renderer-content-owner','"a"'),
              ('electron-owner-atoms:b','client-thread-bindings-v1','{"client-new-thread:pending":"other"}'),
              ('electron-owner-atoms:a','client-thread-bindings-v1','{}'),
              ('electron-owner-atoms:a','unrelated','not JSON'),
              ('global','local-projects','{"beak":{"id":"beak","name":"beak","rootPaths":["/beak"]}}'),
              ('global','thread-project-assignments','{"actual":{"projectId":"beak"}}');
            """)
        let service = PrismService(codexRoot: root, dataDirectory: data)
        let initial = try await service.snapshot()
        try check((initial["clientBindings"] as? JSONObject)?.isEmpty == true, "Used stale JSON binding")
        try database(file, sql: """
            UPDATE settings SET value='{"client-new-thread:pending":"actual"}'
            WHERE scope='electron-owner-atoms:a' AND key='client-thread-bindings-v1';
            """)
        let bytes = try Data(contentsOf: file)
        let current = try await service.snapshot(visible: ["codex:thread:local:" + client])
        try check((current["clientBindings"] as? JSONObject)?[client] as? String == "actual" &&
                  (current["threadProjects"] as? JSONObject)?[real] as? String == "beak", "Missing live binding")
        let edit: JSONObject = ["type": "color", "key": real, "value": "#5588AA"]
        _ = try await service.update(account: "a", operation: edit)
        try FileManager.default.removeItem(at: json)
        let again = try await PrismService(codexRoot: root, dataDirectory: data).snapshot()
        let colors = (again["preferences"] as? JSONObject)?["colors"] as? [String: String]
        try check(colors == [real: "#5588AA"], "Color did not persist under the real ID")
        try check(try Data(contentsOf: file) == bytes, "Codex settings changed")
        try database(file, sql: "UPDATE settings SET value='\"b\"' WHERE key='electron-renderer-content-owner'")
        try await rejected { _ = try await service.update(account: "a", operation: edit) }
        let switched = try await service.snapshot()
        try check((switched["clientBindings"] as? JSONObject)?[client] as? String == "other", "Mixed accounts")
        try database(file, sql: "DELETE FROM settings WHERE key='electron-renderer-content-owner'")
        try await rejected { _ = try await service.snapshot() }
    }

    static func testPrism(_ home: URL) async throws {
        let root = home.appendingPathComponent("codex")
        let data = home.appendingPathComponent("library/node-data/2f4e9f248cb97922")
        let settings = home.appendingPathComponent("library/app-state.json")
        let preferences = data.appendingPathComponent("preferences-account_1.json")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("sqlite"), withIntermediateDirectories: true)
        let catalog = root.appendingPathComponent("sqlite/codex.db")
        let legacy = root.appendingPathComponent("state_5.sqlite")
        try database(catalog, sql: """
            CREATE TABLE local_thread_catalog(thread_id,host_id,display_title,cwd,project_id);
            INSERT INTO local_thread_catalog VALUES ('one','local','First','/a','native-a');
            INSERT INTO local_thread_catalog VALUES ('01a202f7','local','Flying chat','/b','d0b14761');
            """)
        try database(legacy, sql: """
            CREATE TABLE threads(id,name,cwd,archived);
            INSERT INTO threads VALUES ('old','Legacy','/b',0), ('archived','Archived','/b',1);
            """)
        let inputs = try [catalog, legacy].map { try Data(contentsOf: $0) }
        let pinClient = "client-new-thread:aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa"
        let flyingClient = "client-new-thread:bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb"
        let foreignClient = "client-new-thread:cccccccc-cccc-4ccc-8ccc-cccccccccccc"
        let unboundClient = "client-new-thread:dddddddd-dddd-4ddd-8ddd-dddddddddddd"
        let pendingPin = "codex:thread:local:missing"
        let pendingSectionThread = "codex:thread:local:custom-missing"
        let archivedThread = "codex:thread:local:archived"
        let atoms: JSONObject = ["app-server-pinned-thread-order-v1": [pinClient, "missing", "old", "one", "archived", "assigned", unboundClient],
                                 "unified-sidebar-project-order-v1": ["codex:project:b", "codex:project:a"],
                                 "client-thread-bindings-v1": [pinClient: "one", flyingClient: "01a202f7",
                                                               "client-new-thread:invalid": true, "unknown": "old"]]
        var other = atoms
        other["client-thread-bindings-v1"] = [pinClient: "other-account", foreignClient: "other-account"]
        let stateFile = root.appendingPathComponent(".codex-global-state.json")
        var global: JSONObject = ["electron-owner-atoms:account_1": atoms, "electron-owner-atoms:other": other,
                                  "electron-renderer-content-owner": "account_1",
                                  "sidebar-custom-sections-v3": [
                                    "account_1": [["id": "flying", "name": "Flying",
                                                   "itemKeys": ["codex:thread:local:" + flyingClient, "codex:project:d0b14761",
                                                                "codex:thread:local:01a202f7", pendingSectionThread, archivedThread]]],
                                    "other": [["id": "private", "name": "Other account", "itemKeys": ["codex:project:missing"]]],
                                  ],
                                  "local-projects": ["a": ["rootPaths": ["/a"]], "b": ["rootPaths": ["/b"]]],
                                  "thread-project-assignments": ["assigned": ["projectId": "native-a"],
                                                                 "archived": ["projectId": "b"]],
                                  "app-server-project-id-by-legacy-project-id-by-host": ["local": ["a": "native-a"]]]
        try writeJSONObject(global, to: stateFile)
        try writeJSONObject(["language": "ja"], to: settings)
        let service = PrismService(codexRoot: root, dataDirectory: data)
        let snap = try await service.snapshot()
        try check(snap["clientBindings"] as? [String: String] == [pinClient: "one", flyingClient: "01a202f7"],
                  "Client thread bindings must come from the current account")
        let rows = snap["threads"] as? [JSONObject] ?? []
        try check(rows.compactMap { $0["nativeIndex"] as? Int } == [1, 2, 3, 5, 6], "Pinned order or archived filtering changed")
        try check(rows.compactMap { $0["projectId"] as? String } == ["a", "b", "a"], "Legacy project mapping changed")
        try check(rows.first(where: { $0["id"] as? String == "assigned" })?["pending"] as? Bool == true &&
                  (snap["threadProjects"] as? JSONObject)?["codex:thread:local:assigned"] as? String == "a",
                  "Pin with an assignment and no database title was omitted")
        let missing = rows.first(where: { $0["id"] as? String == "missing" })
        try check(missing?["pending"] as? Bool == true && missing?["projectId"] == nil,
                  "Pin with no database row or assignment must remain pending")
        try check(!FileManager.default.fileExists(atPath: preferences.path), "Snapshot wrote the preference file")
        try check(snap["language"] as? String == "ja", "Language was not read from app-state.json")
        let _ = try await service.update(account: "account_1", operation: ["type": "color", "key": "project:a",
                                                                            "value": "#acdbfe", "inherit": true])
        var prefs = try readJSONObject(preferences)
        prefs["groups"] = [["id": "existing", "name": "Group"]]
        prefs["futureField"] = "keep"
        try writeJSONObject(prefs, to: preferences)
        let sections = snap["customSections"] as? [JSONObject] ?? []
        let threadKey = "codex:thread:local:01a202f7"
        try check(sections.count == 1 && sections.first?["name"] as? String == "Flying" &&
                  sections.first?["threadKeys"] as? [String] == [threadKey, pendingSectionThread, archivedThread] &&
                  sections.first?["projectKeys"] as? [String] == ["codex:project:d0b14761"], "Wrong account's custom sections")
        let custom = (snap["customThreads"] as? [JSONObject])?.first
        try check(custom?["title"] as? String == "Flying chat" && custom?["projectId"] as? String == "d0b14761",
                  "Missing unpinned thread metadata")
        _ = try await service.update(account: "account_1", operation: ["type": "color",
            "key": "project:d0b14761", "value": "#118ACC"])
        let edited = try await service.update(account: "account_1", operation: ["type": "color",
            "key": threadKey, "source": "project", "value": NSNull()])
        try check((edited["threadProjects"] as? JSONObject)?[threadKey] as? String == "d0b14761", "Unpinned inheritance lost")
        _ = try await service.update(account: "account_1", operation: ["type": "color", "key": threadKey, "value": "#408A70"])
        for (key, color) in [(pendingPin, "#89ABCD"), (pendingSectionThread, "#123456")] {
            _ = try await service.update(account: "account_1", operation: ["type": "color", "key": key, "value": color])
        }
        let reopened = try await PrismService(codexRoot: root, dataDirectory: data).snapshot()
        let restored = (reopened["preferences"] as? JSONObject)?["colors"] as? [String: String]
        try check(restored?[threadKey] == "#408A70" && restored?["project:d0b14761"] == "#118ACC", "Custom colors did not persist")
        try check(restored?[pendingPin] == "#89ABCD" && restored?[pendingSectionThread] == "#123456",
                  "Color for a pin or custom section thread without a database row did not persist")
        async let first = service.update(account: "account_1", operation: ["type": "preset-color", "slot": 0, "value": "#abcdef"])
        async let second = service.update(account: "account_1", operation: ["type": "mode", "value": "project"])
        _ = try await (first, second)
        let result = try readJSONObject(preferences)
        try check(result["futureField"] as? String == "keep" && result["mode"] as? String == "project", "Lost preferences")
        try check((result["groups"] as? [[String: String]])?.first?["id"] == "existing", "Lost group")
        try check((result["colors"] as? [String: String])?["project:a"] == "#ACDBFE", "Lost project color")
        try check((result["presetColors"] as? [String])?.first == "#ABCDEF", "Lost preset")
        let before = try Data(contentsOf: preferences)
        try await rejected { _ = try await service.update(account: "other", operation: ["type": "mode", "value": "all"]) }
        try await rejected { _ = try await service.update(account: "account_1", operation: ["type": "color", "key": "project:missing", "value": NSNull()]) }
        for (key, message) in [("codex:thread:local:" + unboundClient, "会话尚未同步完成"),
                               (archivedThread, "会话不在当前排行榜"),
                               ("codex:thread:local:outside", "会话不在当前排行榜")] {
            try await rejected(message) {
                _ = try await service.update(account: "account_1", operation: ["type": "color", "key": key, "value": "#FFD059"])
            }
        }
        global["electron-renderer-content-owner"] = "unknown"
        try writeJSONObject(global, to: stateFile)
        try await rejected { _ = try await service.snapshot() }
        try check(try Data(contentsOf: preferences) == before, "Rejected edit wrote settings")
        try check(try [catalog, legacy].map { try Data(contentsOf: $0) } == inputs, "A Codex database changed")
        try check(PrismService.language("auto", preferred: ["fr", "zh_Hant_HK"]) == "zh-TW", "System language mismatch")
    }

    static func testPrismIdentities(_ home: URL) async throws {
        let root = home.appendingPathComponent("identity-fixture")
        let data = home.appendingPathComponent("scoped-prism")
        try FileManager.default.createDirectory(at: root.appendingPathComponent("sqlite"), withIntermediateDirectories: true)
        let owner = "99e4f35d89fe17497bad9c0dcd1348f150687989bad92ef4a0b1a55f892e25bf"
        let cloudHost = "chatgpt:workspace:user-a"
        let remoteHost = "ssh:workstation"
        let state = root.appendingPathComponent(".codex-global-state.json")
        let catalog = root.appendingPathComponent("sqlite/codex.db")
        let legacy = root.appendingPathComponent("state_5.sqlite")
        try database(catalog, sql: """
            CREATE TABLE local_thread_catalog(host_id,thread_id,display_title,cwd,project_id,missing_candidate,
              PRIMARY KEY(host_id,thread_id));
            CREATE TABLE local_thread_catalog_hosts(host_id,host_kind);
            INSERT INTO local_thread_catalog_hosts VALUES ('\(cloudHost)','chatgpt'),('chatgpt:other:user-b','chatgpt');
            INSERT INTO local_thread_catalog VALUES
              ('local','same','Local','/roots/secondary/',NULL,0),
              ('\(remoteHost)','same','Remote','/remote/shared','dupe',0),
              ('local','ambiguous','Ambiguous','/roots/shared',NULL,0),
              ('local','projectless','Projectless','/roots/secondary','native-a',0),
              ('local','workspace','Workspace','/roots/secondary','native-a',0),
              ('local','recent','Recent','/roots/secondary/',NULL,0),
              ('local','subdirectory','Subdirectory','/roots/secondary/child',NULL,0),
              ('local','order-only','Old order entry','/elsewhere',NULL,0),
              ('\(cloudHost)','cloud','Cloud','',NULL,0),
              ('chatgpt:other:user-b','foreign','Other account','',NULL,0);
            """)
        try database(legacy, sql: """
            CREATE TABLE projects(id,name,position);
            CREATE TABLE project_roots(project_id,position,path);
            CREATE TABLE thread_sections(id,name);
            CREATE TABLE threads(id,name,cwd,archived,project_id,thread_section_id,section_position);
            INSERT INTO projects VALUES ('native-a','Native mirror',1);
            INSERT INTO project_roots VALUES ('native-a',0,'/roots/secondary');
            INSERT INTO thread_sections VALUES ('sql-section','Migrated');
            INSERT INTO threads VALUES ('sql-thread','SQL member','/unrelated',0,'native-a','sql-section',0);
            """)
        var global: JSONObject = [
            "electron-renderer-content-owner": owner,
            "electron-owner-atoms:" + owner: [
                "app-server-pinned-thread-order-v1": ["same", "ambiguous", "projectless", "workspace"],
                "unified-sidebar-pinned-order-v1": ["chatgpt:conversation:cloud", "codex:thread:local:same",
                                                     "codex:thread:local:order-only"],
                "thread-workspace-state-v1:workspace": [
                    "project": ["projectId": "legacy-a"],
                    "projectMembership": ["projectId": "dupe", "projectKind": "local"]
                ],
                "chatgpt-sidebar-state-v2": [
                    "workspace": [
                        "projects": [["id": "dupe", "name": "Cloud project"]],
                        "pinnedConversations": [["conversation": ["id": "cloud", "title": "Cloud", "projectId": "dupe"]]]
                    ],
                    "other": ["pinnedConversations": [["conversation": ["id": "foreign", "title": "Private"]]]]
                ],
                "sidebar-custom-sections-v3": ["workspace": [
                    "appServerMigratedHostIds": ["local"],
                    "sections": [[
                        "id": "json-section", "name": "Section", "hostSectionIds": ["local": "sql-section"],
                        "itemKeys": ["codex:thread:ssh%3Aworkstation:same", "codex:thread:local:stale",
                                     "chatgpt:conversation:cloud"]
                    ]]
                ]]
            ],
            "local-projects": [
                "legacy-a": ["name": "Local", "rootPaths": ["/roots/primary", "/roots/shared"]],
                "dupe": ["name": "Same raw ID", "rootPaths": ["/roots/shared"]]
            ],
            "remote-projects": [["id": "dupe", "label": "Remote", "hostId": remoteHost, "remotePath": "/remote/shared"]],
            "app-server-project-id-by-legacy-project-id-by-host": [
                "local:" + root.path: ["legacy-a": "native-a"],
                "ssh:another-host:/remote": ["dupe": "native-a"]
            ],
            "projectless-thread-ids": ["projectless", "workspace"],
            "thread-project-assignments": ["workspace": ["projectId": "legacy-a", "projectKind": "local"]],
            "sidebar-project-thread-orders": ["legacy-a": ["threadIds": ["order-only", "projectless"]]]
        ]
        try writeJSONObject(global, to: state)
        let prism = PrismService(codexRoot: root, dataDirectory: data)
        let remote = "codex:thread:ssh%3Aworkstation:same"
        let cloud = "chatgpt:conversation:cloud"
        let local = "codex:thread:local:"
        let visible = [local + "recent", local + "subdirectory", local + "order-only", "chatgpt:conversation:foreign"]
        let result = try await prism.snapshot(visible: visible)
        let locations = result["threadProjects"] as? JSONObject ?? [:]
        try check(locations[local + "same"] as? String == "legacy-a" && locations[local + "recent"] as? String == "legacy-a",
                  "Secondary SQL roots or normalized visible-row lookup failed")
        try check(locations[remote] as? String == "remote:ssh%3Aworkstation:dupe" &&
                  locations[cloud] as? String == "chatgpt:project:dupe", "Project IDs crossed host or cloud namespaces")
        try check(locations[local + "projectless"] is NSNull && locations[local + "workspace"] as? String == "dupe",
                  "Projectless markers must veto stale hints and retain valid explicit membership")
        try check([local + "subdirectory", local + "order-only", local + "ambiguous", "chatgpt:conversation:foreign"]
                    .allSatisfy { locations[$0] == nil }, "Ambiguous, stale or foreign references became memberships")
        let sections = result["customSections"] as? [JSONObject] ?? []
        try check(sections.count == 1 && sections[0]["threadKeys"] as? [String] == [remote, cloud, local + "sql-thread"],
                  "Server section alias or mixed member identity was lost")
        let pins = result["threads"] as? [JSONObject] ?? []
        try check(pins.count == 5 && pins.first?["kind"] as? String == "chatgpt",
                  "Unified order should rank only currently pinned local and ChatGPT members")
        for key in [remote, cloud, local + "recent"] {
            _ = try await prism.update(account: owner,
                                       operation: ["type": "color", "key": key, "value": "#4287F5"])
        }
        try await rejected {
            _ = try await prism.update(account: owner,
                                       operation: ["type": "color", "key": "chatgpt:conversation:foreign", "value": "#4287F5"])
        }
        let prefs = try readJSONObject(data.appendingPathComponent("preferences-" + owner + ".json"))
        try check((prefs["colors"] as? [String: String])?.count == 3, "Keys collided during preference write")
        global["electron-renderer-content-owner"] = "missing"
        try writeJSONObject(global, to: state)
        try await rejected { _ = try await prism.snapshot() }
    }

    static func testImages(_ home: URL) async throws {
        // A one-pixel fixture exercises the native decoder and both clipboard encoders.
        let bitmap = NSBitmapImageRep(bitmapDataPlanes: nil, pixelsWide: 1, pixelsHigh: 1, bitsPerSample: 8,
                                      samplesPerPixel: 4, hasAlpha: true, isPlanar: false,
                                      colorSpaceName: .deviceRGB, bytesPerRow: 4, bitsPerPixel: 32)
        guard let tiff = bitmap?.tiffRepresentation else { throw WireError.message("Missing TIFF fixture") }
        let images = try BackgroundService.clipboardImages(tiff)
        for (type, signature) in [(NSPasteboard.PasteboardType.png, "png"), (.tiff, "tif")] {
            guard let bytes = images[type] else { throw WireError.message("Missing clipboard representation") }
            try check(try BackgroundService.imageExtension(bytes) == signature, "Incorrect clipboard image format")
            let source = CGImageSourceCreateWithData(bytes as CFData, nil)
            try check(source.flatMap { CGImageSourceCreateImageAtIndex($0, 0, nil) }?.width == 1, "Invalid clipboard image")
        }
        let png = Data([137, 80, 78, 71, 13, 10, 26, 10]) + Data(repeating: 42, count: BackgroundService.chunkSize)
        let service = BackgroundService(home: home)
        func favorite() async throws -> String {
            let id = UUID().uuidString.lowercased()
            let first = png.prefix(BackgroundService.chunkSize)
            try await service.upload(id: id, offset: 0, base64: first.base64EncodedString())
            try await rejected { try await service.upload(id: id, offset: 2, base64: "YQ==") }
            try await service.upload(id: id, offset: first.count, base64: png.dropFirst(first.count).base64EncodedString())
            let result = try await service.action("favorite", upload: id)
            guard let file = result["file"] as? String else { throw WireError.message("Missing filename") }
            return file
        }
        let file = try await favorite()
        try check(try await favorite() == file, "Duplicate favorite")
        let saved = home.appendingPathComponent("Pictures/Packpier/收藏/" + file)
        try check(try Data(contentsOf: saved) == png, "Favorite bytes changed")
        let chunk = try await service.read(file: file, offset: BackgroundService.chunkSize)
        try check(chunk["data"] as? String == png.suffix(8).base64EncodedString(), "Final chunk mismatch")
        try await rejected { _ = try await service.read(file: "../elsewhere", offset: 0) }
        try await rejected { _ = try await service.read(file: file, offset: png.count) }
        let name = try await service.action("save", file: file)["file"] as? String
        let url = home.appendingPathComponent("Downloads").appendingPathComponent(name ?? "")
        try check(try Data(contentsOf: url) == png, "Download bytes changed")
        try FileManager.default.removeItem(at: saved)
        try check(try await service.action("save", file: file)["missing"] as? Bool == true, "Missing favorite not reported")
        try FileManager.default.createSymbolicLink(at: saved, withDestinationURL: url)
        try await rejected { _ = try await service.read(file: file, offset: 0) }
    }

    static func testProvider() async throws {
        let endpoint = URL(string: "https://t.alcy.cc/pc")!
        let fixture = BackgroundProvider { request, _, _ in
            guard let url = request.url else { throw URLError(.badURL) }
            let redirect = url == endpoint
            let response = HTTPURLResponse(url: url, statusCode: redirect ? 302 : 200, httpVersion: nil,
                                           headerFields: redirect ? ["Location": "/pic/pc/demo.webp"] : ["Content-Type": "image/webp"])!
            return (response, Data())
        }
        let result = try await fixture.lookup(url: endpoint, method: "HEAD", responseType: "none")
        try check(result["finalUrl"] as? String == "https://t.alcy.cc/pic/pc/demo.webp", "Image lookup redirect mismatch")
        let forbidden = BackgroundProvider { request, _, _ in
            (HTTPURLResponse(url: request.url!, statusCode: 302, httpVersion: nil, headerFields: ["Location": "https://example.com/file"])!, Data())
        }
        try await rejected { _ = try await forbidden.lookup(url: endpoint, method: "HEAD", responseType: "none") }
        try await rejected { _ = try await fixture.image(at: URL(string: "https://example.com/test.png")!) }
        try await rejected { _ = try await fixture.lookup(url: endpoint, method: "GET", responseType: "json") }
    }

    static func main() async throws {
        let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString, isDirectory: true)
        try FileManager.default.createDirectory(at: root, withIntermediateDirectories: false)
        defer { try? FileManager.default.removeItem(at: root) }
        try await testPrism(root)
        try await testPrismSQLiteState(root)
        try await testPrismIdentities(root)
        try await testImages(root)
        try await testProvider()
        print("PASS native Prism snapshots and edits, favorite transfers and provider lookup (isolated fixtures)")
    }
}

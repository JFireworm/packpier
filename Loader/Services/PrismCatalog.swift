import Foundation

struct PrismCatalog {
    static let projectPrefix = "codex:project:"
    private static let cloudProjectPrefix = "chatgpt:project:"
    private static let sectionsKey = "sidebar-custom-sections-v3"

    private struct Project {
        let id: String
        let name: String
        let host: String
        let roots: [String]

        var json: JSONObject { ["id": id, "name": name] }
    }

    private struct Section {
        let id: String
        let name: String
        let threads: [PrismThread]
        let projects: [String]

        var json: JSONObject {
            ["id": id, "name": name, "threadKeys": threads.map(\.key),
             "projectKeys": projects.map { $0.hasPrefix(PrismCatalog.cloudProjectPrefix) ? $0 : PrismCatalog.projectPrefix + $0 }]
        }
    }

    private enum Location {
        case project(String)
        case unassigned
        case unknown

        var json: Any? {
            switch self {
            case let .project(id): return id
            case .unassigned: return NSNull()
            case .unknown: return nil
            }
        }
    }

    let account: String
    private let state: JSONObject
    private let atoms: JSONObject
    private let catalog: PrismDatabase?
    private let legacy: PrismDatabase?
    private let cloudHost: String?
    private let cloudThreads: [String: JSONObject]
    private let bindings: [String: String]
    private let hostsByID: [String: String]
    private let allowedHosts: Set<String>
    private let aliasesByHost: [String: [String: String]]
    private let projects: [Project]
    private let projectIDs: Set<String>
    private let rootsByHost: [String: [String: Set<String>]]
    private let remoteProjectIDs: [String: String]
    private let catalogSQL: String?
    private let legacySQL: String?
    private let pins: [PrismThread]
    private let sections: [Section]
    private let sectionThreads: Set<PrismThread>
    private let assignments: [String: JSONObject]
    private let projectless: Set<String>

    init(root: URL) throws {
        let state = try readJSONObject(root.appendingPathComponent(".codex-global-state.json"))
        let ownerPrefix = "electron-owner-atoms:"
        let owners = state.keys.filter { $0.hasPrefix(ownerPrefix) }
        let selected = (state["electron-renderer-content-owner"] as? String).map { ownerPrefix + $0 }
        guard let owner = selected ?? (owners.count == 1 ? owners.first : nil),
              let atoms = state[owner] as? JSONObject else {
            throw WireError.message("无法确定当前 Codex 账户")
        }
        let account = String(owner.dropFirst(ownerPrefix.count))
        guard account != "signed-out", account.range(of: #"\A[a-zA-Z0-9_-]{1,128}\z"#, options: .regularExpression) != nil else {
            throw WireError.message("无效账户标识")
        }
        self.account = account
        self.state = state
        self.atoms = atoms
        let catalog = PrismDatabase(root.appendingPathComponent("sqlite/codex.db"))
        let legacy = PrismDatabase(root.appendingPathComponent("state_5.sqlite"))
        self.catalog = catalog
        self.legacy = legacy
        catalogSQL = catalog?.threadQuery(table: "local_thread_catalog",
                                          fields: ["display_title", "cwd", "project_id", "archived", "missing_candidate"],
                                          whereClause: "host_id=? AND thread_id=?")
        legacySQL = legacy?.threadQuery(table: "threads", fields: ["name", "title", "cwd", "archived", "project_id"],
                                       whereClause: "id=?")

        let cloudHosts = Set((catalog?.rows("SELECT host_id FROM local_thread_catalog_hosts WHERE host_id LIKE 'chatgpt:%'") ?? [])
            .compactMap { $0["host_id"] })
        let observedHosts = cloudHosts.isEmpty
            ? Set((catalog?.rows("SELECT DISTINCT host_id FROM local_thread_catalog WHERE host_id LIKE 'chatgpt:%'") ?? [])
                .compactMap { $0["host_id"] })
            : cloudHosts
        let cloud = PrismCloudAccount.forOwner(account, hosts: observedHosts)
        cloudHost = cloud?.host
        // Older state keyed these maps directly by the owner. Never select an arbitrary account.
        let scopedAccount = cloud?.accountID ?? account
        let cloudState = (atoms["chatgpt-sidebar-state-v2"] as? [String: JSONObject])?[scopedAccount] ?? [:]
        let cloudPins = (cloudState["pinnedConversations"] as? [JSONObject] ?? [])
            .compactMap { $0["conversation"] as? JSONObject }
        let history = ["conversations", "flatConversations", "tasks", "flatTasks"].flatMap { name in
            (cloudState[name] as? [JSONObject] ?? []).flatMap { $0["items"] as? [JSONObject] ?? [] }
        }
        cloudThreads = Dictionary((history + cloudPins).compactMap { item in
            (item["id"] as? String).map { ($0, item) }
        }, uniquingKeysWith: { _, newer in newer })

        let bindings = (atoms["client-thread-bindings-v1"] as? JSONObject ?? [:])
            .filter { $0.key.hasPrefix(PrismThread.clientPrefix) && $0.key.count > PrismThread.clientPrefix.count }
            .compactMapValues { ($0 as? String).flatMap { $0.isEmpty ? nil : $0 } }
        self.bindings = bindings
        assignments = state["thread-project-assignments"] as? [String: JSONObject] ?? [:]
        projectless = Set(state["projectless-thread-ids"] as? [String] ?? [])

        let persisted = state["electron-persisted-atom-state"] as? JSONObject
        let rawSections = [atoms[Self.sectionsKey], state[Self.sectionsKey], persisted?[Self.sectionsKey]]
            .lazy.compactMap { ($0 as? JSONObject)?[scopedAccount] }.first ?? atoms[Self.sectionsKey]
        let sectionState = rawSections as? JSONObject ?? [:]
        let sectionHosts = sectionState["threadHostIds"] as? [String: String] ?? [:]
        let assignmentHosts = state["thread-project-membership-host-ids"] as? [String: String] ?? [:]
        let hostHints = assignmentHosts.merging(sectionHosts, uniquingKeysWith: { _, section in section })
        hostsByID = hostHints

        let remoteKey = "electron-account-remote-preference:remote-projects:" + account
        let remoteProjects = (state[remoteKey] ?? (owners.count == 1 ? state["remote-projects"] : nil)) as? [JSONObject] ?? []
        let remoteHosts = Set(remoteProjects.compactMap { $0["hostId"] as? String })
            .union(hostHints.values.filter { !$0.hasPrefix("chatgpt:") })
        allowedHosts = remoteHosts.union(["local", "remote"]).union(cloud.map { [$0.host] } ?? [])

        let mappings = state["app-server-project-id-by-legacy-project-id-by-host"] as? [String: [String: String]] ?? [:]
        let aliasHosts = remoteHosts.union(["local"])
        var allAliases: [String: [String: String]] = [:]
        for host in aliasHosts {
            let exact = host == "local" ? mappings["local:" + root.standardizedFileURL.path] : nil
            let scoped = mappings.filter { $0.key.hasPrefix(host + ":") }
            let mapping = exact ?? mappings[host] ?? (host != "local" && scoped.count == 1 ? scoped.values.first : nil) ?? [:]
            let byNative = Dictionary(grouping: mapping.keys, by: { mapping[$0] ?? "" })
            var lookup = byNative.compactMapValues { $0.count == 1 ? $0.first : nil }
            if host != "local" {
                lookup = lookup.mapValues { Self.remoteProject($0, host: host) }
                for project in remoteProjects where project["hostId"] as? String == host {
                    if let id = project["id"] as? String { lookup[id] = Self.remoteProject(id, host: host) }
                }
            }
            allAliases[host] = lookup
        }
        aliasesByHost = allAliases
        let remoteByRaw = Dictionary(grouping: remoteProjects, by: { $0["id"] as? String ?? "" })
        let uniqueRemoteIDs = remoteByRaw.compactMapValues { entries -> String? in
            guard entries.count == 1, let entry = entries.first, let id = entry["id"] as? String, !id.isEmpty,
                  let host = entry["hostId"] as? String else { return nil }
            return Self.remoteProject(id, host: host)
        }
        remoteProjectIDs = uniqueRemoteIDs

        let projectList = Self.readProjects(state: state, atoms: atoms, root: root, legacy: legacy,
                                            remote: remoteProjects, cloud: cloudState, aliases: allAliases["local"] ?? [:])
        projects = projectList
        rootsByHost = Self.rootIndex(projectList)

        let sectionDB = rawSections != nil || owners.count == 1 ? legacy : nil
        let visibleSections = Self.readSections(rawSections, db: sectionDB, cloudHost: cloud?.host, bindings: bindings,
                                                hosts: hostHints, aliases: allAliases["local"] ?? [:],
                                                remoteProjects: uniqueRemoteIDs.filter { id, _ in !projectList.contains { $0.id == id } })
        sections = visibleSections
        sectionThreads = Set(visibleSections.flatMap(\.threads))
        projectIDs = Set(projectList.map(\.id)).union(visibleSections.flatMap(\.projects))

        let pinnedIDs = atoms["app-server-pinned-thread-order-v1"] as? [String]
            ?? state["pinned-thread-ids"] as? [String]
            ?? legacy?.rows("SELECT id FROM threads WHERE is_pinned=1 AND archived=0 ORDER BY recency_at_ms DESC")
                .compactMap { $0["id"] } ?? []
        let codexPins = pinnedIDs.compactMap { id -> PrismThread? in
            if id.hasPrefix(PrismThread.codexPrefix) {
                return PrismThread.fromKey(id, cloudHost: nil, bindings: bindings, hostsByID: hostHints)
            }
            let resolved = bindings[id] ?? id
            let host = hostHints[resolved] ?? hostHints[id] ?? "local"
            return PrismThread.make(resolved, host: host)
        }.filter { !$0.host.hasPrefix("chatgpt:") }
        let chatPins = cloud.map { account in
            cloudPins.compactMap { ($0["id"] as? String).flatMap { PrismThread.make($0, host: account.host, chatGPT: true) } }
        } ?? []
        // The unified order annotates members; old or removed keys in it do not create pins.
        let preferred = (atoms["unified-sidebar-pinned-order-v1"] as? [String] ?? []).compactMap {
            PrismThread.fromKey($0, cloudHost: cloud?.host, bindings: bindings, hostsByID: hostHints)
        }
        let members = Set(codexPins + chatPins)
        pins = Self.unique(preferred.filter(members.contains) + codexPins + chatPins)
    }

    private static func unique<T: Hashable>(_ values: [T]) -> [T] {
        var seen: Set<T> = []
        return values.filter { seen.insert($0).inserted }
    }

    private static func remoteProject(_ id: String, host: String) -> String {
        "remote:" + PrismThread.encodedHost(host) + ":" + id
    }

    private static func rootIndex(_ projects: [Project]) -> [String: [String: Set<String>]] {
        var result: [String: [String: Set<String>]] = [:]
        for project in projects {
            for root in project.roots { result[project.host, default: [:]][root, default: []].insert(project.id) }
        }
        return result
    }

    private static func workspacePath(_ path: String) -> String? {
        guard path.hasPrefix("/"), !path.utf8.contains(0) else { return nil }
        var components: [Substring] = []
        for component in path.split(separator: "/") where component != "." {
            if component == ".." {
                if !components.isEmpty { components.removeLast() }
            } else { components.append(component) }
        }
        return "/" + components.joined(separator: "/")
    }

    private static func readProjects(state: JSONObject, atoms: JSONObject, root: URL, legacy: PrismDatabase?,
                                     remote: [JSONObject], cloud: JSONObject, aliases: [String: String]) -> [Project] {
        let local = state["local-projects"] as? [String: JSONObject] ?? [:]
        let appearances = state["project-appearances"] as? [String: JSONObject] ?? [:]
        let sqlProjects = legacy?.rows("SELECT id,name FROM projects ORDER BY position,id") ?? []
        let sqlRoots = legacy?.rows("SELECT project_id,path FROM project_roots ORDER BY position") ?? []
        let groupedRoots = Dictionary(grouping: sqlRoots, by: { aliases[$0["project_id"] ?? ""] ?? $0["project_id"] ?? "" })
        let sqlByID = Dictionary(sqlProjects.compactMap { row in
            row["id"].map { (aliases[$0] ?? $0, row) }
        }, uniquingKeysWith: { first, _ in first })
        let order = atoms["unified-sidebar-project-order-v1"] as? [String] ?? []
        let positions = Dictionary(order.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: min)
        let owner = state["electron-renderer-content-owner"] as? String ?? ""
        let pending = (state["electron-owner-value:app-server-pending-project-deletions-by-host:" + owner]
            ?? state["app-server-pending-project-deletions-by-host"]) as? [String: [String: JSONObject]] ?? [:]
        let deleting = pending["local:" + root.standardizedFileURL.path] ?? pending["local"] ?? [:]
        let deletedIDs = Array(deleting.keys) + deleting.values.compactMap { $0["projectId"] as? String }
        let excluded = Set(deletedIDs.map { aliases[$0] ?? $0 })
        var result = Set(local.keys).union(sqlByID.keys).subtracting(excluded).sorted().map { id in
            let raw = local[id] ?? [:]
            let names = [appearances[id]?["name"] as? String, raw["name"] as? String, sqlByID[id]?["name"]]
            let paths = (raw["rootPaths"] as? [String] ?? []) + (groupedRoots[id] ?? []).compactMap { $0["path"] }
            return Project(id: id, name: names.compactMap { $0 }.first(where: { !$0.isEmpty }) ?? id,
                           host: "local", roots: unique(paths.compactMap(workspacePath)))
        }
        result += remote.compactMap { project in
            guard let id = project["id"] as? String, let host = project["hostId"] as? String,
                  let path = project["remotePath"] as? String, !id.isEmpty, !host.isEmpty else { return nil }
            return Project(id: remoteProject(id, host: host), name: project["label"] as? String ?? id,
                           host: host, roots: workspacePath(path).map { [$0] } ?? [])
        }
        let cloudProjects = (cloud["projects"] as? [JSONObject] ?? []) +
            (cloud["pinnedProjects"] as? [JSONObject] ?? []).compactMap { $0["project"] as? JSONObject }
        result += cloudProjects.compactMap { project in
            guard let id = project["id"] as? String, !id.isEmpty else { return nil }
            // A local backing belongs to this account only if it identifies the same cloud principal.
            let mirror = local.first { _, metadata in
                guard let backing = metadata["chatGptBacking"] as? JSONObject,
                      let account = backing["accountId"] as? String, let user = backing["userId"] as? String,
                      PrismCloudAccount.forOwner(owner, hosts: ["chatgpt:" + account + ":" + user])?.accountID == account
                else { return false }
                return backing["projectId"] as? String == id
            }
            return Project(id: Self.cloudProjectPrefix + id,
                           name: mirror?.value["name"] as? String ?? project["name"] as? String ?? id,
                           host: "chatgpt", roots: [])
        }
        var seen: Set<String> = []
        return result.filter { seen.insert($0.id).inserted }.sorted {
            let a = positions[$0.id] ?? positions[Self.projectPrefix + $0.id] ?? Int.max
            let b = positions[$1.id] ?? positions[Self.projectPrefix + $1.id] ?? Int.max
            return a == b ? $0.id < $1.id : a < b
        }
    }

    private static func readSections(_ raw: Any?, db: PrismDatabase?, cloudHost: String?, bindings: [String: String],
                                     hosts: [String: String], aliases: [String: String], remoteProjects: [String: String]) -> [Section] {
        let container = raw as? JSONObject ?? [:]
        let items = container["sections"] as? [JSONObject] ?? raw as? [JSONObject] ?? []
        let retired = Set(container["appServerDeletedSectionIds"] as? [String] ?? [])
        let migrated = Set(container["appServerMigratedHostIds"] as? [String] ?? [])
        let order = (container["sectionOrder"] as? [String] ?? []).map { $0.replacingOccurrences(of: "^custom:", with: "", options: .regularExpression) }
        let dbSections = db?.rows("SELECT id,name FROM thread_sections WHERE name IS NOT NULL ORDER BY id") ?? []
        let readThreads = "SELECT id FROM threads WHERE thread_section_id=? AND archived=0 ORDER BY section_position,id"
        var claimed: Set<String> = []
        var visible = items.compactMap { section -> Section? in
            guard let id = section["id"] as? String, !id.isEmpty, !retired.contains(id),
                  let name = (section["name"] ?? section["title"]) as? String,
                  let keys = section["itemKeys"] as? [String] else { return nil }
            let native = (section["hostSectionIds"] as? [String: String])?["local"] ?? id
            guard !retired.contains(native) else { return nil }
            claimed.insert(native)
            let pending = section["pendingDeletionHostIdsByItemKey"] as? [String: [String]] ?? [:]
            var threads = keys.compactMap { key -> PrismThread? in
                guard let thread = PrismThread.fromKey(key, cloudHost: cloudHost, bindings: bindings, hostsByID: hosts),
                      !(pending[key] ?? []).contains(thread.host) else { return nil }
                return thread
            }
            if migrated.contains("local"), !retired.contains(native), dbSections.contains(where: { $0["id"] == native }) {
                // A migrated local section's database owns membership; keep its cloud and remote items.
                threads.removeAll { $0.host == "local" }
                threads += (db?.rows(readThreads, [native]) ?? []).compactMap { $0["id"] }
                    .compactMap { PrismThread.make($0, host: "local") }
                    .filter { pending[$0.key]?.contains("local") != true }
            }
            let projects = keys.compactMap { key -> String? in
                if key.hasPrefix(cloudProjectPrefix), cloudHost != nil { return key }
                guard key.hasPrefix(projectPrefix), key.count > projectPrefix.count else { return nil }
                let id = String(key.dropFirst(projectPrefix.count))
                return aliases[id] ?? remoteProjects[id] ?? id
            }
            return Section(id: id, name: name, threads: unique(threads), projects: unique(projects))
        }
        // The local app server can create sections after the renderer last persisted its atoms.
        if raw == nil || migrated.contains("local") {
            visible += dbSections.compactMap { row in
                guard let id = row["id"], let name = row["name"], !retired.contains(id), !claimed.contains(id) else { return nil }
                let threads = (db?.rows(readThreads, [id]) ?? []).compactMap { $0["id"] }
                    .compactMap { PrismThread.make($0, host: "local") }
                return Section(id: id, name: name, threads: threads, projects: [])
            }
        }
        let positions = Dictionary(order.enumerated().map { ($0.element, $0.offset) }, uniquingKeysWith: min)
        return visible.enumerated().sorted {
            let a = positions[$0.element.id] ?? (order.count + $0.offset)
            let b = positions[$1.element.id] ?? (order.count + $1.offset)
            return a < b
        }.map(\.element)
    }

    private func location(_ thread: PrismThread, row: [String: String]?, old: [String: String]?) -> Location {
        func resolve(_ value: String, projectHost: String = thread.host) -> Location {
            let alias = aliasesByHost[projectHost]?[value]
            let id = alias ?? (projectHost == "local" || projectHost.hasPrefix("chatgpt:")
                ? value : Self.remoteProject(value, host: projectHost))
            return projectIDs.contains(id) ? .project(id) : .unknown
        }
        if thread.chatGPT {
            let value = cloudThreads[thread.id]?["projectId"]
            if value is NSNull { return .unassigned }
            if let id = value as? String, !id.isEmpty { return resolve(Self.cloudProjectPrefix + id) }
            if let id = row?["project_id"], !id.isEmpty { return resolve(Self.cloudProjectPrefix + id) }
            return .unknown
        }
        let hostMatches = (hostsByID[thread.id] ?? "local") == thread.host
        let workspace = hostMatches ? atoms["thread-workspace-state-v1:" + thread.id] as? JSONObject : nil
        let binding = workspace?["projectMembership"] as? JSONObject ?? workspace?["project"] as? JSONObject
            ?? (hostMatches ? assignments[thread.id] : nil)
        if let id = binding?["projectId"] as? String, !id.isEmpty {
            if binding?["projectKind"] as? String == "remote" {
                if binding?["hostId"] as? String == thread.host { return resolve(id) }
            } else if hostMatches {
                return resolve(binding?["projectOrigin"] as? String == "chatgpt" ? Self.cloudProjectPrefix + id : id,
                               projectHost: "local")
            }
        }
        if hostMatches && projectless.contains(thread.id) { return .unassigned }
        if let id = row?["project_id"].flatMap({ $0.isEmpty ? nil : $0 }) ?? old?["project_id"], !id.isEmpty {
            return resolve(id)
        }
        let hints = state["electron-owner-value:thread-workspace-root-hints:" + account] as? [String: String]
            ?? state["thread-workspace-root-hints"] as? [String: String]
        let roots = [hostMatches ? hints?[thread.id] : nil, row?["cwd"], old?["cwd"]]
            .compactMap { $0 }.compactMap(Self.workspacePath)
        let index = rootsByHost[thread.host] ?? [:]
        let matches = roots.reduce(into: Set<String>()) { $0.formUnion(index[$1] ?? []) }
        guard matches.count == 1, let match = matches.first else { return .unknown }
        return .project(match)
    }

    func sidebar(inherited: Set<String>, editing: String?, visible: [String]) -> (state: JSONObject, editable: Set<String>) {
        var threads: [JSONObject] = []
        var customThreads: [JSONObject] = []
        var locations: JSONObject = [:]
        var editable = Set(projectIDs.map { "project:" + $0 })
        let detailKeys = Set(visible).union(inherited).union(editing.map { [$0] } ?? [])
        let details = detailKeys.sorted().compactMap {
            PrismThread.fromKey($0, cloudHost: cloudHost, bindings: bindings)
        }
        let rank = Dictionary(pins.enumerated().map { ($0.element, $0.offset + 1) }, uniquingKeysWith: min)
        let targets = Self.unique(pins + sections.flatMap(\.threads) + details)
        for thread in targets where allowedHosts.contains(thread.host) &&
            (!thread.host.hasPrefix("chatgpt:") || thread.chatGPT && thread.host == cloudHost) {
            let row = catalogSQL.flatMap { catalog?.rows($0, [thread.host, thread.id]).first }
            let old = thread.host == "local" ? legacySQL.flatMap { legacy?.rows($0, [thread.id]).first } : nil
            guard old?["archived"] != "1", row?["archived"] != "1", row?["missing_candidate"] != "1" else { continue }
            let cloud = thread.chatGPT ? cloudThreads[thread.id] : nil
            let title = [row?["display_title"], old?["name"], old?["title"], cloud?["title"] as? String]
                .compactMap { $0 }.first { !$0.isEmpty }
            let nativeIndex = rank[thread]
            let inSection = sectionThreads.contains(thread)
            let known = row != nil || old != nil || cloud != nil || inSection || nativeIndex != nil
            guard known else { continue }
            let choice = location(thread, row: row, old: old)
            // Present null means no project; an absent key leaves room for the live project list.
            if let value = choice.json { locations[thread.key] = value }
            editable.insert(thread.key)
            if let nativeIndex {
                var item = thread.json
                item["nativeIndex"] = nativeIndex
                item["projectId"] = choice.json
                if title == nil { item["pending"] = true }
                threads.append(item)
            }
            if inSection, let title {
                var item = thread.json
                item["key"] = thread.key
                item["title"] = title
                item["projectId"] = choice.json
                customThreads.append(item)
            }
        }
        return (["account": account, "threads": threads, "projects": projects.map(\.json),
                 "projectAliases": aliasesByHost["local"] ?? [:], "projectAliasesByHost": aliasesByHost,
                 "remoteProjectIDs": remoteProjectIDs,
                 "threadProjects": locations, "customSections": sections.map(\.json), "customThreads": customThreads,
                 "clientBindings": bindings], editable)
    }
}

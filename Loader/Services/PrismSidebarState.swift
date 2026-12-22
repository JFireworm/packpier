import Foundation

extension PrismCatalog {
    /// After migration the old JSON file remains on disk as a frozen snapshot.
    /// Never combine it with the live store, even during logout or a busy read.
    static func readSidebarState(root: URL) throws -> JSONObject {
        let file = root.appendingPathComponent(".codex-global-state.sqlite")
        guard FileManager.default.fileExists(atPath: file.path) else {
            return try readJSONObject(root.appendingPathComponent(".codex-global-state.json"))
        }
        guard let db = PrismDatabase(file) else {
            throw WireError.message("无法读取 Codex 侧栏数据库")
        }
        // One statement gives the owner, bindings and memberships the same SQLite
        // snapshot. Limit reads to sidebar fields, excluding unrelated settings.
        let rows = db.rows("""
            WITH active AS (
              SELECT json_extract(value, '$') AS owner FROM settings
              WHERE scope='global' AND key='electron-renderer-content-owner' AND json_type(value)='text'
            )
            SELECT scope, key, value FROM settings, active
            WHERE scope='global' AND key IN (
              'electron-renderer-content-owner', 'local-projects', 'project-appearances',
              'app-server-project-id-by-legacy-project-id-by-host', 'thread-project-assignments',
              'thread-project-membership-host-ids', 'projectless-thread-ids', 'pinned-thread-ids',
              'thread-workspace-root-hints', 'sidebar-custom-sections-v3',
              'electron-owner-value:thread-workspace-root-hints:' || owner,
              'electron-owner-value:app-server-pending-project-deletions-by-host:' || owner,
              'electron-account-remote-preference:remote-projects:' || owner
            )
            UNION ALL
            SELECT scope, key, value FROM settings, active
            WHERE scope='electron-owner-atoms:' || owner AND (
              key IN ('client-thread-bindings-v1','chatgpt-sidebar-state-v2','sidebar-custom-sections-v3',
                      'app-server-pinned-thread-order-v1','unified-sidebar-pinned-order-v1',
                      'unified-sidebar-project-order-v1') OR key GLOB 'thread-workspace-state-v1:*'
            )
            """)
        var state: JSONObject = [:]
        var atoms: JSONObject = [:]
        for row in rows {
            guard let key = row["key"], let raw = row["value"] else { continue }
            let value = try JSONSerialization.jsonObject(with: Data(raw.utf8), options: .fragmentsAllowed)
            if row["scope"] == "global" { state[key] = value }
            else { atoms[key] = value }
        }
        guard let owner = state["electron-renderer-content-owner"] as? String else {
            throw WireError.message("无法确定当前 Codex 账户")
        }
        state["electron-owner-atoms:" + owner] = atoms
        return state
    }
}

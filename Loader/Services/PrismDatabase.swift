import Foundation
import SQLite3

/// Keep all reads indexed by thread identity, with a separate connection per source.
final class PrismDatabase {
    private let database: OpaquePointer
    private var statements: [String: OpaquePointer] = [:]

    init?(_ url: URL) {
        var handle: OpaquePointer?
        guard sqlite3_open_v2(url.path, &handle, SQLITE_OPEN_READONLY, nil) == SQLITE_OK, let handle else {
            sqlite3_close(handle)
            return nil
        }
        database = handle
        sqlite3_busy_timeout(handle, 250)
    }

    deinit {
        for statement in statements.values { sqlite3_finalize(statement) }
        sqlite3_close(database)
    }

    func threadQuery(table: String, fields: [String], whereClause: String) -> String? {
        let columns = Set(rows("PRAGMA table_info(" + table + ")").compactMap { $0["name"] })
        guard !columns.isEmpty else { return nil }
        let select = (["1 AS found"] + fields.filter(columns.contains)).joined(separator: ",")
        return "SELECT " + select + " FROM " + table + " WHERE " + whereClause
    }

    func rows(_ sql: String, _ arguments: [String] = []) -> [[String: String]] {
        let statement: OpaquePointer
        if let cached = statements[sql] {
            statement = cached
        } else {
            var prepared: OpaquePointer?
            guard sqlite3_prepare_v2(database, sql, -1, &prepared, nil) == SQLITE_OK, let prepared else { return [] }
            statements[sql] = prepared
            statement = prepared
        }
        defer {
            sqlite3_reset(statement)
            sqlite3_clear_bindings(statement)
        }
        for (index, value) in arguments.enumerated() {
            let transient = unsafeBitCast(-1, to: sqlite3_destructor_type.self)
            guard sqlite3_bind_text(statement, Int32(index + 1), value, -1, transient) == SQLITE_OK else { return [] }
        }
        var result: [[String: String]] = []
        while true {
            switch sqlite3_step(statement) {
            case SQLITE_ROW:
                var row: [String: String] = [:]
                for column in 0..<sqlite3_column_count(statement) {
                    if let value = sqlite3_column_text(statement, column) {
                        row[String(cString: sqlite3_column_name(statement, column))] = String(cString: value)
                    }
                }
                result.append(row)
            case SQLITE_DONE: return result
            default: return []
            }
        }
    }
}

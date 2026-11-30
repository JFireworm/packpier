import CryptoKit
import Foundation

struct PrismThread: Hashable {
    static let clientPrefix = "client-new-thread:"
    static let codexPrefix = "codex:thread:"
    static let chatPrefix = "chatgpt:conversation:"
    private static let hostCharacters = CharacterSet(
        charactersIn: "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789-_.!~*'()"
    )

    let id: String
    let host: String
    let chatGPT: Bool

    var key: String {
        if chatGPT { return Self.chatPrefix + id }
        return Self.codexPrefix + Self.encodedHost(host) + ":" + id
    }

    static func encodedHost(_ host: String) -> String {
        host.addingPercentEncoding(withAllowedCharacters: hostCharacters) ?? host
    }

    var json: JSONObject { ["id": id, "hostId": host, "kind": chatGPT ? "chatgpt" : "codex"] }

    static func make(_ id: String, host: String, chatGPT: Bool = false) -> Self? {
        guard !id.isEmpty, id.utf8.count <= 512, !id.contains(where: \.isNewline),
              !id.utf8.contains(0), !host.isEmpty else { return nil }
        return Self(id: id, host: host, chatGPT: chatGPT)
    }

    static func fromKey(_ key: String, cloudHost: String?, bindings: [String: String],
                        hostsByID: [String: String] = [:]) -> Self? {
        if key.hasPrefix(chatPrefix), let cloudHost {
            return make(String(key.dropFirst(chatPrefix.count)), host: cloudHost, chatGPT: true)
        }
        guard key.hasPrefix(codexPrefix),
              let separator = key.dropFirst(codexPrefix.count).firstIndex(of: ":"),
              let storedHost = key[key.index(key.startIndex, offsetBy: codexPrefix.count)..<separator].removingPercentEncoding
        else { return nil }
        let id = String(key[key.index(after: separator)...])
        let resolved = storedHost == "local" ? bindings[id] ?? id : id
        let host = storedHost == "local" || storedHost == "remote"
            ? hostsByID[resolved] ?? hostsByID[id] ?? storedHost : storedHost
        return make(resolved, host: host)
    }
}

struct PrismCloudAccount {
    let host: String
    let accountID: String

    static func forOwner(_ owner: String, hosts: Set<String>) -> Self? {
        let matches = hosts.compactMap { host -> Self? in
            let parts = host.split(separator: ":", maxSplits: 2)
            guard parts.count == 3, parts[0] == "chatgpt", !parts[1].isEmpty, !parts[2].isEmpty,
                  let identity = try? JSONSerialization.data(withJSONObject: [String(parts[2]), String(parts[1])],
                                                             options: [.withoutEscapingSlashes]) else { return nil }
            // Codex persists the SHA-256 of JSON.stringify([userId, accountId]).
            let digest = SHA256.hash(data: identity).map { String(format: "%02x", $0) }.joined()
            return owner == digest ? Self(host: host, accountID: String(parts[1])) : nil
        }
        return matches.count == 1 ? matches.first : nil
    }
}

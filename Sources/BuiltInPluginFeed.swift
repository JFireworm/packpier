import CryptoKit
import Foundation

struct BuiltInPluginFeed {
    struct Entry: Decodable, Equatable {
        let id: String
        let version: String
        let minHostVersion: String
        let rendererAPI: Int
        let url: URL
        let sha256: String
        let notes: [String: String]?
    }

    struct Trust {
        let publicKey: String
        let hostVersion: String

        init(info: [String: Any]) {
            publicKey = info["PackpierPluginPublicKey"] as? String ?? ""
            hostVersion = info["CFBundleShortVersionString"] as? String ?? ""
        }

        func accepts(_ entry: Entry) -> Bool {
            entry.rendererAPI == 1 && Self.atLeast(hostVersion, entry.minHostVersion)
        }

        static func atLeast(_ installed: String, _ required: String) -> Bool {
            version(installed) && version(required) && installed.compare(required, options: .numeric) != .orderedAscending
        }

        static func version(_ value: String) -> Bool {
            value.range(of: #"^(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})\.(0|[1-9][0-9]{0,5})$"#,
                        options: .regularExpression) != nil
        }
    }

    private struct Envelope: Decodable { let manifest, signature: Data }
    private struct Manifest: Decodable { let schema: Int; let plugins: [Entry] }
    static let manifestLimit = 256 * 1024
    static let archiveLimit = 8 * 1024 * 1024
    static let assetHost = "github.com"
    private static let signatureContext = Data("Packpier built-in plugin feed v1\n".utf8)
    let entries: [Entry]

    init(envelope data: Data, trust: Trust) throws {
        guard data.count <= Self.manifestLimit,
              let envelope = try? JSONDecoder().decode(Envelope.self, from: data),
              let key = Data(base64Encoded: trust.publicKey),
              let publicKey = try? Curve25519.Signing.PublicKey(rawRepresentation: key),
              publicKey.isValidSignature(envelope.signature, for: Self.signatureContext + envelope.manifest),
              let manifest = try? JSONDecoder().decode(Manifest.self, from: envelope.manifest),
              manifest.schema == 1 else {
            throw PackpierError.message("插件更新清单签名无效。")
        }
        let ids = manifest.plugins.map(\.id)
        guard Set(ids).count == ids.count, manifest.plugins.allSatisfy(Self.valid) else {
            throw PackpierError.message("插件更新清单格式无效。")
        }
        entries = manifest.plugins
    }

    static func checksum(_ bytes: Data) -> String {
        SHA256.hash(data: bytes).map { String(format: "%02x", $0) }.joined()
    }

    static func newer(_ candidate: String, than installed: String) -> Bool {
        Trust.version(candidate) && candidate.compare(installed, options: .numeric) == .orderedDescending
    }

    static func repositoryAsset(_ url: URL) -> Bool {
        url.scheme == "https" && url.host == assetHost && url.port == nil &&
            url.user == nil && url.password == nil && url.query == nil && url.fragment == nil &&
            url.path.hasPrefix("/JFireworm/packpier/releases/download/")
    }

    private static func valid(_ entry: Entry) -> Bool {
        BuiltInPackages.ids.contains(entry.id) && Trust.version(entry.version) &&
            Trust.version(entry.minHostVersion) && entry.rendererAPI > 0 &&
            entry.sha256.range(of: #"^[0-9a-f]{64}$"#, options: .regularExpression) != nil &&
            repositoryAsset(entry.url) && entry.url.lastPathComponent == "\(entry.id)-\(entry.version).zip"
    }
}

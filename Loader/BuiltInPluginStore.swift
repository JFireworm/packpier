import Foundation

/// Only archives authenticated by the bundled bootstrap pins or the publisher can supply code.
final class BuiltInPluginStore {
    struct Artifact {
        let manifest: Object
        let version: String
        let renderer: String
        let bytes: Data

        init(id: String, bytes: Data) throws {
            let fm = FileManager.default
            let work = fm.temporaryDirectory.appendingPathComponent("packpier-renderer-" + UUID().uuidString)
            try fm.createDirectory(at: work, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            defer { try? fm.removeItem(at: work) }
            let file = work.appendingPathComponent("package.zip")
            try bytes.write(to: file)
            let package = try LocalPackage(source: file)
            let source = try package.readRootFile("renderer.bundle.js", limit: 1024 * 1024)
            guard package.name == id, BuiltInPluginFeed.Trust.version(package.version),
                  let manifest = try JSONSerialization.jsonObject(with: package.manifestData) as? Object,
                  let renderer = String(data: source, encoding: .utf8), !renderer.isEmpty else {
                throw LibraryError("内置插件更新包无效。")
            }
            self.manifest = manifest
            self.version = package.version
            self.renderer = renderer
            self.bytes = bytes
        }
    }

    private struct Receipt: Codable { let envelope, archive: Data }
    private struct Slot: Codable { let current: Receipt; let previous: Receipt? }
    private struct Update {
        let artifact: Artifact
        let receipt: Receipt
    }
    private let root: URL
    private let trust: BuiltInPluginFeed.Trust
    private var base: [String: Artifact] = [:]
    private var useRetainedRenderer: Set<String> = []
    private var updates: [String: Update] = [:]
    private var previous: [String: Update] = [:]
    private var rejected: Set<String> = []
    let hasBootstrap: Bool

    init(root: URL, runtime: URL, trust: BuiltInPluginFeed.Trust) throws {
        self.root = root
        self.trust = trust
        let fm = FileManager.default
        try fm.createDirectory(at: root, withIntermediateDirectories: true, attributes: [.posixPermissions: 0o700])
        guard try root.resourceValues(forKeys: [.isSymbolicLinkKey]).isSymbolicLink == false else {
            throw LibraryError("Invalid built-in update directory")
        }
        let pinData = try Data(contentsOf: runtime.appendingPathComponent("bootstrap-pins.json"))
        let pins = try JSONDecoder().decode([String: [String]].self, from: pinData)
        hasBootstrap = BuiltInPackages.ids.allSatisfy { fm.fileExists(atPath: root.appendingPathComponent("base-" + $0 + ".zip").path) }
        for id in BuiltInPackages.ids {
            let seed = root.appendingPathComponent("base-" + id + ".zip")
            let shipped = runtime.appendingPathComponent(id + ".zip")
            func pinned(_ url: URL) throws -> Data {
                let bytes = try Self.read(url, limit: BuiltInPluginFeed.archiveLimit)
                guard pins[id]?.contains(BuiltInPluginFeed.checksum(bytes)) == true else {
                    throw LibraryError("无法验证内置插件初始版本。")
                }
                return bytes
            }
            let data: Data
            let defaultArchive = try pinned(shipped)
            if let stored = try? pinned(seed) {
                data = stored
                if stored != defaultArchive { useRetainedRenderer.insert(id) }
            } else {
                data = defaultArchive
                try data.write(to: seed, options: .atomic)
            }
            base[id] = try Artifact(id: id, bytes: data)
            if let bytes = try? Self.read(updateFile(id), limit: BuiltInPluginFeed.archiveLimit * 3),
               let slot = try? JSONDecoder().decode(Slot.self, from: bytes) {
                if let artifact = try? verify(id: id, receipt: slot.current) {
                    updates[id] = Update(artifact: artifact, receipt: slot.current)
                }
                if let receipt = slot.previous, let artifact = try? verify(id: id, receipt: receipt) {
                    if updates[id] == nil { updates[id] = Update(artifact: artifact, receipt: receipt) }
                    else { previous[id] = Update(artifact: artifact, receipt: receipt) }
                }
            }
        }
    }

    func baseline(_ id: String) -> Artifact? { base[id] }
    func active(_ id: String) -> Artifact? { updates[id]?.artifact ?? base[id] }
    func rendererOverride(_ id: String) -> Artifact? {
        updates[id]?.artifact ?? (useRetainedRenderer.contains(id) ? base[id] : nil)
    }

    func install(id: String, envelope: Data, archive: URL) throws {
        guard let installed = active(id) else { throw LibraryError("未知内置插件。") }
        let receipt = try Receipt(envelope: envelope, archive: Self.read(archive, limit: BuiltInPluginFeed.archiveLimit))
        let artifact = try verify(id: id, receipt: receipt)
        guard BuiltInPluginFeed.newer(artifact.version, than: installed.version) else {
            throw LibraryError("插件版本已是最新，或更新包版本较旧。")
        }
        guard !rejected.contains(id + "@" + artifact.version) else {
            throw LibraryError("该版本在 Codex 窗口加载失败，已保留旧版。")
        }
        let data = try JSONEncoder().encode(Slot(current: receipt, previous: updates[id]?.receipt))
        try data.write(to: updateFile(id), options: .atomic)
        previous[id] = updates[id]
        updates[id] = Update(artifact: artifact, receipt: receipt)
    }

    func rollback(id: String, version: String) throws -> Bool {
        guard updates[id]?.artifact.version == version else { return false }
        if let prior = previous[id] {
            try JSONEncoder().encode(Slot(current: prior.receipt, previous: nil)).write(to: updateFile(id), options: .atomic)
        } else {
            try FileManager.default.removeItem(at: updateFile(id))
        }
        rejected.insert(id + "@" + version)
        updates[id] = previous.removeValue(forKey: id)
        return true
    }

    private func verify(id: String, receipt: Receipt) throws -> Artifact {
        let feed = try BuiltInPluginFeed(envelope: receipt.envelope, trust: trust)
        guard let entry = feed.entries.first(where: { $0.id == id }), trust.accepts(entry),
              receipt.archive.count <= BuiltInPluginFeed.archiveLimit,
              BuiltInPluginFeed.checksum(receipt.archive) == entry.sha256 else {
            throw LibraryError("插件更新包校验失败，或需要新版 Packpier。")
        }
        let artifact = try Artifact(id: id, bytes: receipt.archive)
        guard artifact.version == entry.version else { throw LibraryError("插件更新包版本不匹配。") }
        return artifact
    }

    private func updateFile(_ id: String) -> URL { root.appendingPathComponent(id + ".json") }

    private static func read(_ url: URL, limit: Int) throws -> Data {
        let info = try url.resourceValues(forKeys: [.isRegularFileKey, .isSymbolicLinkKey, .fileSizeKey])
        guard info.isRegularFile == true, info.isSymbolicLink == false, let size = info.fileSize, size <= limit else {
            throw LibraryError("插件更新文件不可读或体积超限。")
        }
        let bytes = try Data(contentsOf: url)
        guard bytes.count <= limit else { throw LibraryError("插件更新文件体积超限。") }
        return bytes
    }
}

import Foundation
import SwiftUI

private final class PluginAssetRedirects: NSObject, URLSessionTaskDelegate {
    func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                    newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
        let url = request.url
        let allowed = url?.scheme == "https" && url?.user == nil && url?.password == nil &&
            (["release-assets.githubusercontent.com", "objects.githubusercontent.com"].contains(url?.host ?? "") ||
             url.map(BuiltInPluginFeed.repositoryAsset) == true)
        completionHandler(allowed ? request : nil)
    }
}

struct BuiltInPluginNetwork {
    private let session: URLSession
    let feed: URL?
    let trust: BuiltInPluginFeed.Trust
    let fixture: URL?

    init(info: Fields = Bundle.main.infoDictionary ?? [:], resources: URL? = Bundle.main.resourceURL) {
        feed = (info["PackpierPluginFeedURL"] as? String).flatMap(URL.init(string:))
        trust = .init(info: info)
        fixture = info["PackpierPluginUpdatePreview"] as? Bool == true
            ? resources?.appendingPathComponent("PluginUpdatePreview", isDirectory: true) : nil
        let configuration = URLSessionConfiguration.ephemeral
        configuration.timeoutIntervalForRequest = 15
        configuration.timeoutIntervalForResource = 60
        configuration.httpShouldSetCookies = false
        session = URLSession(configuration: configuration, delegate: PluginAssetRedirects(), delegateQueue: nil)
    }

    func download(_ url: URL, limit: Int) async throws -> Data {
        guard BuiltInPluginFeed.repositoryAsset(url) else { throw PackpierError.message("插件更新地址无效。") }
        if let fixture { return try Data(contentsOf: fixture.appendingPathComponent(url.lastPathComponent)) }
        let (file, response) = try await session.download(from: url)
        defer { try? FileManager.default.removeItem(at: file) }
        let status = (response as? HTTPURLResponse)?.statusCode ?? 0
        guard status == 200 else {
            throw PackpierError.message(PPText.format("插件更新服务器返回 HTTP %d。", status))
        }
        let size = try file.resourceValues(forKeys: [.fileSizeKey]).fileSize
        guard let size, size <= limit else { throw PackpierError.message("插件更新文件体积超限。") }
        return try Data(contentsOf: file)
    }
}

@MainActor final class BuiltInPluginUpdates: ObservableObject {
    struct Candidate {
        let entry: BuiltInPluginFeed.Entry
        let envelope: Data
    }
    enum Status {
        case checking, latest, available(Candidate), incompatible(Candidate), installing, installed(String), failed(String)
    }

    private let defaults: UserDefaults
    private let network: BuiltInPluginNetwork
    private let lastAutomaticKey = "packpier.lastAutomaticBuiltInUpdateCheck"
    private let automaticKey = "packpier.automaticBuiltInPluginUpdates"
    private var scheduler: Task<Void, Never>?
    @Published private(set) var automatic: Bool
    @Published private(set) var statuses: [String: Status] = [:]

    init(defaults: UserDefaults = .standard, network: BuiltInPluginNetwork = .init()) {
        self.defaults = defaults
        self.network = network
        automatic = defaults.object(forKey: automaticKey) as? Bool ?? true
    }

    func setAutomatic(_ enabled: Bool) {
        automatic = enabled
        defaults.set(enabled, forKey: automaticKey)
    }

    func stopAutomatic() {
        scheduler?.cancel()
        scheduler = nil
    }

    func startAutomatic(packages: @escaping () -> [TweakPackage],
                        install: @escaping (Candidate, URL) async throws -> Void) {
        guard scheduler == nil else { return }
        scheduler = Task { [weak self] in
            // Schedule independently of Sparkle and its relaunch.
            var interval: Duration = self?.network.fixture == nil ? .seconds(30) : .seconds(900)
            while !Task.isCancelled {
                do { try await Task.sleep(for: interval) } catch { return }
                await self?.automaticCheck(packages: packages(), install: install)
                interval = .seconds(900)
            }
        }
    }

    private func automaticCheck(packages: [TweakPackage], install: (Candidate, URL) async throws -> Void) async {
        let installed = packages.filter { $0.actions["update"] as? Bool == true }
        let now = Date()
        let last = defaults.object(forKey: lastAutomaticKey) as? Date ?? .distantPast
        guard automatic, !installed.isEmpty, now.timeIntervalSince(last) >= 86_400 else { return }
        defaults.set(now, forKey: lastAutomaticKey)
        guard let (feed, envelope) = try? await fetch(), automatic, !Task.isCancelled else { return }
        for package in installed where automatic && !Task.isCancelled && !busy(package.id) {
            let result = status(for: package, feed: feed, envelope: envelope)
            statuses[package.id] = result
            if case .available(let candidate) = result {
                await apply(candidate, automatic: true, install: install)
            }
        }
    }

    func busy(_ id: String) -> Bool {
        switch statuses[id] {
        case .checking, .installing: return true
        default: return false
        }
    }

    func available(_ package: TweakPackage) -> Bool {
        if case .available(let candidate) = statuses[package.id] {
            return BuiltInPluginFeed.newer(candidate.entry.version, than: package.version)
        }
        return false
    }

    func check(_ package: TweakPackage) async {
        guard package.actions["update"] as? Bool == true, !busy(package.id) else { return }
        statuses[package.id] = .checking
        do {
            let (feed, envelope) = try await fetch()
            statuses[package.id] = status(for: package, feed: feed, envelope: envelope)
        } catch {
            statuses[package.id] = .failed(error.localizedDescription)
        }
    }

    func apply(_ candidate: Candidate, automatic: Bool = false,
               install: (Candidate, URL) async throws -> Void) async {
        let id = candidate.entry.id
        guard !busy(id) else { return }
        statuses[id] = .installing
        do {
            let data = try await network.download(candidate.entry.url, limit: BuiltInPluginFeed.archiveLimit)
            try Task.checkCancellation()
            if automatic, !self.automatic {
                statuses[id] = .available(candidate)
                return
            }
            guard data.count <= BuiltInPluginFeed.archiveLimit, BuiltInPluginFeed.checksum(data) == candidate.entry.sha256 else {
                throw PackpierError.message("插件更新包校验失败。")
            }
            let fm = FileManager.default
            let directory = fm.temporaryDirectory.appendingPathComponent("packpier-plugin-download-" + UUID().uuidString)
            try fm.createDirectory(at: directory, withIntermediateDirectories: false, attributes: [.posixPermissions: 0o700])
            defer { try? fm.removeItem(at: directory) }
            let file = directory.appendingPathComponent(id + ".zip")
            try data.write(to: file)
            try await install(candidate, file)
            statuses[id] = .installed(candidate.entry.version)
        } catch {
            statuses[id] = .failed(error.localizedDescription)
        }
    }

    func restored(id: String, error: String) {
        statuses[id] = .failed(PPText.format("插件更新后无法加载，已恢复上一版本。%@",
                                             error.isEmpty ? "" : " " + error))
    }

    private func fetch() async throws -> (BuiltInPluginFeed, Data) {
        guard let url = network.feed else { throw PackpierError.message("插件更新源不可用。") }
        let envelope = try await network.download(url, limit: BuiltInPluginFeed.manifestLimit)
        return (try BuiltInPluginFeed(envelope: envelope, trust: network.trust), envelope)
    }

    private func status(for package: TweakPackage, feed: BuiltInPluginFeed, envelope: Data) -> Status {
        guard let entry = feed.entries.first(where: { $0.id == package.id }),
              BuiltInPluginFeed.newer(entry.version, than: package.version) else { return .latest }
        let candidate = Candidate(entry: entry, envelope: envelope)
        return network.trust.accepts(entry) ? .available(candidate) : .incompatible(candidate)
    }
}

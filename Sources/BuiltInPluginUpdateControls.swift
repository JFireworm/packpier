import SwiftUI

struct PluginExportButton: View {
    let package: TweakPackage
    @ObservedObject var manager: Manager

    var body: some View {
        Button { manager.chooseExport(package) } label: {
            Label(LocalizedStringKey(manager.exportingID == package.id ? "正在导出…" : "导出 ZIP"),
                  systemImage: "square.and.arrow.up")
        }
        .disabled(!manager.canExport(package))
        .accessibilityIdentifier("market.export." + package.id)
    }
}

struct BuiltInPluginUpdateControls: View {
    let package: TweakPackage
    let title: String
    @ObservedObject var manager: Manager
    @ObservedObject var updates: BuiltInPluginUpdates
    let language: String

    var body: some View {
        VStack(alignment: .leading, spacing: 8) {
            ViewThatFits(in: .horizontal) {
                HStack { actions }
                VStack(alignment: .leading) { actions }
            }
            if let status = updates.statuses[package.id] {
                switch status {
                case .checking: progress("正在检查插件更新…")
                case .installing: progress("正在更新插件…")
                case .latest: Text("插件已是最新版本。").font(.caption).foregroundStyle(.secondary)
                case .installed(let version):
                    Text("已更新到 \(version)").font(.caption).foregroundStyle(.secondary)
                case .failed(let message):
                    Text(verbatim: PPText.get(message)).font(.caption).foregroundStyle(.red).textSelection(.enabled)
                case .available(let candidate):
                    if updates.available(package) { updateCard(candidate, compatible: true) }
                case .incompatible(let candidate): updateCard(candidate, compatible: false)
                }
            }
        }
    }

    @ViewBuilder private var actions: some View {
        PluginExportButton(package: package, manager: manager)
        Button("检查插件更新", systemImage: "arrow.clockwise") {
            Task { await updates.check(package) }
        }
        .disabled(updates.busy(package.id))
        .accessibilityIdentifier("market.checkUpdate." + package.id)
    }

    private func progress(_ text: String) -> some View {
        HStack(spacing: 6) {
            ProgressView().controlSize(.small)
            Text(LocalizedStringKey(text)).font(.caption).foregroundStyle(.secondary)
        }
    }

    private func updateCard(_ candidate: BuiltInPluginUpdates.Candidate, compatible: Bool) -> some View {
        let entry = candidate.entry
        let notes = entry.notes?[language] ?? entry.notes?["en"] ?? entry.notes?["zh-Hans"]
        return VStack(alignment: .leading, spacing: 8) {
            HStack(alignment: .center) {
                VStack(alignment: .leading, spacing: 2) {
                    Text(verbatim: title + " " + entry.version).font(.callout.weight(.semibold))
                    if compatible {
                        Text("只下载这个插件的 ZIP").font(.caption).foregroundStyle(.secondary)
                    } else {
                        Text("此插件版本需要新版 Packpier。").font(.caption).foregroundStyle(.secondary)
                    }
                }.fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: 10)
                if compatible {
                    Button("更新到 \(entry.version)") {
                        Task {
                            await updates.apply(candidate) { update, file in
                                try await manager.installBuiltInUpdate(update, file: file)
                            }
                        }
                    }
                    .buttonStyle(.borderedProminent)
                    .accessibilityIdentifier("market.update." + package.id)
                } else {
                    Button("前往设置与更新") { manager.page = "设置与更新" }
                }
            }
            if let notes, !notes.isEmpty {
                DisclosureGroup("更新说明") {
                    Text(verbatim: notes).frame(maxWidth: .infinity, alignment: .leading)
                }.font(.caption)
            }
        }
        .padding(10)
        .frame(maxWidth: .infinity, alignment: .leading)
        .background(Color.accentColor.opacity(0.10), in: RoundedRectangle(cornerRadius: 8))
    }
}

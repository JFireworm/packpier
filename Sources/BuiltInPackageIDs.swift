import Foundation

enum BuiltInPackages {
    static let sign = "p-sign"
    static let prism = "prism"
    static let background = "custom-background"
    static let ids: Set<String> = [sign, prism, background]

    /// FNV-1a. Keep the same stable preferences directory in both hosts.
    static func fingerprint(_ value: String) -> String {
        var hash: UInt64 = 0xcbf29ce484222325
        for byte in value.utf8 {
            hash ^= UInt64(byte)
            hash = hash &* 0x100000001b3
        }
        return String(format: "%016llx", hash)
    }

    static func upgrades(_ id: String, from old: String, to new: String) -> Bool {
        if id == sign { return old == "1.3.8" && new == "1.3.9" }
        if id == prism {
            return (old == "0.1.11" && new == "0.1.12") ||
                (new == "0.1.13" && ["0.1.11", "0.1.12"].contains(old)) ||
                (new == "0.1.14" && ["0.1.11", "0.1.12", "0.1.13"].contains(old)) ||
                (new == "0.1.15" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14"].contains(old)) ||
                (new == "0.1.16" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15"].contains(old)) ||
                (new == "0.1.17" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "0.1.16"].contains(old)) ||
                (new == "0.1.18" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "0.1.16", "0.1.17"].contains(old)) ||
                (new == "0.1.19" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "0.1.16", "0.1.17", "0.1.18"].contains(old)) ||
                (new == "0.1.20" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "0.1.16", "0.1.17", "0.1.18", "0.1.19"].contains(old)) ||
                (new == "0.1.21" && ["0.1.11", "0.1.12", "0.1.13", "0.1.14", "0.1.15", "0.1.16", "0.1.17", "0.1.18", "0.1.19", "0.1.20"].contains(old))
        }
        guard id == background else { return false }
        let legacy = ["1.3.14", "1.3.15", "1.3.16"].contains(old) ||
            old.range(of: #"^1\.3\.14-packpier\.[1-5]$"#, options: .regularExpression) != nil
        let beforeClipping = legacy || ["1.3.17", "1.3.18"].contains(old)
        return (new == "1.3.17" && legacy) ||
            (new == "1.3.19" && beforeClipping) ||
            (new == "1.3.20" && (beforeClipping || old == "1.3.19")) ||
            (new == "1.3.21" && (beforeClipping || ["1.3.19", "1.3.20"].contains(old))) ||
            (new == "1.3.22" && (beforeClipping || ["1.3.19", "1.3.20", "1.3.21"].contains(old))) ||
            (new == "1.3.23" && (beforeClipping || ["1.3.19", "1.3.20", "1.3.21", "1.3.22"].contains(old))) ||
            (new == "1.3.24" && (beforeClipping || ["1.3.19", "1.3.20", "1.3.21", "1.3.22", "1.3.23"].contains(old))) ||
            (new == "1.3.25" && (beforeClipping || ["1.3.19", "1.3.20", "1.3.21", "1.3.22", "1.3.23", "1.3.24"].contains(old))) ||
            (new == "1.3.26" && (beforeClipping || ["1.3.19", "1.3.20", "1.3.21", "1.3.22", "1.3.23", "1.3.24", "1.3.25"].contains(old)))
    }
}

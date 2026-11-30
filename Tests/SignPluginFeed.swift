import CryptoKit
import Foundation

let key = Curve25519.Signing.PrivateKey()
for argument in CommandLine.arguments.dropFirst() {
    let source = URL(fileURLWithPath: argument)
    let bytes = try Data(contentsOf: source)
    let signature = try key.signature(for: Data("Packpier built-in plugin feed v1\n".utf8) + bytes)
    let envelope = ["manifest": bytes.base64EncodedString(), "signature": signature.base64EncodedString()]
    try JSONEncoder().encode(envelope).write(to: source.appendingPathExtension("signed"))
}
print(key.publicKey.rawRepresentation.base64EncodedString())

// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GlyphNative",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "GlyphNative", targets: ["GlyphNativePlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios"),
        // WhisperKit (Argmax): Whisper on the phone, glyphOS's own speech recognition.
        .package(url: "https://github.com/argmaxinc/argmax-oss-swift.git", from: "1.1.0")
    ],
    targets: [
        // llama.cpp, for Qwen on the phone: its release xcframework, fetched by scripts/companion.sh.
        .binaryTarget(name: "llama", path: "ios/Frameworks/llama.xcframework"),
        .target(
            name: "GlyphNativePlugin",
            dependencies: [.product(name: "Capacitor", package: "capacitor-ios"), "llama",
                           .product(name: "WhisperKit", package: "argmax-oss-swift")],
            path: "ios/Sources/GlyphNativePlugin")
    ]
)

// swift-tools-version: 5.9
import PackageDescription

let package = Package(
    name: "GlyphNative",
    platforms: [.iOS(.v16)],
    products: [
        .library(name: "GlyphNative", targets: ["GlyphNativePlugin"])
    ],
    dependencies: [
        .package(name: "capacitor-ios", path: "../../ios/App/CapApp-SPM/symlinks/capacitor-ios")
    ],
    targets: [
        // llama.cpp, for Qwen on the phone: its release xcframework, fetched by scripts/companion.sh.
        .binaryTarget(name: "llama", path: "ios/Frameworks/llama.xcframework"),
        .target(
            name: "GlyphNativePlugin",
            dependencies: [.product(name: "Capacitor", package: "capacitor-ios"), "llama"],
            path: "ios/Sources/GlyphNativePlugin")
    ]
)

import Foundation

/// Where the app finds its string catalog and keeps rebuildable files. The
/// macOS test package (ios/Package.swift) has no app bundle or container.
nonisolated enum AppResources {
    #if canImport(UIKit)
    static let strings = LocalizedStringResource.BundleDescription.main
    static let caches = URL.cachesDirectory
    #else
    static let strings = LocalizedStringResource.BundleDescription.atURL(Bundle.module.bundleURL)
    static let caches = URL.temporaryDirectory.appending(path: "ActivityMapTests-\(ProcessInfo.processInfo.processIdentifier)", directoryHint: .isDirectory)
    #endif
}

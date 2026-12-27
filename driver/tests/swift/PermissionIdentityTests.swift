// 权限状态里报的是谁：负责的进程、它的应用包和图标。
import AppKit
import Darwin
import Foundation
import Testing
@testable import HammockDriver

@Test(arguments: [Int32(0), EIO, EPERM, EACCES, ENOMEM])
func failedProcessInspectionDoesNotReportAnExit(error: Int32) {
    let failure = NativePlatform.processIdentityFailure(error)
    #expect(failure.code == "PROCESS_INSPECTION_FAILED")
    #expect(!failure.message.contains("exited"))
    #expect(!failure.message.contains("Success"))
}

@MainActor @Test func applicationIconsUseBoundedNativePNGs() throws {
    let encoded = try #require(ApplicationIcon.png(at: "/System/Library/CoreServices/Finder.app/Contents/MacOS/Finder"))
    assertBoundedPNG(encoded)
}

@MainActor @Test func missingApplicationsHaveNoIcon() {
    #expect(ApplicationIcon.png(at: "/nonexistent/Fixture.app/Contents/MacOS/Fixture") == nil)
}

@MainActor @Test func genericApplicationArtworkCoversIconlessBundles() throws {
    let generic = try #require(ApplicationIcon.generic)
    assertBoundedPNG(generic)
    let root = FileManager.default.temporaryDirectory.appendingPathComponent(UUID().uuidString)
    defer { try? FileManager.default.removeItem(at: root) }
    let bundle = root.appendingPathComponent("Iconless.app")
    let macos = bundle.appendingPathComponent("Contents/MacOS")
    try FileManager.default.createDirectory(at: macos, withIntermediateDirectories: true)
    try FileManager.default.copyItem(atPath: "/bin/cat", toPath: macos.appendingPathComponent("iconless").path)
    let plist: [String: Any] = ["CFBundleIdentifier": "com.example.iconless", "CFBundleExecutable": "iconless", "CFBundlePackageType": "APPL"]
    let data = try PropertyListSerialization.data(fromPropertyList: plist, format: .xml, options: 0)
    try data.write(to: bundle.appendingPathComponent("Contents/Info.plist"))
    #expect(ApplicationIcon.png(at: macos.appendingPathComponent("iconless").path) == generic)
}

@MainActor private func assertBoundedPNG(_ encoded: String) {
    #expect(encoded.hasPrefix("data:image/png;base64,"))
    let data = Data(base64Encoded: String(encoded.dropFirst("data:image/png;base64,".count)))
    let bitmap = data.flatMap { NSBitmapImageRep(data: $0) }
    #expect(bitmap?.pixelsWide == 64)
    #expect(bitmap?.pixelsHigh == 64)
    #expect(encoded.utf8.count <= 65536)
}

@Test func resolvesTheCurrentProcessResponsibility() throws {
    let responsible = try #require(NativePlatform.responsiblePID(getpid()))
    #expect(responsible > 0)
    #expect(NativePlatform.responsiblePID(responsible) == responsible)
}

@MainActor @Test func unknownResponsibilityDoesNotInventAnApplication() {
    #expect(SystemPermissions.responsibleApplication(for: 1) == nil)
    #expect(SystemPermissions.responsibleApplication(for: Int32.max) == nil)
    #expect(NativePlatform.responsiblePID(Int32.max) == nil)
}

@MainActor @Test func permissionStatusKeepsProcessDiagnosticsSeparateFromLaunchMetadata() {
    let permissions = SystemPermissions()
    let state = permissions.status()
    #expect(state["helper"]["pid"] == .number(Double(getpid())))
    #expect(state["parent"]["pid"] == .number(Double(getppid())))
    if let source = state["launchApplication"].object {
        #expect(source["name"]?.string?.isEmpty == false)
        #expect(source["path"]?.string?.hasSuffix(".app") == true)
    }
    #expect(permissions.status()["launchApplication"] == state["launchApplication"])
}

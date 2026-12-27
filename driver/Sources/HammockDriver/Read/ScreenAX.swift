// 真的去问无障碍接口，给 ScreenElements.swift 用。一次读一个 `ScreenAXReader`，几次可以同时进行；共用的只有“替哪些进程打开过无障碍”。
// 每一问都带着剩下的时间做超时：对方不回话，最多卡到这次读的期限。
import ApplicationServices
import Foundation

/// 替哪些进程打开过无障碍。Chrome、Electron 平时不建控件树，要先说一声；说过的不再说。
final class OpenedProcesses: @unchecked Sendable {
    private let lock = NSLock()
    private var opened: [Int32: ProcessIdentity] = [:]

    /// 头一回替它打开时返回 true：控件树是慢慢建起来的，紧接着读到的不全。
    func open(_ pid: Int32, by set: (String) -> AXError) -> Bool {
        guard let identity = try? NativePlatform.identity(pid), lock.withLock({ opened[pid] != identity }) else { return false }
        var error = set("AXManualAccessibility")
        if error == .attributeUnsupported { error = set("AXEnhancedUserInterface") }
        guard error == .success else { return false }
        lock.withLock { opened[pid] = identity }
        return true
    }
}

final class ScreenAXReader {
    typealias Node = AXUIElement
    typealias Raw = [String: CFTypeRef]

    private typealias WindowFunction = @convention(c) (AXUIElement, UnsafeMutablePointer<CGWindowID>) -> AXError
    private struct Symbols: @unchecked Sendable {
        let window: WindowFunction?
        let subtree: AXSubtreeReader?
        init() {
            let framework = dlopen("/System/Library/Frameworks/ApplicationServices.framework/ApplicationServices", RTLD_LAZY | RTLD_LOCAL)
            window = framework.flatMap { dlsym($0, "_AXUIElementGetWindow") }.map { unsafeBitCast($0, to: WindowFunction.self) }
            subtree = AXSubtreeReader(framework: framework)
        }
    }
    private static let symbols = Symbols()

    static let names = ["AXRole", "AXSubrole", "AXTitle", "AXDescription", "AXValue", "AXPlaceholderValue", "AXHelp", "AXEnabled", "AXSelected", "AXFocused",
                        "AXPosition", "AXSize", "AXChildren"]
    /// 不会很大的那几样。
    static let light = names.filter { $0 != "AXValue" && $0 != "AXChildren" }
    /// 文稿比这还长，就不整篇要了。
    static let longText = 20_000

    private let deadline: UInt64
    /// 原生表格的行。一行整行取回，一次往返拿到这一行所有节点。
    private var rows: Set<AXUIElement> = []
    private var fetched: [AXUIElement: Raw] = [:]
    private var takesRows = true

    init(deadline: UInt64) { self.deadline = deadline }

    var access: ElementAccess<AXUIElement> {
        ElementAccess(facts: { [self] in facts($0, $1) }, loaded: { [self] in loaded($0) }, marked: { [self] in !(string($0, "AXMenuItemMarkChar") ?? "").isEmpty },
                      parent: { [self] in element($0, "AXParent") }, pressable: { [self] in actions($0).contains("AXPress") }, range: { [self] in range($0) }, picked: { [self] in span($0, "AXSelectedTextRange")?.length })
    }

    // ───── 问 ─────

    /// 期限到了是 false，不再问。
    private func prepare(_ element: AXUIElement) -> Bool {
        let now = EventClock.uptimeNanoseconds()
        guard now < deadline else { return false }
        return AXUIElementSetMessagingTimeout(element, Float(Double(deadline - now) / 1_000_000_000) + 0.004) == .success
    }

    private func batch(_ element: AXUIElement, _ names: [String]) -> Raw? {
        guard prepare(element) else { return nil }
        var output: CFArray?
        guard AXUIElementCopyMultipleAttributeValues(element, names as CFArray, [], &output) == .success, let values = output as [AnyObject]?, values.count == names.count else { return nil }
        return Dictionary(uniqueKeysWithValues: zip(names, values))
    }

    func attribute(_ element: AXUIElement, _ name: String) -> CFTypeRef? {
        guard prepare(element) else { return nil }
        var value: CFTypeRef?
        return AXUIElementCopyAttributeValue(element, name as CFString, &value) == .success ? value : nil
    }

    func element(_ element: AXUIElement, _ name: String) -> AXUIElement? { Self.element(attribute(element, name)) }
    func string(_ element: AXUIElement, _ name: String) -> String? { Self.string(attribute(element, name)) }

    private func actions(_ element: AXUIElement) -> [String] {
        guard prepare(element) else { return [] }
        var names: CFArray?
        return AXUIElementCopyActionNames(element, &names) == .success ? names as? [String] ?? [] : []
    }

    private func range(_ element: AXUIElement) -> (min: Double?, max: Double?) {
        let raw = batch(element, ["AXMinValue", "AXMaxValue"]) ?? [:]
        return (Self.number(raw["AXMinValue"]), Self.number(raw["AXMaxValue"]))
    }

    private func loaded(_ element: AXUIElement) -> Bool? {
        let raw = batch(element, ["AXLoaded", "AXLoadingProgress"]) ?? [:]
        return Self.loaded(Self.boolean(raw["AXLoaded"]), progress: Self.number(raw["AXLoadingProgress"]))
    }

    /// 网页出来了没有。Chrome 的“加载完”要等到最慢的统计脚本，它另外给的进度到八成，画面就出来了。
    static func loaded(_ flag: Bool?, progress: Double?) -> Bool? {
        if let progress, progress >= 0.8 { return true }
        return flag ?? (progress == nil ? nil : false)
    }

    // ───── 一个节点 ─────

    func facts(_ node: AXUIElement, _ place: ElementAccess<AXUIElement>.Place) -> ElementFacts<AXUIElement>? {
        if let raw = fetched.removeValue(forKey: node) { return Self.facts(raw) }
        if takesRows, rows.contains(node), prepare(node) {
            guard let row = Self.symbols.subtree?.read(node, names: Self.names), !row.isEmpty else {
                takesRows = false
                return batch(node, Self.names).map(Self.facts)
            }
            fetched.merge(row) { $1 }
            if let raw = fetched.removeValue(forKey: node) { return Self.facts(raw) }
        }
        // 整篇文稿、上万行的表格都在滚动区域里：先问是什么，再决定怎么要。
        let careful = place.inScroll && !place.web
        guard let raw = batch(node, careful ? Self.light : Self.names) else { return nil }
        var facts = Self.facts(raw)
        switch facts.role {
        case "AXTable" where !place.web, "AXOutline" where !place.web:
            if careful || facts.children.count > 40 { facts.children = visibleRows(node) ?? (careful ? children(node, "AXChildren") : facts.children) }
        case "AXTextArea" where careful: facts.value = text(node)
        default:
            if careful, let more = batch(node, ["AXValue", "AXChildren"]) {
                facts.value = Self.value(more["AXValue"])
                facts.children = Self.elements(more["AXChildren"])
            }
        }
        return facts
    }

    private func children(_ element: AXUIElement, _ name: String) -> [AXUIElement] { Self.elements(attribute(element, name)) }

    /// 表头和露出来的那几行。
    private func visibleRows(_ table: AXUIElement) -> [AXUIElement]? {
        let visible = children(table, "AXVisibleRows")
        guard !visible.isEmpty else { return nil }
        rows.formUnion(visible)
        return (element(table, "AXHeader").map { [$0] } ?? []) + visible
    }

    private func text(_ area: AXUIElement) -> String? {
        guard let count = Self.number(attribute(area, "AXNumberOfCharacters")), count > Double(Self.longText) else { return Self.value(attribute(area, "AXValue")) }
        var range = CFRange(location: 0, length: ElementText.value)
        return AXValueCreate(.cfRange, &range).flatMap { Self.string(parameterized(area, "AXStringForRange", $0)) }
    }

    // ───── 几个字的位置 ─────

    var texts: TextAccess<AXUIElement> {
        TextAccess(exposed: { [self] in exposed($0) }, bounds: { [self] in bounds($0, $1) })
    }

    /// 文稿露在外面的那一段。普通的输入框、网页里的一段字没有这一问。
    private func exposed(_ area: AXUIElement) -> (text: String, start: Int)? {
        guard var range = span(area, "AXVisibleCharacterRange"), range.location >= 0, range.length > 0 else { return nil }
        range.length = min(range.length, Self.longText)
        return AXValueCreate(.cfRange, &range).flatMap { Self.string(parameterized(area, "AXStringForRange", $0)) }.map { ($0, range.location) }
    }

    /// 第几个字起、几个字。
    private func span(_ node: AXUIElement, _ name: String) -> CFRange? {
        var range = CFRange()
        guard let raw = attribute(node, name), CFGetTypeID(raw) == AXValueGetTypeID(), AXValueGetValue(unsafeDowncast(raw, to: AXValue.self), .cfRange, &range) else { return nil }
        return range
    }

    private func bounds(_ node: AXUIElement, _ range: NSRange) -> CGRect? {
        var range = CFRange(location: range.location, length: range.length), rect = CGRect.zero
        guard let parameter = AXValueCreate(.cfRange, &range), let raw = parameterized(node, "AXBoundsForRange", parameter), CFGetTypeID(raw) == AXValueGetTypeID(),
              AXValueGetValue(unsafeDowncast(raw, to: AXValue.self), .cgRect, &rect),
              rect.minX.isFinite, rect.minY.isFinite, rect.width.isFinite, rect.height.isFinite else { return nil }
        return rect
    }

    private func parameterized(_ element: AXUIElement, _ name: String, _ parameter: CFTypeRef) -> CFTypeRef? {
        guard prepare(element) else { return nil }
        var value: CFTypeRef?
        return AXUIElementCopyParameterizedAttributeValue(element, name as CFString, parameter, &value) == .success ? value : nil
    }

    // ───── 找到窗口 ─────

    func windows(of app: AXUIElement) -> [AXUIElement] { children(app, "AXWindows") }

    func windowID(_ element: AXUIElement) -> UInt32? {
        guard let function = Self.symbols.window, prepare(element) else { return nil }
        var id: CGWindowID = 0
        return function(element, &id) == .success && id != 0 ? id : nil
    }

    /// 一点上最里面的那个。网页进程头一回被问到时会说“办不到”，隔一会儿就好。
    func hit(_ element: AXUIElement, _ point: CGPoint) -> AXUIElement? {
        for wait in [0, 12, 25] as [UInt64] {
            let now = EventClock.uptimeNanoseconds()
            guard now + (wait + 4) * 1_000_000 < deadline else { return nil }
            if wait > 0 { usleep(UInt32(wait * 1000)) }
            guard prepare(element) else { return nil }
            var hit: AXUIElement?
            let error = AXUIElementCopyElementAtPosition(element, Float(point.x), Float(point.y), &hit)
            if error == .success { return hit }
            guard error == .cannotComplete else { return nil }
        }
        return nil
    }

    /// 窗口服务器说的这个窗口，在无障碍里是哪个。有标题栏的在应用的窗口表里；菜单、弹出框、附着的面板不在，从它中间往上找。
    func root(of surface: DeskWindow, in app: AXUIElement) -> (element: AXUIElement, role: String)? {
        for name in ["AXFocusedWindow", "AXMainWindow"] {
            if let window = element(app, name), windowID(window) == surface.id { return (window, string(window, "AXRole") ?? "AXWindow") }
        }
        if !DeskSnapshot.menuLayers.contains(surface.layer), let window = children(app, "AXWindows").first(where: { windowID($0) == surface.id }) {
            return (window, string(window, "AXRole") ?? "AXWindow")
        }
        var current = hit(app, CGPoint(x: surface.frame.midX, y: surface.frame.midY))
        for _ in 0..<40 {
            guard let node = current, let raw = batch(node, ["AXRole", "AXParent"]), let role = Self.string(raw["AXRole"]) else { return nil }
            if ElementRoles.floating.contains(role) { return (node, role) }
            if role == "AXWindow" { return windowID(node) == surface.id ? (node, role) : nil }
            current = Self.element(raw["AXParent"])
        }
        return nil
    }

    // ───── 把回来的东西换成值 ─────

    static func facts(_ raw: Raw) -> ElementFacts<AXUIElement> {
        ElementFacts(role: string(raw["AXRole"]) ?? "AXUnknown", subrole: string(raw["AXSubrole"]), title: string(raw["AXTitle"]), description: string(raw["AXDescription"]),
                     value: value(raw["AXValue"]), placeholder: string(raw["AXPlaceholderValue"]), help: string(raw["AXHelp"]), enabled: boolean(raw["AXEnabled"]),
                     selected: boolean(raw["AXSelected"]), focused: boolean(raw["AXFocused"]), bounds: rect(raw["AXPosition"], raw["AXSize"]), children: elements(raw["AXChildren"]))
    }

    static func string(_ raw: CFTypeRef?) -> String? {
        guard let raw else { return nil }
        if CFGetTypeID(raw) == CFStringGetTypeID() { return raw as? String }
        return (raw as? NSAttributedString)?.string
    }

    static func boolean(_ raw: CFTypeRef?) -> Bool? {
        guard let raw, CFGetTypeID(raw) == CFBooleanGetTypeID() || CFGetTypeID(raw) == CFNumberGetTypeID() else { return nil }
        return (raw as? NSNumber)?.boolValue
    }

    static func number(_ raw: CFTypeRef?) -> Double? {
        guard let raw, CFGetTypeID(raw) == CFNumberGetTypeID() else { return nil }
        return (raw as? NSNumber)?.doubleValue
    }

    /// 勾选框的 0、1，滑块的数，文本框的字。小数去掉浮点的零头：0.30000001192 只会多占字数。
    static func value(_ raw: CFTypeRef?) -> String? {
        guard let raw else { return nil }
        if CFGetTypeID(raw) == CFBooleanGetTypeID() { return (raw as? NSNumber)?.boolValue == true ? "1" : "0" }
        if let number = number(raw) {
            let scale = abs(number) < 1 ? 1_000_000.0 : 1000
            let rounded = (number * scale).rounded() / scale
            return rounded == rounded.rounded() && abs(rounded) < 1e15 ? String(Int64(rounded)) : String(rounded)
        }
        return string(raw)
    }

    static func element(_ raw: CFTypeRef?) -> AXUIElement? {
        guard let raw, CFGetTypeID(raw) == AXUIElementGetTypeID() else { return nil }
        return unsafeDowncast(raw, to: AXUIElement.self)
    }

    static func elements(_ raw: CFTypeRef?) -> [AXUIElement] {
        guard let raw, CFGetTypeID(raw) == CFArrayGetTypeID(), let array = raw as? [AnyObject] else { return [] }
        return array.compactMap { element($0) }
    }

    static func rect(_ position: CFTypeRef?, _ size: CFTypeRef?) -> CGRect? {
        guard let position, let size, CFGetTypeID(position) == AXValueGetTypeID(), CFGetTypeID(size) == AXValueGetTypeID() else { return nil }
        var origin = CGPoint.zero, extent = CGSize.zero
        guard AXValueGetValue(unsafeDowncast(position, to: AXValue.self), .cgPoint, &origin), AXValueGetValue(unsafeDowncast(size, to: AXValue.self), .cgSize, &extent),
              origin.x.isFinite, origin.y.isFinite, extent.width.isFinite, extent.height.isFinite else { return nil }
        return CGRect(origin: origin, size: extent)
    }
}

enum ScreenAX {
    /// 读控件和找字共用：替谁打开过无障碍，说过一次就行。
    private static let opened = OpenedProcesses()

    static func source() -> ElementSource {
        let dock = SystemProcess("com.apple.dock")
        return ElementSource(trusted: { AXIsProcessTrusted() }, front: { front($0, $1, opened) }, at: { at($0, $1, $2, $3, opened, dock: dock.pid) })
    }

    static func texts() -> TextSource {
        TextSource(trusted: { AXIsProcessTrusted() }, find: { find($0, $1, opened) })
    }

    private static func open(_ pid: Int32, _ opened: OpenedProcesses, seconds: Float) -> (app: AXUIElement, fresh: Bool) {
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, seconds)
        return (app, opened.open(pid) { AXUIElementSetAttributeValue(app, $0 as CFString, kCFBooleanTrue) })
    }

    private static func front(_ scope: ElementScope, _ harvest: ElementHarvest, _ opened: OpenedProcesses) {
        let reader = ScreenAXReader(deadline: harvest.deadline)
        let (app, fresh) = open(scope.pid, opened, seconds: 0.1)
        // 刚打开的，控件树还在建：这一次读到的不全，要说。
        if fresh { harvest.cutShort() }
        let screen = scope.screen
        let walk = ElementWalk(access: reader.access, harvest: harvest, screen: screen, focus: reader.element(app, "AXFocusedUIElement"))
        walk.focusFirst(within: scope.surfaces.reduce(CGRect.null) { $0.union($1.frame) }.intersection(screen))
        for surface in scope.surfaces {
            guard !harvest.isOver else { return harvest.cutShort() }
            guard let root = reader.root(of: surface, in: app) else { continue }
            walk.walk(root.element, clip: surface.frame.intersection(screen))
            // 附着的面板开着时，下面的窗口按不动。
            if root.role == "AXSheet" { break }
        }
        for extra in scope.extras {
            guard !harvest.isOver else { return harvest.cutShort() }
            if let root = reader.root(of: extra, in: AXUIElementCreateApplication(extra.pid)) { walk.walk(root.element, clip: extra.frame.intersection(screen)) }
        }
    }

    private static func find(_ scope: TextScope, _ deadline: UInt64, _ opened: OpenedProcesses) -> TextFound? {
        let reader = ScreenAXReader(deadline: deadline)
        let app = open(scope.pid, opened, seconds: 0.1).app
        var loose: TextFound?
        for surface in scope.surfaces {
            guard let root = reader.root(of: surface, in: app) else { continue }
            let walk = ElementWalk(access: reader.access, harvest: ElementHarvest(deadline: deadline), screen: scope.box)
            guard let found = TextHunt(walk: walk, access: reader.texts, scope: scope).find(root.element, clip: surface.frame.intersection(scope.box)) else { continue }
            if !found.loose { return found }
            loose = loose ?? found
        }
        return loose
    }

    private static func at(_ point: CGPoint, _ owners: [Int32], _ shell: Set<Int32>, _ deadline: UInt64, _ opened: OpenedProcesses, dock: Int32?) -> ElementSpot {
        let reader = ScreenAXReader(deadline: deadline)
        if let first = owners.first { _ = open(first, opened, seconds: 0.03) }
        var hit = reader.hit(AXUIElementCreateSystemWide(), point)
        var pid = hit.flatMap(owner)
        if pid.map(shell.contains) ?? true {
            // 外壳画的圈和字盖在上面：绕过它，问下面的程序坞和那个窗口的应用。
            (hit, pid) = (nil, nil)
            for owner in (dock.map { [$0] } ?? []) + owners.prefix(3) {
                guard let found = reader.hit(AXUIElementCreateApplication(owner), point) else { continue }
                // 程序坞的窗口铺满整块屏，不等于这一点归它：只认图标。
                if owner == dock, reader.string(found, "AXRole") != "AXDockItem" { continue }
                (hit, pid) = (found, owner)
                break
            }
        }
        guard let hit, let pid else { return ElementSpot() }
        let walk = ElementWalk(access: reader.access, harvest: ElementHarvest(deadline: deadline), screen: .infinite)
        return ElementSpot(pid: pid, control: walk.control(at: point, hit: hit))
    }

    // ───── 动窗口：给 `openForward`、`raiseWindow` ─────

    private static func reader(_ milliseconds: UInt64) -> ScreenAXReader { ScreenAXReader(deadline: EventClock.uptimeNanoseconds() + milliseconds * 1_000_000) }

    static func bringForward(_ pid: Int32) {
        guard AXIsProcessTrusted() else { return }
        let app = AXUIElementCreateApplication(pid)
        AXUIElementSetMessagingTimeout(app, 0.2)
        AXUIElementSetAttributeValue(app, "AXFrontmost" as CFString, kCFBooleanTrue)
    }

    /// 还原最近用过的那个最小化窗口。
    static func restore(_ pid: Int32) -> Bool {
        guard AXIsProcessTrusted() else { return false }
        let reader = reader(200)
        guard let window = reader.windows(of: AXUIElementCreateApplication(pid)).first(where: { ScreenAXReader.boolean(reader.attribute($0, "AXMinimized")) == true }) else { return false }
        return AXUIElementSetAttributeValue(window, "AXMinimized" as CFString, kCFBooleanFalse) == .success
    }

    static func raise(_ id: UInt32, of pid: Int32) -> Bool {
        guard AXIsProcessTrusted() else { return false }
        let reader = reader(250)
        guard let window = reader.windows(of: AXUIElementCreateApplication(pid)).first(where: { reader.windowID($0) == id }) else { return false }
        if ScreenAXReader.boolean(reader.attribute(window, "AXMinimized")) == true { AXUIElementSetAttributeValue(window, "AXMinimized" as CFString, kCFBooleanFalse) }
        let raised = AXUIElementPerformAction(window, "AXRaise" as CFString) == .success
        return AXUIElementSetAttributeValue(window, "AXMain" as CFString, kCFBooleanTrue) == .success || raised
    }

    private static func owner(_ element: AXUIElement) -> Int32? {
        var pid: pid_t = 0
        return AXUIElementGetPid(element, &pid) == .success ? pid : nil
    }
}

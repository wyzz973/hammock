// 读最前面那个窗口里看得见的控件和文字，连同开着的菜单、弹出框、面板；还有屏幕上一点是什么控件。
// 属性、动作名、可写性分开问，四五百个节点就要四分之一秒。这里每个节点只问一次：哪些算控件按角色定，
// 看不见的整枝不进去，到了时间把读到的先交出去，应用卡住了也不等它。
// 这个文件只有判断；真的去问无障碍接口的在 ScreenAX.swift，测试给一棵写好的树。
import CoreGraphics
import Foundation

/// 一个节点一次问回来的东西。
struct ElementFacts<Node> {
    var role: String
    var subrole: String?
    var title: String?
    var description: String?
    var value: String?
    var placeholder: String?
    var help: String?
    var enabled: Bool?
    var selected: Bool?
    var focused: Bool?
    var bounds: CGRect?
    var children: [Node] = []

    /// 对外说的角色。密码框、搜索框在接口里是文本框的一种，会话要分得清：密码框里不能打字，搜索框里按回车不是发送。
    var spokenRole: String {
        switch subrole {
        case "AXSecureTextField"?, "AXSearchField"?, "AXSwitch"?: return subrole!
        default: return role
        }
    }

    /// 标题和描述里信息多的那一个。
    var name: String? {
        let title = ElementText.line(title), description = ElementText.line(description)
        guard let title else { return description }
        return (description?.count ?? 0) > title.count ? description : title
    }

    /// 一段文字节点的字。
    var words: String? { ElementText.line(value) ?? name }
}

enum ElementText {
    static let label = 160, words = 400, value = 2000

    /// 空白连成一个空格；没有字就是 nil。
    static func line(_ text: String?) -> String? {
        guard let text, !text.isEmpty else { return nil }
        // 整篇文稿也会从这里过，先截短再收拾。
        let words = text.prefix(4000).split(whereSeparator: \.isWhitespace)
        return words.isEmpty ? nil : words.joined(separator: " ")
    }
}

/// 问一个节点的几句话。
struct ElementAccess<Node: Hashable> {
    /// 节点在哪儿：大文稿、大表格只会在滚动区域里，网页里的表格不能按原生的那样整行取。
    struct Place { var inScroll = false; var web = false }
    /// 一次问齐。节点没了、应用没有及时回答，是 nil。
    var facts: (Node, Place) -> ElementFacts<Node>?
    /// 网页出来了没有；读不到是 nil。
    var loaded: (Node) -> Bool?
    /// 菜单项前面有没有勾。
    var marked: (Node) -> Bool
    var parent: (Node) -> Node?
    var pressable: (Node) -> Bool
    /// 滑块两头的数。只问滑块、步进器。
    var range: (Node) -> (min: Double?, max: Double?)
    /// 文本框里选中了几个字（UTF-16）。只问有焦点的那个。
    var picked: (Node) -> Int? = { _ in nil }
}

// ───── 读到的 ─────

/// 一个控件。
struct ElementControl: Sendable, Equatable {
    var role: String
    var label: String?
    var value: String?
    var enabled = true
    var checked: JSONValue?
    var selected: Bool?
    var focused = false
    /// 光标所在的框里选中了几个字：点在选中的字里面，应用先当是要拖它，会话得先收起来。
    var picked: Int?
    /// 滑块两头的数：会话按它算出该拖到哪儿。
    var min: Double?
    var max: Double?
    var bounds: CGRect

    var fields: [String: JSONValue] {
        var fields: [String: JSONValue] = ["role": .string(role), "label": label.map(JSONValue.string) ?? .null, "value": value.map(JSONValue.string) ?? .null,
                                           "enabled": .bool(enabled), "bounds": Self.box(bounds)]
        if let checked { fields["checked"] = checked }
        if let selected { fields["selected"] = .bool(selected) }
        if focused { fields["focused"] = .bool(true) }
        if let picked { fields["picked"] = .number(Double(picked)) }
        if let min { fields["min"] = .number(min) }
        if let max { fields["max"] = .number(max) }
        return fields
    }

    /// 勾选状态：复选框、单选按钮、开关的值 0 / 1 / 2 分别是未选、选中、部分选中。
    static let checkableRoles: Set<String> = ["AXCheckBox", "AXRadioButton", "AXSwitch", "AXToggle"]

    static func checked(role: String, value: String?) -> JSONValue? {
        guard checkableRoles.contains(role), let value else { return nil }
        switch value {
        case "0": return .bool(false)
        case "1": return .bool(true)
        case "2": return .string("mixed")
        default: return nil
        }
    }

    static func box(_ rect: CGRect) -> JSONValue {
        let left = rect.minX.rounded(), top = rect.minY.rounded()
        let sides: [Double] = [left, top, Swift.max(1, rect.maxX.rounded() - left), Swift.max(1, rect.maxY.rounded() - top)]
        return .array(sides.map { .number($0) })
    }
}

/// 读到的先放在这里。读的那边卡在一个不回话的应用上时，等的这边到点照样能把已经有的拿走。
final class ElementHarvest: @unchecked Sendable {
    struct Words: Sendable, Equatable { var text: String; var bounds: CGRect }

    struct Crop: Sendable, Equatable {
        var controls: [ElementControl] = []
        var words: [Words] = []
        /// 没读全：到时间了、数目到顶了、有节点没回话。
        var truncated = false
        var loading = false
    }

    let maxElements: Int
    let maxTexts: Int
    /// 开机后的纳秒。
    let deadline: UInt64
    private let condition = NSCondition()
    private var crop = Crop()
    private var ended = false
    private var closed = false

    init(maxElements: Int = 250, maxTexts: Int = 120, deadline: UInt64) {
        self.maxElements = maxElements
        self.maxTexts = maxTexts
        self.deadline = deadline
    }

    /// 该收手了：到时间了，或者已经没人等。
    var isOver: Bool {
        if EventClock.uptimeNanoseconds() >= deadline { return true }
        return condition.withLock { closed }
    }

    var isFull: Bool { condition.withLock { crop.controls.count >= maxElements && crop.words.count >= maxTexts } }

    func add(_ control: ElementControl) {
        condition.withLock {
            if crop.controls.count < maxElements { crop.controls.append(control) } else { crop.truncated = true }
        }
    }

    func add(_ words: Words) {
        condition.withLock {
            if crop.words.count < maxTexts { crop.words.append(words) } else { crop.truncated = true }
        }
    }

    func cutShort() { condition.withLock { crop.truncated = true } }
    func stillLoading() { condition.withLock { crop.loading = true } }

    /// 读完了。
    func end() {
        condition.withLock { ended = true; condition.broadcast() }
    }

    /// 没人等了。
    func close() {
        condition.withLock { closed = true; condition.broadcast() }
    }

    /// 等到读完、没人等了，或者 `uptime`；拿走现在有的，之后读到的不算。
    func take(until uptime: UInt64) -> Crop {
        condition.withLock {
            while !ended, !closed {
                let now = EventClock.uptimeNanoseconds()
                guard now < uptime else { break }
                _ = condition.wait(until: Date(timeIntervalSinceNow: Double(uptime - now) / 1_000_000_000))
            }
            closed = true
            var result = crop
            if !ended { result.truncated = true }
            return result
        }
    }
}

// ───── 走一遍 ─────

enum ElementRoles {
    /// 列成控件。里面的字就是它的名字，不再往里走。
    static let controls: Set<String> = [
        "AXButton", "AXLink", "AXCheckBox", "AXRadioButton", "AXSwitch", "AXToggle", "AXSlider", "AXTextField", "AXTextArea", "AXSecureTextField", "AXSearchField",
        "AXComboBox", "AXPopUpButton", "AXMenuButton", "AXMenuItem", "AXMenuBarItem", "AXImage", "AXIncrementor", "AXStepper", "AXDisclosureTriangle",
        "AXColorWell", "AXDateField", "AXTimeField", "AXDateTimeArea", "AXDockItem", "AXTab",
    ]
    /// 能打字的。
    static let fields: Set<String> = ["AXTextField", "AXTextArea", "AXSecureTextField", "AXSearchField", "AXComboBox"]
    /// 值有意义的。按钮、链接、图片的值各家乱填，不带。
    static let valued: Set<String> = fields.union(["AXSlider", "AXIncrementor", "AXStepper", "AXCheckBox", "AXRadioButton", "AXSwitch", "AXToggle", "AXPopUpButton",
                                                   "AXDisclosureTriangle", "AXDateField", "AXTimeField", "AXDateTimeArea", "AXCell", "AXLevelIndicator", "AXProgressIndicator"])
    /// 有两头的数的。
    static let ranged: Set<String> = ["AXSlider", "AXIncrementor", "AXStepper"]
    /// 整枝不看：滚动条、列（行里都有了）、标尺、分隔条。
    static let ignored: Set<String> = ["AXScrollBar", "AXColumn", "AXValueIndicator", "AXGrowArea", "AXRuler", "AXRulerMarker", "AXSplitter", "AXHandle", "AXMatte"]
    /// 自己是单独的窗口，可以伸到主窗口外面去。
    static let floating: Set<String> = ["AXMenu", "AXPopover", "AXSheet", "AXDrawer"]
    /// 只露出里面的一部分。
    static let clipping: Set<String> = ["AXScrollArea", "AXWebArea", "AXMenu", "AXPopover", "AXSheet", "AXDrawer"]
    /// 窗口左上角那几个按钮，应用不给它们名字，或者只叫“关闭”。说清楚关的是整个窗口：标签页的 × 也叫“关闭”。
    static let windowButtons = ["AXCloseButton": "关闭窗口", "AXMinimizeButton": "最小化窗口", "AXZoomButton": "缩放窗口", "AXFullScreenButton": "全屏"]
}

final class ElementWalk<Node: Hashable> {
    static var maxDepth: Int { 120 }
    static var maxNodes: Int { 4000 }
    /// 一串孩子多过这个数，才值得先找露出来的那一段。
    static var longRun: Int { 48 }

    private let access: ElementAccess<Node>
    private let harvest: ElementHarvest
    private let screen: CGRect
    /// 光标所在的那个。
    private let focus: Node?
    private var known: [Node: ElementFacts<Node>] = [:]
    private var silent: Set<Node> = []
    private var seen: Set<Node> = []
    private var listed: Set<Node> = []

    private struct Step {
        let node: Node
        let clip: CGRect
        var depth = 0
        var place = ElementAccess<Node>.Place()
        /// 在原生表格的一行里：没在编辑的文本框只是一段字。
        var row = false
        /// 这段字已经当了那一行的名字，不用再说一遍。
        var said: String?
    }

    init(access: ElementAccess<Node>, harvest: ElementHarvest, screen: CGRect, focus: Node? = nil) {
        self.access = access
        self.harvest = harvest
        self.screen = screen
        self.focus = focus
    }

    private func facts(_ node: Node, _ place: ElementAccess<Node>.Place) -> ElementFacts<Node>? {
        if let facts = known[node] { return facts }
        if silent.contains(node) { return nil }
        guard known.count < Self.maxNodes, !harvest.isOver else { harvest.cutShort(); return nil }
        guard let facts = access.facts(node, place) else {
            silent.insert(node)
            return nil
        }
        known[node] = facts
        return facts
    }

    /// 正在打字的那一格最要紧：先列它，后面到时间了、数目到顶了也漏不掉。
    func focusFirst(within clip: CGRect) {
        guard let focus, let facts = facts(focus, .init(inScroll: true)), ElementRoles.fields.contains(facts.spokenRole),
              let shown = shown(facts, in: clip), let shown else { return }
        listed.insert(focus)
        harvest.add(control(focus, facts, label: facts.name ?? ElementText.line(facts.placeholder), bounds: shown))
    }

    func walk(_ root: Node, clip: CGRect) {
        var pending = [Step(node: root, clip: clip)]
        while let step = pending.popLast() {
            if harvest.isOver { harvest.cutShort(); return }
            if harvest.isFull { harvest.cutShort(); return }
            guard step.depth < Self.maxDepth else { harvest.cutShort(); continue }
            guard seen.insert(step.node).inserted, let facts = facts(step.node, step.place) else { continue }
            pending.append(contentsOf: visit(step, facts).reversed())
        }
    }

    /// 露在外面的那一块。外层的 nil 是整枝都看不见；里层的 nil 是它自己没有大小，孩子可能有。
    private func shown(_ facts: ElementFacts<Node>, in clip: CGRect) -> CGRect?? {
        guard let bounds = facts.bounds, bounds.width > 0, bounds.height > 0 else { return .some(nil) }
        let shown = bounds.intersection(clip)
        // Chrome 把滚出去的贴在边上，留一个像素：也是看不见。
        guard !shown.isNull, shown.width > 1, shown.height > 1 else { return nil }
        return shown
    }

    private func visit(_ step: Step, _ facts: ElementFacts<Node>) -> [Step] {
        let role = facts.spokenRole
        if ElementRoles.ignored.contains(role) { return [] }
        var clip = ElementRoles.floating.contains(role) ? screen : step.clip
        guard let shown = shown(facts, in: clip) else { return [] }
        if ElementRoles.clipping.contains(role), let shown { clip = shown }

        if role == "AXStaticText" || (role == "AXHeading" && facts.children.isEmpty) {
            say(facts, step, shown)
            return []
        }
        // 表格里的文件名、名字常是文本框，只有改名的时候才真的能打字。
        if step.row, !step.place.web, role == "AXTextField", step.node != focus {
            say(facts, step, shown)
            return []
        }
        if ElementRoles.controls.contains(role) { return visitControl(step, facts, shown, clip) }

        var inside = step
        inside.said = nil
        if role == "AXRow" {
            inside.row = true
            // 一行的名字是里面第一段字，选没选中看它；别的字和按钮照样一个个列。网页拿表格排版的多，那里的行选中了才列。
            if let shown, !step.place.web || facts.selected == true, let label = facts.name ?? words(under: facts.children, step.place, firstOnly: true) {
                inside.said = label
                list(control(step.node, facts, label: label, bounds: shown), step.node)
            }
        } else if facts.children.isEmpty, let shown, let label = facts.name ?? (role == "AXCell" ? ElementText.line(facts.value) : nil) {
            // 没有角色的小东西，自己有名字、里面又没有别的：多半是画成按钮的一块。
            list(control(step.node, facts, label: label, bounds: shown), step.node)
        }
        if role == "AXWebArea" {
            // 只看最外面那一层网页：里面嵌的广告框慢慢加载，不耽误做事。
            if !step.place.web, access.loaded(step.node) == false { harvest.stillLoading() }
            inside.place.web = true
        }
        inside.place.inScroll = role == "AXScrollArea"
        var children = facts.children
        if role == "AXWindow", let sheet = children.first(where: { self.facts($0, inside.place)?.role == "AXSheet" }) {
            // 附着的面板开着时，下面的按不动。
            children = [sheet]
        }
        return exposed(children, clip, inside.place).map {
            Step(node: $0, clip: clip, depth: step.depth + 1, place: inside.place, row: inside.row, said: inside.said ?? (inside.row ? step.said : nil))
        }
    }

    private func visitControl(_ step: Step, _ facts: ElementFacts<Node>, _ shown: CGRect?, _ clip: CGRect) -> [Step] {
        let role = facts.spokenRole, isField = ElementRoles.fields.contains(role)
        if let shown {
            var label = facts.subrole.flatMap { ElementRoles.windowButtons[$0] } ?? facts.name
            if label == nil, isField { label = ElementText.line(facts.placeholder) }
            if label == nil, !isField { label = words(under: facts.children, step.place) }
            label = label ?? ElementText.line(facts.help)
            // 没名字的图片是装饰，没名字的菜单项是分隔线。
            if label == nil, role == "AXImage" || role == "AXMenuItem" { return [] }
            if label != step.said || label == nil || role != "AXImage" { list(control(step.node, facts, label: label, bounds: shown), step.node) }
        }
        // 网页里的编辑框里面还有一段段的字、链接、待办的勾：都要。普通的输入框没有孩子。
        guard isField, !facts.children.isEmpty else { return [] }
        return exposed(facts.children, clip, step.place).map { Step(node: $0, clip: clip, depth: step.depth + 1, place: .init(web: step.place.web)) }
    }

    private func list(_ control: ElementControl, _ node: Node) {
        if listed.insert(node).inserted { harvest.add(control) }
    }

    private func say(_ facts: ElementFacts<Node>, _ step: Step, _ shown: CGRect?) {
        guard let shown, let text = facts.words, text != step.said else { return }
        if facts.selected == true, facts.role == "AXStaticText" {
            // 网页列表框里选中的那一项也是一段文字：选中了要说。
            list(ElementControl(role: facts.role, label: String(text.prefix(ElementText.label)), selected: true, bounds: shown), step.node)
        } else {
            harvest.add(.init(text: String(text.prefix(ElementText.words)), bounds: shown))
        }
    }

    func control(_ node: Node, _ facts: ElementFacts<Node>, label: String?, bounds: CGRect) -> ElementControl {
        let role = facts.spokenRole
        var value = ElementRoles.valued.contains(role) ? facts.value.map { String($0.prefix(ElementText.value)) } : nil
        // 有的应用把密码原样给出来。只说有几个字。
        if role == "AXSecureTextField" { value = value.map { String(repeating: "•", count: $0.count) } }
        var result = ElementControl(role: role, label: label.map { ColorWords.plain(String($0.prefix(ElementText.label))) }, value: value.map(ColorWords.plain), enabled: facts.enabled ?? true, bounds: bounds)
        result.checked = ElementControl.checked(role: role, value: value) ?? (role == "AXMenuItem" && access.marked(node) ? .bool(true) : nil)
        if let selected = facts.selected, selected || role == "AXRow" || role == "AXCell" { result.selected = selected }
        result.focused = focus.map { $0 == node } ?? (facts.focused == true)
        if result.focused, ElementRoles.fields.contains(role), let picked = access.picked(node), picked > 0 { result.picked = picked }
        if ElementRoles.ranged.contains(role) { (result.min, result.max) = access.range(node) }
        return result
    }

    /// 里面的字，连起来。问过的都记着，后面走到时不用再问。
    private func words(under nodes: [Node], _ place: ElementAccess<Node>.Place, firstOnly: Bool = false) -> String? {
        var pending = Array(nodes.reversed()), budget = 12
        var found: [String] = [], picture: String?
        while let node = pending.popLast(), budget > 0 {
            budget -= 1
            guard let facts = facts(node, place) else { continue }
            if facts.role == "AXStaticText" || facts.role == "AXTextField" || facts.role == "AXHeading", let text = facts.words {
                if firstOnly { return text }
                found.append(text)
                continue
            }
            if picture == nil { picture = facts.name }
            pending.append(contentsOf: facts.children.prefix(12).reversed())
        }
        return found.isEmpty ? picture : found.joined(separator: " ")
    }

    /// 很长的一串（网页正文、长列表）多半在画面外面，一个个问过去，时间全花在看不见的上面。从上到下排的，二分找到露出来的那一段；
    /// 看着不像从上到下排的（弹层常和正文并排放着），照旧全看。
    private func exposed(_ children: [Node], _ clip: CGRect, _ place: ElementAccess<Node>.Place) -> [Node] {
        guard children.count > Self.longRun else { return children }
        // -1 在上面，0 看得见，1 在下面。
        func side(_ index: Int) -> Int? {
            guard let bounds = facts(children[index], place)?.bounds else { return nil }
            if bounds.maxY <= clip.minY + 1 { return -1 }
            return bounds.minY >= clip.maxY - 1 ? 1 : 0
        }
        guard let first = side(0), let last = side(children.count - 1), first < last else { return children }
        /// 第一个到了 `bound` 这一边的。
        func boundary(_ bound: Int) -> Int? {
            var low = 0, high = children.count - 1
            while low < high {
                let middle = (low + high) / 2
                guard let side = side(middle) else { return nil }
                if side >= bound { high = middle } else { low = middle + 1 }
            }
            return low
        }
        guard let from = first == 0 ? 0 : boundary(0), let to = last == 0 ? children.count - 1 : boundary(1), from <= to else { return children }
        // 两头多看几个：标题、浮在边上的图不一定按次序排。
        return Array(children[max(0, from - 3)...min(children.count - 1, to + 3)])
    }

    // ───── 找字 ─────

    /// 一段字。`own`：框就是这段字的框，里面几个字的位置也问得到；不是的话是按钮、图片这种，框比字大。
    struct Piece {
        let node: Node
        let text: String
        let bounds: CGRect
        let clip: CGRect
        let own: Bool
    }

    /// 这一块里的每一段字，按树的次序。控件里面的也进去：链接、按钮上的字，要问里面那一段才有准位置。`each` 返回 false 就不再往下走。
    func pieces(_ root: Node, clip: CGRect, each: (Piece) -> Bool) {
        var pending = [Step(node: root, clip: clip)]
        while let step = pending.popLast(), !harvest.isOver {
            guard step.depth < Self.maxDepth, seen.insert(step.node).inserted, let facts = facts(step.node, step.place) else { continue }
            let role = facts.spokenRole
            if ElementRoles.ignored.contains(role) || role == "AXSecureTextField" { continue }
            var clip = ElementRoles.floating.contains(role) ? screen : step.clip
            guard let shown = shown(facts, in: clip) else { continue }
            if ElementRoles.clipping.contains(role), let shown { clip = shown }
            let own = role == "AXStaticText" || ElementRoles.fields.contains(role) || (role == "AXHeading" && facts.children.isEmpty)
            if shown != nil, let bounds = facts.bounds {
                if own, let text = facts.value ?? facts.title ?? facts.description, !text.isEmpty {
                    if !each(Piece(node: step.node, text: text, bounds: bounds, clip: clip, own: true)) { return }
                } else if !ElementRoles.clipping.contains(role), role != "AXWindow", let text = facts.name ?? ElementText.line(facts.placeholder) {
                    if !each(Piece(node: step.node, text: text, bounds: bounds, clip: clip, own: false)) { return }
                }
            }
            if role == "AXStaticText" { continue }
            var place = step.place
            place.inScroll = role == "AXScrollArea"
            if role == "AXWebArea" { place.web = true }
            pending.append(contentsOf: exposed(facts.children, clip, place).map { Step(node: $0, clip: clip, depth: step.depth + 1, place: place) }.reversed())
        }
    }

    // ───── 一点上的 ─────

    /// 命中的常是按钮里的图标、文字，或者一个没有名字的组：往上、往下各看一层，找有名字又能按的。
    func control(at point: CGPoint, hit: Node) -> ElementControl? {
        guard let facts = facts(hit, .init(inScroll: true)) else { return nil }
        if let own = target(hit, facts) { return own }
        // 按钮里的字、链接里的图：真正能点的是上面那个。中间常隔着一两层没有名字的组。
        var above = hit
        for _ in 0..<3 {
            guard let parent = access.parent(above), let facts = self.facts(parent, .init()), !["AXWindow", "AXWebArea", "AXApplication"].contains(facts.role) else { break }
            if ElementRoles.controls.contains(facts.spokenRole), !ElementRoles.fields.contains(facts.spokenRole), let found = target(parent, facts) { return found }
            above = parent
        }
        if let text = facts.words, facts.role == "AXStaticText", let bounds = facts.bounds {
            return ElementControl(role: facts.role, label: String(text.prefix(ElementText.label)), value: String(text.prefix(ElementText.words)), bounds: bounds.intersection(screen))
        }
        if let below = below(facts.children, at: point) { return below }
        // 自己有名字、又能按的组。
        if let label = facts.name, let bounds = facts.bounds, !ElementRoles.clipping.contains(facts.role), facts.role != "AXWindow", access.pressable(hit) {
            return control(hit, facts, label: label, bounds: bounds.intersection(screen))
        }
        return nil
    }

    private func target(_ node: Node, _ facts: ElementFacts<Node>) -> ElementControl? {
        let role = facts.spokenRole
        guard ElementRoles.controls.contains(role), let bounds = facts.bounds else { return nil }
        let label = facts.subrole.flatMap { ElementRoles.windowButtons[$0] } ?? facts.name
            ?? (ElementRoles.fields.contains(role) ? ElementText.line(facts.placeholder) : words(under: facts.children, .init())) ?? ElementText.line(facts.help)
        if label == nil, role == "AXImage" { return nil }
        return control(node, facts, label: label, bounds: bounds.intersection(screen))
    }

    private func below(_ children: [Node], at point: CGPoint) -> ElementControl? {
        for child in children.prefix(24).reversed() {
            guard let facts = facts(child, .init()), let bounds = facts.bounds, bounds.contains(point) else { continue }
            if let found = target(child, facts) { return found }
            if facts.role == "AXStaticText", let text = facts.words {
                return ElementControl(role: facts.role, label: String(text.prefix(ElementText.label)), value: String(text.prefix(ElementText.words)), bounds: bounds.intersection(screen))
            }
        }
        return nil
    }
}

// ───── 两个方法 ─────

/// 去哪儿读。
struct ElementScope: Sendable, Equatable {
    let pid: Int32
    /// 从前到后：开着的菜单，压在上面的弹出框、面板，最后是窗口本身。
    var surfaces: [DeskWindow]
    /// 系统自己开着的面板：聚焦、控制中心、通知。放在最后，抢不走窗口的时间。
    var extras: [DeskWindow] = []
    var displays: [CGRect]

    var screen: CGRect { displays.reduce(CGRect.null) { $0.union($1) } }
}

/// 一点上有什么。
struct ElementSpot: Sendable, Equatable {
    var pid: Int32?
    var control: ElementControl?
}

/// 真的去问的那一头。都在后台线程上调用，可以同时有好几个。
struct ElementSource: Sendable {
    /// 有没有辅助功能权限。只查，不弹窗。
    var trusted: @Sendable () -> Bool
    /// 边读边放进 `harvest`，到它的时间或者没人等了就收手。
    var front: @Sendable (ElementScope, ElementHarvest) -> Void
    /// 这一点上的控件；`owners` 是从前到后可能的主人（外壳的已经去掉了），`shell` 是外壳的进程。
    var at: @Sendable (CGPoint, [Int32], Set<Int32>, UInt64) -> ElementSpot
}

struct ElementOptions: Sendable, Equatable {
    var maxElements = 250
    var maxTexts = 120
    var timeoutMs = 250.0
    /// 不读这些应用的，加在上一次 `lookScreen` 给的那份上。驱动刚起来、还没看过第一眼的时候，那份还是空的。
    var excludeBundleIDs: Set<String> = []

    init() {}

    init(_ params: RequestParameters) throws {
        if params.contains("maxElements") { maxElements = try params.integer("maxElements", in: 1...2000) }
        if params.contains("maxTexts") { maxTexts = try params.integer("maxTexts", in: 0...2000) }
        if params.contains("timeoutMs") { timeoutMs = try params.within("timeoutMs", 20...10_000) }
        if params.contains("excludeBundleIds") { excludeBundleIDs = Set(try params.strings("excludeBundleIds")) }
    }
}

final class ScreenElements: @unchecked Sendable {
    /// 到点之后再给读的那边这么久收尾：多数时候它自己就停了，不用当成没读完。
    static let grace: UInt64 = 12_000_000

    private let desktop: ScreenDesktop
    private let source: ElementSource
    private let shell: @Sendable () -> Set<Int32>
    /// 不进画面的应用（密码管理器）：控件也不读。
    private let hidden: @Sendable () -> Set<String>
    private let locked: @Sendable () -> Bool?
    private let workers = DispatchQueue(label: "hammock.screen.elements", qos: .userInteractive, attributes: .concurrent)

    init(desktop: ScreenDesktop = .system, source: ElementSource = ScreenAX.source(), shell: @escaping @Sendable () -> Set<Int32> = { [] }, hidden: @escaping @Sendable () -> Set<String> = { [] },
         locked: @escaping @Sendable () -> Bool? = { NativePlatform.sessionLocked() }) {
        self.desktop = desktop
        self.source = source
        self.shell = shell
        self.hidden = hidden
        self.locked = locked
    }

    private func isHidden(_ pid: Int32, _ more: Set<String> = []) -> Bool {
        let hidden = self.hidden().union(more)
        return !hidden.isEmpty && desktop.application(pid).bundleID.map(hidden.contains) == true
    }

    private func requireReadable() throws {
        try NativePlatform.requireUnlocked(locked())
        guard source.trusted() else {
            throw NativeFailure(code: "PERMISSION_DENIED", message: "Accessibility permission is required to read controls")
        }
    }

    // ───── frontElements ─────

    func front(_ options: ElementOptions, ticket: ScreenTicket) throws -> JSONValue {
        let start = EventClock.uptimeNanoseconds()
        try ticket.check()
        try requireReadable()
        let desk = desktop.snapshot(), aside = self.shell().union(desktop.guardians(desk))
        let window = desk.front(excluding: aside)
        let pid = window?.pid ?? desk.frontPID.flatMap { aside.contains($0) ? nil : $0 }
        let harvest = ElementHarvest(maxElements: options.maxElements, maxTexts: options.maxTexts, deadline: start + UInt64(options.timeoutMs * 1_000_000))
        var crop = ElementHarvest.Crop()
        let isHidden = pid.map { self.isHidden($0, options.excludeBundleIDs) } ?? false
        if let pid, !isHidden {
            let extras = desk.panels(excluding: pid) { [desktop] in desktop.application($0).bundleID }
            let scope = ElementScope(pid: pid, surfaces: desk.surfaces(window, pid: pid), extras: extras, displays: desk.displays.map(\.frame))
            let release = ticket.onCancel { harvest.close() }
            defer { release() }
            workers.async { [source] in
                source.front(scope, harvest)
                harvest.end()
            }
            crop = harvest.take(until: harvest.deadline + Self.grace)
            try ticket.check()
        }
        var reply: [String: JSONValue] = [
            "pid": pid.map { .number(Double($0)) } ?? .null, "windowId": window.map { .string(String($0.id)) } ?? .null, "title": window.map { .string(isHidden ? "" : $0.title) } ?? .null,
            "truncated": .bool(crop.truncated),
            "elements": .array(crop.controls.enumerated().map { index, control in
                var fields = control.fields
                fields["id"] = .string(String(index + 1))
                return .object(fields)
            }),
            "texts": .array(crop.words.map { .object(["text": .string($0.text), "bounds": ElementControl.box($0.bounds)]) }),
        ]
        if crop.loading { reply["loading"] = .bool(true) }
        if isHidden { reply["hidden"] = .bool(true) }
        reply["tookMs"] = .number((Double(EventClock.uptimeNanoseconds() - start) / 100_000).rounded() / 10)
        return .object(reply)
    }

    // ───── elementAt ─────

    func at(_ point: CGPoint, timeoutMs: Double = 80, ticket: ScreenTicket) throws -> JSONValue {
        let start = EventClock.uptimeNanoseconds()
        try ticket.check()
        try requireReadable()
        let desk = desktop.snapshot(), shell = self.shell()
        let owners = desk.owners(at: point, excluding: shell)
        let spot = Answer<ElementSpot>()
        let release = ticket.onCancel { spot.give(nil) }
        defer { release() }
        let deadline = start + UInt64(timeoutMs * 1_000_000)
        workers.async { [source] in spot.give(source.at(point, owners, shell, deadline)) }
        let found = spot.take(until: deadline + Self.grace)
        try ticket.check()
        // 没问出来的：窗口服务器至少知道这是谁的窗口。什么窗口都没有就是桌面，归访达。
        let pid = found?.pid ?? owners.first ?? desktop.running("com.apple.finder").first
        let application = pid.map { desktop.application($0) } ?? DeskApplication()
        let window = desk.windows.first { $0.pid == pid && $0.alpha > 0.01 && $0.frame.contains(point) && DeskSnapshot.layers.contains($0.layer) }
        var element: JSONValue = .null
        let isHidden = pid.map { self.isHidden($0) } ?? false
        if !isHidden, var control = found?.control {
            let shown = control.bounds.intersection(desk.displays.map(\.frame).reduce(CGRect.null) { $0.union($1) })
            if !shown.isNull { control.bounds = shown }
            element = .object(control.fields)
        }
        var reply: [String: JSONValue] = ["element": element, "pid": pid.map { .number(Double($0)) } ?? .null, "bundleId": application.bundleID.map(JSONValue.string) ?? .null,
                                          "name": application.name.map(JSONValue.string) ?? .null, "windowId": window.map { .string(String($0.id)) } ?? .null]
        if isHidden { reply["hidden"] = .bool(true) }
        return .object(reply)
    }
}

/// 后台算的一个结果。先到的算数；到点还没有就是 nil。
final class Answer<Value: Sendable>: @unchecked Sendable {
    private let condition = NSCondition()
    private var value: Value?
    private var given = false
    private var waiting: [@Sendable () -> Void] = []

    func give(_ value: Value?) { settle(value) }

    private func settle(_ value: Value?) {
        condition.lock()
        guard !given else { condition.unlock(); return }
        given = true
        self.value = value
        let calling = waiting
        waiting = []
        condition.broadcast()
        condition.unlock()
        for call in calling { call() }
    }

    /// 有结果了、没人要了，就叫一声；已经是了就马上叫。
    func whenSettled(_ call: @escaping @Sendable () -> Void) {
        condition.lock()
        if !given { waiting.append(call); condition.unlock(); return }
        condition.unlock()
        call()
    }

    /// 等到有了，或者 `uptime`；到点还没有就不要了，之后给的不算。
    func take(until uptime: UInt64) -> Value? {
        condition.withLock { wait(until: uptime) }
        settle(nil)
        return condition.withLock { value }
    }

    /// 等到有了，或者 `uptime`；到点还没有，之后还可以再来看。
    func peek(until uptime: UInt64) -> Value? {
        condition.withLock {
            wait(until: uptime)
            return value
        }
    }

    /// 有结果了，或者没人要了。
    var isSettled: Bool { condition.withLock { given } }

    /// 握着锁调用。
    private func wait(until uptime: UInt64) {
        while !given {
            let now = EventClock.uptimeNanoseconds()
            guard now < uptime else { return }
            _ = condition.wait(until: Date(timeIntervalSinceNow: Double(uptime - now) / 1_000_000_000))
        }
    }
}

extension DeskSnapshot {
    /// 弹出菜单在这几层（系统定的 101，留点余地）。
    static let menuLayers = 100...103

    /// 读控件要看的几个窗口，从前到后：这个应用开着的菜单，压在它最前面那个窗口上的弹出框、附着的面板、浮动面板，然后是那个窗口。
    func surfaces(_ front: DeskWindow?, pid: Int32) -> [DeskWindow] {
        var result: [DeskWindow] = []
        for window in windows where window.pid == pid && window.alpha > 0.01 && window.frame.width >= 8 && window.frame.height >= 8 {
            if window.id == front?.id { break }
            if Self.menuLayers.contains(window.layer) || (front != nil && Self.layers.contains(window.layer) && window.frame.width >= 40 && window.frame.height >= 20) { result.append(window) }
        }
        return Array(result.prefix(8)) + (front.map { [$0] } ?? [])
    }

    /// 系统自己的面板：控制中心、通知、聚焦和 Siri。
    static let panelOwners: Set<String> = ["com.apple.controlcenter", "com.apple.notificationcenterui", "com.apple.Spotlight", "com.apple.campo"]

    /// 开着的系统面板。菜单栏上的小图标、铺满整块屏的透明窗口不算。
    func panels(excluding pid: Int32, bundleID: (Int32) -> String?) -> [DeskWindow] {
        windows.filter { window in
            guard window.pid != pid, window.layer >= 20, window.alpha > 0.01, window.frame.width >= 100, window.frame.height >= 60,
                  !displays.contains(where: { window.frame.width * window.frame.height > 0.8 * $0.frame.width * $0.frame.height }) else { return false }
            return bundleID(window.pid).map(Self.panelOwners.contains) ?? false
        }
    }

    /// 这一点可能归谁，从前到后。菜单栏的窗口是系统的，里面的菜单归最前面的应用；铺满整块屏又浮在上面的（画标注的、调色温的）不算谁的窗口。
    func owners(at point: CGPoint, excluding shell: Set<Int32>) -> [Int32] {
        var result: [Int32] = []
        for window in windows where window.alpha > 0.01 && window.frame.contains(point) && !shell.contains(window.pid) {
            var pid = window.pid
            if window.layer == Self.menuBarLayer {
                guard let frontPID, !shell.contains(frontPID) else { continue }
                pid = frontPID
            } else if Self.furniture.contains(window.owner) || (window.layer >= 20 && displays.contains { window.frame.contains($0.frame) }) { continue }
            if !result.contains(pid) { result.append(pid) }
        }
        return result
    }

    static let menuBarLayer = 24
}

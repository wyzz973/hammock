import AppCore
import SwiftUI

/// 几块服务商、填密钥的格子、连接的过程。接通了，格子收起来，换成一句“连接成功”。
struct ServicePicker: View {
    let joining: Joining
    /// 接通以后，什么会发给谁。
    let after: String?
    let open: (URL) -> Void
    @Environment(\.look) private var look

    /// 名字都短，三块一排，少占一排的高。字再大，一块里就写不下名字了。
    private var columns: Int { look.scale < 1.2 ? 3 : 2 }

    var body: some View {
        let page = joining.page
        VStack(alignment: .leading, spacing: 0) {
            Tiles("服务商", joining.flat.map { ($0.id, $0.name, $0.brief) } + [(Joining.others, "其他", "更多服务商")], chosen: joining.chosen, columns: columns, choose: joining.choose)
                .off(joining.busy)
            if let done = joining.done {
                StateLine(Wording.passed(done.result, joining.kind), .ok).padding(.top, 18).transition(.opacity)
                if let after { Facts([(.out, after)]).transition(.opacity) }
            } else {
                Group {
                    ServiceFields(connecting: page, open: open)
                    // 小窗开着时，过程在小窗里说
                    if joining.sheet == nil, let line = ServiceState(joining) { line.padding(.top, 16) } else {
                        Facts(joining.facts(page) + [(.lock, "密钥仅保存在本机")]).id(page.vendor).transition(.opacity)
                    }
                }
                .transition(.opacity)
            }
        }
        .padding(.top, 22)
        .animation(look.motion(Pace.settle), value: joining.done)
        .animation(look.motion(Pace.settle), value: page.vendor)
    }
}

/// 要他填的几格：这个服务商另外要的，和密钥。
struct ServiceFields: View {
    @Bindable var connecting: Connecting
    let open: (URL) -> Void

    var body: some View {
        VStack(alignment: .leading, spacing: 0) {
            ForEach(connecting.neededFields) { field in
                LineField(field.name, text: $connecting[field: field.id], prompt: field.name, size: .big) {
                    if let url = field.url.flatMap(URL.init) { LinkButton("查看", kind: .blue) { open(url) } }
                }
                .padding(.top, 14)
                Hint(field.hint).padding(.top, -5)
            }
            KeyField(text: $connecting.key, tail: connecting.connected?.tail, size: .big) {
                if let url = connecting.keyUrl { LinkButton("获取密钥", kind: .blue) { open(url) } }
            }
            .padding(.top, 14)
        }
        .off(connecting.phase.isBusy)
    }
}

/// 底下那两个按钮：没接通是“连接”，接通了是“继续”。
struct ServiceButtons: View {
    let joining: Joining
    let onward: () -> Void

    var body: some View {
        if joining.done != nil {
            GoButton("继续", action: onward)
        } else {
            if joining.busy, joining.sheet == nil { AfterAWhile { LinkButton("取消", slot: .cancel) { joining.cancel() } } }
            GoButton("连接") { joining.go() }.off(!joining.page.ready || joining.busy)
        }
    }
}

/// 正在连、没连上、没存上。底下能跟一个当场就做得到的。没什么可说时不建。
struct ServiceState: View {
    private let text: String
    private let kind: StateLine.Kind
    private let small: Bool
    private let remedy: (title: String, act: () -> Void)?

    @MainActor init?(_ joining: Joining, small: Bool = false) {
        self.small = small
        remedy = joining.remedy.map { one in (one.title, { joining.goAgain(with: one.change) }) } ?? joining.trouble?.file.map { file in (Wording.reveal, { joining.reveal([file]) }) }
        if joining.busy {
            var passed: [CheckStep] = []
            if case .trying(let steps) = joining.now.phase { passed = steps }
            (text, kind) = (Wording.trying(passed, joining.kind), .wait)
        } else if let trouble = joining.trouble {
            (text, kind) = (trouble.line, .no)
        } else { return nil }
    }

    var body: some View {
        VStack(alignment: .leading, spacing: 3) {
            StateLine(text, kind, small: small)
            if let remedy { LinkButton(remedy.title, kind: .blue, lettering: small ? .control : .link, action: remedy.act).padding(.leading, 30) }
        }
        .revealed(text)
    }
}

/// “其他”：没平铺出来的几家，和自己填地址的。
struct ServiceSheet: View {
    let joining: Joining
    @Bindable var connecting: Connecting
    let open: (URL) -> Void

    var body: some View {
        InnerSheet("添加服务商") {
            FormLine("服务商") {
                Popup("服务商", joining.rest.map { .init($0.id, $0.name, note: $0.brief) }, chosen: connecting.vendor, width: .fill) { connecting.vendor = $0 }
            }
            .disabled(joining.busy)
            Group {
                if connecting.isCompatible { FormLine("地址") { LineField("地址", text: $connecting.baseUrl, prompt: joining.kind == .model ? "http://localhost:11434/v1" : "https://…/v1", focused: true) } }
                ForEach(connecting.neededFields) { field in
                    FormLine(field.name) {
                        LineField(field.name, text: $connecting[field: field.id], prompt: field.name) {
                            if let url = field.url.flatMap(URL.init) { LinkButton("查看", kind: .blue, lettering: .control) { open(url) } }
                        }
                    }
                }
                FormLine("API 密钥") {
                    KeyField(text: $connecting.key, prompt: connecting.isCompatible ? "可选" : "粘贴 API 密钥", tail: connecting.connected?.tail) {
                        if let url = connecting.keyUrl { LinkButton("获取密钥", kind: .blue, lettering: .control) { open(url) } }
                    }
                }
                if connecting.needsModel { FormLine("模型") { model } }
            }
            .disabled(joining.busy)
            Facts(joining.facts(connecting)).padding(.leading, 86)
        } status: {
            ServiceState(joining, small: true)
        } buttons: {
            SmallButton("取消", slot: .cancel) { joining.busy ? joining.cancel() : joining.closeSheet() }
            SmallButton("连接", kind: .tint, slot: .go) { joining.go() }.disabled(!connecting.ready || joining.busy)
        }
    }

    /// 名字可以自己写，也可以问服务商要一份来挑。
    @ViewBuilder private var model: some View {
        if let offered = connecting.offered, !offered.isEmpty {
            // 支持图像的排前面：它要看屏幕
            let sorted = joining.kind == .model ? offered.filter { $0.vision == true } + offered.filter { $0.vision != true } : offered
            Popup("模型", sorted.map { .init($0.id, $0.id, note: $0.vision == false && joining.kind == .model ? "不支持图像" : nil) }, chosen: connecting.model, width: .fill) { connecting.model = $0 }
        } else {
            HStack(spacing: 8) {
                LineField("模型", text: Binding { connecting.model ?? "" } set: { connecting.model = $0.isEmpty ? nil : $0 }, prompt: joining.kind == .model ? "qwen3-vl:32b" : "模型名称")
                SmallButton("获取列表") { connecting.listModels() }.disabled(!connecting.canList)
            }
        }
    }
}

extension Joining {
    fileprivate func facts(_ page: Connecting) -> [(glyph: Glyph, words: String)] { [(.out, sends(page))] + (remark(page).map { [(.info, $0)] } ?? []) }
}

extension Connecting {
    /// 自己填的地址就在这台 Mac 上：连它和代理没有关系。
    var isHere: Bool { isCompatible && baseUrl.isHere }

    /// 另外要的那一格填了什么。
    subscript(field id: String) -> String {
        get { fields[id] ?? "" }
        set { fields[id] = newValue }
    }
}

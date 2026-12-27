import AppCore
import SwiftUI

/// 版本、检查更新、日志、开源许可、还原所有设置。
struct AboutPage: View {
    let model: SettingsModel
    let outside: Outside
    let around: Surroundings
    @State private var news = News.idle
    @State private var asking: Task<Void, Never>?
    @State private var sheet: Sheet?

    private enum News: Equatable { case idle, asking, answered(Updates.Answer) }
    private enum Sheet { case licenses, reset }

    var body: some View {
        Page(nil) {
            HStack(spacing: 18) {
                AppIcon(size: 84).padding(-6)
                VStack(alignment: .leading, spacing: 2) {
                    Text(outside.product.name).lettering(.name).accessibilityAddTraits(.isHeader)
                    Text("版本 \(outside.product.version)").lettering(.intro, Tone.text2)
                }
            }
            .padding(.top, 14)
            .padding(.bottom, 6)
            if around.updates?.available == true {
                CardGroup {
                    Group { update }.tells(told.words, told.how)
                    if let checks = model.status?.settings.checkUpdates {
                        Row("自动检查更新", checks.from == .env ? Wording.fixedByEnvironment : nil) {
                            Switch("自动检查更新", isOn: checks.using) { model.change(.checkUpdates($0)) }.off(checks.from == .env)
                        }
                    }
                }
            }
            CardGroup {
                Row("日志") { SmallButton("打开", action: around.showLog).accessibilityLabel("打开日志") }
                Row("开源许可") { SmallButton("查看") { sheet = .licenses }.accessibilityLabel("查看开源许可") }
            }
            SmallButton("还原所有设置…", kind: .danger) { sheet = .reset }
        }
        .onChange(of: around.resetting, initial: true) {
            if around.resetting { (sheet, around.resetting) = (.reset, false) }
        }
        .onChange(of: around.checking, initial: true) {
            guard around.checking else { return }
            around.checking = false
            if news != .asking { check() }
        }
        .onDisappear(perform: stop)
        .innerSheet(sheet) { sheet in
            switch sheet {
            case .licenses: LicensesSheet(all: around.own.licenses()) { self.sheet = nil }
            case .reset: ResetSheet(model: model, around: around) { self.sheet = nil }
            }
        }
    }

    // MARK: 软件更新

    @ViewBuilder private var update: some View {
        let found = if case .answered(.newer(let release)) = news { release } else { news == .idle ? around.updates?.found : nil }
        if let found {
            Row("新版本 \(found.version)", found.notes.isEmpty ? nil : found.notes) { SmallButton("下载…", kind: .tint) { outside.open(found.page) } }
        } else {
            TellingRow("软件更新", news == .answered(.failed) ? Trouble.updates.line : nil, .no) {
                if news == .answered(.latest) { Tag(Self.latest, .ok) }
                if news == .answered(.unavailable) { Tag(Self.unavailable, .quiet) } else if news == .asking {
                    AfterAWhile(0.3) { Spinner() }
                    SmallButton("停止", action: stop)
                } else {
                    SmallButton(news == .answered(.failed) ? "重试" : "检查更新", action: check)
                }
            }
        }
    }

    private static let latest = "已是最新版本", unavailable = "无法检查更新"

    /// 问完了念给读屏听的。没问成的，那一行自己念。
    private var told: (words: String, how: StateLine.Kind) {
        guard case .answered(let answer) = news else { return ("", .wait) }
        return switch answer {
        case .newer(let release): ("新版本 \(release.version)", .ok)
        case .latest: (Self.latest, .ok)
        case .failed: ("", .wait)
        case .unavailable: (Self.unavailable, .no)
        }
    }

    private func check() {
        guard let updates = around.updates else { return }
        news = .asking
        asking = Task {
            let answer = await updates.check()
            if !Task.isCancelled { news = .answered(answer) }
        }
    }

    private func stop() {
        asking?.cancel()
        if news == .asking { news = .idle }
    }
}

/// 还原所有设置：先写清哪些移走、哪些留着。
private struct ResetSheet: View {
    let model: SettingsModel
    let around: Surroundings
    let close: () -> Void
    @State private var doing = false
    @State private var done = false

    var body: some View {
        InnerSheet(done ? "已还原所有设置" : "还原所有设置？") {
            if !done {
                Card {
                    fate("所有设置，包括隐藏的应用", kept: false)
                    fate("服务商和 API 密钥", kept: false)
                    fate("系统授权", kept: true)
                    // 自己写的那份不动，那里的密钥还在
                    if model.status?.connections.contains(where: { $0.from == .secrets }) == true { fate("secrets.env", kept: true) }
                }
                .padding(.top, 14)
            }
        } status: {
            if doing { AfterAWhile(0.4) { StateLine("正在还原…", .wait, small: true) } }
        } buttons: {
            if done {
                SmallButton("关闭", slot: .cancel, action: close)
                SmallButton("运行设置向导", kind: .tint, slot: .go) {
                    close()
                    around.guideAgain()
                }
            } else {
                SmallButton("取消", slot: .cancel, action: close).off(doing)
                SmallButton("还原", kind: .danger, action: reset).off(doing)
            }
        }
        .tells("已还原所有设置", done ? .ok : .wait)
    }

    private func fate(_ what: String, kept: Bool) -> some View { Row(what) { Text(kept ? "保留" : "移到废纸篓").lettering(.row, kept ? Tone.text3 : .warn) } }

    private func reset() {
        doing = true
        model.start { model in
            done = await model.reset(Set(SettingsReset.allCases))
            doing = false
            guard done else { return close() } // 没做成的，窗口底下说了
            // 这几样不在那几个文件里，各自归各自的地方管
            if model.status?.shell.hotkey != nil { around.tell(.hotkey(nil), model) }
            if model.status?.shell.reduceMotion == true { around.tell(.reduceMotion(false), model) }
            if around.login.state == .on { _ = try? around.login.set(false) }
        }
    }
}

/// 开源许可：挑一份，看全文。
private struct LicensesSheet: View {
    let all: [SettingsOutside.License]
    let close: () -> Void
    @State private var chosen = 0

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.row)
        InnerSheet("开源许可") {
            if all.isEmpty {
                Text("未找到许可证文件").lettering(.intro, Tone.text2).padding(.top, 10)
            } else {
                Popup("组件", all.indices.map { Popup.Item($0, all[$0].name) }, chosen: chosen, width: .fill) { chosen = $0 }.padding(.top, 14)
                LongText(all[chosen].reflowed)
                    .mask(LinearGradient(stops: [.init(color: .clear, location: 0), .init(color: .black, location: 0.035), .init(color: .black, location: 0.93), .init(color: .clear, location: 1)], startPoint: .top, endPoint: .bottom))
                    .frame(height: 292)
                    .background(Tone.card, in: shape)
                    .clipShape(shape)
                    .ring(Tone.line, 0.5, in: shape)
                    .padding(.top, 10)
            }
        } buttons: {
            SmallButton("完成", slot: .cancel, action: close)
        }
    }
}

/// 一大段只读的字，能选、能滚。有一份许可证十几万字，SwiftUI 的 Text 会一口气全排出来，所以用系统的文本框。
private struct LongText: NSViewRepresentable {
    private let text: String
    @Environment(\.look) private var look

    init(_ text: String) { self.text = text }

    func makeNSView(context: Context) -> NSScrollView {
        let scroll = NSTextView.scrollableTextView(), view = scroll.documentView as! NSTextView
        scroll.drawsBackground = false
        scroll.scrollerStyle = .overlay
        scroll.automaticallyAdjustsContentInsets = false
        scroll.contentInsets.bottom = 12 // 上下两头是淡出去的，最后一行要能滚到淡出的上面
        view.isEditable = false
        view.drawsBackground = false
        view.textContainerInset = NSSize(width: 8, height: 11)
        view.setAccessibilityLabel("许可证全文")
        return scroll
    }

    func updateNSView(_ scroll: NSScrollView, context: Context) {
        guard let view = scroll.documentView as? NSTextView else { return }
        let words = NSAttributedString(string: text, attributes: [.font: NSFont.systemFont(ofSize: 11.5 * look.scale), .foregroundColor: ink, .paragraphStyle: Self.roomy])
        guard view.attributedString() != words else { return }
        let changed = view.string != text
        view.textStorage?.setAttributedString(words)
        if changed { view.scroll(.zero) }
    }

    private var ink: NSColor { NSColor(name: nil) { [strong = look.strong] in NSColor(Tone.text2.color(dark: $0.bestMatch(from: [.aqua, .darkAqua]) == .darkAqua, strong: strong)) } }
    private static let roomy: NSParagraphStyle = {
        let style = NSMutableParagraphStyle()
        style.lineSpacing = 3
        return style
    }()
}

extension SettingsOutside.License {
    /// 原文按固定的列宽折过行，窗口窄，照那样摆是一行长一行短：把折开的句子接回去，空行、标题、一条一条的照旧。只为了看着顺，字一个不改。
    var reflowed: String {
        var lines: [String] = [], full = false
        for line in text.replacingOccurrences(of: "\r\n", with: "\n").components(separatedBy: "\n") {
            let words = line.trimmingCharacters(in: .whitespaces)
            // 上一行写满了才折的，这一行接着它；新的一条、又一行版权不接
            if full, !words.isEmpty, words.prefixMatch(of: /[*•-]\s|\(?[0-9a-z]{1,2}[.)]\s|Copyright|https?:/) == nil { lines[lines.count - 1] += " " + words } else { lines.append(line) }
            full = line.count >= 55
        }
        return lines.joined(separator: "\n").trimmingCharacters(in: .newlines)
    }
}

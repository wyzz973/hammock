import SwiftUI

/// 一组行。行与行之间自己画细线。
public struct Card<Content: View>: View {
    private let content: Content

    public init(@ViewBuilder content: () -> Content) { self.content = content() }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.card)
        Group(subviews: content) { rows in
            VStack(spacing: 0) {
                ForEach(rows) { row in
                    row.overlay(alignment: .top) {
                        if row.id != rows.first?.id { Hairline().padding(.leading, 14) }
                    }
                }
            }
        }
        .background(Tone.card, in: shape)
        .ring(Tone.line, 0.5, in: shape, outside: true)
        .shade(.card, in: shape)
    }
}

struct Hairline: View {
    @Environment(\.look) private var look
    var body: some View { Rectangle().fill(Tone.line).frame(height: look.strong ? 1 : 0.5) }
}

/// 一组：头上一行小标题，中间一张卡，底下一句说明。标题和说明都可以没有。
public struct CardGroup<Content: View>: View {
    private let title: String?
    private let note: String?
    private let content: Content

    public init(_ title: String? = nil, note: String? = nil, @ViewBuilder content: () -> Content) {
        self.title = title
        self.note = note
        self.content = content()
    }

    public var body: some View {
        VStack(alignment: .leading, spacing: 7) {
            if let title { Text(title).lettering(.group).padding(.leading, 2).accessibilityAddTraits(.isHeader) }
            Card { content }
            if let note { Text(note).lettering(.note, Tone.text2).fixedSize(horizontal: false, vertical: true).padding(.horizontal, 2) }
        }
        .frame(maxWidth: .infinity, alignment: .leading)
    }
}

/// 一行：左边是什么，右边是现在怎么样、能怎么改。
public struct Row<Trailing: View>: View {
    private let title: String
    private let note: String?
    private let glyph: Glyph?
    private let badge: String?
    private let aside: String?
    private let trailing: Trailing
    @Environment(\.look) private var look

    /// note 只写照实要说的那三种（docs/dev/writing.md 第 2 条）。badge：名字后面一个小标签，“可选”。aside：名字后面的灰字，是数据，不是说明：密钥尾号、地址。
    public init(_ title: String, _ note: String? = nil, glyph: Glyph? = nil, badge: String? = nil, aside: String? = nil, @ViewBuilder trailing: () -> Trailing) {
        self.title = title
        self.note = note
        self.glyph = glyph
        self.badge = badge
        self.aside = aside.flatMap { $0.isEmpty ? nil : $0 }
        self.trailing = trailing()
    }

    public var body: some View {
        HStack(spacing: 12) {
            if let glyph { Icon(glyph, size: 18).foregroundStyle(Tone.text2).frame(width: 20) }
            VStack(alignment: .leading, spacing: 0) {
                HStack(spacing: 8) {
                    Text(title).lettering(.row)
                    if let aside { Text(aside).lettering(.rowNote, Tone.text3).lineLimit(1).truncationMode(.middle) }
                    if let badge { Badge(badge) }
                }
                if let note { Text(note).lettering(.rowNote, Tone.text2) }
            }
            .fixedSize(horizontal: false, vertical: true)
            .frame(maxWidth: .infinity, alignment: .leading)
            HStack(spacing: 12) { trailing }
        }
        .padding(.horizontal, 14)
        .padding(.vertical, 8)
        .frame(minHeight: look.tall(46))
    }
}

extension Row where Trailing == EmptyView {
    public init(_ title: String, _ note: String? = nil) { self.init(title, note) { EmptyView() } }
}

/// 名字后面的小标签：可选、未安装。
public struct Badge: View {
    private let text: String
    @Environment(\.look) private var look

    public init(_ text: String) { self.text = text }

    public var body: some View {
        Text(text).lettering(Lettering(size: 11, weight: .medium), Tone.text2).lineLimit(1)
            .padding(.horizontal, 6)
            .padding(.vertical, 1)
            .ring(Tone.fieldLine, look.strong ? 1 : 0.5, in: RoundedRectangle(cornerRadius: 5))
            .fixedSize()
    }
}

/// 哪些数据发给谁、什么时候：一张三列的表，同一种数据的几行归在一起。
struct FlowTable: View {
    private let groups: [[Wording.Flow]]
    @Environment(\.look) private var look

    init(_ flows: [Wording.Flow]) { groups = flows.map(\.what).uniqued().map { what in flows.filter { $0.what == what } } }

    var body: some View {
        Card {
            line {
                Text("数据")
            } rest: {
                to(Text("发送给"))
                Text("时间")
            }
            .lettering(.note, Tone.text3)
            .padding(.vertical, 7)
            .accessibilityHidden(true) // 每一行自己念得完整
            ForEach(groups, id: \.first?.what) { group in
                line {
                    VStack(alignment: .leading, spacing: 1) {
                        Text(group[0].what).lettering(Lettering(size: 13.5, weight: .medium))
                        if let detail = group[0].detail { Text(detail).lettering(.rowNote, Tone.text2) }
                    }
                } rest: {
                    VStack(alignment: .leading, spacing: 9) {
                        ForEach(group) { flow in
                            HStack(alignment: .firstTextBaseline, spacing: 12) {
                                to(Text(flow.to.snug).lettering(.side, flow.stays ? Tone.ok : .text))
                                Text(flow.when.snug).lettering(.rowNote, Tone.text2)
                            }
                            .accessibilityElement()
                            .accessibilityLabel("\(flow.what)\(flow.detail.map { "（\($0)）" } ?? "")，\(flow.stays ? flow.to : "发送给 \(flow.to)")，\(flow.when)".snug)
                        }
                    }
                }
                .padding(.vertical, 11)
            }
        }
    }

    private func line(@ViewBuilder _ what: () -> some View, @ViewBuilder rest: () -> some View) -> some View {
        HStack(alignment: .firstTextBaseline, spacing: 12) {
            what().frame(width: 172 * look.scale, alignment: .leading).accessibilityHidden(true)
            HStack(alignment: .firstTextBaseline, spacing: 12) { rest() }.frame(maxWidth: .infinity, alignment: .leading)
        }
        .fixedSize(horizontal: false, vertical: true)
        .padding(.horizontal, 14)
    }

    private func to(_ text: some View) -> some View { text.frame(width: 126 * look.scale, alignment: .leading) }
}

/// 一个小圆点加两三个字：已连接、密钥无效。
public struct Tag: View {
    public enum Kind: Sendable { case ok, no, quiet }

    private let text: String
    private let kind: Kind

    public init(_ text: String, _ kind: Kind) {
        self.text = text
        self.kind = kind
    }

    public var body: some View {
        HStack(spacing: 6) {
            Circle().fill(dot).frame(width: 8, height: 8)
            Text(text).lettering(.tag, ink).lineLimit(1)
        }
        .fixedSize()
        .accessibilityElement(children: .combine)
    }

    private var dot: Color { kind == .ok ? Dye.mintDeep : kind == .no ? Dye.peachDeep : Dye.ink3 }
    private var ink: Tone { kind == .ok ? .ok : kind == .no ? .warn : .text2 }
}

import SwiftUI

/// 状态底下的一句小字：下一步做什么。能跟一个链接：一行放得下就跟在后面，放不下另起一行。
struct Hint: View {
    private let words: String
    private let link: (title: String, act: () -> Void)?

    init(_ words: String, link: (title: String, act: () -> Void)? = nil) { (self.words, self.link) = (words, link) }

    var body: some View {
        Group {
            if let link {
                let button = LinkButton(link.title, kind: .blue, lettering: .hint, action: link.act)
                ViewThatFits(in: .horizontal) {
                    HStack(spacing: 14) {
                        text.lineLimit(1).fixedSize()
                        button
                    }
                    VStack(alignment: .leading, spacing: 3) {
                        text
                        button
                    }
                }
            } else { text }
        }
        .padding(.top, 11)
    }

    private var text: some View { Text(words).lettering(.hint, Tone.text2).fixedSize(horizontal: false, vertical: true) }
}

/// 数据去哪儿，一样一行：往外的箭头是发给谁，锁是只留在本机。
struct Facts: View {
    private let rows: [(glyph: Glyph, words: String)]

    init(_ rows: [(glyph: Glyph, words: String)]) { self.rows = rows }

    var body: some View {
        VStack(alignment: .leading, spacing: 4) {
            ForEach(rows, id: \.words) { row in
                let lettering = Lettering.hint, middle = lettering.size * 0.36
                HStack(alignment: .firstTextBaseline, spacing: 7) {
                    Icon(row.glyph, size: 14, weight: 2).foregroundStyle(Tone.text3).alignmentGuide(.firstTextBaseline) { $0[VerticalAlignment.center] + middle }
                    Text(row.words).lettering(lettering, Tone.text2).fixedSize(horizontal: false, vertical: true)
                }
                .accessibilityElement(children: .combine)
            }
        }
        .padding(.top, 12)
    }
}

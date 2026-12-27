import AppCore
import SwiftUI

/// 服务商一行一个列出来挑。先摆常用的几个，其余收在“更多”里。
struct OffersSheet: View {
    let kind: ModelKind
    let model: SettingsModel
    let picking: Picking
    @State private var more = false
    @Environment(\.look) private var look

    var body: some View {
        InnerSheet(title) {
            if let now = model.status {
                let offers = now.offers(kind)
                Fitting(most: 408) {
                    Card {
                        ForEach(offers.filter { !$0.more }) { row($0) }
                        if offers.contains(where: \.more) {
                            unfold
                            if more { ForEach(offers.filter(\.more)) { row($0) } }
                        }
                    }
                    .padding(2) // 焦点圈和卡片的边露在外面，别被滚动的框切掉
                }
                .padding(.top, 12)
                .padding(.horizontal, -2)
            }
        } buttons: {
            SmallButton("取消", slot: .cancel) { picking.close() }
        }
    }

    /// 和点开它的那一行同一个叫法。
    private var title: String {
        switch kind {
        case .model: "添加服务商"
        case .ear: "选择服务商"
        case .live: "选择模型"
        }
    }

    private func row(_ offer: SettingsStatus.Offer) -> some View {
        Row(offer.name, offer.note, aside: offer.series) {
            switch offer.state {
            case .using: Tag("正在使用", .ok)
            case .added: added
            case .ready(let id):
                if id != SettingsStatus.onDevice { added }
                SmallButton("使用") { picking.pick(id, for: .voice) }.accessibilityLabel("使用 \(offer.name)".snug)
            case .needsKey(let id): add(offer) { fill(offer, id) }
            case .needsField(let id):
                added
                SmallButton("填写…") { fill(offer, id) }.accessibilityLabel("填写 \(offer.name)".snug)
            case .needsAddress: add(offer) { picking.connect("compatible", kind) }
            }
        }
    }

    /// 存着它的密钥。能不能用没测过，不说“已连接”。
    private var added: some View { Text("已添加").lettering(.tag, Tone.text3) }

    private func add(_ offer: SettingsStatus.Offer, _ go: @escaping () -> Void) -> some View { SmallButton("添加", action: go).accessibilityLabel("添加 \(offer.name)".snug) }

    private func fill(_ offer: SettingsStatus.Offer, _ id: String?) {
        if let id, kind != .model { picking.pick(id, for: .voice) } else { picking.connect(offer.vendor, kind) }
    }

    private var unfold: some View {
        Press(in: RoundedRectangle(cornerRadius: Round.item), action: { withAnimation(look.motion(Pace.settle)) { more.toggle() } }) { touch in
            HStack {
                FoldFace(title: more ? "收起" : "更多", open: more, touch: touch, lettering: .row)
                Spacer(minLength: 0)
            }
            .padding(.horizontal, 12)
            .frame(height: look.tall(40))
        }
        .accessibilityLabel(more ? "收起" : "更多")
    }
}

/// 放得下就照原样，放不下才能滚。
private struct Fitting<Content: View>: View {
    let most: CGFloat
    @ViewBuilder let content: Content

    var body: some View {
        ViewThatFits(in: .vertical) {
            content
            ScrollView(.vertical) { content.background(SlimScroller()) }.scrollBounceBehavior(.basedOnSize).modifier(SoftEdges())
        }
        .frame(maxHeight: most)
        .fixedSize(horizontal: false, vertical: true)
    }
}

extension SettingsStatus {
    /// 列表里的一个服务商。
    struct Offer: Identifiable, Equatable {
        enum State: Equatable {
            case using, added
            /// 点一下就换成它。
            case ready(String)
            /// 还没有密钥。有自带模型的，带着它的编号。
            case needsKey(String?)
            /// 有密钥，还差它另外要的一格。
            case needsField(String)
            case needsAddress
        }
        var id: String
        var vendor: String
        var name: String
        /// 名字后面的灰字：哪一种模型。
        var series: String?
        /// 用它之前该知道的：内容拿去做什么、密钥什么时候失效。
        var note: String?
        var state: State
        /// 收在“更多”里。
        var more = false
    }

    /// 这一种能挑哪几个，照列出来的次序：常用的在前，自己加的跟着，最后是自己填地址的。
    func offers(_ kind: ModelKind) -> [Offer] {
        let own = Offer(id: "compatible", vendor: "compatible", name: "自定义", series: kind == .live ? "兼容 OpenAI 实时接口" : "兼容 OpenAI 接口", state: .needsAddress)
        return (kind == .model ? makers : voices(kind)) + [own]
    }

    /// 模型：一个服务商一行。自带模型的先摆出来。
    private var makers: [Offer] {
        vendors.filter { $0.kinds.contains(.model) && $0.id != "compatible" }.map { vendor in
            let has = connections.contains { $0.vendor == vendor.id && $0.hasKey }
            return Offer(id: vendor.id, vendor: vendor.id, name: vendor.name, series: vendor.brief, note: vendor.remark, state: has ? .added : .needsKey(nil), more: vendor.pick == nil && !has)
        }
    }

    /// 语音识别一个服务商一行，实时语音一个模型一行。目录里写着能做、可还没有自带的，收在“更多”里，要他自己写模型名称。
    private func voices(_ kind: ModelKind) -> [Offer] {
        let all = choices[kind], using = voice.value ?? voice.using
        var rows = all.filter { one in kind == .live || all.first { $0.connection == one.connection } == one }.map { one in
            let same = kind == .ear ? all.filter { $0.connection == one.connection } : [one]
            let shown = same.first { $0.id == using } ?? one, here = one.id == Self.onDevice, state = state(shown, using: using)
            return Offer(id: one.id, vendor: one.vendor ?? "", name: here || kind == .live ? one.name : maker(of: one), series: here ? nil : series(shown, kind), note: here ? "音频不离开此 Mac" : vendor(one.vendor)?.remark,
                         state: state, more: one.more && shown.id != using)
        }
        if let here = rows.firstIndex(where: { $0.id == Self.onDevice }) { rows.insert(rows.remove(at: here), at: 0) }
        let rest = vendors.filter { vendor in vendor.kinds.contains(kind) && vendor.id != "compatible" && !all.contains { $0.vendor == vendor.id } }
        return rows + rest.map { Offer(id: "vendor-\($0.id)", vendor: $0.id, name: $0.name, series: $0.kinds.contains(.model) ? nil : $0.brief, note: $0.remark, state: .needsKey(nil), more: true) }
    }

    private func state(_ one: Choice, using: String?) -> Offer.State {
        switch lack(of: one) {
        case nil: one.id == using ? .using : .ready(one.id)
        case .key: .needsKey(one.id)
        case .field: .needsField(one.id)
        }
    }

    /// 实时语音写是谁家的，自己加的写叫什么。语音识别写哪一种模型：也做主模型的那几个，目录里写的是它的模型，放在这儿不对。
    private func series(_ one: Choice, _ kind: ModelKind) -> String? {
        if kind == .live { return maker(of: one) }
        if one.vendor == "compatible" { return one.name }
        return vendor(one.vendor).flatMap { $0.kinds.contains(.model) ? nil : $0.brief }
    }
}

import AppKit
import ShellCore

/// 一种形态排好的内容。坐标以胶囊左上角为原点（翻转坐标）。
struct GlassBarLayout {
    enum Form: Equatable { case idle, ask, status, card, talk, ear }
    enum ButtonKind: Equatable {
        case round(GlassPaint.Icon, tinted: Bool)
        case pill(String, key: String?, tinted: Bool)
        /// 麦克风钮（34）或小麦克风（26）。运行时是会动的单独图层（音量弧、转圈、变色），快照里静态地画。
        case mic(BarScene.Voice.Mic)
        /// 屏幕钮（34）或小屏幕（26）：它能看屏幕时才有，画在麦克风左边。静态的，跟着胶囊的图一起画。
        case screen(BarScene.Voice.Screen)
        /// 停止或“⋯”，和它左边的结束对话。运行时是单独的图层：停止和“⋯”互换时图标交叉淡变，从小胶囊变成别的时整个滑过去。
        case end(RoundSlot, GlassPaint.Icon)
        /// 整个胶囊就是一个钮，不画东西。
        case surface
        /// 光珠本身：对话开着时点它让它安静或说话。样子由光珠和小喇叭那几层画，这里只有点击区域和键盘焦点环。
        case bead
    }
    /// 单独成层的圆钮在哪个位置上：最右边（停止、“⋯”），和它左边（结束对话）。
    enum RoundSlot: CaseIterable { case last, beside }
    struct Button {
        var action: BarAction
        var rect: CGRect
        var kind: ButtonKind
        /// 点得到的地方；没写就是画出来的那么大。
        var hit: CGRect?
        var area: CGRect { hit ?? rect }
    }

    var form: Form
    var size: CGSize
    var radius: CGFloat
    var bead: CGRect?
    var beadMuted = false
    var cursorIcon: CGRect?
    /// 做不到、对话出错的卡片左上角那个带感叹号的圆片。
    var caution: CGRect?
    var texts: [(line: PaintKit.TextLine, origin: CGPoint, height: CGFloat)] = []
    /// 状态条的文字单独成一块，换文字时只有它上浮/落下。
    var statusText: (line: PaintKit.TextLine, origin: CGPoint, height: CGFloat, string: String)?
    var buttons: [Button] = []
    var input: CGRect?
    var inputFont: NSFont?
    var placeholder: String?
    var facts: CGRect?
    var factLines: [(label: PaintKit.TextLine?, value: PaintKit.TextLine, origin: CGPoint, height: CGFloat)] = []
    var drain: CGRect?
    var drainFraction: Double = 1
    /// 状态条右边那块（按钮）的宽度，靠右对齐。
    var chromeWidth: CGFloat = 0
    /// 对话条上你说的那一行，和它最多能占的地方。这里不排版：运行时单独成一块，由 TalkLineArt 画，
    /// 换成下一句时旧的上浮淡出、新的从下方落下（key 变了才算换句）。
    var talk: (talk: BarScene.Talk, rect: CGRect)?
    /// 对话开着：光珠跟着声音动。
    var voice: BarScene.Voice?

    var hits: [(action: BarAction, frame: CGRect)] { buttons.map { ($0.action, $0.area) } }

    /// 做完时打勾的圆片盖在哪：光珠上，待命时在箭头的位置（和左边的圆头同心）。
    var checkSpot: CGRect? {
        bead ?? (cursorIcon == nil ? nil : CGRect(x: size.height / 2 - 12, y: size.height / 2 - 12, width: 24, height: 24))
    }

    /// 不出声的小喇叭在哪；没让它安静、或者这种形态没有光珠时是 nil。
    func quietBadge(_ g: GlassStyle) -> CGRect? {
        guard voice?.quiet == true else { return nil }
        return quietSpot(g)
    }

    /// 小喇叭该在的地方：光珠的右下角。
    func quietSpot(_ g: GlassStyle) -> CGRect? {
        bead.map { CGRect(x: $0.midX + g.quietOffset - g.quietBadge / 2, y: $0.midY + g.quietOffset - g.quietBadge / 2,
                              width: g.quietBadge, height: g.quietBadge) }
    }

    /// 麦克风钮（或小麦克风）在哪、是什么样子。
    var micButton: (rect: CGRect, look: BarScene.Voice.Mic)? {
        for b in buttons { if case .mic(let look) = b.kind { return (b.rect, look) } }
        return nil
    }

    /// 这个位置上的圆钮在哪、现在是哪个图标。
    func round(_ slot: RoundSlot) -> (rect: CGRect, icon: GlassPaint.Icon)? {
        for b in buttons { if case .end(slot, let icon) = b.kind { return (b.rect, icon) } }
        return nil
    }
}

@MainActor struct GlassBarLayoutEngine {
    var theme: Theme
    private var g: GlassStyle { theme.glass }

    static func form(of scene: BarScene) -> GlassBarLayout.Form {
        switch scene.kind {
        case .idle: .idle
        case .listening: .ask
        case .conversation: .talk
        case .ear: .ear
        case .confirming, .notice, .failed, .voiceFailed: .card
        // 它停下的原因要两行才说得清（看到了什么、接下来会怎样）：画成卡片；你接手时仍是一条状态条。
        case .yielded where scene.subtitle?.isEmpty == false: .card
        // 满三十分钟停下的也有两行。
        case .voiceEnded where scene.subtitle?.isEmpty == false: .card
        default: .status
        }
    }

    func layout(_ scene: BarScene) -> GlassBarLayout {
        var l: GlassBarLayout
        switch Self.form(of: scene) {
        case .idle: l = idle(scene)
        case .ask: l = ask(scene)
        case .status: l = status(scene)
        case .card: l = scene.kind == .voiceEnded ? timeUp(scene) : card(scene)
        case .talk: l = talk(scene)
        case .ear: l = ear(scene)
        }
        l.voice = scene.voice
        // 对话开着时光珠也是一个钮。点击区域比画出来的大一圈，好点，也把小喇叭包进来。
        if let action = scene.beadAction, let spot = l.bead {
            l.buttons.insert(GlassBarLayout.Button(action: action.id, rect: spot.insetBy(dx: -g.beadReach, dy: -g.beadReach), kind: .bead), at: 0)
        }
        return l
    }

    private func font(_ spec: FontSpec) -> NSFont { spec.nsFont }

    /// 场景里麦克风那个按钮是什么样子：输入条上开始对话的是灰色的（没开）；对话开着时跟着对话的状态。
    private func micLook(_ action: BarScene.Action, _ s: BarScene) -> BarScene.Voice.Mic {
        action.id == .startVoice ? .off : (s.voice?.mic ?? .live)
    }

    private func isMic(_ action: BarScene.Action) -> Bool {
        [.startVoice, .muteVoice, .unmuteVoice].contains(action.id)
    }

    private func isScreen(_ action: BarScene.Action) -> Bool {
        action.id == .screenOn || action.id == .screenOff
    }

    /// 圆钮各画成什么：屏幕钮、麦克风钮、停止（方块）、更多（⋯）、结束对话（×）。
    private func iconKind(_ action: BarScene.Action, _ s: BarScene) -> GlassBarLayout.ButtonKind {
        if isScreen(action) { return .screen(s.voice?.screen ?? (action.id == .screenOn ? .off : .on)) }
        if isMic(action) { return .mic(micLook(action, s)) }
        if action.id == .endVoice { return .end(.beside, .close) }
        return .end(.last, action.id == .stop ? .stop : .more)
    }

    /// 对话条右边的几个圆钮（34），从右往左排。返回最左边那个钮的左边留出间距以后，文字能排到哪儿。
    private func talkButtons(_ s: BarScene, in l: inout GlassBarLayout, cy: CGFloat, right: CGFloat) -> CGFloat {
        var right = right
        for action in s.actions.reversed() where action.role == .icon || action.role == .destructiveIcon {
            let rect = CGRect(x: right - g.talkButton, y: cy - g.talkButton / 2, width: g.talkButton, height: g.talkButton)
            l.buttons.insert(GlassBarLayout.Button(action: action.id, rect: rect, kind: iconKind(action, s)), at: 0)
            right = rect.minX - g.askGap
            // 手上有事时没有结束对话，它的位置空着：事情做完它回来，别的钮一个都不挪。
            if action.id == .stop, s.voice?.local == false { right -= g.talkButton + g.askGap }
        }
        return right
    }

    /// 小胶囊上的圆钮（26）：从右往左第 `n` 个，第 0 个和胶囊的圆头同心。上下都点得到，左右分到两个钮的正中间。
    private func smallButton(_ action: BarScene.Action, _ s: BarScene, in size: CGSize, _ n: CGFloat) -> GlassBarLayout.Button {
        let r = size.height / 2, step = g.miniMic + g.earGap
        let x = size.width - r - n * step, left = x - step / 2
        return GlassBarLayout.Button(action: action.id, rect: CGRect(x: x - g.miniMic / 2, y: r - g.miniMic / 2, width: g.miniMic, height: g.miniMic),
                                     kind: iconKind(action, s), hit: CGRect(x: left, y: 0, width: n == 0 ? size.width - left : step, height: size.height))
    }

    private func idle(_ s: BarScene) -> GlassBarLayout {
        let size = g.idleSize, c = g.idleCursor
        var l = GlassBarLayout(form: .idle, size: size, radius: g.radius(forHeight: size.height))
        // 箭头的视觉重心偏右下，往左上挪一点让它看起来和左边的圆头同心。
        l.cursorIcon = CGRect(x: (size.height - c) / 2 + 1, y: (size.height - c) / 2 + 1, width: c, height: c)
        l.buttons = s.actions.map { action in
            action.role == .surface ? GlassBarLayout.Button(action: action.id, rect: CGRect(origin: .zero, size: size), kind: .surface) : smallButton(action, s, in: size, 0)
        }
        return l
    }

    /// 只听不说时的小胶囊：光珠和“⋯”各自和胶囊的圆头同心，麦克风在“⋯”左边。
    private func ear(_ s: BarScene) -> GlassBarLayout {
        let size = g.earSize, r = size.height / 2
        var l = GlassBarLayout(form: .ear, size: size, radius: g.radius(forHeight: size.height))
        l.bead = CGRect(x: r - g.bead / 2, y: r - g.bead / 2, width: g.bead, height: g.bead)
        let icons = s.actions.filter { $0.role == .icon }
        l.buttons = icons.enumerated().map { i, action in smallButton(action, s, in: size, CGFloat(icons.count - 1 - i)) }
        return l
    }

    private func ask(_ s: BarScene) -> GlassBarLayout {
        let size = g.askSize
        var l = GlassBarLayout(form: .ask, size: size, radius: g.radius(forHeight: size.height))
        let cy = size.height / 2
        l.bead = CGRect(x: g.askLeading, y: cy - g.bead / 2, width: g.bead, height: g.bead)
        var right = size.width - g.askTrailing
        if s.voice != nil {
            // 对话开着时打字：对话条的那一行变成输入框，右边的钮照旧（↩ 发出）。
            right = talkButtons(s, in: &l, cy: cy, right: right)
        } else {
            let go = CGRect(x: right - g.askButton, y: cy - g.askButton / 2, width: g.askButton, height: g.askButton)
            l.buttons = [GlassBarLayout.Button(action: .submitIntent, rect: go, kind: .round(.up, tinted: true))]
            // 开始钮左边是“⋯”，接了语音模型时再左边是麦克风钮。
            right = talkButtons(s, in: &l, cy: cy, right: go.minX - g.askGap)
        }
        let textX = g.askLeading + g.bead + g.askGap
        // 文字一直排到最左边那个按钮前面
        l.input = CGRect(x: textX, y: cy - 15, width: right - textX, height: 30)
        l.inputFont = font(g.askFont)
        l.placeholder = s.listening?.placeholder
        return l
    }

    /// 对话条（600×60，和输入条一样大）：左边光珠，中间一行是你说的话，右边是屏幕钮（能看屏幕时）、麦克风钮、结束对话和“⋯”（34）。
    /// 说话时每来一次文字、一次进度都会走到这里，所以不排版。
    private func talk(_ s: BarScene) -> GlassBarLayout {
        let size = g.askSize
        var l = GlassBarLayout(form: .talk, size: size, radius: g.radius(forHeight: size.height))
        let cy = size.height / 2
        l.bead = CGRect(x: g.askLeading, y: cy - g.bead / 2, width: g.bead, height: g.bead)
        let right = talkButtons(s, in: &l, cy: cy, right: size.width - g.askTrailing)
        let textX = g.askLeading + g.bead + g.askGap
        if let t = s.talk { l.talk = (t, CGRect(x: textX, y: cy - 15, width: right - textX, height: 30)) }
        return l
    }

    /// 状态条的按钮：停止是玻璃圆钮；其余（暂停时的继续、停止，指引时的执行）是小胶囊，主按钮带颜色；
    /// 对话开着时的小麦克风是 26 的圆。
    private func statusButtons(_ s: BarScene) -> [(BarAction, GlassBarLayout.ButtonKind, CGFloat)] {
        s.actions.compactMap { a -> (BarAction, GlassBarLayout.ButtonKind, CGFloat)? in
            switch (a.id, a.role) {
            case (_, .destructiveIcon): return (a.id, iconKind(a, s), CGFloat(g.statusButton))
            case (_, .icon) where isMic(a) || isScreen(a): return (a.id, iconKind(a, s), CGFloat(g.miniMic))
            case (_, .primary), (_, .secondary):
                let w = PaintKit.width(a.label, font: font(FontSpec(13, .semibold))) + 28
                return (a.id, .pill(a.label, key: nil, tinted: a.role == .primary), max(CGFloat(g.statusButton), CGFloat(w.rounded(.up))))
            default: return nil
            }
        }
    }

    private func status(_ s: BarScene) -> GlassBarLayout {
        let h = g.statusHeight
        let buttons = statusButtons(s)
        let gaps = buttons.indices.dropFirst().reduce(CGFloat(0)) { sum, i in
            // 小麦克风和停止钮之间 6；按钮之间也是 6。
            sum + (isMicKind(buttons[i].1) || isMicKind(buttons[i - 1].1) ? g.miniMicGap : 6)
        }
        let chrome = buttons.reduce(0) { $0 + $1.2 } + gaps
        // 小麦克风在最右边时，右边留得和上下一样（停止钮是 6，小麦克风是 10）。
        let trailing = buttons.last.map { isMicKind($0.1) ? (h - g.miniMic) / 2 : g.statusTrailing } ?? g.statusTrailing
        let textX = g.statusLeading + g.bead + g.statusGap
        let title = s.title ?? ""
        let maxText: CGFloat = 420
        let line = PaintKit.line(title, font: font(g.statusFont), color: g.ink.cgColor, maxWidth: maxText)
        let trailingGap = chrome > 0 ? g.statusTextGap : g.doneTrailing - g.statusTrailing
        let width = (textX + line.width + trailingGap + chrome + trailing).rounded(.up)
        var l = GlassBarLayout(form: .status, size: CGSize(width: width, height: h), radius: g.radius(forHeight: h))
        l.bead = CGRect(x: g.statusLeading, y: (h - g.bead) / 2, width: g.bead, height: g.bead)
        l.beadMuted = s.tone == .released || s.tone == .stopped
        l.statusText = (line, CGPoint(x: textX, y: (h - 22) / 2), 22, title)
        l.chromeWidth = chrome + trailing
        var x = width - trailing
        for (i, (action, kind, w)) in buttons.enumerated().reversed() {
            x -= w
            let side = isMicKind(kind) ? g.miniMic : g.statusButton
            l.buttons.insert(GlassBarLayout.Button(action: action, rect: CGRect(x: x, y: (h - side) / 2, width: w, height: side), kind: kind), at: 0)
            if i > 0 { x -= isMicKind(kind) || isMicKind(buttons[i - 1].1) ? g.miniMicGap : 6 }
        }
        return l
    }

    /// 小麦克风、小屏幕（26）。
    private func isMicKind(_ kind: GlassBarLayout.ButtonKind) -> Bool {
        switch kind {
        case .mic, .screen: true
        default: false
        }
    }

    /// 卡片上的小麦克风和小屏幕（对话开着时）：小麦克风的左上角在 `origin`，小屏幕在它左边 6。
    private func miniVoiceButtons(_ s: BarScene, micAt origin: CGPoint) -> [GlassBarLayout.Button] {
        guard let mic = s.actions.first(where: { $0.role == .icon && isMic($0) }) else { return [] }
        let side = CGSize(width: g.miniMic, height: g.miniMic)
        var buttons = [GlassBarLayout.Button(action: mic.id, rect: CGRect(origin: origin, size: side), kind: .mic(micLook(mic, s)))]
        if let screen = s.actions.first(where: { $0.role == .icon && isScreen($0) }) {
            buttons.insert(GlassBarLayout.Button(action: screen.id, rect: CGRect(origin: CGPoint(x: origin.x - g.miniMicGap - g.miniMic, y: origin.y), size: side),
                                                 kind: iconKind(screen, s)), at: 0)
        }
        return buttons
    }

    /// 满三十分钟停下：两行高的一条。左边灰的光珠，中间一句标题一句说明，右边是接着听的麦克风钮（34），三样上下居中。
    /// 没有要你处理的事，所以没有感叹号，也没有一排按钮。
    private func timeUp(_ s: BarScene) -> GlassBarLayout {
        let edge = g.cardPadding.leading, top: CGFloat = 15, titleH: CGFloat = 22, gap: CGFloat = 4, subH = ceil(g.cardSubFont.size * 1.45)
        let title = PaintKit.line(s.title ?? "", font: font(g.statusFont), color: g.ink.cgColor)
        let sub = PaintKit.line(s.subtitle ?? "", font: font(g.cardSubFont), color: g.ink2.cgColor)
        let textX = edge + g.bead + g.statusGap, textRight = textX + max(title.width, sub.width), h = 2 * top + titleH + gap + subH
        var l = GlassBarLayout(form: .card, size: CGSize(width: (textRight + g.statusTextGap + g.talkButton + edge).rounded(.up), height: h),
                               radius: g.radius(forHeight: h))
        l.bead = CGRect(x: edge, y: (h - g.bead) / 2, width: g.bead, height: g.bead)
        l.beadMuted = true
        l.texts = [(title, CGPoint(x: textX, y: top), titleH), (sub, CGPoint(x: textX, y: top + titleH + gap), subH)]
        l.buttons = s.actions.map { mic in
            let rect = CGRect(x: l.size.width - edge - g.talkButton, y: (h - g.talkButton) / 2, width: g.talkButton, height: g.talkButton)
            return GlassBarLayout.Button(action: mic.id, rect: rect, kind: .mic(micLook(mic, s)))
        }
        return l
    }

    private func card(_ s: BarScene) -> GlassBarLayout {
        let w = g.cardWidth
        let pad = g.cardPadding
        let inner = w - pad.leading - pad.trailing
        var l = GlassBarLayout(form: .card, size: .zero, radius: g.radiusCap)
        var y = pad.top
        // 对话开着时右上角有小麦克风（距两边各 12；能看屏幕时左边还有小屏幕），标题别压到它们。
        let mini = miniVoiceButtons(s, micAt: CGPoint(x: w - g.cardMicInset - g.miniMic, y: g.cardMicInset))
        let titleRight = mini.first.map { $0.rect.minX - 8 } ?? (w - pad.trailing)
        if s.kind == .failed || s.kind == .voiceFailed {
            // 做不到、对话出错：带感叹号的圆片，加一句话说明发生了什么（15 半粗，最多三行）。
            let disc = CGRect(x: pad.leading, y: y + 1, width: g.bead, height: g.bead)
            l.caution = disc
            let textX = disc.maxX + g.statusGap
            let lineH: CGFloat = 22
            for (i, line) in PaintKit.wrapped(s.title ?? "", font: font(g.statusFont), color: g.ink.cgColor, maxWidth: titleRight - textX, maxLines: 3).enumerated() {
                l.texts.append((line, CGPoint(x: textX, y: y + CGFloat(i) * lineH), lineH))
            }
            y += max(disc.height + 2, CGFloat(max(1, l.texts.count)) * lineH)
            if s.kind == .voiceFailed, let sub = s.subtitle {
                // 第二句说下一步做什么，和标题对齐（13 次要字，最多两行）。
                let h = ceil(g.cardSubFont.size * 1.45)
                for line in PaintKit.wrapped(sub, font: font(g.cardSubFont), color: g.ink2.cgColor, maxWidth: w - pad.trailing - textX, maxLines: 2) {
                    l.texts.append((line, CGPoint(x: textX, y: y), h))
                    y += h
                }
            }
        } else {
            let titleH = ceil(g.cardTitleFont.size * 1.3)
            for line in PaintKit.wrapped(s.title ?? "", font: font(g.cardTitleFont), color: g.ink.cgColor, maxWidth: titleRight - pad.leading, maxLines: 2) {
                l.texts.append((line, CGPoint(x: pad.leading, y: y), titleH))
                y += titleH
            }
            y += 3
        }
        if let sub = s.subtitle, s.kind != .voiceFailed {
            let t = PaintKit.line(sub, font: font(g.cardSubFont), color: g.ink2.cgColor, maxWidth: inner)
            let h = ceil(g.cardSubFont.size * 1.35)
            l.texts.append((t, CGPoint(x: pad.leading, y: y), h))
            y += h
        }
        let shown = Array(s.facts.prefix(6))
        if !shown.isEmpty {
            y += g.factsMargin.top
            let lineH = (g.factsFont.size * g.factsLineHeight).rounded()
            let boxH: CGFloat = g.factsPadding.height * CGFloat(2) + lineH * CGFloat(shown.count)
            let box = CGRect(x: pad.leading, y: y, width: inner, height: boxH)
            l.facts = box
            var fy = box.minY + g.factsPadding.height
            for fact in shown {
                let label = fact.label.map { PaintKit.line($0, font: font(g.factsFont), color: g.ink2.cgColor, maxWidth: g.factsLabelWidth - 4) }
                let value = PaintKit.line(fact.value, font: font(g.factsFont), color: g.ink.cgColor,
                                          maxWidth: box.width - 2 * g.factsPadding.width - (label == nil ? 0 : g.factsLabelWidth))
                l.factLines.append((label, value, CGPoint(x: box.minX + g.factsPadding.width, y: fy), lineH))
                fy += lineH
            }
            y = box.maxY + g.factsMargin.bottom
        } else {
            y += 14
        }
        var bx = pad.leading
        for action in s.actions where action.role == .primary || action.role == .secondary {
            let labelW = PaintKit.width(action.label, font: font(g.buttonFont))
            let keyW = action.shortcut.map { PaintKit.width($0, font: NSFont.systemFont(ofSize: 12, weight: .medium)) + 9 } ?? 0
            let bw = (g.buttonPadding * 2 + labelW + keyW).rounded(.up)
            let rect = CGRect(x: bx, y: y, width: bw, height: g.buttonHeight)
            l.buttons.append(GlassBarLayout.Button(action: action.id, rect: rect, kind: .pill(action.label, key: action.shortcut, tinted: action.role == .primary)))
            bx = rect.maxX + g.buttonGap
        }
        y += g.buttonHeight
        if let hint = s.hint {
            y += 12
            let t = PaintKit.line(hint, font: font(g.hintFont), color: g.ink2.cgColor)
            let lineH: CGFloat = 16
            l.texts.append((t, CGPoint(x: pad.leading, y: y), lineH))
            let drainX = pad.leading + t.width + 9
            l.drain = CGRect(x: drainX, y: y + (lineH - g.drainHeight) / 2, width: w - pad.trailing - drainX, height: g.drainHeight)
            if let fraction = s.countdown { l.drainFraction = fraction }
            y += lineH
        }
        y += pad.bottom
        l.size = CGSize(width: w, height: y.rounded(.up))
        l.buttons += mini
        return l
    }
}

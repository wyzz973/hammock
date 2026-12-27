import AppCore
import Observation
import SwiftUI

/// 浮条现在演到哪儿。TrayGuide 改它，浮条和箭头照着画。
@MainActor
@Observable
package final class TrayScene {
    /// 那一页要他做什么。
    package enum Way: Equatable, Sendable {
        /// 把图标拖进列表。
        case drag
        /// 他已经在列表里了，打开开关就行（麦克风拒绝过的）。
        case toggle
        /// 那一页不收拖动，一步一步指。
        case steps([String])
    }

    package enum Stage: Equatable, Sendable {
        case ready
        /// 正拖着。
        case dragging
        /// 放进去了，等系统确认。
        case dropped
        /// 给了。
        case done
    }

    package let permission: Permission
    package let way: Way
    package let name: String
    package let app: URL
    package var stage = Stage.ready
    package var place: TrayPlace?
    /// 露面了。刚摆好时是 false，下一刻变成 true，好让它浮上来。
    package var shown = false
    /// 那扇窗停稳了才画箭头，一动就先收起来。
    package var pointing = false

    @ObservationIgnored package var back: () -> Void = {}
    @ObservationIgnored package var began: () -> Void = {}
    /// 松手了。taken：列表收下了。
    @ObservationIgnored package var ended: (_ taken: Bool) -> Void = { _ in }
    @ObservationIgnored package var reveal: () -> Void = {}

    package init(_ permission: Permission, _ way: Way, name: String, app: URL) {
        self.permission = permission
        self.way = way
        self.name = name
        self.app = app
    }

    /// narrow：窄条一行放不下，在念着顺的地方断开。
    func words(narrow: Bool) -> String {
        let cut = narrow ? "\n" : ""
        return switch (stage, way) {
        case (.dragging, _): "松开以添加"
        case (.dropped, _): "等待授权…"
        case (.done, _): "已授权"
        case (.ready, .toggle): "打开 \(name) \(cut)的开关"
        case (.ready, _): "将图标\(cut)拖到列表中"
        }
    }

    var slot: TraySlot {
        switch stage {
        case .ready, .dropped: .icon
        case .dragging: .empty
        case .done: .done
        }
    }
}

/// 浮条本身。四周留出影子的地方，窗口就照它的大小开。
package struct TrayView: View {
    /// 四周给影子留多宽。窗口连这一圈一起开，落在里面的点击系统设置收不到，所以朝着它的那一边不比中间的缝宽。
    package static func margin(_ side: TrayPlace.Side?) -> EdgeInsets { EdgeInsets(top: 8, leading: 26, bottom: side == .above ? TrayPlace.gap : 48, trailing: 26) }

    private let scene: TrayScene
    private let narrow: Bool
    @Environment(\.look) private var look

    package init(_ scene: TrayScene, narrow: Bool? = nil) {
        self.scene = scene
        self.narrow = narrow ?? scene.place?.narrow ?? false
    }

    /// 浮条有多大，不算四周的影子。字会放大，步骤有长有短，所以现量。
    package static func size(_ scene: TrayScene, narrow: Bool) -> CGSize {
        let whole = NSHostingView(rootView: Looking { TrayView(scene, narrow: narrow) }).fittingSize, margin = margin(scene.place?.side)
        return CGSize(width: whole.width - margin.leading - margin.trailing, height: whole.height - margin.top - margin.bottom)
    }

    /// 连影子一起，窗口要开在哪儿。
    package static func frame(_ place: TrayPlace) -> CGRect {
        let bar = place.bar, margin = margin(place.side)
        return CGRect(x: bar.minX - margin.leading, y: bar.minY - margin.bottom, width: bar.width + margin.leading + margin.trailing, height: bar.height + margin.top + margin.bottom)
    }

    package var body: some View {
        let words = scene.words(narrow: narrow)
        Tray(scene.slot, narrow: narrow, back: scene.stage == .ready || scene.stage == .dropped ? scene.back : nil) {
            ZStack(alignment: .leading) {
                if case .steps(let steps) = scene.way, scene.stage != .done {
                    // 窄条里一小句一行，不在字中间断开
                    TraySteps(narrow ? steps.map { $0.replacing(/[，：]/) { $0.output + "\n" } } : steps, now: 0)
                } else {
                    TrayWords(words, centered: narrow)
                        .id(words)
                        .transition(look.calm ? .opacity : .asymmetric(insertion: .opacity.combined(with: .offset(y: 7)).animation(Pace.arrive), removal: .opacity.combined(with: .offset(y: -7)).animation(Pace.leave)))
                }
            }
            .animation(look.motion(Pace.settle), value: scene.stage)
        } handle: {
            if scene.way != .toggle, scene.stage != .done { DragHandle(scene: scene) }
        }
        .padding(Self.margin(scene.place?.side))
        .opacity(scene.shown ? 1 : 0)
        .offset(y: scene.shown || look.calm ? 0 : 16)
        .animation(look.motion(scene.shown ? Pace.settle : Pace.leave), value: scene.shown)
        .frame(maxHeight: .infinity, alignment: .top) // 换了话会高一点矮一点，窗口不跟着变
    }
}

/// 指过去的箭头，画在它自己那扇点得穿的窗里。
package struct TrayArrow: View {
    private let scene: TrayScene
    @Environment(\.look) private var look

    package init(_ scene: TrayScene) { self.scene = scene }

    package var body: some View {
        let on = scene.pointing && scene.stage == .ready
        ZStack {
            if let arrow = scene.place?.arrow {
                let line = arrow.inside(arrow.frame)
                PenArrow(from: line.from, to: line.to, bow: arrow.bow, drawn: on || look.calm ? 1 : 0)
                    // 一笔画出来；收的时候整条淡掉，不倒着缩回去
                    .animation(on && !look.calm ? .easeInOut(duration: 0.7) : nil, value: on)
            }
        }
        .opacity(on ? 1 : 0)
        .animation(on && !look.calm ? nil : .easeOut(duration: 0.18), value: on)
    }
}

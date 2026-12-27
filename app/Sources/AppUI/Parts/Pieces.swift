import AppKit
import SwiftUI

extension EnvironmentValues {
    /// 应用图标。平时就是这个应用自己的，出图时换成设计稿那张。
    @Entry public var appIcon: NSImage?
}

/// 应用自己的图标。
public struct AppIcon: View {
    private let size: CGFloat
    @Environment(\.appIcon) private var icon

    public init(size: CGFloat) { self.size = size }

    public var body: some View {
        Image(nsImage: icon ?? NSApp.applicationIconImage)
            .resizable()
            .interpolation(.high)
            .frame(width: size, height: size)
            .accessibilityHidden(true)
    }
}

/// 照着“系统设置”画的一小块：去哪一页、打开哪个开关。看着就像能点，所以点了真的打开那一页。
public struct SystemSwitch: View {
    private let page: String
    private let app: String
    private let isOn: Bool
    private let open: () -> Void
    @Environment(\.look) private var look

    /// page 用 PermissionPage 的 name，跟着系统版本变。open：打开系统设置的那一页；已经给了的不能再点。
    public init(page: String, app: String, isOn: Bool, open: @escaping () -> Void) {
        self.page = page
        self.app = app
        self.isOn = isOn
        self.open = open
    }

    public var body: some View {
        SystemPage(page: page, told: "\(app)，\(isOn ? "已授权" : "未授权")", open: isOn ? nil : open) {
            SystemRow(app: app) { SwitchFace(isOn: isOn) }.background(Tone.tileOn, in: RoundedRectangle(cornerRadius: Round.row))
        }
        .animation(look.motion(Pace.snap), value: isOn)
    }
}

/// 同一块，画那种没有开关、要自己点 + 加进去的列表。点了也是打开那一页。
public struct SystemList: View {
    public enum State: Sendable {
        /// 还没加进去：该点 +。
        case absent
        /// 加是加了，只给了几个应用：先点 − 拿掉，再加一次。
        case some
        case added
    }

    private let page: String
    private let app: String
    private let state: State
    private let open: () -> Void
    @Environment(\.look) private var look

    public init(page: String, app: String, state: State, open: @escaping () -> Void) {
        self.page = page
        self.app = app
        self.state = state
        self.open = open
    }

    public var body: some View {
        SystemPage(page: page, told: "\(app)，\(state == .absent ? "未添加" : state == .some ? "仅部分应用" : "已授权")", open: state == .added ? nil : open) {
            VStack(spacing: 0) {
                ZStack {
                    if state == .absent { ghost.transition(.opacity) } else {
                        SystemRow(app: app) { if state == .some { Text("仅部分应用").lettering(.note, Tone.text2) } }.transition(.opacity)
                    }
                }
                Rectangle().fill(Tone.line).frame(height: 1)
                HStack(spacing: 4) {
                    key(.add, state == .absent)
                    key(.less, state == .some)
                    Spacer(minLength: 0)
                }
                .padding(.horizontal, 12)
                .padding(.vertical, 6)
            }
            .background(Tone.tileOn, in: RoundedRectangle(cornerRadius: Round.row))
        }
        .animation(look.motion(Pace.settle), value: state)
    }

    /// 别的应用的一行，只看得出是一行。
    private var ghost: some View {
        HStack(spacing: 11) {
            RoundedRectangle(cornerRadius: 7).fill(Tone.line).frame(width: 28, height: 28)
            Capsule(style: .circular).fill(Tone.line).frame(width: 104, height: 8)
            Spacer(minLength: 0)
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
    }

    /// at：现在该点的那一个。
    private func key(_ glyph: Glyph, _ at: Bool) -> some View {
        Icon(glyph, size: 15, weight: 2.4).foregroundStyle(at ? AnyShapeStyle(Dye.onTint) : AnyShapeStyle(Tone.text3))
            .frame(width: 28, height: 22)
            .background { if at { RoundedRectangle(cornerRadius: 6).fill(Dye.tint) } }
    }
}

/// 系统设置里的一页：顶上写着去哪儿，右边一个往外的小箭头。
private struct SystemPage<Content: View>: View {
    let page: String
    /// 里面画的，念给看不见的人。
    let told: String
    /// nil：不用再去了，点不了。
    let open: (() -> Void)?
    @ViewBuilder let content: Content
    @Environment(\.look) private var look

    var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.well), label = "系统设置，隐私与安全性，\(page)，\(told)"
        if let open {
            Press(in: shape, action: open) { face($0, shape, leads: true) }.accessibilityLabel(label).accessibilityHint("打开系统设置")
        } else {
            face(Touch(), shape, leads: false).accessibilityElement().accessibilityLabel(label)
        }
    }

    private func face(_ touch: Touch, _ shape: RoundedRectangle, leads: Bool) -> some View {
        VStack(alignment: .leading, spacing: 9) {
            HStack(spacing: 8) {
                Text("系统设置 › 隐私与安全性 › \(page)").lettering(.note, Tone.text2)
                Spacer(minLength: 0)
                Icon(.out, size: 13, weight: 2.2).foregroundStyle(touch.hover ? Tone.link : Tone.text3).opacity(leads ? 1 : 0)
            }
            .padding(.leading, 3)
            .padding(.trailing, 2)
            content
        }
        .padding(EdgeInsets(top: 14, leading: 14, bottom: 13, trailing: 14))
        .background {
            shape.fill(Tone.well)
            shape.fill(Tone.hover).opacity(touch.down ? 2 : touch.hover ? 1 : 0)
        }
        .ring(Tone.line, look.strong && leads ? 1 : 0, in: shape)
        .animation(Pace.touch, value: touch)
    }
}

/// 列表里这个应用自己的那一行。
private struct SystemRow<Trailing: View>: View {
    let app: String
    @ViewBuilder let trailing: Trailing

    var body: some View {
        HStack(spacing: 11) {
            AppIcon(size: 28)
            Text(app).lettering(Lettering(size: 14, weight: .medium))
            Spacer(minLength: 0)
            trailing
        }
        .padding(.horizontal, 12)
        .padding(.vertical, 9)
    }
}

/// 一条示例指令。点一下就运行。
public struct SayLine: View {
    private let words: String
    private let typed: Bool
    private let said: Bool
    private let action: () -> Void
    @Environment(\.look) private var look
    @Environment(\.isEnabled) private var enabled

    /// typed：请他输入，不是说。said：正在运行的就是这一条。按不了的时候字不变灰：他还得照着念。
    public init(_ words: String, typed: Bool = false, said: Bool = false, action: @escaping () -> Void) {
        self.words = words
        self.typed = typed
        self.said = said
        self.action = action
    }

    public var body: some View {
        let shape = RoundedRectangle(cornerRadius: Round.well)
        let tight = look.scale > 1 // 字放大一档，挤一挤，一句还是一行
        Press(in: shape, action: action) { touch in
            let near = touch.hover || touch.focus
            HStack(spacing: 0) {
                Icon(typed ? .type : .hear, size: 17, weight: 2).foregroundStyle(Dye.aquaDeep).padding(.trailing, tight ? 9 : 12)
                Text(words).lettering(Lettering(size: 15, weight: .medium)).fixedSize(horizontal: false, vertical: true)
                Spacer(minLength: tight ? 8 : 12)
                Text(said ? "正在运行" : "运行").lettering(Lettering(size: 12.5, weight: .medium), said || near ? Tone.link : Tone.text3)
                    .lineLimit(1)
                    .fixedSize()
                    .opacity(enabled || said ? 1 : 0)
                    .contentTransition(.opacity)
            }
            .padding(.horizontal, tight ? 12 : 16)
            .padding(.vertical, 13)
            .background {
                shape.fill(Tone.tile)
                shape.fill(Tone.hover).opacity(touch.down ? 2 : near || said ? 1 : 0)
            }
            .ring(Tone.line, look.strong ? 1 : 0, in: shape)
            .animation(Pace.touch, value: touch)
            .animation(look.motion(Pace.settle), value: said)
            .animation(look.motion(Pace.settle), value: enabled)
        }
        .accessibilityLabel(words)
        .accessibilityHint("运行这条指令")
    }
}

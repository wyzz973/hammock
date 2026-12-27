import AppCore
import AppUI
import SwiftUI

/// 画出来的“系统设置”，只给出图用：真的那扇不许开。样子照设计稿，所以只有大概的轮廓。
struct SettingsMock: View {
    let title: String, lead: String
    /// 列表里已有的几个：灰条多长、开着没有。
    let rows: [(width: CGFloat, on: Bool)]
    /// 我们的已经在列表里了。
    var me = false
    /// 正拖着东西到它上面。
    var hot = false
    /// 该点加号了。
    var plus = false

    var body: some View {
        HStack(spacing: 0) {
            VStack(alignment: .leading, spacing: 9) {
                ForEach([74, 96, 60, 88, 70, 92, 64, 80], id: \.self) { width in
                    HStack(spacing: 7) {
                        RoundedRectangle(cornerRadius: 5).fill(Color(hex: 0xCBD6DA)).frame(width: 17, height: 17)
                        RoundedRectangle(cornerRadius: 5).fill(Color(hex: 0xD3DCDF)).frame(width: width, height: 9)
                    }
                }
            }
            .padding(EdgeInsets(top: 48, leading: 12, bottom: 0, trailing: 0))
            .frame(width: 172, alignment: .leading)
            .frame(maxHeight: .infinity, alignment: .top)
            .background(Color(hex: 0xE9EEF0))
            VStack(alignment: .leading, spacing: 0) {
                Text(title).lettering(Lettering(size: 15, weight: .semibold)).padding(.bottom, 4)
                Text(lead).lettering(Lettering(size: 12), Tone.text2).padding(.bottom, 13)
                list
            }
            .padding(EdgeInsets(top: 20, leading: 22, bottom: 0, trailing: 22))
            .frame(maxWidth: .infinity, maxHeight: .infinity, alignment: .topLeading)
        }
        .overlay(alignment: .topLeading) {
            HStack(spacing: 9) { ForEach([0xFF6B60, 0xFDBC40, 0x35C84A] as [UInt32], id: \.self) { Circle().fill(Color(hex: $0)).ring(.black.opacity(0.14), 0.5, in: Circle()).frame(width: 13, height: 13) } }.padding(19)
        }
        .background(Color(hex: 0xF4F6F7))
        .clipShape(RoundedRectangle(cornerRadius: 18, style: .circular))
        .ring(Color(hex: 0x17333C, 0.2), 0.5, in: RoundedRectangle(cornerRadius: 18, style: .circular), outside: true)
        .shade(Shade(color: Color(hex: 0x174656, 0.4), y: 24, blur: 50, spread: -18), in: RoundedRectangle(cornerRadius: 18, style: .circular))
        .environment(\.colorScheme, .light)
    }

    private var list: some View {
        let shape = RoundedRectangle(cornerRadius: 11, style: .circular)
        return VStack(spacing: 0) {
            ForEach(Array(rows.enumerated()), id: \.offset) { n, row in
                line(first: n == 0, on: row.on) {
                    RoundedRectangle(cornerRadius: 6).fill(Color(hex: 0xDDE6E9)).frame(width: 24, height: 24)
                    RoundedRectangle(cornerRadius: 5).fill(Color(hex: 0xE3EAEC)).frame(width: row.width, height: 9)
                }
            }
            if me {
                line(first: rows.isEmpty, on: true) {
                    AppIcon(size: 26)
                    Text("Hammock").lettering(Lettering(size: 13))
                }
            }
            HStack(spacing: 16) {
                Text("+").font(.system(size: 17, weight: .medium)).padding(.horizontal, 5).frame(height: 17)
                    .foregroundStyle(plus ? Dye.ink : Color(hex: 0x4F6B75)).ring(Dye.aquaDeep, plus ? 3 : 0, in: RoundedRectangle(cornerRadius: 6), outside: true).padding(.horizontal, -5)
                Text("−").font(.system(size: 17, weight: .medium)).frame(height: 17).foregroundStyle(Color(hex: 0x4F6B75))
                Spacer()
            }
            .padding(.horizontal, 14)
            .frame(height: 32)
            .overlay(alignment: .top) { Rectangle().fill(Tone.line).frame(height: 0.5) }
        }
        .background(.white, in: shape)
        .ring(hot ? AnyShapeStyle(Dye.aquaDeep) : AnyShapeStyle(Tone.line), hot ? 2.5 : 0.5, in: shape, outside: true)
        .shade(Shade(color: Dye.aquaDeep.opacity(hot ? 0.35 : 0), blur: 24), in: shape)
    }

    private func line(first: Bool, on: Bool, @ViewBuilder _ what: () -> some View) -> some View {
        HStack(spacing: 10) {
            what()
            Spacer(minLength: 0)
            Capsule(style: .circular).fill(on ? AnyShapeStyle(Dye.mintDeep) : AnyShapeStyle(Color(hex: 0xC9D4D8)))
                .overlay(alignment: on ? .trailing : .leading) { Circle().fill(.white).padding(2) }
                .frame(width: 38, height: 22)
        }
        .padding(.horizontal, 14)
        .frame(height: 44)
        .overlay(alignment: .top) { if !first { Rectangle().fill(Tone.line).frame(height: 0.5) } }
    }
}

/// 拖动授权的几个时候：画出来的系统设置，配真的浮条和箭头，位置由真的 TrayPlace 算。
package struct GivingSheet: View {
    package enum Shot: String, CaseIterable, Sendable {
        case drag, dragging, dropped, dragOK = "drag-ok", steps, stepsAgain = "steps-again", toggle, alone
        /// 换了地方：在屏幕底下、贴着右边、占满整块屏。
        case above, right, left, inside, stepsAbove = "steps-above", stepsRight = "steps-right"
    }

    private let shot: Shot
    private let scene: TrayScene
    private let window: CGRect?
    private let screen: CGSize

    /// look 用来量浮条多大，和外面画的时候用的是同一份。
    @MainActor package init(_ shot: Shot) {
        self.shot = shot
        let way: TrayScene.Way = switch shot {
        case .steps, .stepsAbove, .stepsRight, .stepsAgain: .steps(Granting.steps("Hammock", again: shot == .stepsAgain))
        case .toggle: .toggle
        default: .drag
        }
        let permission: Permission = switch way {
        case .drag: .screenRecording
        case .toggle: .microphone
        case .steps: .control
        }
        scene = TrayScene(permission, way, name: "Hammock", app: FakeDoors.app)
        scene.stage = switch shot {
        case .dragging: .dragging
        case .dropped: .dropped
        case .dragOK: .done
        default: .ready
        }
        // 设计稿那块画布：920×640，系统设置在 (150, 34)，左下角起
        let usual = CGRect(x: 150, y: 640 - 34 - 432, width: 620, height: 432)
        (window, screen) = switch shot {
        case .alone: (nil, CGSize(width: 920, height: 640))
        case .above, .stepsAbove: (CGRect(x: 150, y: 20, width: 620, height: 432), CGSize(width: 920, height: 640))
        case .right, .stepsRight: (CGRect(x: 30, y: 30, width: 620, height: 580), CGSize(width: 920, height: 640))
        case .left: (CGRect(x: 270, y: 30, width: 620, height: 580), CGSize(width: 920, height: 640))
        case .inside: (CGRect(x: 10, y: 10, width: 900, height: 620), CGSize(width: 920, height: 640))
        default: (usual, CGSize(width: 920, height: 640))
        }
        scene.place = TrayPlace.of(window, on: [CGRect(origin: .zero, size: screen)], wide: TrayView.size(scene, narrow: false), narrow: TrayView.size(scene, narrow: true),
                                   steps: way != .drag && way != .toggle)
        (scene.shown, scene.pointing) = (true, true)
    }

    package var body: some View {
        ZStack(alignment: .topLeading) {
            wall
            if let window { at(window) { settings } }
            if let arrow = scene.place?.arrow { at(arrow.frame) { TrayArrow(scene) } }
            if shot == .dragging {
                AppIcon(size: 84).shadow(color: Color(hex: 0x14506E, 0.4), radius: 9, y: 18).offset(x: 470, y: 206)
                Pointer().offset(x: 530, y: 262)
            }
            if let place = scene.place { at(TrayView.frame(place)) { TrayView(scene) } }
        }
        .frame(width: 920, height: 640, alignment: .topLeading)
        .clipShape(RoundedRectangle(cornerRadius: 22, style: .circular))
        .padding(EdgeInsets(top: 20, leading: 40, bottom: 20, trailing: 40))
        .background(Color(hex: 0xDCE8EB))
    }

    private func at(_ frame: CGRect, @ViewBuilder _ what: () -> some View) -> some View {
        what().frame(width: frame.width, height: frame.height).offset(x: frame.minX, y: screen.height - frame.maxY)
    }

    @ViewBuilder private var settings: some View {
        switch shot {
        case .steps, .stepsAbove, .stepsRight, .stepsAgain:
            SettingsMock(title: "系统与 App 保护覆盖", lead: "允许下面的 App 操作这台电脑。", rows: shot == .stepsAgain ? [(92, true)] : [(92, true), (110, true)], me: shot == .stepsAgain, plus: true)
        case .toggle:
            SettingsMock(title: "麦克风", lead: "允许下面的 App 访问麦克风。", rows: [(92, true), (64, false), (110, true)])
        default:
            SettingsMock(title: "录屏与系统录音", lead: "允许下面的 App 录制屏幕内容。", rows: [(92, true), (64, false), (110, true)], me: shot == .dragOK, hot: shot == .dragging)
        }
    }

    /// 假的桌面，和设计稿的底色一样。
    private var wall: some View {
        ZStack {
            Color(hex: 0xD9F1F3)
            blob(0x7AD3D4FF, 0.2, 0.98, 0.8, 0.6)
            blob(0x7AB5DAFB, 0.92, 0.26, 0.7, 0.6)
            blob(0x7AB4F2DF, 0.12, 0.16, 0.6, 0.55)
        }
    }

    private func blob(_ hex: UInt32, _ x: CGFloat, _ y: CGFloat, _ w: CGFloat, _ h: CGFloat) -> some View {
        EllipticalGradient(stops: [.init(color: Color(hex: hex & 0xFFFFFF), location: 0), .init(color: Color(hex: hex & 0xFFFFFF, 0), location: 0.7)], center: .center, startRadiusFraction: 0, endRadiusFraction: 0.5)
            .frame(width: 920 * w * 2, height: 640 * h * 2)
            .position(x: 920 * x, y: 640 * y)
    }

    private struct Pointer: View {
        var body: some View {
            Path { p in
                p.addLines([CGPoint(x: 8, y: 4), CGPoint(x: 8, y: 25), CGPoint(x: 13.5, y: 20), CGPoint(x: 17.1, y: 28), CGPoint(x: 21.1, y: 26.2), CGPoint(x: 17.5, y: 18.5), CGPoint(x: 25, y: 18)])
                p.closeSubpath()
            }
            .fill(Color(hex: 0x111111))
            .stroke(.white, lineWidth: 1.8)
            .frame(width: 34, height: 34)
        }
    }
}

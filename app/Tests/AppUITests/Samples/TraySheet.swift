import AppUI
import SwiftUI

/// 拖动授权那条托盘的四个样子，摆在设计稿里的位置上。系统设置的窗口是真的，这里不画。
public enum TrayShot: String, CaseIterable, Sendable { case drag, dragging, dragOK = "drag-ok", steps }

public struct TraySheet: View {
    private let shot: TrayShot
    public init(_ shot: TrayShot) { self.shot = shot }

    public var body: some View {
        ZStack(alignment: .topLeading) {
            LinearGradient(colors: [Color(hex: 0xB4F2DF), Color(hex: 0xC9E6F8), Color(hex: 0xDCDCFA)], startPoint: .topLeading, endPoint: .bottomTrailing)
            switch shot {
            case .drag: PenArrow(from: CGPoint(x: 236, y: 500), to: CGPoint(x: 366, y: 288), bow: 62)
            case .steps: PenArrow(from: CGPoint(x: 520, y: 502), to: CGPoint(x: 372, y: 254), bow: -14)
            default: EmptyView()
            }
            tray.frame(width: 920).padding(.top, 482)
        }
        .frame(width: 920, height: 640)
        .clipShape(RoundedRectangle(cornerRadius: 22))
        .padding(EdgeInsets(top: 20, leading: 40, bottom: 20, trailing: 40))
        .background(Color(hex: 0xDCE8EB))
    }

    @ViewBuilder private var tray: some View {
        switch shot {
        case .drag: Tray(.icon, back: {}) { TrayWords("将图标拖到列表中") }
        case .dragging: Tray(.empty) { TrayWords("松开以添加") }
        case .dragOK: Tray(.done) { TrayWords("已授权") }
        case .steps: Tray(.icon, back: {}) { TraySteps(Granting.steps("Hammock", again: false), now: 0) }
        }
    }
}

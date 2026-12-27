import AppKit
import Carbon.HIToolbox
import ShellCore

/// --measure-summon：模拟按召唤键，量“按下 → 胶囊交给渲染 → 第一帧上屏”。
/// 按键时间取调用前的时刻（真实按键还要加上窗口服务器把热键事件送到进程的时间，空闲时一般不到 1 毫秒，
/// 用 Carbon 事件自带的时间戳量，见交付报告）。屏幕锁着或显示器睡眠时没有刷新回调，“上屏”一栏为空。
@MainActor enum SummonBenchmark {
    /// 召唤和收起的过程中，外壳自己的应用有没有被激活过、前台应用有没有变过（都不应该）。
    private static var activated = false
    private static var frontChanged = false
    private static var keyed = 0

    static func run(count: Int, controller: ShellController) {
        var opens: [ShellController.SummonSample] = []
        var remaining = count
        var front: pid_t?
        let me = ProcessInfo.processInfo.processIdentifier
        func state(_ label: String) {
            let f = NSWorkspace.shared.frontmostApplication?.processIdentifier
            Log.info("\(label)：外壳激活=\(NSApp.isActive)，前台是外壳=\(f == me)，前台变了=\(front != nil && f != front)，输入框拿键盘=\(controller.bar.panel.isKeyWindow)")
        }
        func check() {
            if NSApp.isActive { activated = true }
            if NSWorkspace.shared.frontmostApplication?.processIdentifier != front { frontChanged = true }
        }
        controller.onSummonSample = { sample in
            opens.append(sample)
        }
        func step() {
            guard remaining > 0 else {
                DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) {
                    MainActor.assumeIsolated { report(controller.summonSamples) }
                }
                return
            }
            remaining -= 1
            if front == nil {
                front = NSWorkspace.shared.frontmostApplication?.processIdentifier
                state("开始之前")
            }
            controller.summon(eventTime: Clock.now)
            state("召唤之后（同一轮事件里）")
            DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) {
                MainActor.assumeIsolated {
                    state("召唤 0.35 秒后")
                    check()
                    if controller.bar.panel.isKeyWindow { keyed += 1 }
                    controller.summon(eventTime: Clock.now)  // 再按一次收起
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.2) { MainActor.assumeIsolated { state("收起 0.2 秒后") } }
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.35) { MainActor.assumeIsolated { step() } }
                }
            }
        }
        // 等启动的出现动画结束再开始量。
        DispatchQueue.main.asyncAfter(deadline: .now() + 0.6) { MainActor.assumeIsolated { step() } }
        _ = opens
    }

    static func report(_ samples: [ShellController.SummonSample]) {
        func stats(_ values: [Double]) -> String {
            guard !values.isEmpty else { return "无数据" }
            let sorted = values.sorted()
            func pct(_ p: Double) -> Double { sorted[min(sorted.count - 1, Int((Double(sorted.count - 1) * p).rounded()))] }
            return String(format: "最小 %.1f  中位 %.1f  P95 %.1f  最大 %.1f 毫秒（%d 次）", sorted.first! * 1000, pct(0.5) * 1000, pct(0.95) * 1000, sorted.last! * 1000, sorted.count)
        }
        let commit = samples.map(\.toCommit)
        let names = ["准备输入框", "归约和渲染", "提交事务", "拿键盘（第一帧之后）"]
        for (i, name) in names.enumerated() {
            let values = samples.compactMap { $0.phases.count > i ? $0.phases[i] : nil }.sorted()
            guard !values.isEmpty else { continue }
            print(String(format: "  其中 %@：中位 %.1f 毫秒，最大 %.1f 毫秒", name, values[values.count / 2] * 1000, values.last! * 1000))
        }
        if let first = samples.first {
            print("  第一次召唤：" + zip(names, first.phases).map { String(format: "%@ %.1f", $0, $1 * 1000) }.joined(separator: "，") + String(format: "，第一帧 %.1f 毫秒", (first.toDisplay ?? first.toCommit) * 1000))
        }
        let display = samples.compactMap(\.toDisplay)
        let locked = LoginSession.isLocked()
        print("召唤 → 交给渲染（归约、布局、提交 Core Animation 事务）：\(stats(commit))")
        print("召唤 → 第一帧上屏（显示器刷新回调的目标时间）：\(stats(display))")
        print("条件：屏幕\(locked ? "锁着" : "未锁")，\(NSScreen.screens.count) 块屏幕，减少动态效果\(SystemPreferences.shared.reduceMotion ? "开" : "关")")
        print("召唤后输入框拿到键盘：\(keyed)/\(samples.count) 次；召唤后外壳是前台：\(activated ? "出现过" : "没有")；前台应用变过：\(frontChanged ? "是" : "否")；兜底交还前台 \(ActivationGuard.shared.handBacks) 次")
        let budget = Behavior.standard.summonBudget
        let worst = (display.isEmpty ? commit : display).max() ?? 0
        print(worst <= budget ? "在 \(Int(budget * 1000)) 毫秒预算之内" : "超过 \(Int(budget * 1000)) 毫秒预算")
        exit(0)
    }
}

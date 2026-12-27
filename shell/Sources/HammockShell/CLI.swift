import Foundation
import ShellCore

/// 命令行参数。
struct CLIOptions: Equatable {
    enum Mode: Equatable {
        /// 正常运行：从标准输入读主机的消息，往标准输出写。
        case run
        /// 不需要主机，按脚本走一遍全部状态。
        case demo
        /// 回放一个 JSONL 消息脚本。
        case replay(String)
        /// 把各状态和各变体渲染成 2 倍 PNG，不依赖屏幕是否解锁。
        case snapshot(String)
        /// 模拟按快捷键 N 次，量“按下到出现”的延迟。
        case measureSummon(Int)
        case help
    }

    var mode: Mode = .run
    var hotkey: String?
    var stay = false
    var loop = false
    var verbose = false
    var noHotkey = false
    /// 胶囊接着藏：上一个外壳没了的时候它是藏着的。
    var hidden = false
    /// 没有设置窗口可开（不是由启动器起的）：菜单里没有“更换模型…”“设置…”。
    var noSettings = false
    var reduceMotion = false
    var increaseContrast = false
    var reduceTransparency = false
    var muteAnnouncements = false
    /// 演示时把动画和脚本都放慢这么多倍，便于截到动画中间的样子。
    var slow: Double = 1
    /// 演示时把各个时刻截图存到这个目录。
    var capture: String?
    /// 演示时在样例窗口后面铺一块自己的背景，截图里不会出现用户的窗口。
    var stage = false
    /// 快照只画屏幕上的那几组（圈画、真鼠标的光、小胶囊、整屏全貌），改这几样时不用等全部。
    var screenOnly = false
    /// 快照背后垫深色的桌面。
    var darkBackdrop = false

    static let usage = """
    用法：hammock-shell [选项]

      （无参数）              正常运行：标准输入读主机消息，标准输出写消息，一行一个 JSON
      --demo [--loop]         不需要主机，按内置脚本走一遍全部状态（--loop 循环）
      --replay <文件> [--stay] 回放一个 JSONL 消息脚本（--stay 放完不退出）
      --snapshot <目录>        把各状态和变体渲染成 2 倍 PNG 存到目录，不依赖屏幕是否解锁
                               （加 --screen-only 只画屏幕上的那几组：圈画、真鼠标的光、小胶囊、整屏全貌；
                               加 --dark 背后垫深色的桌面）
      --measure-summon <次数>  模拟按快捷键，量按下到胶囊出现的时间

      --hotkey <组合>          这次运行用的快捷键，例如 ctrl+shift+space
      --reduce-motion / --increase-contrast / --reduce-transparency  强制打开对应的辅助设置
      --no-hotkey              不注册全局快捷键
      --hidden                 起来时胶囊藏着
      --no-settings            没有设置窗口可开，菜单里不列“更换模型…”“设置…”
      --quiet-announcements    不发读屏播报
      --stage                  演示时在样例窗口后面铺一块自己的背景
      --capture <目录>         演示时在关键时刻截图（需要屏幕录制权限），配合 --stage
      --slow <倍数>            演示时放慢动画和脚本
      --verbose                在标准错误上打更多日志

    设置文件：$HAMMOCK_CONFIG_DIR/shell.json（没设时是 ~/.config/hammock/shell.json）
    """

    struct Problem: Error, CustomStringConvertible {
        var description: String
    }

    static func parse(_ arguments: [String]) -> Result<CLIOptions, Problem> {
        var o = CLIOptions()
        var i = 1
        func value(_ name: String) -> Result<String, Problem> {
            guard i + 1 < arguments.count else { return .failure(Problem(description: "\(name) 需要一个值")) }
            i += 1
            return .success(arguments[i])
        }
        while i < arguments.count {
            let arg = arguments[i]
            switch arg {
            case "--demo": o.mode = .demo
            case "--loop": o.loop = true
            case "--stay": o.stay = true
            case "--verbose", "-v": o.verbose = true
            case "--no-hotkey": o.noHotkey = true
            case "--hidden": o.hidden = true
            case "--no-settings": o.noSettings = true
            case "--reduce-motion": o.reduceMotion = true
            case "--increase-contrast": o.increaseContrast = true
            case "--reduce-transparency": o.reduceTransparency = true
            case "--quiet-announcements": o.muteAnnouncements = true
            case "--stage": o.stage = true
            case "--screen-only": o.screenOnly = true
            case "--dark": o.darkBackdrop = true
            case "--capture":
                switch value(arg) { case .success(let v): o.capture = v; case .failure(let e): return .failure(e) }
            case "--slow":
                switch value(arg) {
                case .success(let v):
                    guard let f = Double(v), f >= 1, f <= 20 else { return .failure(Problem(description: "--slow 要 1 到 20 之间的数")) }
                    o.slow = f
                case .failure(let e): return .failure(e)
                }
            case "--help", "-h": o.mode = .help
            case "--replay":
                switch value(arg) { case .success(let v): o.mode = .replay(v); case .failure(let e): return .failure(e) }
            case "--snapshot":
                switch value(arg) { case .success(let v): o.mode = .snapshot(v); case .failure(let e): return .failure(e) }
            case "--measure-summon":
                switch value(arg) {
                case .success(let v):
                    guard let n = Int(v), n > 0 else { return .failure(Problem(description: "--measure-summon 需要正整数")) }
                    o.mode = .measureSummon(n)
                case .failure(let e): return .failure(e)
                }
            case "--hotkey":
                switch value(arg) {
                case .success(let v):
                    guard Shortcut(parsing: v) != nil else { return .failure(Problem(description: "看不懂这个快捷键：\(v)")) }
                    o.hotkey = v
                case .failure(let e): return .failure(e)
                }
            default:
                return .failure(Problem(description: "不认识的参数：\(arg)"))
            }
            i += 1
        }
        return .success(o)
    }
}

import AppCore
import SwiftUI

/// 登录时启动、快捷键、执行时保持屏幕常亮、减少动画、默认搜索引擎。
struct GeneralPage: View {
    let model: SettingsModel
    let around: Surroundings
    /// 登录项由系统记着，要现问。
    @State private var login = LoginItem.State.off
    @State private var recording = false
    /// 按下的组合用不了，为什么。
    @State private var objection: String?
    /// 正在自己填搜索的网址。
    @State private var writing = false
    @Environment(\.look) private var look
    @Environment(\.clock) private var clock

    var body: some View {
        Page("通用") {
            if let now = model.status {
                CardGroup { loginRow }
                CardGroup("快捷键") { keyRow(SummonKey(now.shell.hotkey)) }
                CardGroup {
                    let awake = now.settings.screenKeepAwake, less = now.shell.reduceMotion == true
                    Row("执行时保持屏幕常亮", awake.from == .env ? Wording.fixedByEnvironment : nil) {
                        Switch("执行时保持屏幕常亮", isOn: awake.using) { model.change(.screenKeepAwake($0)) }.off(awake.from == .env)
                    }
                    Row("减少动画") {
                        // 系统的“减少动态效果”开着，这里关着也已经减少了
                        if look.calm, !less { Text("系统已开启").lettering(.rowNote, Tone.text3) }
                        Switch("减少动画", isOn: less) { around.tell(.reduceMotion($0), model) }
                    }
                    searchRow(now.settings.screenSearchUrl)
                }
            }
        }
        .task(id: clock == .paused) { login = around.login.state } // 他可能刚在系统设置里改过
        .innerSheet(writing ? true : nil) { _ in OwnSearch(now: model.status?.settings.screenSearchUrl.using) { writing = false } save: { model.change(.screenSearchUrl($0)) } }
    }

    // MARK: 登录时启动

    private var loginRow: some View {
        Row("登录时启动", login == .needsApproval ? "已在系统设置中关闭" : nil) {
            if login == .needsApproval { SmallButton("打开系统设置", kind: .tint) { around.own.openLoginItems() } } else {
                Switch("登录时启动", isOn: login == .on) { on in
                    do { login = try around.login.set(on) } catch { model.complain(.login) }
                }
            }
        }
    }

    // MARK: 快捷键

    private func keyRow(_ key: SummonKey) -> some View {
        TellingRow("打开输入框", objection, .no) {
            if recording { LinkButton("取消", kind: .blue, lettering: .control) { recording = false } } else if key != .standard {
                LinkButton("恢复默认", kind: .blue, lettering: .control) { around.tell(.hotkey(nil), model) }
            }
            KeyRecorder("打开输入框", key: key, recording: $recording) { new in
                objection = around.own.keys().objection(to: new)
                guard objection == nil else { return false }
                if new != key { around.tell(.hotkey(new == .standard ? nil : new.written), model) }
                return true
            }
        }
        .onChange(of: recording) { objection = nil }
    }

    // MARK: 默认搜索引擎

    private static let engines: [(name: String, url: String?)] = [
        ("必应", nil), ("百度", "https://www.baidu.com/s?wd=%s"), ("Google", "https://www.google.com/search?q=%s"), ("搜狗", "https://www.sogou.com/web?query=%s"), ("DuckDuckGo", "https://duckduckgo.com/?q=%s"),
    ]
    private enum Engine: Hashable { case known(String?), own }

    private func searchRow(_ search: SettingsStatus.Setting<String?>) -> some View {
        let known = Self.engines.contains { $0.url == search.using }
        return Row("默认搜索引擎", search.from == .env ? Wording.fixedByEnvironment : nil) {
            Popup("默认搜索引擎", [.init(Self.engines.map { .init(Engine.known($0.url), $0.name) }), .init([.init(.own, "自定义…")])],
                  chosen: known ? .known(search.using) : .own, shown: known ? nil : search.using.flatMap { URL(string: $0.replacingOccurrences(of: "%s", with: "")) }?.host() ?? search.using) {
                switch $0 {
                case .known(let url): model.change(.screenSearchUrl(url))
                case .own: writing = true
                }
            }
            .off(search.from == .env)
        }
    }
}

/// 自定义搜索引擎：填一个网址。
private struct OwnSearch: View {
    @State private var url: String
    let close: () -> Void
    let save: (String) -> Void

    init(now: String?, close: @escaping () -> Void, save: @escaping (String) -> Void) {
        _url = State(initialValue: now ?? "")
        self.close = close
        self.save = save
    }

    var body: some View {
        InnerSheet("自定义搜索引擎") {
            FormLine("网址") { LineField("网址", text: $url, prompt: "https://example.com/search?q=%s", focused: true) }
        } status: {
            if let wrong { StateLine(wrong, .no, small: true) }
        } buttons: {
            SmallButton("取消", slot: .cancel, action: close)
            SmallButton("保存", kind: .tint, slot: .go) {
                save(url.trimmed ?? "")
                close()
            }
            .off(url.trimmed == nil || wrong != nil)
        }
    }

    /// 填的哪儿不对。还没填、正打着开头的不说。
    private var wrong: String? {
        guard let url = url.trimmed, !"https://".hasPrefix(url), !"http://".hasPrefix(url) else { return nil }
        if url.prefixMatch(of: /https?:\/\/[^\s\/]/) == nil { return "网址应以 https:// 开头" }
        return url.wholeMatch(of: /https?:\/\/[^\s\/]+\S*%s\S*/) == nil ? "请用 %s 代替搜索词" : nil
    }
}

extension Surroundings {
    /// 快捷键和动画归外壳存，由启动器转过去。主机没在跑的，启动器等它起来再送；在跑的，过一会儿看看换成了没有。
    func tell(_ pref: ShellPref, _ model: SettingsModel) {
        launcher?.send(pref)
        model.told(pref)
        guard host == .ready else { return }
        model.start { [tellWaits] model in
            for wait in tellWaits {
                try? await Task.sleep(for: wait)
                if Task.isCancelled { return }
                if await model.took(pref) { return }
            }
            model.untold(pref)
            switch pref {
            case .hotkey(let key): model.complain(.taken(SummonKey(key)))
            case .reduceMotion: model.complain(.motionNotSaved)
            }
        }
    }
}

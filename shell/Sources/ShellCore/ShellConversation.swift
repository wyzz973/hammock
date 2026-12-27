import Foundation

// 状态机里对话的那一半：开始、结束、出错，主机的 voice、voice_text、voice_intent 怎么变成状态。

extension ShellReducer {
    /// 开始对话：点了输入条上的麦克风钮、菜单里的“开始聆听”、按住召唤键 0.35 秒、或者没接通那张卡片上的重试。
    /// 先行显示“正在连接”，之后以主机的 voice 消息为准；一直没有回音就按没接通处理。
    func startVoice(_ m: inout ShellModel, _ now: Double) -> [ShellEffect] {
        guard m.voice.available, !m.voice.isOpen else { return [] }
        var effects: [ShellEffect] = []
        if let l = m.listening {
            // 输入条原地换成对话条。打了的字留着，下次按召唤键接着打。
            // 不发 cancel：召唤已经发出时，主机那边等着的话（包括它在等你回答）原样留着，你改用说的接着来。
            if l.summonedLocally, !l.text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty { m.voice.draft = l.text }
            m.listening = nil
            effects.append(.cancel(.replyTimeout))
        }
        effects += openConversation(&m, phase: .connecting(since: now, confirmed: false, afterLive: false))
        effects += [
            .send(.voice(.start)),
            .schedule(.voiceConnectTimeout, at: now + behavior.voiceConnectTimeout),
            .announce(Copy.talkConnecting),
        ]
        // 麦克风要开了，胶囊就不能还藏着。放在 start 后面：是用户要听的，不照藏之前的静音来。
        return effects + reveal(&m)
    }

    /// 新的一次对话开始了（外壳发起的，或者主机直接报 connecting / live）：上一次的静音、你说的话、卡片都清掉。
    func openConversation(_ m: inout ShellModel, phase: VoicePhase) -> [ShellEffect] {
        var effects: [ShellEffect] = [.cancel(.voiceEndedDismiss), .cancel(.voiceMuteSettle), .cancel(.voiceScreenSettle), .cancel(.voiceQuietSettle),
                                      .cancel(.voiceThinking), .cancel(.talkHold)]
        m.voice.phase = phase
        m.voice.muted = false
        m.voice.pendingMuted = nil
        m.voice.pendingScreen = nil
        m.voice.quiet = false
        m.voice.pendingQuiet = nil
        m.voice.gated = false
        m.voice.line.reset()
        m.voice.talking = false
        m.voice.thinkingSince = nil
        m.voice.failure = nil
        m.voice.endedByUser = false
        // 它在等你回答的输入条（不是你召唤的）让给对话条：直接说。
        if let l = m.listening, !l.summonedLocally {
            m.listening = nil
            effects.append(.cancel(.replyTimeout))
        }
        return effects
    }

    /// 对话结束（你结束的、它结束的、两边都没出声、满三十分钟）：说一声，过一会儿回到没开的状态。
    func endConversation(_ m: inout ShellModel, _ now: Double, timeUp: Bool = false) -> [ShellEffect] {
        // 只听不说的不算一次“对话”：关了就直接回待命。
        m.voice.phase = m.voice.local ? .off : .ended(at: now, timeUp: timeUp)
        resetConversation(&m)
        // 键盘只是为了对话交给胶囊的，对话结束就还回去。
        if m.confirm?.isPending != true, !m.displayedSession.isTaskActive, m.notice == nil, m.fail == nil { m.keyboardGrant = false }
        return [.cancel(.voiceConnectTimeout), .cancel(.voiceMuteSettle), .cancel(.voiceScreenSettle), .cancel(.voiceQuietSettle),
                .cancel(.voiceThinking), .cancel(.talkHold)]
            + (m.voice.local ? [.announce(Copy.earOff)] : [
                .schedule(.voiceEndedDismiss, at: now + (timeUp ? behavior.voiceTimeUpDisplay : behavior.voiceEndedDisplay)),
                .announce(timeUp ? Copy.joined([Copy.talkTimeUp, Copy.talkTimeUpDetail]) : Copy.talkEnded),
            ])
    }

    /// 对话出错：按错误码出卡片（麦克风、本机识别、语音服务的问题）。正在做的事不受影响。
    func failConversation(_ m: inout ShellModel, _ error: VoiceError?, _ now: Double) -> [ShellEffect] {
        m.voice.phase = .off
        resetConversation(&m)
        let failure = VoiceFailure(code: error?.code, page: error?.page)
        m.voice.failure = failure
        let scene = BarSceneBuilder.voiceFailed(failure)
        return [.cancel(.voiceConnectTimeout), .cancel(.voiceMuteSettle), .cancel(.voiceScreenSettle), .cancel(.voiceQuietSettle),
                .cancel(.voiceThinking), .cancel(.talkHold), .cancel(.voiceEndedDismiss),
                .announce(Copy.joined([scene.title, scene.subtitle]))]
    }

    func resetConversation(_ m: inout ShellModel) {
        m.voice.muted = false
        m.voice.pendingMuted = nil
        m.voice.gated = false
        // 结束对话的同时不再看屏幕；记得它能看，下次对话开始时屏幕钮先画成“没在看”，等主机说。
        m.voice.pendingScreen = nil
        if m.voice.screen != .unavailable { m.voice.screen = .off }
        // 不出声只管这一次对话。
        m.voice.quiet = false
        m.voice.pendingQuiet = nil
        m.voice.line.reset()
        m.voice.talking = false
        m.voice.thinkingSince = nil
    }

    /// 主机的 voice 消息。
    func voice(_ m: inout ShellModel, _ v: VoiceMessage, _ now: Double) -> [ShellEffect] {
        var effects: [ShellEffect] = []
        if let available = v.available { m.voice.available = available }
        if let local = v.local { m.voice.local = local }
        if let state = v.state {
            switch state {
            case .off:
                switch m.voice.phase {
                case .connecting(_, false, _):
                    // 刚发出 start、主机还没回音：这条多半是 start 之前的状态，不算回音，接着等。
                    break
                case .connecting, .live:
                    // 没先说结束就说没开着了（例如主机重启了）：当作对话结束。
                    effects += endConversation(&m, now)
                case .ended, .off:
                    break
                }

            case .connecting:
                effects.append(.cancel(.voiceConnectTimeout))
                switch m.voice.phase {
                case .live:
                    // 中途断了，正在重新接：麦克风钮转圈，你说的话不清。
                    m.voice.phase = .connecting(since: now, confirmed: true, afterLive: true)
                case .connecting(let since, _, let afterLive):
                    m.voice.phase = .connecting(since: since, confirmed: true, afterLive: afterLive)
                case .off, .ended:
                    effects += openConversation(&m, phase: .connecting(since: now, confirmed: true, afterLive: false))
                }

            case .live:
                effects.append(.cancel(.voiceConnectTimeout))
                switch m.voice.phase {
                case .live:
                    break
                case .connecting(_, _, let afterLive):
                    m.voice.phase = .live(since: now)
                    if afterLive { m.voice.line.reconnected() } else { effects.append(.announce(Copy.talkListening)) }
                case .off, .ended:
                    effects += openConversation(&m, phase: .live(since: now))
                    effects.append(.announce(Copy.talkListening))
                }

            case .ended:
                let failed = v.reason == .error || (v.reason == nil && v.error != nil)
                if failed, !m.voice.endedByUser {
                    effects += failConversation(&m, v.error, now)
                    if let message = v.error?.message { effects.append(.log("对话出错（\(v.error?.code.rawValue ?? "?")）：\(message)")) }
                } else if m.voice.isOpen {
                    effects += endConversation(&m, now, timeUp: v.reason == .limit)
                } else {
                    // 已经结束了（你结束的、或者“对话已结束”已经显示过了）：不再显示一遍。
                    effects.append(.cancel(.voiceConnectTimeout))
                }
            }
        }
        // 看不看屏幕：没说就沿用上一次的（不能因为一条没写 screen 的消息就把“在看”的标记拿掉）。
        if let screen = v.screen {
            if m.voice.pendingScreen != nil { effects.append(.cancel(.voiceScreenSettle)) }
            m.voice.pendingScreen = nil
            // 对话结束了就不会再看：结束那一条消息里带的 on 不算（屏幕钮不画，四边的流光也不亮）。
            m.voice.screen = m.voice.isOpen || screen == .unavailable ? screen : .off
        }
        // 静音和暂时不听只在对话开着时有意义；新的一次对话已经在上面清过了，这里再按这条消息说的设。
        if m.voice.isOpen {
            if let muted = v.muted {
                if m.voice.pendingMuted != nil { effects.append(.cancel(.voiceMuteSettle)) }
                m.voice.muted = muted
                m.voice.pendingMuted = nil
            }
            if v.state == .connecting || v.state == .live {
                // 带着状态的消息是一份完整的报告：没写暂时不听就是没有。
                m.voice.gated = v.gated ?? false
            } else if let gated = v.gated {
                m.voice.gated = gated
            }
            // 不出声也一样，没写就是没有。点了光珠还在等回音时，和点的不一样的先不理：那多半是它收到之前就发出来的，
            // 理了标记会闪一下。真没成的话，到点就回到这里记下的样子。
            if let quiet = v.quiet ?? (v.state == nil ? nil : false) {
                m.voice.quiet = quiet
                if m.voice.pendingQuiet == quiet {
                    m.voice.pendingQuiet = nil
                    effects.append(.cancel(.voiceQuietSettle))
                }
            }
        }
        return effects
    }

    /// 你正在说的话：驱动对话条上那一行，也让胶囊在你说话时保持对话条。
    func voiceText(_ m: inout ShellModel, _ text: String, final: Bool, turnId: String?, _ now: Double) -> [ShellEffect] {
        guard m.voice.isOpen else { return [] }
        let wasClosed = m.voice.line.closed
        let update = m.voice.line.apply(text, final: final, turnId: turnId)
        guard update != .ignored else { return [] }
        // 已经定稿的一句又改了几个字：只换字，2 秒和“在想”都不重新算。
        if final, wasClosed, update == .same { return [] }
        var effects = showLine(&m, final: final, now)
        if final {
            // 你说完一句：它在想，光珠的流光转快，直到它开口（或者这句话交出去了）。
            m.voice.thinkingSince = now
            effects.append(.schedule(.voiceThinking, at: now + behavior.voiceThinkingLimit))
        } else {
            effects += stopThinking(&m)
        }
        return effects
    }

    /// 那一行有了新的字：胶囊保持对话条。
    func showLine(_ m: inout ShellModel, final: Bool, _ now: Double) -> [ShellEffect] {
        m.voice.talking = !m.voice.line.isEmpty
        return [.schedule(.talkHold, at: now + (final ? hold(m) : behavior.talkStale))]
    }

    /// 你说完一句之后，对话条再停多久。
    private func hold(_ m: ShellModel) -> Double { m.voice.local ? behavior.earHold : behavior.talkHold }

    func stopThinking(_ m: inout ShellModel) -> [ShellEffect] {
        guard m.voice.thinkingSince != nil else { return [] }
        m.voice.thinkingSince = nil
        return [.cancel(.voiceThinking)]
    }

    /// 你说的这句话已经交给会话：和你打完字按回车一样，记成这件事的那句话。
    /// 那一行不清：你正看着它，做完了的勾也打在它上面。变成状态条、或者你说下一句时才清（见 keepTalkRules）。
    func voiceIntent(_ m: inout ShellModel, _ raw: String, mode: IntentMode, turnId: String?, final: Bool, _ now: Double) -> [ShellEffect] {
        let text = raw.trimmingCharacters(in: .whitespacesAndNewlines)
        guard !text.isEmpty else { return [] }
        m.lastIntentText = text
        m.mode = mode
        let flowing = turnId != nil && m.voice.isOpen
        var effects: [ShellEffect] = final ? stopThinking(&m) : []
        if m.voice.isOpen {
            let update = m.voice.line.handOver(raw, final: final, turnId: turnId)
            // 没有单独的 voice_text 的一句（“停，改成郭明”里停之后的那件事）：从这里才看得到它的字。
            if update == .began { effects += showLine(&m, final: final, now) }
        }
        // 边听边做的不先行显示规划：手上有没有事，会话马上会报。
        if !flowing, !m.displayedSession.isTaskActive {
            effects += clearTransients(&m)
            m.optimistic = .planning
            effects.append(.schedule(.optimisticTimeout, at: now + behavior.optimisticTimeout))
        }
        return effects
    }
}

import Foundation

/// 和设置命令（app/host/settings.mjs）说话：一行一个 JSON，一问一答，中间可以报过程。主机没起来也能用。
/// 问什么、答什么见 docs/dev/product-contract.md 第 4 节，带类型的问法在 SettingsService。
///
/// 用到才起，起了就留着，用完 close。它半路没了，手上的问题都按“断了”回，下一问再起一个新的。
/// 启动器自己从不读设置目录里的文件，想知道什么都问它。密钥只往那头写，不进参数、环境变量和日志。
public final class SettingsClient: @unchecked Sendable {
    public enum Failure: Error, Equatable, Sendable {
        /// 那头说不行。给用户看的话由界面按 code 写；是 badRequest 的，message 说得更清楚（比如地址少了 /v1）；是 settingsBroken 的，path 是哪个文件。
        case refused(SettingsCode, message: String, path: String? = nil)
        /// 没问成：起不来、没答完就没了、答的看不懂。
        case broken(String)
    }

    private struct Question {
        let progress: @Sendable (CheckStep) -> Void
        let answer: CheckedContinuation<Data, any Error>
    }

    // 以下都只在 queue 上读写
    private let queue = DispatchQueue(label: "hammock.app.settings")
    private let makeCommand: @Sendable () throws -> HostCommand
    private let note: @Sendable (String) -> Void
    private var child: ChildProcess?
    private var lastID = 0
    private var questions: [Int: Question] = [:]
    /// 交给过它的密钥。它的报错进日志之前，照原样找出来抹掉。
    private var keys: Set<String> = []

    /// note 收的是该进日志的话。
    public init(makeCommand: @escaping @Sendable () throws -> HostCommand, note: @escaping @Sendable (String) -> Void = { _ in }) {
        self.makeCommand = makeCommand
        self.note = note
    }

    deinit { child?.hangUp() }

    /// 问一句，拿 result 那一段的 JSON。所在的 Task 取消了，就叫那头别做了，这边马上抛 CancellationError。
    /// progress 在内部的队列上调。
    public func ask(_ op: String, _ fields: some Encodable = [String: String](), progress: @escaping @Sendable (CheckStep) -> Void = { _ in }) async throws -> Data {
        let fields = try JSONEncoder().encode(fields), id = queue.sync { lastID += 1; return lastID }
        return try await withTaskCancellationHandler {
            try await withCheckedThrowingContinuation { answer in
                queue.async { self.send(id, op, fields, Question(progress: progress, answer: answer)) }
                // 取消可能抢在登记之前，那一次什么也没找着，这里补上
                if Task.isCancelled { queue.async { self.cancel(id) } }
            }
        } onCancel: {
            queue.async { self.cancel(id) }
        }
    }

    /// 问一句，按 Answer 的样子读。
    public func ask<Answer: Decodable>(_ op: String, _ fields: some Encodable = [String: String](), as type: Answer.Type, progress: @escaping @Sendable (CheckStep) -> Void = { _ in }) async throws -> Answer {
        let data = try await ask(op, fields, progress: progress)
        do { return try JSONDecoder().decode(type, from: data) } catch {
            note("设置命令：\(op) 的回答和约定的不一样，在 \(Self.place(of: error))")
            throw Failure.broken("\(op) 的回答和约定的不一样")
        }
    }

    /// 哪一格读不出来。只说位置，不带里面的内容。
    private static func place(of error: any Error) -> String {
        let path: [any CodingKey] = switch error as? DecodingError {
        case .keyNotFound(let key, let context): context.codingPath + [key]
        case .typeMismatch(_, let context), .valueNotFound(_, let context), .dataCorrupted(let context): context.codingPath
        default: []
        }
        return path.isEmpty ? "最外面" : path.map { $0.intValue.map(String.init) ?? $0.stringValue }.joined(separator: ".")
    }

    /// 用完了：断开，它自己退。没答完的按“断了”回；以后再问，再起。
    public func close() {
        queue.async { [self] in
            guard let old = child else { return }
            child = nil
            failAll("关掉了")
            old.hangUp()
            queue.asyncAfter(deadline: .now() + 2) { old.signalGroup(SIGKILL) }
        }
    }

    private func send(_ id: Int, _ op: String, _ fields: Data, _ question: Question) {
        do {
            var line = try JSONSerialization.jsonObject(with: fields) as? [String: Any] ?? [:]
            if let key = line["key"] as? String, !key.isEmpty { keys.insert(key) }
            line["id"] = id
            line["op"] = op
            // 斜杠不转义：密钥里常有，那头要是把这一行原样带进报错，得认得出是它
            let text = String(decoding: try JSONSerialization.data(withJSONObject: line, options: .withoutEscapingSlashes), as: UTF8.self)
            let child = try running()
            questions[id] = question
            // 写不进去就是它没了，或者卡住不读了：结束它，等它退的时候一起回
            if !child.send(text) { child.signalGroup(SIGKILL) }
        } catch {
            question.answer.resume(throwing: Failure.broken("\(error)"))
        }
    }

    private func running() throws -> ChildProcess {
        if let child { return child }
        // 模型多的服务，一份名单就能超过日志那边一行的上限
        let new = try ChildProcess.spawn(makeCommand(), maxLine: 16 << 20, queue: queue,
            onLine: { [weak self] stream, line in if stream == .out { self?.heard(line) } else { self?.complained(line) } },
            onExit: { [weak self] child in
                child.signalGroup(SIGKILL)
                child.reap() // 最后几句话在这里读完，可能正是答复
                self?.gone(child)
            })
        child = new
        return new
    }

    private func heard(_ line: String) {
        guard let said = try? JSONSerialization.jsonObject(with: Data(line.utf8)) as? [String: Any], let id = said["id"] as? Int else {
            note("设置命令说了一句看不懂的（\(line.utf8.count) 个字节）")
            return
        }
        if let step = said["progress"] {
            guard let data = try? JSONSerialization.data(withJSONObject: step, options: .fragmentsAllowed), let progress = try? JSONDecoder().decode(CheckStep.self, from: data) else { return }
            questions[id]?.progress(progress)
            return
        }
        guard let question = questions.removeValue(forKey: id) else { return } // 已经取消了的
        if said["ok"] as? Bool == true {
            question.answer.resume(with: Result { try JSONSerialization.data(withJSONObject: said["result"] ?? NSNull(), options: .fragmentsAllowed) })
        } else {
            let error = said["error"] as? [String: Any]
            question.answer.resume(throwing: Failure.refused((error?["code"] as? String).flatMap(SettingsCode.init) ?? .unknown, message: error?["message"] as? String ?? "", path: error?["path"] as? String))
        }
    }

    private func complained(_ line: String) { note("设置命令：" + keys.reduce(line) { $0.replacingOccurrences(of: $1, with: "***") }) }

    private func cancel(_ id: Int) {
        guard let question = questions.removeValue(forKey: id) else { return }
        _ = child?.send(#"{"op":"cancel","target":\#(id)}"#)
        question.answer.resume(throwing: CancellationError())
    }

    private func gone(_ old: ChildProcess) {
        guard child === old else { return } // 是 close 请走的
        child = nil
        failAll("设置命令没答完就退了")
    }

    private func failAll(_ why: String) {
        let left = questions
        questions = [:]
        for question in left.values { question.answer.resume(throwing: Failure.broken(why)) }
    }
}

import AudioCore
import Darwin
import Foundation

// hammock-audio：对话时的收音、回声消除和播放。标准输入读主机的消息，标准输出写给主机，一行一个 JSON；标准错误是日志。
//
// 第一件事是以自己的名义重新执行一次（见 Identity.swift）。这一步要在读标准输入、写标准输出、起任何线程之前做：
// 新的进程映像接着用同一套标准输入输出，主机那边感觉不到。

signal(SIGPIPE, SIG_IGN)
let reexecNote = Identity.reexecIfNeeded()   // 重新执行成功时不会返回

let options: Options
switch Options.parse(CommandLine.arguments) {
case .success(let o):
    options = o
case .failure(let problem):
    Log.write("\(problem.description)\n\n\(Options.usage)")
    exit(64)
}
Log.verbose = options.verbose

switch options.mode {
case .help:
    print(Options.usage)
    exit(0)
case .version:
    print(audioProtocolVersion)
    exit(0)
case .identityCheck:
    let own = IdentityPolicy.identity(environment: ProcessInfo.processInfo.environment) == "own"
    print(Identity.checkReport(note: own ? nil : reexecNote))
    exit(0)
case .run:
    break
}

let identity = IdentityPolicy.identity(environment: ProcessInfo.processInfo.environment)
if identity == "own" {
    Log.debug("身份：已经以自己的名义重新执行")
} else {
    Log.write("身份：\(reexecNote)")
}
Runtime.run(options: options, identity: identity)

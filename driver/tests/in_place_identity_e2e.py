"""从别的应用包里直接起驱动：负责的进程是外层应用，权限就都记在它名下。

第一段让外层应用直接起驱动，看别的进程连不连得上；第二段照应用包的样子来：外层应用起 node，主机的代码再起驱动。
不需要任何授权，也不会引出系统的询问：外层应用是现造的，什么授权都没有，这里只问权限状态，不看屏、不动键鼠。
主机的代码先拷到临时目录再跑：仓库可能在桌面上，新应用去读桌面里的文件，系统会问。
"""
import argparse
from contextlib import ExitStack
import hashlib
import json
from pathlib import Path
import plistlib
import secrets
import shutil
import subprocess
import tempfile
import time

from native_test_support import ROOT
from shared_helper_e2e import Connection, wait_released

REPOSITORY = ROOT.parent
REGISTER = "/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister"

HOST = """
process.env.HAMMOCK_DRIVER_IN_PLACE = '1'
process.env.HAMMOCK_CONFIG_DIR = import.meta.dirname + '/config' // 没有这个目录：用户的设置碰不到
const [helperPath, client, runtimeDirectory] = process.argv.slice(2)
const { NativeHelperClient } = await import(client)
const clients = [1, 2].map(() => new NativeHelperClient({ helperPath, runtimeDirectory }))
const states = await Promise.all(clients.map((c) => c.request('permissionStatus', {})))
const fresh = await clients[0].request('permissionStatus', { fresh: true })
console.log(JSON.stringify({ pid: process.pid, states, fresh }))
for (const c of clients) c.close()
"""


def bundle(path, executable, identifier, source):
    binary = path / "Contents/MacOS" / executable
    binary.parent.mkdir(parents=True)
    shutil.copy2(source, binary)
    with (path / "Contents/Info.plist").open("wb") as output:
        plistlib.dump({"CFBundleExecutable": executable, "CFBundleIdentifier": identifier, "CFBundleName": path.stem,
                       "CFBundlePackageType": "APPL", "LSUIElement": True}, output)
    return binary


def sign(path):
    subprocess.run(["codesign", "--force", "--sign", "-", "--timestamp=none", str(path)], check=True, capture_output=True, timeout=30)


def wait_for(read, process, timeout=30):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        value = read()
        if value:
            return value
        assert process.poll() is None, "外层应用提前退了"
        time.sleep(0.02)
    raise AssertionError("外层应用一直没有回话")


def check_identity(state, outer, helper, parent):
    """驱动算在外层应用头上：没被拷走，也不是系统单独起的。"""
    assert Path(state["launchApplication"]["path"]).resolve() == outer.resolve(), state["launchApplication"]["path"]
    assert state["launchApplication"]["name"] == outer.name
    assert Path(state["helper"]["path"]).resolve() == helper.resolve(), state["helper"]
    assert Path(state["parent"]["path"]).resolve() == parent.resolve(), state["parent"]
    # 现造的外层应用什么授权都没有。要是冒出来一个有，就是算到起测试的终端头上去了
    assert (state["accessibility"], state["screenRecording"], state["control"]) == (False, False, "none"), state


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--helper", type=Path, required=True, help="编出来的 hammock-driver")
    args = parser.parse_args()
    with tempfile.TemporaryDirectory(prefix="cua-in-", dir="/tmp") as temporary, ExitStack() as cleanup:
        root = Path(temporary)
        launcher = root / "launcher"
        subprocess.run(["xcrun", "swiftc", "-parse-as-library", str(ROOT / "tests/LauncherFixture.swift"), "-o", str(launcher)], check=True, timeout=120)
        # 哪个应用问过权限，系统就给它记一行。标识固定，跑多少次都只有这一行
        identity = "dev.dsh.cua.in-place"
        outer = root / "Outer.app"
        bundle(outer, "launcher", identity, launcher)
        inner = outer / "Contents/Helpers/Inner.app"
        helper = bundle(inner, "hammock-driver", f"{identity}.helper", args.helper.resolve(strict=True))
        sign(inner)
        sign(outer)
        cleanup.callback(subprocess.run, [REGISTER, "-u", str(outer)], stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=10)
        key = hashlib.sha256(helper.read_bytes()).hexdigest()
        copied = Path.home() / "Library/Application Support/Hammock/Driver" / key

        def launch(name, *command, stdin="/dev/null"):
            """由系统起外层应用，它再起 command。标准输出写进文件。"""
            output, errors = root / f"{name}.out", root / f"{name}.err"
            process = subprocess.Popen(["/usr/bin/open", "-n", "-g", "-W", "--stdin", str(stdin), "--stdout", str(output), "--stderr", str(errors),
                                        str(outer), "--args", *map(str, command)])
            cleanup.callback(lambda: process.poll() is None and process.kill())
            line = wait_for(lambda: output.exists() and output.read_text().endswith("\n") and output.read_text(), process)
            return process, json.loads(line)

        def serve(directory):
            return ["--serve", "--runtime-key", key, "--runtime-directory", str(directory), "--startup-timeout-ms", "15000"]

        # 一、外层应用直接起驱动
        runtime, token = root / "r", secrets.token_hex(32)
        given = root / "token"
        given.write_text(token + "\n")
        process, ready = launch("direct", helper, *serve(runtime), "--token-fd", "0", stdin=given)
        assert ready["type"] == "ready", ready
        # 口令不在别的进程看得到的地方
        seen = subprocess.run(["ps", "-Eww", "-o", "command=", "-p", str(ready["pid"])], check=True, capture_output=True, text=True).stdout
        assert "--token-fd" in seen and token not in seen
        assert not any(token.encode() in path.read_bytes() for path in runtime.iterdir() if path.is_file())
        # 同一份再起一个：正开着的那个要的是别的口令，当场说撞上了
        second = subprocess.run([str(helper), *serve(runtime), "--token-fd", "0"], input=token + "\n", capture_output=True, text=True, timeout=20)
        assert second.returncode == 1 and json.loads(second.stdout)["code"] == "NATIVE_RUNTIME_CONFLICT", second
        # 口令是对的，可起它的是外层应用，不是这个进程
        try:
            Connection(runtime / (key + ".sock"), key, token=token)
        except AssertionError as refused:
            assert refused.args[0]["code"] == "NATIVE_PEER", refused
        else:
            raise AssertionError("不是起它的进程也连上了")
        wait_released(runtime / (key + ".lock"), ready["pid"])
        assert process.wait(timeout=20) == 0
        # 嵌在别的应用里、又没有口令：谁都能这样把它单独起来，所以不开
        alone = subprocess.run([str(helper), *serve(root / "alone")], capture_output=True, text=True, timeout=20)
        assert alone.returncode == 1 and json.loads(alone.stdout)["code"] == "NATIVE_TOKEN", alone
        print("PASS: 外层应用直接起的驱动只认起它的那个进程，别的进程拿着对的口令也不收")

        # 二、照应用包：外层应用 → node → 主机的代码 → 驱动
        node = Path(shutil.which("node")).resolve()
        for part in ["host", "packaging"]:
            shutil.copytree(REPOSITORY / part, root / part, ignore=shutil.ignore_patterns("*.test.mjs", "testing", "tools", "node_modules"))
        script = root / "chain.mjs"
        script.write_text(HOST)
        shared = root / "s"
        # 起两回，中间不等：第二回可能撞上第一回的驱动还没退干净
        for turn in ["first", "second"]:
            process, said = launch(turn, node, script, helper, (root / "host/native/native-helper.mjs").as_uri(), shared)
            for state in [*said["states"], said["fresh"]]:
                check_identity(state, outer, helper, node)
                assert state["parent"]["pid"] == said["pid"], state["parent"]
            assert len({state["helper"]["pid"] for state in said["states"]}) == 1, "两条连接应当共用一个驱动"
            assert process.wait(timeout=20) == 0, (root / f"{turn}.err").read_text()
        wait_released(shared / (key + ".lock"), said["states"][0]["helper"]["pid"])
        assert not copied.exists(), "直接起的驱动不该再拷一份出去"
        print("PASS: 主机起的驱动也算在外层应用头上")


if __name__ == "__main__":
    main()

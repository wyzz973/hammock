"""Run Swift Testing with the selected Apple toolchain's runtime search paths."""
import os
import subprocess
import sys
from pathlib import Path


def main():
    compiler = Path(subprocess.check_output(["xcrun", "--find", "swift"], text=True).strip())
    package = Path(__file__).resolve().parents[1]
    command = [str(compiler), "test", "--package-path", str(package),
               "--disable-xctest", "--enable-swift-testing"]
    # Command Line Tools ships these libraries outside SwiftPM's default search
    # paths. Full Xcode and other selected toolchains keep their normal lookup.
    framework_root = compiler.parents[2] / "Library/Developer/Frameworks"
    if (framework_root / "Testing.framework").is_dir():
        command += ["-Xswiftc", "-F", "-Xswiftc", str(framework_root),
                    "-Xlinker", "-F", "-Xlinker", str(framework_root),
                    "-Xlinker", "-rpath", "-Xlinker", str(framework_root)]
        runtime = framework_root.parent / "usr/lib"
        if (runtime / "lib_TestingInterop.dylib").is_file():
            command += ["-Xlinker", "-rpath", "-Xlinker", str(runtime)]
    command += sys.argv[1:]
    # 几百个测试缺省一齐开跑，机器忙的时候线程全被占住，靠 16 毫秒小睡计时的那几条会拖过时限（量过：五遍里四遍没过）。
    # 限到 8 个一起跑就稳了，只慢一两秒。工具链不认识这个变量时没有影响。
    environment = {"SWT_EXPERIMENTAL_MAXIMUM_PARALLELIZATION_WIDTH": "8", **os.environ}
    raise SystemExit(subprocess.call(command, env=environment))


if __name__ == "__main__":
    main()

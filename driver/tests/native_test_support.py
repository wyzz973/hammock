"""Owned helper copies and processes shared by the opt-in macOS checks."""
import os
import shutil
from pathlib import Path
import signal
import subprocess
import time

ROOT = Path(__file__).resolve().parents[1]
def default_binary():
    """The development driver that scripts/build-driver.sh stages and signs."""
    binary = ROOT / "bin/Hammock Driver.app/Contents/MacOS/hammock-driver"
    if not binary.is_file():
        raise SystemExit(f"No driver at {binary}. Run scripts/build-driver.sh first, or pass one with --helper.")
    return binary


def copy_helper(binary, destination):
    """Retain the app signature; a bare binary is copied alone."""
    binary = binary.resolve(strict=True)
    application = binary.parent.parent.parent
    if application.suffix == ".app":
        copied = destination / application.name
        shutil.copytree(application, copied)
        return copied / "Contents/MacOS" / binary.name
    copied = destination / "helper"
    shutil.copy2(binary, copied)
    return copied


def unregister_helper(binary):
    """Remove LaunchServices registrations before deleting an owned test application."""
    application = binary.parent.parent.parent
    if application.suffix == ".app":
        subprocess.run(["/System/Library/Frameworks/CoreServices.framework/Frameworks/LaunchServices.framework/Support/lsregister",
                        "-u", str(application)], check=True, capture_output=True, timeout=10)


def stop(process):
    if process.poll() is None:
        process.terminate()
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()


def stop_group(process):
    """Stop a process created with start_new_session and await its whole group."""
    try:
        os.killpg(process.pid, signal.SIGTERM)
    except ProcessLookupError:
        process.wait()
        return
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        process.poll()
        try:
            os.killpg(process.pid, 0)
        except ProcessLookupError:
            process.wait()
            return
        time.sleep(0.025)
    try:
        os.killpg(process.pid, signal.SIGKILL)
    except ProcessLookupError:
        pass
    process.wait()
    deadline = time.monotonic() + 5
    while time.monotonic() < deadline:
        try:
            os.killpg(process.pid, 0)
        except ProcessLookupError:
            return
        time.sleep(0.025)
    raise RuntimeError("owned native fixture process group did not exit")

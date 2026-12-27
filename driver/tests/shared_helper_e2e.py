"""Shared helper process lifetime and connection isolation.

Uses an owned copy of the selected helper. It sends no input, captures nothing and
needs no permission grants.
"""
import argparse
import concurrent.futures
from contextlib import ExitStack
import fcntl
import hashlib
import json
import os
from pathlib import Path
import select
import signal
import socket
import subprocess
import tempfile
import time

from native_test_support import copy_helper, default_binary, stop, unregister_helper


CONFIG = {"maxRequestBytes": 1024 * 1024, "maxResponseBytes": 32 * 1024 * 1024,
          "axTimeoutMs": 3000, "timeoutMs": 30000, "graceMs": 3000}


class Connection:
    def __init__(self, path, key, *, token=None, **overrides):
        self.socket = socket.socket(socket.AF_UNIX, socket.SOCK_STREAM)
        self.socket.settimeout(35)
        self.socket.connect(str(path))
        self.reader = self.socket.makefile("rb")
        self.sequence = 0
        self.cleanup_timeout = overrides.get("graceMs", CONFIG["graceMs"]) / 1000
        hello = {"type": "hello", "protocol": 1, "runtimeKey": key, "config": {**CONFIG, **overrides}}
        self.send({**hello, "token": token} if token else hello)
        self.ready = self.read()
        assert self.ready["type"] == "ready", self.ready

    def send(self, value):
        self.socket.sendall(json.dumps(value, separators=(",", ":")).encode() + b"\n")

    def read(self):
        data = self.reader.readline()
        if not data:
            raise EOFError("shared helper disconnected")
        return json.loads(data)

    def call(self, method, params, error=None):
        self.sequence += 1
        identifier = str(self.sequence)
        self.send({"id": identifier, "method": method, "params": params})
        reply = self.read()
        assert reply["id"] == identifier, reply
        if error:
            assert reply.get("error", {}).get("code") == error, reply
            return reply["error"]
        assert "result" in reply, reply
        return reply["result"]

    def close(self):
        if self.socket.fileno() < 0:
            return
        try:
            self.socket.settimeout(self.cleanup_timeout)
            self.socket.shutdown(socket.SHUT_WR)
            while self.reader.readline():
                pass
        finally:
            self.reader.close()
            self.socket.close()


def wait_released(path, pid, timeout=10):
    deadline = time.monotonic() + timeout
    while time.monotonic() < deadline:
        try:
            with open(path, "r+b") as lock:
                fcntl.flock(lock, fcntl.LOCK_EX | fcntl.LOCK_NB)
                try:
                    os.kill(pid, 0)
                except ProcessLookupError:
                    return
        except BlockingIOError:
            pass
        time.sleep(0.02)
    raise AssertionError(f"Owned shared helper {pid} or its version lock did not exit")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--helper", type=Path, default=None)
    args = parser.parse_args()
    args.helper = args.helper or default_binary()
    with tempfile.TemporaryDirectory(prefix="cua-", dir="/tmp") as temporary, ExitStack() as applications:
        root = Path(temporary)
        helper = copy_helper(args.helper, root)
        applications.callback(unregister_helper, helper)
        key = hashlib.sha256(helper.read_bytes()).hexdigest()
        runtime = root / "r"
        socket_path = runtime / (key + ".sock")
        lock_path = runtime / (key + ".lock")
        base = [str(helper), "--runtime-key", key, "--runtime-directory", str(runtime), "--startup-timeout-ms", "10000"]

        def launch():
            result = subprocess.run([base[0], "--ensure-shared", *base[1:]], check=True,
                                    capture_output=True, text=True, timeout=15, start_new_session=True)
            return json.loads(result.stdout)

        clients = []
        owner_pid = None
        try:
            with concurrent.futures.ThreadPoolExecutor(max_workers=2) as workers:
                ready = list(workers.map(lambda _: launch(), range(2)))
            assert ready[0] == ready[1], ready
            owner_pid = ready[0]["pid"]
            a = Connection(socket_path, key)
            b = Connection(socket_path, key)
            clients.extend([a, b])
            assert a.ready == b.ready == ready[0]
            for client in clients:
                client.call("protocol-unsupported", {}, error="UNSUPPORTED")
            with socket.socket(socket.AF_UNIX, socket.SOCK_STREAM) as invalid:
                invalid.settimeout(15)
                invalid.connect(str(socket_path))
                invalid.sendall(b'{"type":"hello","protocol":2}\n')
                with invalid.makefile("rb") as reader:
                    failure = json.loads(reader.readline())
                    assert failure["type"] == "error" and failure["code"] == "NATIVE_PROTOCOL", failure
                    assert reader.readline() == b"", "Rejected handshake retained its connection"
            b.call("protocol-after-invalid-hello", {}, error="UNSUPPORTED")
            # Coalesced frames retain socket order, including cancellation before execution starts.
            a.socket.sendall(b'{"id":"coalesced","method":"permissionStatus","params":{}}\n'
                             b'{"type":"cancel","id":"coalesced"}\n')
            coalesced = a.read()
            assert coalesced["id"] == "coalesced", coalesced
            assert "result" in coalesced or coalesced.get("error", {}).get("code") == "NATIVE_CANCELLED", coalesced
            a.call("protocol-after-cancel", {}, error="UNSUPPORTED")
            queued = Connection(socket_path, key)
            clients.append(queued)
            queued.socket.setsockopt(socket.SOL_SOCKET, socket.SO_RCVBUF, 4096)
            identifier = "shared-call"
            queued.send({"id": identifier, "method": "unsupported-" + "x" * (512 * 1024), "params": {}})
            assert select.select([queued.socket], [], [], 5)[0], "First reply did not begin"
            # The large unread reply holds the writer while a same-ID operation and cancellation arrive.
            queued.socket.sendall(json.dumps({"id": identifier, "method": "permissionStatus", "params": {}}).encode() + b"\n"
                                  + json.dumps({"type": "cancel", "id": identifier}).encode() + b"\n")
            first_reply = queued.read()
            assert first_reply.get("id") == identifier and first_reply.get("error", {}).get("code") == "UNSUPPORTED"
            second_reply = queued.read()
            assert second_reply.get("id") == identifier and second_reply.get("error", {}).get("code") == "NATIVE_CANCELLED", second_reply
            queued.send({"type": "cancel", "id": identifier})
            queued.call("protocol-after-late-cancel", {}, error="UNSUPPORTED")
            queued.close()
            clients.remove(queued)
            a.close()
            clients.remove(a)
            b.call("protocol-still-open", {}, error="UNSUPPORTED")
            assert b.ready["pid"] == owner_pid
            b.close()
            clients.remove(b)
            wait_released(lock_path, owner_pid)
            owner_pid = None

            for shutdown in ["signal", "incomplete-hello", "idle"]:
                serve_options = base[1:] if shutdown != "idle" else [*base[1:-1], "100"]
                daemon = subprocess.Popen([base[0], "--serve", *serve_options], stdout=subprocess.PIPE, stderr=subprocess.PIPE)
                try:
                    with ExitStack() as connections:
                        assert select.select([daemon.stdout], [], [], 15)[0], "Daemon did not report ready"
                        signalled_ready = json.loads(daemon.stdout.readline())
                        assert signalled_ready["type"] == "ready", signalled_ready
                        if shutdown == "incomplete-hello":
                            pending = connections.enter_context(socket.socket(socket.AF_UNIX, socket.SOCK_STREAM))
                            pending.settimeout(15)
                            pending.connect(str(socket_path))
                            pending.sendall(b'{"type":"hello"')
                            # A later completed handshake observes the accept loop progressing past this socket.
                            active = Connection(socket_path, key)
                            connections.callback(active.socket.close)
                            connections.callback(active.reader.close)
                        if shutdown != "idle":
                            daemon.send_signal(signal.SIGTERM)
                        status = daemon.wait(timeout=15)
                        expected_status = 0 if shutdown == "idle" else 128 + signal.SIGTERM
                        assert status == expected_status, (status, daemon.stderr.read())
                        wait_released(lock_path, daemon.pid)
                        # The forced-exit deadline does not unlink these files; require normal cleanup.
                        assert not socket_path.exists(), "Shutdown left its listening socket"
                        assert not (runtime / (key + ".ready")).exists(), "Shutdown left its ready record"
                        if shutdown == "incomplete-hello":
                            assert pending.recv(1) == b"", "Signal shutdown retained an incomplete handshake"
                finally:
                    stop(daemon)
                    daemon.stdout.close()
                    daemon.stderr.close()
            print("PASS: concurrent launch, shared PID, client isolation, rejected/incomplete handshakes, cleanup/lock release, SIGTERM and idle exit")
        finally:
            errors = []
            for client in reversed(clients):
                try:
                    client.close()
                except Exception as error:
                    errors.append(error)
            if owner_pid is not None:
                try:
                    wait_released(lock_path, owner_pid)
                except Exception as error:
                    errors.append(error)
            if errors:
                raise RuntimeError(f"Shared-helper cleanup failed: {errors}")


if __name__ == "__main__":
    main()

"""Read-only verification of an unpacked JavaLab delivery on the Linux runner."""
import hashlib
import io
import json
from pathlib import Path, PurePosixPath
import re
import struct
import subprocess
import sys
from zipfile import ZipFile

FILES = {
    "JavaLab-Portable-x64.zip", "JavaLab-Setup-x64.exe", "JavaLab-Source.zip",
    "Experiment-Recordings.zip", "TEST_REPORT.md",
}


def read_checksums(directory):
    rows = (directory / "SHA256SUMS.txt").read_text(encoding="utf-8").splitlines()
    sums = {row[66:]: row[:64] for row in rows}
    assert len(rows) == len(FILES) and sums.keys() == FILES
    for name, expected in sorted(sums.items()):
        with (directory / name).open("rb") as stream:
            digest = hashlib.file_digest(stream, "sha256").hexdigest()
        assert digest == expected, name
        print(f"{digest}  {name}")


def check_archive(archive):
    names = archive.namelist()
    assert len(names) == len(set(names)), "archive has duplicate entries"
    for entry in archive.infolist():
        path = PurePosixPath(entry.filename)
        assert not path.is_absolute() and ".." not in path.parts, path
        assert ":" not in entry.filename and "\\" not in entry.filename, path
        assert entry.external_attr >> 28 != 10, f"symbolic link {path}"
    assert archive.testzip() is None, "CRC check failed"


def check_pe(stream, x64=True):
    # NSIS may use a 32-bit stub. Only the actual application and runtime must be x64.
    assert stream.read(2) == b"MZ", stream.name
    stream.seek(60)
    position, = struct.unpack("<I", stream.read(4))
    stream.seek(position)
    assert stream.read(4) == b"PE\0\0", stream.name
    if x64:
        assert stream.read(2) == b"\x64\x86", stream.name


def check_runtime(app):
    tools = ("java", "javac", "javap", "jcmd", "jfr")
    for filename in ("JavaLab.exe", "resources/runtime/bin/server/jvm.dll",
                     *(f"resources/runtime/bin/{name}.exe" for name in tools)):
        with app.open(filename) as binary:
            check_pe(binary)
    for path in ("app.asar", "dist/index.html", "runtime/lib/src.zip", "runtime/lib/modules",
                 "runtime/legal/java.base/LICENSE", "runtime/JavaLab-Third-Party-Notices.txt",
                 "THIRD_PARTY.md"):
        assert app.getinfo("resources/" + path).file_size > 0, path
    for prefix in ("server/lib/", "worker/lib/", "dist/assets/Editor-", "dist/assets/Curve-",
                   "dist/assets/editor.worker-"):
        assert any(file.startswith("resources/" + prefix) for file in app.namelist()), prefix
    with ZipFile(io.BytesIO(app.read("resources/runtime/lib/src.zip"))) as jdk:
        for name in ("HashMap", "concurrent/ThreadPoolExecutor", "concurrent/locks/AbstractQueuedSynchronizer"):
            path = "java.base/java/util/" + name + ".java"
            assert len(jdk.read(path)) > 10000, path
    print("已验证 x64 应用、JDK、编译与诊断工具、JDK 源码、编辑器、图表和许可文件")


def check_sources(source, directory, commit):
    paths = subprocess.check_output(["git", "ls-tree", "-rz", "--name-only", commit])
    paths = paths.decode().rstrip("\0").split("\0")
    assert {"JavaLab/" + p for p in paths} == set(source.namelist()), "source file list"
    assert (source.getinfo("JavaLab/gradlew").external_attr >> 16) & 0o100
    assert source.read("JavaLab/TEST_REPORT.md") == (directory / "TEST_REPORT.md").read_bytes()
    for path in paths:
        # The release deliberately substitutes the fresh recordings, coverage and build report.
        if path.startswith("recordings/") or path in ("TEST_REPORT.md", "EXPERIMENT_COVERAGE.md"):
            continue
        data = source.read("JavaLab/" + path)
        if path.endswith((".bat", ".cmd")):
            data = data.replace(b"\r\n", b"\n")
        assert subprocess.check_output(["git", "show", commit + ":" + path]) == data, path
    print(f"已对照提交 {commit} 复核 {len(paths)} 个源码包文件及 Gradle Wrapper 权限")


def check_recordings(source, records, app, commit):
    def identical(name):
        contents = records.read(name)
        assert contents == source.read("JavaLab/recordings/" + name), name
        assert contents == app.read("resources/recordings/" + name), name
        return contents

    manifest = json.loads(identical("index.json"))
    rows = manifest["records"]
    assert len(rows) + 1 == len(records.namelist())
    assert manifest["origin"] == "cloud"
    assert {"index.json", *(r["file"] for r in rows)} == set(records.namelist())
    assert {n.removeprefix("resources/recordings/") for n in app.namelist()
            if n.startswith("resources/recordings/") and not n.endswith("/")} == set(records.namelist())
    events = samples = gc = jfr = 0
    for row in rows:
        data = identical(row["file"])
        assert len(data) == row["bytes"] and hashlib.sha256(data).hexdigest() == row["sha256"]
        run = json.loads(data)
        assert run["environment"]["commit"] == commit and run["origin"] == "cloud"
        assert run["environment"]["os"] == "Linux" and run["status"] == "completed"
        assert row["eventCount"] == len(run["events"]) == run["eventCount"]
        assert all(i == e["seq"] for i, e in enumerate(run["events"], 1))
        events += len(run["events"])
        samples += len(run["samples"])
        gc += len(run["gc"])
        jfr += sum(len(e["view"]["events"]) for e in run["events"] if e["kind"] == "jfr")
    print(f"三个包的 {len(rows)} 份记录完全一致。共 {events} 个事件，{samples} 次 JMX 采样，{gc} 行 GC 日志，{jfr} 行 JFR 摘要")


def audit(directory, commit):
    assert __debug__ and re.fullmatch("[0-9a-f]{40}", commit)
    read_checksums(directory)
    report = (directory / "TEST_REPORT.md").read_text(encoding="utf-8")
    assert all(word in report for word in (commit, "Windows", "便携版", "安装版", "| 42 |", "Linux"))
    with (directory / "JavaLab-Setup-x64.exe").open("rb") as setup:
        check_pe(setup, x64=False)
    with (ZipFile(directory / "JavaLab-Source.zip") as source,
          ZipFile(directory / "Experiment-Recordings.zip") as records,
          ZipFile(directory / "JavaLab-Portable-x64.zip") as app):
        for archive in (source, records, app):
            check_archive(archive)
        check_runtime(app)
        check_sources(source, directory, commit)
        check_recordings(source, records, app, commit)
        print("便携包解压文件共", sum(item.file_size for item in app.infolist()), "字节")


if __name__ == "__main__":
    if not __debug__:
        sys.exit("请勿关闭 Python 断言")
    audit(Path(sys.argv[1]), sys.argv[2])

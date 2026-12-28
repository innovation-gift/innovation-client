#!/usr/bin/env python3
"""Run once on the Mac. Only the static game files are served to Android."""
import functools
import http.server
import mimetypes
import os
from pathlib import Path
import shutil
import signal
import subprocess
import sys
import threading
import zipfile
from urllib.parse import urlsplit


HERE = Path(__file__).resolve().parent
PORT = 47329
URL = f"http://127.0.0.1:{PORT}/"
ARCHIVE = HERE / "Innovation-Offline.zip"
SITE = HERE / "site"
if not SITE.exists():
    SITE = HERE.parent / "dist" / "offline"
MIME = {".mjs": "text/javascript", ".js": "text/javascript",
        ".wasm": "application/wasm", ".webmanifest": "application/manifest+json",
        ".webp": "image/webp"}


def read_assets():
    if ARCHIVE.is_file():
        with zipfile.ZipFile(ARCHIVE) as archive:
            return {k[5:]: archive.read(k) for k in archive.namelist()
                    if k.startswith("site/") and not k.endswith("/")}
    return {p.relative_to(SITE).as_posix(): p.read_bytes()
            for p in SITE.rglob("*") if p.is_file() and not p.name.startswith(".")}


class GameFiles(http.server.BaseHTTPRequestHandler):
    def __init__(self, *args, files, **kwargs):
        self.files = files
        super().__init__(*args, **kwargs)

    def log_message(self, *_):
        pass

    def do_GET(self):
        path = urlsplit(self.path).path.lstrip("/") or "index.html"
        if self.headers.get("Host") != f"127.0.0.1:{PORT}" or path not in self.files:
            self.send_error(404)
            return
        data = self.files[path]
        kind = MIME.get(Path(path).suffix) or mimetypes.guess_type(path)[0]
        self.send_response(200)
        self.send_header("Content-Type", kind or "application/octet-stream")
        self.send_header("Cache-Control", "no-cache")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)


def install():
    adb = shutil.which("adb", path=os.environ.get("PATH", "") + ":/opt/homebrew/bin:/usr/local/bin")
    if not adb:
        raise SystemExit("Install Android platform-tools on the Mac first.")
    serial = os.environ.get("ANDROID_SERIAL")
    if not serial:
        phones = [line.split()[0] for line in subprocess.check_output(
            [adb, "devices"], text=True).splitlines()
            if line.endswith("\tdevice") and not line.startswith("emulator-")]
        if len(phones) != 1:
            raise SystemExit("Connect one unlocked Android phone with ADB authorized, then reopen this installer.")
        serial = phones[0]
    target = [adb, "-s", serial]
    model = subprocess.check_output(target + ["shell", "getprop", "ro.product.model"], text=True).strip()
    files = read_assets()
    if not {"index.html", "sw.js", "game.js", "v5-base.onnx"} <= files.keys():
        raise SystemExit("Keep this installer next to Innovation-Offline.zip or its extracted site folder.")
    handler = functools.partial(GameFiles, files=files)
    with http.server.ThreadingHTTPServer(("127.0.0.1", 0), handler) as server:
        threading.Thread(target=server.serve_forever, daemon=True).start()
        route = f"tcp:{PORT}"
        subprocess.run(target + ["reverse", "--no-rebind", route, f"tcp:{server.server_port}"], check=True)
        try:
            print(f"Opening Innovation Offline on {model}. Keep this window open.")
            subprocess.run(target + ["shell", "am", "start", "-a", "android.intent.action.VIEW",
                                     "-d", URL, "com.android.chrome"], check=True)
            print("1. Wait until the game menu appears on the phone.")
            print("2. In Chrome, select ⋮ → Add to Home screen → Install. Accept the home-screen icon if offered.")
            print("3. Open the icon once. When the game menu appears, the Mac can disconnect.")
            input("Press Return here to stop the installer. ")
        finally:
            subprocess.run(target + ["reverse", "--remove", route], check=False)
            server.shutdown()


if __name__ == "__main__":
    signal.signal(signal.SIGTERM, signal.default_int_handler)
    try:
        install()
    except (KeyboardInterrupt, EOFError):
        sys.exit(0)
    except (OSError, zipfile.BadZipFile, subprocess.CalledProcessError) as error:
        sys.exit(f"Could not finish installation. {error}")

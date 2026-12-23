import threading, webbrowser, traceback, urllib.parse, shutil
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from engine import *

PORT = 18812 if getattr(sys, "frozen", False) else 18811
HOST = "127.0.0.1:" + str(PORT)
aliases = {
    target: "炮艇塔",
    EMBLEM: "光能者徽记",
    "be018c9bab248d20": "机器人油桶",
    "410642dc8640bd28": "小型集装箱",
    "70c4bc03e447bd62": "工厂齿轮",
    "dedfc9d33f30a03f": "管道法兰",
    "274e4373a9207c1c": "大型发电机",
    "a946ee6908b8ec53": "战壕墙",
    "f30a09028de672e8": "战壕立柱",
    "1507666887aef41f": "输油管道",
    "f42df341056aa328": "货箱",
    "06eb206c61633239": "防护栏",
    "d48a925b69054803": "警示灯",
    "a847d8372962ce35": "弹药箱",
    "42221b9d6d5df343": "爆炸电池",
    "98a6e52efe1b3d7e": "坦克陷阱",
    "da8101548e6afdbb": "通讯塔",
}
catalog = [
    [
        k,
        aliases.get(k, ""),
        units[k][0] if k in units else "content/ui/shared/faction/faction_logo_illuminate",
    ]
    for k in dict.fromkeys([*aliases, *units])
]
lock = threading.Lock()
build_lock = threading.Lock()
asset_slots = threading.BoundedSemaphore(2)
audio_slot = threading.BoundedSemaphore(1)


def safe(name):
    return re.sub(r"[^\w\-·一-龥 ]", "_", name)[:60].strip() or "Model"


def same_file(path, data):
    if path.stat().st_size != len(data):
        return False
    with path.open("rb") as f:
        view = memoryview(data)
        return all(f.read(1 << 20) == view[i : i + (1 << 20)] for i in range(0, len(data), 1 << 20))


def save(folder, name, ext, data):
    path = ROOT / folder / (name + ext)
    with lock:
        i = 1
        while path.exists() and not same_file(path, data):
            i += 1
            path = path.with_name(name + "-" + str(i) + ext)
        if not path.exists():
            path.write_bytes(data)
    return path.name


class Handler(BaseHTTPRequestHandler):
    @property
    def host(self):
        return "127.0.0.1:" + str(self.server.server_port)

    def log_message(self, *a):
        pass

    def reply(self, data, typ="application/json", status=200):
        if not isinstance(data, bytes):
            data = json.dumps(data, ensure_ascii=False).encode()
        self.send_response(status)
        self.send_header("Content-Type", typ)
        self.send_header("Content-Length", str(len(data)))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self.wfile.write(data)

    def stream_file(self, path, mime):
        with path.open("rb") as f:
            self.send_response(200)
            self.send_header("Content-Type", mime)
            self.send_header("Content-Length", str(path.stat().st_size))
            self.end_headers()
            shutil.copyfileobj(f, self.wfile, 256 * 1024)

    def do_GET(self):
        try:
            if self.headers.get("Host") != self.host:
                raise ValueError("Host")
            url = urllib.parse.urlsplit(self.path)
            path = urllib.parse.unquote(url.path)
            q = dict(urllib.parse.parse_qsl(url.query))
            k = q.get("k")
            if path == "/catalog":
                return self.reply(catalog)
            if path == "/source" and re.fullmatch("model-[0-9a-f]{32}", k):
                return self.stream_file(ROOT / "projects" / (k + ".glb"), "model/gltf-binary")
            if path == "/projects":
                return self.reply(
                    [
                        p.name
                        for p in sorted(
                            (ROOT / "projects").glob("*.json"), key=lambda p: -p.stat().st_mtime
                        )
                    ]
                )
            if path == "/info":
                with asset_slots:
                    return self.reply(info(k))
            if path == "/listen":
                import tempfile, subprocess

                if not re.fullmatch("song-v2|audio-[0-9a-f]{32}", k):
                    raise ValueError("音轨无效")
                with audio_slot, tempfile.TemporaryDirectory() as tmp:
                    wav = Path(tmp) / "preview.wav"
                    shutil.copyfile(ROOT / "projects" / (k + ".wem"), Path(tmp) / "audio.wem")
                    subprocess.run(
                        [
                            ROOT / "vendor/vgm/vgmstream-cli.exe",
                            "-i",
                            "-o",
                            "preview.wav",
                            "audio.wem",
                        ],
                        cwd=tmp,
                        check=True,
                        capture_output=True,
                        creationflags=subprocess.CREATE_NO_WINDOW,
                        timeout=90,
                    )
                    return self.stream_file(wav, "audio/wav")
            if path == "/native":
                from native_color import native

                with asset_slots:
                    return self.reply(native(k, int(q["m"])))
            if path == "/regions":
                from regions import regions

                with asset_slots:
                    return self.reply(regions(k, int(q["m"])))
            if path == "/mesh":
                with asset_slots:
                    v, idx, _ = geometry(k, int(q.get("m", -1)))
                return self.reply(
                    struct.pack("<II", len(v), len(idx))
                    + v.astype("<f").tobytes()
                    + idx.astype("<u4").tobytes(),
                    "application/octet-stream",
                )
            folder = "web"
            file = path[1:] or "index.html"
            if path.startswith("/projects/") or path.startswith("/exports/"):
                _, folder, file = path.split("/")
                if not file.endswith((".zip", ".json")):
                    raise ValueError("格式错误")
            p = (ROOT / folder / file).resolve()
            if not p.is_relative_to(ROOT / folder) or not p.is_file():
                return self.reply({"error": "文件不存在"}, status=404)
            if folder == "exports":
                return self.stream_file(p, "application/zip")
            return self.reply(
                p.read_bytes(),
                {
                    ".js": "text/javascript",
                    ".css": "text/css",
                    ".html": "text/html; charset=utf-8",
                    ".zip": "application/zip",
                }.get(p.suffix, "application/json"),
            )
        except (ConnectionResetError, BrokenPipeError, ConnectionAbortedError):
            pass
        except Exception as e:
            self.reply({"error": str(e) or "资产解析失败"}, status=400)

    def do_POST(self):
        try:
            if (
                self.headers.get("Origin") != "http://" + self.host
                or self.headers.get("Host") != self.host
            ):
                raise ValueError("仅限本地编辑器")
            n = int(self.headers["Content-Length"])
            if self.path in ("/external", "/blend"):
                if not 0 < n <= 256 * 1024**2:
                    raise ValueError("模型文件上限为 256 MiB")
                data = self.rfile.read(n)
                if self.path == "/blend":
                    from blender_bridge import convert_blend

                    with build_lock:
                        return self.reply(convert_blend(ROOT, data), "model/gltf-binary")
                size = u(data, 0)
                mesh = data[4 : 4 + size]
                external_mesh(mesh)
                glb = data[4 + size :]
                if glb and (glb[:4] != b"glTF" or u(glb, 8) != len(glb)):
                    raise ValueError("GLB 格式错误")
                key = "model-" + uuid.uuid4().hex
                if glb:
                    (ROOT / "projects" / (key + ".glb")).write_bytes(glb)
                (ROOT / "projects" / (key + ".mesh")).write_bytes(mesh)
                return self.reply(dict(key=key))
            if self.path == "/audio":
                from convert import import_audio

                return self.reply(import_audio(self.rfile, n))
            if n > 32000000:
                raise ValueError("工程过大")
            if self.path == "/cad-draft":
                # Each dialog owns a draft. Atomic replacement keeps the last
                # complete recipe readable even if the application exits.
                draft = json.loads(self.rfile.read(n))
                key = draft.get("session", "")
                if not re.fullmatch("[a-f0-9-]{36}", key) or draft.get("format") != "Foundry.CAD/1":
                    raise ValueError("无效的建模草稿")
                folder = ROOT / "temp"
                folder.mkdir(exist_ok=True)
                dest = folder / ("cad-" + key + ".json")
                with lock:
                    temp = dest.with_suffix(".tmp")
                    temp.write_text(
                        json.dumps(draft, indent=2, ensure_ascii=False), encoding="utf8"
                    )
                    temp.replace(dest)
                return self.reply(dict(file="temp/" + dest.name))
            if self.path == "/model":
                from modeling import model

                with build_lock:
                    return self.reply(model(json.loads(self.rfile.read(n))))
            doc = json.loads(self.rfile.read(n))
            title = "FD-" + safe(doc["name"])
            if self.path == "/save":
                return self.reply(
                    dict(
                        file=save(
                            "projects",
                            title,
                            ".json",
                            json.dumps(doc, ensure_ascii=False, indent=2).encode(),
                        )
                    )
                )
            if self.path != "/build":
                raise ValueError("未知操作")
            with build_lock:
                blob, count = build(doc)
                filename = save("exports", title, ".zip", blob)
                del blob
            return self.reply(dict(file=filename, count=count))
        except Exception as e:
            traceback.print_exc()
            self.reply({"error": str(e) or "构建失败"}, status=400)


class LocalServer(ThreadingHTTPServer):
    # Windows SO_REUSEADDR can allow two servers to bind the same endpoint.
    allow_reuse_address = False


if __name__ == "__main__":
    url = "http://" + HOST + "/"
    try:
        server = LocalServer(("127.0.0.1", PORT), Handler)
    except OSError as exc:
        if exc.errno not in (10048, 98):
            raise
        if "--quiet" not in sys.argv:
            webbrowser.open(url)
        sys.exit()
    # Let an existing 18786 tab finish saving during the migration.
    if "--legacy-tab" in sys.argv:
        legacy = LocalServer(("127.0.0.1", 18786), Handler)
        threading.Thread(target=legacy.serve_forever, daemon=True).start()
    print(url, flush=True)
    if "--quiet" not in sys.argv:
        webbrowser.open(url)
    server.serve_forever()

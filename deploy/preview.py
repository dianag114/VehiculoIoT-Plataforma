"""Sirve el frontend local y replica únicamente los rewrites públicos de Vercel."""

import argparse
import json
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import unquote, urlsplit
from urllib.request import Request, urlopen

FRONTEND = Path(__file__).resolve().parents[1] / "frontend"
VERCEL = json.loads((FRONTEND / "vercel.json").read_text())
REWRITES = {rule["source"]: rule["destination"] for rule in VERCEL["rewrites"]}
HEADERS = next(rule["headers"] for rule in VERCEL["headers"] if rule["source"] == "/(.*)")


class PreviewHandler(SimpleHTTPRequestHandler):
    extensions_map = {
        **SimpleHTTPRequestHandler.extensions_map,
        ".mjs": "text/javascript",
        ".wasm": "application/wasm",
    }

    def end_headers(self):
        for header in HEADERS:
            self.send_header(header["key"], header["value"])
        super().end_headers()

    def list_directory(self, path):
        self.send_error(404)

    def send_head(self):
        route = unquote(urlsplit(self.path).path)
        target = Path(self.translate_path(self.path)).resolve()
        if route not in ("/", "/index.html") and (
            not route.startswith("/assets/") or not target.is_relative_to(FRONTEND / "assets")
            or any(part.startswith(".") for part in route.split("/") if part)
        ):
            self.send_error(404)
            return None
        return super().send_head()

    def do_GET(self):
        route = urlsplit(self.path).path
        if route not in REWRITES:
            return super().do_GET()
        try:
            request = Request(REWRITES[route], headers={"Accept": "application/json, text/html"})
            with urlopen(request, timeout=8) as upstream:
                status = upstream.status
                content_type = upstream.headers.get("Content-Type")
                body = upstream.read(2_000_000)
        except HTTPError as upstream:
            status = upstream.code
            content_type = upstream.headers.get("Content-Type")
            body = upstream.read(2_000_000)
        except (OSError, URLError):
            self.send_error(502, "AWS no disponible")
            return
        self.send_response(status)
        self.send_header("Content-Type", content_type or "application/octet-stream")
        self.send_header("Content-Length", str(len(body)))
        self.send_header("Cache-Control", "no-store")
        self.end_headers()
        self.wfile.write(body)


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="127.0.0.1")
    parser.add_argument("--port", default=3000, type=int)
    args = parser.parse_args()
    handler = partial(PreviewHandler, directory=FRONTEND)
    with ThreadingHTTPServer((args.host, args.port), handler) as server:
        server.serve_forever()

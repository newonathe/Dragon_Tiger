#!/usr/bin/env python3
"""Tiny static dev server that disables caching.

Plain `python -m http.server` lets the browser cache ES modules, so edits to
lib/*.js or tests/*.js can be served stale during local verification. This server
sends `Cache-Control: no-store` on every response so each reload fetches fresh.

DEV ONLY — not part of the app, never shipped. Usage:  python tools/serve.py [port]
(default port 8137). Service workers still require http://localhost (not file://).
"""
import http.server
import socketserver
import sys

PORT = int(sys.argv[1]) if len(sys.argv) > 1 else 8137


class NoCacheHandler(http.server.SimpleHTTPRequestHandler):
    def end_headers(self):
        self.send_header("Cache-Control", "no-store, no-cache, must-revalidate, max-age=0")
        self.send_header("Pragma", "no-cache")
        self.send_header("Expires", "0")
        super().end_headers()


if __name__ == "__main__":
    socketserver.TCPServer.allow_reuse_address = True
    with socketserver.TCPServer(("127.0.0.1", PORT), NoCacheHandler) as httpd:
        print(f"Dev server (no-store) on http://localhost:{PORT}/")
        httpd.serve_forever()

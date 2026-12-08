#!/usr/bin/env python3
"""Local preview server for the GDLT site, with HTTP Range support.

``python3 -m http.server`` ignores ``Range`` headers, so a ``<video>`` cannot seek on it and the chapter
buttons of the run theater play from 0:00. This server answers ``Range: bytes=...`` with ``206 Partial
Content`` and advertises ``Accept-Ranges: bytes``, like GitHub Pages and nginx do.

    tools/serve.py site                                       # http://localhost:8080/index.html
    tools/serve.py build/github-pages --prefix /gdlt/         # http://localhost:8080/gdlt/index.html
    tools/serve.py build --port 8090                          # http://localhost:8090/github-pages/index.html

``--prefix`` mounts the directory under a path, the way GitHub Pages serves a project site under
``/<repo>/``; requests outside the prefix get 404. A missing file answers with the directory's
``404.html`` (status 404) when it has one, as GitHub Pages does.

Standard library only. Binds to 127.0.0.1 unless ``--bind`` says otherwise.
"""
import argparse
import functools
import http.server
import io
import os
import re
import sys
import urllib.parse

RANGE_RE = re.compile(r"^bytes=(\d*)-(\d*)$")


class RangeHandler(http.server.SimpleHTTPRequestHandler):
    prefix = "/"

    extensions_map = {
        **http.server.SimpleHTTPRequestHandler.extensions_map,
        ".js": "text/javascript", ".mjs": "text/javascript", ".json": "application/json",
        ".svg": "image/svg+xml", ".mp4": "video/mp4", ".webmanifest": "application/manifest+json",
    }

    # ---- prefix mount
    def _strip_prefix(self):
        """Return the request path relative to the mount, or None when it is outside the prefix."""
        path = urllib.parse.urlsplit(self.path).path
        if self.prefix == "/":
            return path
        if path == self.prefix.rstrip("/"):
            return ""          # "/gdlt" -> redirect to "/gdlt/"
        if path.startswith(self.prefix):
            return "/" + path[len(self.prefix):]
        return None

    def translate_path(self, path):
        rel = self._strip_prefix()
        if rel is None:
            return os.path.join(self.directory, "\0outside-prefix")
        query = urllib.parse.urlsplit(self.path).query
        return super().translate_path(rel + ("?" + query if query else ""))

    def send_head(self):
        self._remaining = None
        rel = self._strip_prefix()
        if rel == "":
            self.send_response(301)
            self.send_header("Location", self.prefix)
            self.send_header("Content-Length", "0")
            self.end_headers()
            return None
        path = self.translate_path(self.path)
        if os.path.isdir(path):
            # let the base class handle the "/dir" -> "/dir/" redirect and index.html
            if not os.path.exists(os.path.join(path, "index.html")):
                return self._not_found()
            return super().send_head()
        if not os.path.isfile(path):
            return self._not_found()

        ctype = self.guess_type(path)
        try:
            f = open(path, "rb")
        except OSError:
            return self._not_found()
        size = os.fstat(f.fileno()).st_size
        rng = self.headers.get("Range")
        if rng:
            m = RANGE_RE.match(rng.strip())
            if not m or (m.group(1) == "" and m.group(2) == ""):
                f.close()
                return self._unsatisfiable(size)
            first, last = m.group(1), m.group(2)
            if first == "":                       # suffix range: the last N bytes
                n = int(last)
                if n == 0:
                    f.close()
                    return self._unsatisfiable(size)
                start, end = max(0, size - n), size - 1
            else:
                start = int(first)
                end = min(int(last), size - 1) if last else size - 1
            if start >= size or start > end:
                f.close()
                return self._unsatisfiable(size)
            self.send_response(206)
            self.send_header("Content-Type", ctype)
            self.send_header("Accept-Ranges", "bytes")
            self.send_header("Content-Range", f"bytes {start}-{end}/{size}")
            self.send_header("Content-Length", str(end - start + 1))
            self.send_header("Cache-Control", "no-cache")
            self.end_headers()
            f.seek(start)
            self._remaining = end - start + 1
            return f
        self.send_response(200)
        self.send_header("Content-Type", ctype)
        self.send_header("Accept-Ranges", "bytes")
        self.send_header("Content-Length", str(size))
        self.send_header("Cache-Control", "no-cache")
        self.end_headers()
        self._remaining = None
        return f

    def copyfile(self, source, outputfile):
        remaining = getattr(self, "_remaining", None)
        if remaining is None:
            return super().copyfile(source, outputfile)
        while remaining > 0:
            chunk = source.read(min(64 * 1024, remaining))
            if not chunk:
                break
            outputfile.write(chunk)
            remaining -= len(chunk)

    def _unsatisfiable(self, size):
        self.send_response(416)
        self.send_header("Content-Range", f"bytes */{size}")
        self.send_header("Content-Length", "0")
        self.end_headers()
        return None

    def _not_found(self):
        page = os.path.join(self.directory, "404.html")
        if os.path.isfile(page):
            with open(page, "rb") as f:
                body = f.read()
            self.send_response(404)
            self.send_header("Content-Type", "text/html; charset=utf-8")
            self.send_header("Content-Length", str(len(body)))
            self.end_headers()
            self._remaining = None
            return io.BytesIO(body)
        self.send_error(404, "File not found")
        return None

    def log_message(self, fmt, *args):
        sys.stderr.write("%s %s\n" % (self.log_date_time_string(), fmt % args))


def main():
    ap = argparse.ArgumentParser(description=__doc__.split("\n\n")[0])
    ap.add_argument("directory", nargs="?", default="site", help="directory to serve (default site)")
    ap.add_argument("--port", type=int, default=int(os.environ.get("PORT", 8080)), help="port (default 8080)")
    ap.add_argument("--bind", default="127.0.0.1", help="address to bind (default 127.0.0.1)")
    ap.add_argument("--prefix", default="/", help="mount path, e.g. /gdlt/ (default /)")
    a = ap.parse_args()

    directory = os.path.abspath(a.directory)
    if not os.path.isdir(directory):
        sys.exit(f"no such directory: {a.directory}")
    prefix = "/" + a.prefix.strip("/") + "/" if a.prefix.strip("/") else "/"
    handler = functools.partial(type("Handler", (RangeHandler,), {"prefix": prefix}), directory=directory)
    http.server.ThreadingHTTPServer.allow_reuse_address = True
    with http.server.ThreadingHTTPServer((a.bind, a.port), handler) as httpd:
        host = "localhost" if a.bind in ("127.0.0.1", "0.0.0.0", "::") else a.bind
        print(f"serving {directory} at http://{host}:{a.port}{prefix}  (Range requests supported; Ctrl-C stops)",
              flush=True)
        try:
            httpd.serve_forever()
        except KeyboardInterrupt:
            pass


if __name__ == "__main__":
    main()

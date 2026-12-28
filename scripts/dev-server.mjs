import http from "node:http";
import fs from "node:fs";
import path from "node:path";

const SITE_DIR = path.resolve(import.meta.dirname, "../site");
const PORT = Number(process.env.PORT || 4500);
const HOST = "127.0.0.1";

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".svg": "image/svg+xml",
  ".json": "application/json; charset=utf-8",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".ico": "image/x-icon",
};

const LIVE_RELOAD_SNIPPET = `
<script>
(() => {
  const es = new EventSource("/___livereload");
  es.addEventListener("change", (e) => {
    const data = JSON.parse(e.data || "{}");
    if (data.ext === ".css") {
      document.querySelectorAll('link[rel="stylesheet"]').forEach((link) => {
        const url = new URL(link.href, location.origin);
        if (url.origin === location.origin) {
          url.searchParams.set("_lr", Date.now());
          link.href = url.toString();
        }
      });
    } else {
      location.reload();
    }
  });
})();
</script>
`;

const clients = new Set();
let debounceTimer = null;
let lastExt = "";

fs.watch(SITE_DIR, { recursive: true }, (_eventType, filename) => {
  if (!filename) return;
  lastExt = path.extname(filename).toLowerCase();
  clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const payload = JSON.stringify({ file: filename, ext: lastExt, ts: Date.now() });
    for (const res of clients) {
      res.write(`event: change\ndata: ${payload}\n\n`);
    }
    console.log(`[live-reload:${PORT}] pushed update (${filename}) to ${clients.size} client(s)`);
  }, 100);
});

function serveHtmlWithLiveReload(filePath, res) {
  fs.readFile(filePath, "utf8", (err, html) => {
    if (err) {
      res.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Internal Server Error");
      return;
    }
    const injected = html.includes("</body>")
      ? html.replace("</body>", `${LIVE_RELOAD_SNIPPET}</body>`)
      : html + LIVE_RELOAD_SNIPPET;
    res.writeHead(200, {
      "Content-Type": "text/html; charset=utf-8",
      "Cache-Control": "no-store, no-cache, must-revalidate",
    });
    res.end(injected);
  });
}

const server = http.createServer((req, res) => {
  const reqUrl = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
  const urlPath = decodeURIComponent(reqUrl.pathname);

  if (urlPath === "/___livereload") {
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "Access-Control-Allow-Origin": "*",
    });
    res.write(": connected\n\n");
    clients.add(res);
    req.on("close", () => clients.delete(res));
    return;
  }

  const safeRel = path.normalize(urlPath).replace(/^(\.\.[/\\])+/, "").replace(/^[/\\]+/, "");
  let targetPath = path.join(SITE_DIR, safeRel || "index.html");

  if (!targetPath.startsWith(SITE_DIR)) {
    res.writeHead(403);
    res.end("Forbidden");
    return;
  }

  fs.stat(targetPath, (err, stats) => {
    if (!err && stats.isDirectory()) {
      targetPath = path.join(targetPath, "index.html");
    }

    fs.stat(targetPath, (err2, stats2) => {
      if (!err2 && stats2.isFile()) {
        const ext = path.extname(targetPath).toLowerCase();
        if (ext === ".html") {
          serveHtmlWithLiveReload(targetPath, res);
          return;
        }
        res.writeHead(200, {
          "Content-Type": MIME_TYPES[ext] || "application/octet-stream",
          "Cache-Control": "no-store, no-cache, must-revalidate",
        });
        fs.createReadStream(targetPath).pipe(res);
        return;
      }

      if (!path.extname(urlPath)) {
        serveHtmlWithLiveReload(path.join(SITE_DIR, "index.html"), res);
        return;
      }

      res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
      res.end("Not Found");
    });
  });
});

server.listen(PORT, HOST, () => {
  console.log(`dbcard.page dev server listening on http://localhost:${PORT}`);
});

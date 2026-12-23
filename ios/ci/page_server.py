"""Страница для проверки приложения в симуляторе (только на GitHub).

python3 page_server.py <порт> <сцена> <файл отчёта>
Отвечает как программа Tarmaq и сразу вызывает одну функцию моста приложения.
"""
import json
import socketserver
import sys
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from urllib.parse import parse_qs, urlparse

port, scene, report = int(sys.argv[1]), sys.argv[2], sys.argv[3]

SCRIPTS = {
    "bridge": """
      var info = JSON.parse(TarmaqAndroid.getInfo());
      TarmaqAndroid.scanCamera('cam-1', 'Проверка');
      report('info', Object.assign(info, {
        agent: navigator.userAgent, width: innerWidth, viewport: document.querySelector('meta').content,
        top: getComputedStyle(document.getElementById('safe')).paddingTop }));""",
    "camera": "TarmaqAndroid.scanCamera('cam-1', 'Сканировать товар');",
    "settings": "TarmaqAndroid.openSettings();",
    "save": "TarmaqAndroid.saveFile('Отчёт.csv', btoa('a;b'), 'text/csv');",
    "print": "TarmaqAndroid.print('Накладная TM-0001', 'A4');",
    "confirm": "report('confirm', { answer: confirm('Удалить накладную?') });",
}

PAGE = """<!doctype html><html lang="ru"><meta name="viewport" content="width=device-width, viewport-fit=cover">
<title>Tarmaq</title><body style="margin:0;font:17px -apple-system;background:#EEF0F3">
<div id="safe" style="padding-top:env(safe-area-inset-top)"></div><h1 style="padding:16px">Проверка: %s</h1>
<script>
function report(kind, data) { fetch('/report?kind=' + kind + '&data=' + encodeURIComponent(JSON.stringify(data))); }
window.__tarmaqNative = { emit: function (type, data) { report(type, data); }, back: function () { return true; } };
window.addEventListener('afterprint', function () { report('afterprint', {}); });
window.addEventListener('load', function () { setTimeout(function () { %s }, 700); });
</script>%s</body></html>"""


# Лист A4 с полями 12 мм: рамка должна поместиться на одной странице и не касаться края
SHEET = """<style>@page { size: A4 portrait; margin: 12mm }
@media print { h1, #safe { display: none } body { background: #fff !important } }
.sheet { box-sizing: border-box; width: 186mm; height: 268mm; border: 1mm solid #000; padding: 5mm }</style>
<div class="sheet">Лист 186 на 268 мм</div>"""


class Handler(BaseHTTPRequestHandler):
    def do_GET(self):
        url = urlparse(self.path)
        if url.path == "/api/public/hello":
            self.answer("application/json", json.dumps({"app": "tarmaq", "company": "Склад для проверки"}))
        elif url.path == "/report":
            query = parse_qs(url.query)
            with open(report, "a", encoding="utf-8") as out:
                out.write(json.dumps({"scene": scene, "kind": query["kind"][0], "data": json.loads(query["data"][0])}, ensure_ascii=False) + "\n")
            self.answer("text/plain", "ok")
        elif url.path == "/":
            self.answer("text/html", PAGE % (scene, SCRIPTS.get(scene, ""), SHEET if scene == "print" else ""))
        else:
            self.send_error(404)

    def answer(self, kind, body):
        data = body.encode()
        self.send_response(200)
        self.send_header("Content-Type", kind + "; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def log_message(self, *args):
        pass


class Server(ThreadingHTTPServer):
    def server_bind(self):
        # Обычный server_bind ищет имя компьютера в DNS: на Mac в GitHub это десятки секунд
        socketserver.TCPServer.server_bind(self)
        self.server_name, self.server_port = "localhost", port


Server(("127.0.0.1", port), Handler).serve_forever()

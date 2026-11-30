#!/usr/bin/env python3
"""开发时在 Mac 上看 Windows 版的界面：python3 windows/dev/serve.py，然后用浏览器打开 http://127.0.0.1:5183

- 提供 ui/ 里的页面
- /proxy?url=…  代取行情（和外壳一样，只许那几个行情服务器，GBK 转成 UTF-8）
- /dev/config   读写一份开发用的配置（windows/dev/config.json，不碰正式配置）
"""
import base64
import json
import os
import sys
import urllib.parse
import urllib.request
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

HERE = os.path.dirname(os.path.abspath(__file__))
UI = os.path.join(HERE, '..', 'ui')
CONFIG = os.environ.get('CHEERUP_DEV_CONFIG', os.path.join(HERE, 'config.json'))
SHOTS = os.environ.get('CHEERUP_DEV_SHOTS')       # 设了才允许存截图
HOSTS = {'qt.gtimg.cn', 'smartbox.gtimg.cn', 'web.ifzq.gtimg.cn', 'ifzq.gtimg.cn', 'proxy.finance.qq.com', 'push2his.eastmoney.com'}
DEFAULT = {"stocks": ["sh000001", "600519", "00700", "AAPL", "NVDA", "hf_XAU"], "aliases": {}, "refreshSeconds": 3}


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *a, **k):
        super().__init__(*a, directory=UI, **k)

    def log_message(self, *a):
        pass

    def send_json(self, obj, code=200):
        body = json.dumps(obj, ensure_ascii=False).encode()
        self.send_response(code)
        self.send_header('Content-Type', 'application/json; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == '/proxy':
            url = urllib.parse.parse_qs(u.query).get('url', [''])[0]
            host = urllib.parse.urlparse(url).hostname
            if not url.startswith('https://') or host not in HOSTS:
                return self.send_error(403)
            req = urllib.request.Request(url, headers={'Referer': 'https://gu.qq.com', 'User-Agent': 'Mozilla/5.0'})
            try:
                raw = urllib.request.urlopen(req, timeout=6).read()
            except Exception:
                return self.send_error(502)
            text = raw.decode('gb18030', 'replace') if host == 'qt.gtimg.cn' else raw.decode('utf-8', 'replace')
            body = text.encode()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if u.path.startswith('/dev/page/'):         # 开发用的页面（连环画）
            name = os.path.basename(u.path)
            path = os.path.join(HERE, name)
            if not name.endswith('.html') or not os.path.exists(path):
                return self.send_error(404)
            with open(path, 'rb') as f:
                body = f.read()
            self.send_response(200)
            self.send_header('Content-Type', 'text/html; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if u.path == '/dev/fixture':                 # 固定的一份行情：和 Mac 版对照截图时用
            with open(os.path.join(HERE, 'fixture.txt'), 'rb') as f:
                body = f.read()
            self.send_response(200)
            self.send_header('Content-Type', 'text/plain; charset=utf-8')
            self.send_header('Content-Length', str(len(body)))
            self.end_headers()
            self.wfile.write(body)
            return
        if u.path == '/dev/config':
            created = False
            if not os.path.exists(CONFIG):
                with open(CONFIG, 'w') as f:
                    json.dump(DEFAULT, f, ensure_ascii=False, indent=2)
                created = True
            with open(CONFIG, encoding='utf-8') as f:
                text = f.read()
            return self.send_json({'text': text, 'mtime': int(os.path.getmtime(CONFIG) * 1000), 'created': created})
        return super().do_GET()

    def do_POST(self):
        u = urllib.parse.urlparse(self.path)
        if u.path == '/dev/shot' and SHOTS:          # 开发时存截图：页面把画布内容发过来，存成 PNG
            name = urllib.parse.parse_qs(u.query).get('name', ['shot'])[0]
            if not name.replace('_', '').replace('-', '').isalnum():
                return self.send_error(400)
            n = int(self.headers.get('Content-Length', 0))
            data = self.rfile.read(n).decode()
            os.makedirs(SHOTS, exist_ok=True)
            with open(os.path.join(SHOTS, name + '.png'), 'wb') as f:
                f.write(base64.b64decode(data.split(',', 1)[1]))
            return self.send_json({'ok': True})
        if u.path != '/dev/config':
            return self.send_error(404)
        n = int(self.headers.get('Content-Length', 0))
        with open(CONFIG, 'wb') as f:
            f.write(self.rfile.read(n))
        self.send_json({'mtime': int(os.path.getmtime(CONFIG) * 1000)})

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()


if __name__ == '__main__':
    port = int(sys.argv[1]) if len(sys.argv) > 1 else 5183
    ThreadingHTTPServer(('127.0.0.1', port), Handler).serve_forever()

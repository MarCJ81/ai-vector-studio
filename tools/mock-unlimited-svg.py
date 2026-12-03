#!/usr/bin/env python3
"""원탭 벡터 스튜디오 · Unlimited-SVG 목 서버 (테스트용, GPU 불필요)

실제 vLLM(baidu/Unlimited-SVG) 없이 AI 모드의 연결·스트리밍·SVG 추출·
레이어 변환·내보내기 경로를 검증한다. 브라우저에서 부르므로 CORS 를 연다.

    python3 tools/mock-unlimited-svg.py --port 8899

엔드포인트
    GET  /v1/models              {"data":[{"id":"Unlimited-SVG"}]}
    GET  /health                 {"status":"ok"}
    POST /v1/chat/completions    temperature <= 0.3 → 깔끔한 도형 SVG(무손실)
                                 0.3 초과        → 글자·스트로크가 섞인 SVG(부분)
                                 stream=true 면 SSE 로 조금씩 흘린다
    POST /vectorize              {"svg": "<svg…>"} (커스텀 서버 계약)

--delay 로 조각 사이 지연을 늘려 스트리밍·진행 표시를 눈으로 확인할 수 있다.
--no-text 를 주면 항상 무손실 SVG 만 돌려준다.
"""
import argparse
import json
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

SVG_CLEAN = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048" width="2048" height="2048">'
    '<rect x="0" y="0" width="2048" height="2048" fill="#7f7f7f"/>'
    '<g transform="translate(524 524)">'
    '<rect x="0" y="0" width="1000" height="1000" rx="100" fill="#1F2937"/>'
    '<path d="M 200 700 L 500 300 L 800 700 Z" fill="#34E0C8"/>'
    '<circle cx="700" cy="300" r="90" fill="#FBBF24"/>'
    '</g></svg>'
)

SVG_RICH = (
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 2048 2048">'
    '<rect width="2048" height="2048" fill="#808080"/>'
    '<g transform="translate(400 500)">'
    '<path d="M0 0H1200V800H0Z" fill="#ffffff" stroke="#111111" stroke-width="8"/>'
    '<path d="M100 600L400 200L700 600Z" fill="#22AA88" fill-rule="evenodd"/>'
    '<text x="600" y="700" font-size="90" fill="#111">MOCK LOGO</text>'
    '</g></svg>'
)


class Handler(BaseHTTPRequestHandler):
    protocol_version = 'HTTP/1.1'
    delay = 0.06
    no_text = False
    openai_404 = False

    def log_message(self, *args):
        pass

    def _cors(self):
        self.send_header('Access-Control-Allow-Origin', '*')
        self.send_header('Access-Control-Allow-Headers', '*')
        self.send_header('Access-Control-Allow-Methods', 'GET, POST, OPTIONS')
        self.send_header('Access-Control-Max-Age', '600')

    def _json(self, obj, status=200):
        body = json.dumps(obj).encode()
        self.send_response(status)
        self._cors()
        self.send_header('Content-Type', 'application/json')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_OPTIONS(self):
        self.send_response(204)
        self._cors()
        self.send_header('Content-Length', '0')
        self.end_headers()

    def do_GET(self):
        if self.path.startswith('/v1/models'):
            self._json({"object": "list", "data": [{"id": "Unlimited-SVG", "object": "model"}]})
        elif self.path.startswith('/health'):
            self._json({"status": "ok"})
        else:
            self.send_response(404)
            self._cors()
            self.send_header('Content-Length', '0')
            self.end_headers()

    def do_POST(self):
        length = int(self.headers.get('Content-Length') or 0)
        raw = self.rfile.read(length)
        if self.openai_404 and self.path.startswith('/v1/chat/completions'):
            self.send_response(404)
            self._cors()
            self.send_header('Content-Length', '0')
            self.end_headers()
            return
        if self.path.startswith('/v1/chat/completions'):
            try:
                req = json.loads(raw)
            except Exception:
                req = {}
            temp = req.get('temperature', 0) or 0
            svg = SVG_CLEAN if (temp <= 0.3 or self.no_text) else SVG_RICH
            if req.get('stream'):
                self._stream(svg)
            else:
                self._json({"choices": [{"message": {"role": "assistant", "content": svg}}]})
        elif self.path.startswith('/vectorize'):
            self._json({"svg": SVG_CLEAN})
        else:
            self.send_response(404)
            self._cors()
            self.send_header('Content-Length', '0')
            self.end_headers()

    def _stream(self, svg):
        self.send_response(200)
        self._cors()
        self.send_header('Content-Type', 'text/event-stream')
        self.send_header('Cache-Control', 'no-cache')
        self.send_header('Transfer-Encoding', 'chunked')
        self.end_headers()
        step = max(1, len(svg) // 12)
        for i in range(0, len(svg), step):
            payload = json.dumps({
                "id": "mock", "object": "chat.completion.chunk",
                "choices": [{"index": 0, "delta": {"content": svg[i:i + step]}}],
            })
            data = ('data: ' + payload + '\n\n').encode()
            self.wfile.write(('%x\r\n' % len(data)).encode() + data + b'\r\n')
            self.wfile.flush()
            time.sleep(self.delay)
        done = b'data: [DONE]\n\n'
        self.wfile.write(('%x\r\n' % len(done)).encode() + done + b'\r\n')
        self.wfile.write(b'0\r\n\r\n')
        self.wfile.flush()


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--port', type=int, default=8899)
    ap.add_argument('--delay', type=float, default=0.06)
    ap.add_argument('--no-text', action='store_true')
    ap.add_argument('--openai-404', action='store_true',
                    help='OpenAI 엔드포인트를 404 로 돌려 커스텀 /vectorize 폴백을 시험')
    args = ap.parse_args()
    Handler.delay = args.delay
    Handler.no_text = args.no_text
    Handler.openai_404 = args.openai_404
    srv = ThreadingHTTPServer(('127.0.0.1', args.port), Handler)
    print('mock Unlimited-SVG on http://127.0.0.1:%d' % args.port, flush=True)
    srv.serve_forever()


if __name__ == '__main__':
    main()

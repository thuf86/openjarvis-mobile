"""Stand-in for Ollama, so CI can run the real OpenJarvis server without a model."""

import json
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

REPLY = "Claro! Aqui vai um **resumo**:\n\n- Reunião às 14h\n- Revisar o relatório"


class Handler(BaseHTTPRequestHandler):
    def log_message(self, *args):
        pass

    def _json(self, payload):
        body = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        model = {"name": "qwen3.5:4b", "model": "qwen3.5:4b", "size": 1, "details": {}}
        self._json({"version": "0.9", "models": [model]})

    def do_POST(self):
        size = int(self.headers.get("Content-Length", 0))
        request = json.loads(self.rfile.read(size) or b"{}")
        if self.path.startswith("/api/show"):
            self._json({"capabilities": ["completion", "tools"], "model_info": {}})
            return
        done = {"done": True, "prompt_eval_count": 20, "eval_count": 40}
        base = {"model": request.get("model")}
        if request.get("stream", True) is False:
            message = {"role": "assistant", "content": REPLY}
            self._json({**base, "message": message, **done})
            return
        self.send_response(200)
        self.send_header("Content-Type", "application/x-ndjson")
        self.end_headers()
        for word in REPLY.split(" "):
            message = {"role": "assistant", "content": word + " "}
            line = {**base, "message": message, "done": False}
            self.wfile.write((json.dumps(line) + "\n").encode())
        end = {**base, "message": {"role": "assistant", "content": ""}, **done}
        self.wfile.write((json.dumps(end) + "\n").encode())


ThreadingHTTPServer(("127.0.0.1", 11434), Handler).serve_forever()

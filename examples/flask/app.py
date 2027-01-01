# Flask example: pip install flask && pip install ./python
from flask import Flask, jsonify

from cyberlabirinto import LabirintoWSGIMiddleware

app = Flask(__name__)
# NOTE: WSGI streaming occupies a worker thread while pacing chunks. Keep
# max_bytes_per_stream small, use more workers, or deploy the Node reverse
# proxy / ASGI middleware for heavy traffic.
app.wsgi_app = LabirintoWSGIMiddleware(
    app.wsgi_app,
    preset="balanced",
    secret="change-me-in-production",
    tarpit={"max_bytes_per_stream": 1500, "chunk_interval_ms": 250},
)


@app.get("/")
def home():
    return "<h1>Real SaaS</h1>"


@app.get("/api/data")
def data():
    return jsonify({"real": True, "data": []})


# Django (ASGI): wrap the application in asgi.py
#   from cyberlabirinto import LabirintoASGIMiddleware
#   application = LabirintoASGIMiddleware(application, preset="balanced", secret="...")
# Django (WSGI): wrap in wsgi.py
#   from cyberlabirinto import LabirintoWSGIMiddleware
#   application = LabirintoWSGIMiddleware(application, preset="balanced", secret="...")

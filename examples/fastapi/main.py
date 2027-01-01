# FastAPI example: pip install fastapi uvicorn && pip install ./python
from fastapi import FastAPI
from fastapi.responses import HTMLResponse, JSONResponse

from cyberlabirinto import LabirintoASGIMiddleware

app = FastAPI()
# Add before routes: humans pass through, bots get fake pages / endless exports.
app.add_middleware(
    LabirintoASGIMiddleware,
    preset="balanced",
    secret="change-me-in-production",  # same value across workers/instances
    block_mode="deny",                 # or "blackhole" / "tarpit"
    on_event=lambda e: print("[labirinto]", e["event"], e["score"], e["path"]),
)


@app.get("/", response_class=HTMLResponse)
def home():
    return "<h1>Real SaaS</h1>"


@app.get("/pricing", response_class=HTMLResponse)
def pricing():
    return "<h1>Real pricing</h1>"


@app.get("/api/data")
def data():
    return JSONResponse({"real": True, "data": []})

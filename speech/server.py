"""Speech to text for video visits, on the agency's own hardware. No outside service is called.

One small HTTP service around faster-whisper:

  POST /v1/transcribe?kind=live|final&language=en|es|auto
       body: the sound. "audio/l16" is raw 16 kHz mono 16-bit PCM (what a browser sends for live captions);
       anything else (webm, ogg, mp4, wav) is decoded with PyAV (what a visit recording is stored as).
       answer: {"text", "segments": [{"start","end","text"}], "language", "seconds", "model", "device",
                "compute", "waited_ms", "took_ms"}
  GET  /health  what is loaded, what is waiting, and how much GPU memory is in use

When the app cannot reach this machine (SPEECH_API_URL is set), the service connects out to the app instead: it asks
for the next piece of sound, turns it into words and posts them back. Nothing listens for the app in that case.

The GPU is small and shared with another program, so:
  - one job runs at a time; live captions go ahead of post-call transcripts, and a recording is done one stretch of
    speech at a time, so captions never wait behind it for long and each stretch is heard in its own language;
  - a job that has waited longer than its caller allows is refused (429) rather than answered late;
  - a model is dropped after IDLE_SECONDS without work;
  - when the GPU has no room, the other model is dropped and the job tried again; if there is still no room, the
    job runs on the processor with the small model instead of failing.

Every setting is an environment variable, because the hardware will change.
"""
import asyncio
import gc
import io
import os
import time
from typing import Optional

import numpy as np
from fastapi import FastAPI, HTTPException, Request
from faster_whisper import WhisperModel

TOKEN = os.environ.get("SPEECH_TOKEN", "")
DEVICE = os.environ.get("SPEECH_DEVICE", "cuda")
LIVE_MODEL = os.environ.get("SPEECH_LIVE_MODEL", "small")
FINAL_MODEL = os.environ.get("SPEECH_FINAL_MODEL", "small")
COMPUTE = os.environ.get("SPEECH_COMPUTE", "int8_float16")
CPU_MODEL = os.environ.get("SPEECH_CPU_MODEL", "small")
CPU_THREADS = int(os.environ.get("SPEECH_CPU_THREADS", "4"))
MODEL_DIR = os.environ.get("SPEECH_MODEL_DIR") or None
IDLE_SECONDS = int(os.environ.get("SPEECH_IDLE_SECONDS", "120"))
MAX_LIVE_SECONDS = int(os.environ.get("SPEECH_MAX_LIVE_SECONDS", "30"))
MAX_FINAL_SECONDS = int(os.environ.get("SPEECH_MAX_FINAL_SECONDS", str(3 * 3600)))
MAX_BODY = int(os.environ.get("SPEECH_MAX_BODY_BYTES", str(600 * 1024 * 1024)))
# Where the app is, when this machine cannot be reached from it: the service then collects its work from the app.
API_URL = os.environ.get("SPEECH_API_URL", "").rstrip("/")
PIECE_SECONDS = int(os.environ.get("SPEECH_PIECE_SECONDS", "12"))
# The languages spoken in visits. With no language given, each stretch of speech is taken as the likeliest of these, so
# a quiet or short stretch is not mistaken for some other language. Empty means any language.
LANGUAGES = [code.strip() for code in os.environ.get("SPEECH_LANGUAGES", "en,es").split(",") if code.strip()]
RATE = 16000

app = FastAPI(title="SupportSync speech", docs_url=None, redoc_url=None, openapi_url=None)


class Engine:
    """Holds at most one model. Everything that touches the GPU goes through run(), one job at a time."""

    def __init__(self) -> None:
        self.models: dict = {}  # (name, device, compute) -> [model, last used]
        self.waiting = {"live": 0, "final": 0}
        self.busy: Optional[str] = None
        self.cond = asyncio.Condition()
        self.done = {"live": 0, "final": 0, "cpu_fallback": 0, "refused": 0, "made_room": 0}

    def drop(self, keep: Optional[tuple] = None) -> None:
        for key in [k for k in self.models if k != keep]:
            del self.models[key]
        gc.collect()

    def drop_idle(self) -> None:
        now = time.monotonic()
        for key in [k for k, (_, used) in self.models.items() if now - used > IDLE_SECONDS]:
            del self.models[key]
        gc.collect()

    def load(self, name: str, device: str, compute: str) -> WhisperModel:
        want = (name, device, compute)
        if want not in self.models:
            self.models[want] = [WhisperModel(name, device=device, compute_type=compute, download_root=MODEL_DIR,
                                              local_files_only=True, cpu_threads=CPU_THREADS), time.monotonic()]
        self.models[want][1] = time.monotonic()
        return self.models[want][0]

    def transcribe(self, kind: str, audio: np.ndarray, language: Optional[str], prompt: Optional[str]):
        name = LIVE_MODEL if kind == "live" else FINAL_MODEL
        # In order: on the GPU beside whatever is loaded; on the GPU alone; on the processor with the small model.
        attempts = [(name, DEVICE, COMPUTE, False)]
        if DEVICE != "cpu":
            attempts += [(name, DEVICE, COMPUTE, True), (CPU_MODEL, "cpu", "int8", True)]
        error: Optional[Exception] = None
        for model_name, device, compute, alone in attempts:
            try:
                if alone:
                    self.drop()
                model = self.load(model_name, device, compute)
                if language is None and LANGUAGES:
                    _, _, scores = model.detect_language(audio[: 30 * RATE])
                    allowed = [(code, score) for code, score in scores if code in LANGUAGES]
                    language = max(allowed, key=lambda item: item[1])[0] if allowed else None
                # A recording arrives already cut into stretches of speech (see pieces), so each is short. The model
                # may retry a stretch it is unsure of once, not five times: on a small GPU the retries of one unclear
                # stretch (two people talking at once) would hold up live captions for a minute.
                segments, info = model.transcribe(
                    audio, language=language, beam_size=1 if kind == "live" else 5, vad_filter=kind == "live",
                    vad_parameters={"min_silence_duration_ms": 400} if kind == "live" else None,
                    condition_on_previous_text=False, temperature=(0.0, 0.4),
                    initial_prompt=prompt or None, without_timestamps=kind == "live")
                out = [{"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip()} for s in segments if s.text.strip()]
                if device == "cpu" and DEVICE != "cpu":
                    self.done["cpu_fallback"] += 1
                elif alone:
                    self.done["made_room"] += 1
                return out, info.language, model_name, device, compute
            except (RuntimeError, ValueError) as exc:  # out of GPU memory, or the GPU is gone
                error = exc
                self.models.pop((model_name, device, compute), None)
                gc.collect()
        raise error or RuntimeError("no model could run")

    async def run(self, kind: str, max_wait: float, audio: np.ndarray, language: Optional[str], prompt: Optional[str]):
        asked = time.monotonic()
        self.waiting[kind] += 1
        try:
            async with self.cond:
                # A post-call transcript waits while any live caption is waiting.
                while self.busy or (kind == "final" and self.waiting["live"] > 0):
                    left = max_wait - (time.monotonic() - asked)
                    if left <= 0:
                        self.done["refused"] += 1
                        raise HTTPException(429, "The speech service is busy.")
                    try:
                        await asyncio.wait_for(self.cond.wait(), timeout=left)
                    except asyncio.TimeoutError:
                        pass
                self.busy = kind
        finally:
            self.waiting[kind] -= 1
        waited = time.monotonic() - asked
        started = time.monotonic()
        try:
            result = await asyncio.to_thread(self.transcribe, kind, audio, language, prompt)
        finally:
            async with self.cond:
                self.busy = None
                self.cond.notify_all()
        self.done[kind] += 1
        return result, int(waited * 1000), int((time.monotonic() - started) * 1000)


engine = Engine()


def decode(body: bytes, mime: str) -> np.ndarray:
    if mime.startswith("audio/l16") or mime.startswith("audio/pcm"):
        return np.frombuffer(body[: len(body) - (len(body) % 2)], dtype=np.int16).astype(np.float32) / 32768.0
    import av  # only needed for recordings

    chunks = []
    with av.open(io.BytesIO(body)) as container:
        stream = next((s for s in container.streams if s.type == "audio"), None)
        if stream is None:
            raise HTTPException(400, "The file has no sound.")
        resampler = av.AudioResampler(format="s16", layout="mono", rate=RATE)
        for frame in container.decode(stream):
            for out in resampler.resample(frame):
                chunks.append(out.to_ndarray().reshape(-1))
        for out in resampler.resample(None):
            chunks.append(out.to_ndarray().reshape(-1))
    if not chunks:
        return np.zeros(0, dtype=np.float32)
    return np.concatenate(chunks).astype(np.float32) / 32768.0


def gpu_memory() -> Optional[dict]:
    try:
        import subprocess

        out = subprocess.run(["nvidia-smi", "--query-gpu=name,memory.used,memory.total", "--format=csv,noheader,nounits"],
                             capture_output=True, text=True, timeout=5).stdout.strip().split("\n")[0]
        name, used, total = [part.strip() for part in out.split(",")]
        return {"name": name, "used_mb": int(used), "total_mb": int(total)}
    except Exception:
        return None


def check(request: Request) -> None:
    if not TOKEN:
        raise HTTPException(503, "SPEECH_TOKEN is not set.")
    if request.headers.get("authorization", "") != f"Bearer {TOKEN}":
        raise HTTPException(401, "Not allowed.")


@app.get("/health")
async def health(request: Request):
    check(request)
    return status()


@app.post("/v1/transcribe")
async def transcribe(request: Request, kind: str = "live", language: str = "auto", max_wait: float = 20.0, prompt: str = ""):
    check(request)
    if kind not in ("live", "final"):
        raise HTTPException(400, "kind is live or final.")
    if int(request.headers.get("content-length") or 0) > MAX_BODY:
        raise HTTPException(413, "The sound is too large.")
    body = await request.body()
    if len(body) > MAX_BODY:
        raise HTTPException(413, "The sound is too large.")
    try:
        audio = await asyncio.to_thread(decode, body, request.headers.get("content-type", "").lower())
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(400, "The sound could not be read.")
    seconds = len(audio) / RATE
    if seconds > (MAX_LIVE_SECONDS if kind == "live" else MAX_FINAL_SECONDS):
        raise HTTPException(413, "The sound is too long.")
    if seconds < 0.2:
        return {"text": "", "segments": [], "language": None, "seconds": round(seconds, 2), "model": None, "device": None, "compute": None, "waited_ms": 0, "took_ms": 0}
    return await work(kind, audio, None if language in ("", "auto") else language, max_wait, prompt[:400])


def pieces(audio: np.ndarray):
    """Cuts a recording into its stretches of speech, each at most PIECE_SECONDS long. A visit can be in two languages
    (staff in English, the member in Spanish), and a speech model writes a whole piece in one language, so each
    stretch is heard on its own. Between pieces the GPU is free for live captions."""
    from faster_whisper.vad import VadOptions, get_speech_timestamps

    spans = get_speech_timestamps(audio, VadOptions(min_silence_duration_ms=500, speech_pad_ms=200))
    size, out = PIECE_SECONDS * RATE, []
    for span in spans:
        start, end = int(span["start"]), int(span["end"])
        while end - start > size:
            out.append((start, start + size))
            start += size
        if end - start > RATE // 4:
            out.append((start, end))
    return out


async def work(kind: str, audio: np.ndarray, language: Optional[str], max_wait: float, prompt: str = "") -> dict:
    seconds = len(audio) / RATE
    wait = min(max(max_wait, 1.0), 6 * 3600.0)
    if kind == "live":
        (segments, spoken, model, device, compute), waited, took = await engine.run(kind, wait, audio, language, prompt)
    else:
        segments, waited, took, spoken, model, device, compute = [], 0, 0, language, None, None, None
        for begin, end in await asyncio.to_thread(pieces, audio):
            (part, heard, model, device, compute), w, t = await engine.run(kind, wait, audio[begin:end], language, prompt)
            spoken = spoken or heard if part else spoken
            offset = begin / RATE
            segments += [{"start": round(s["start"] + offset, 2), "end": round(s["end"] + offset, 2), "text": s["text"], "language": heard} for s in part]
            waited += w
            took += t
    return {"text": " ".join(s["text"] for s in segments), "segments": segments, "language": spoken, "seconds": round(seconds, 2),
            "model": model, "device": device, "compute": compute, "waited_ms": waited, "took_ms": took}


def status() -> dict:
    return {"ok": True, "device": DEVICE, "compute": COMPUTE, "live_model": LIVE_MODEL, "final_model": FINAL_MODEL,
            "loaded": [list(k) for k in engine.models], "busy": engine.busy, "waiting": engine.waiting,
            "done": engine.done, "gpu": gpu_memory()}


async def collect(kinds: str) -> None:
    """Asks the app for work, does it, and posts the words back. Runs for as long as the service does."""
    import httpx
    from urllib.parse import unquote

    headers = {"authorization": f"Bearer {TOKEN}", "user-agent": "supportsync-speech/1"}
    async with httpx.AsyncClient(timeout=httpx.Timeout(20.0, connect=10.0), headers=headers) as client:
        while True:
            try:
                answer = await client.post(f"{API_URL}/api/speech/worker/next", params={"kinds": kinds}, json=await asyncio.to_thread(status))
                if answer.status_code == 204:
                    continue
                if answer.status_code != 200:
                    await asyncio.sleep(15 if answer.status_code in (401, 403, 404) else 5)
                    continue
                job, kind = answer.headers["x-job-id"], answer.headers.get("x-job-kind", "live")
                began = time.monotonic()
                language = answer.headers.get("x-job-language", "auto")
                prompt = unquote(answer.headers.get("x-job-prompt", ""))[:400]
                try:
                    audio = await asyncio.to_thread(decode, answer.content, answer.headers.get("x-job-mime", "").lower())
                    if len(audio) / RATE < 0.2:
                        result = {"text": "", "segments": [], "language": None, "seconds": 0}
                    else:
                        result = await work(kind, audio, None if language in ("", "auto") else language, 15.0 if kind == "live" else 3600.0, prompt)
                except HTTPException as exc:
                    result = {"error": "busy" if exc.status_code == 429 else str(exc.detail)}
                except Exception as exc:  # the sound could not be read, or no model could run
                    result = {"error": f"{type(exc).__name__}: {exc}"[:300]}
                posted = await client.post(f"{API_URL}/api/speech/worker/result/{job}", json=result)
                if kind == "final" or "error" in result or posted.status_code != 200:
                    # No words are logged, only what happened to the piece of work.
                    print(f"job {job[:8]} {kind} {len(answer.content)} bytes: {result.get('error') or 'done'} in {time.monotonic() - began:.1f}s, posted {posted.status_code}", flush=True)
            except Exception as exc:
                print(f"collector {kinds}: {type(exc).__name__}: {str(exc)[:200]}", flush=True)
                await asyncio.sleep(5)


@app.on_event("startup")
async def idle_unload() -> None:
    async def loop() -> None:
        while True:
            await asyncio.sleep(15)
            if engine.models and not engine.busy:
                async with engine.cond:
                    if not engine.busy:
                        engine.drop_idle()

    asyncio.get_event_loop().create_task(loop())
    if API_URL and TOKEN:
        # One collector takes only live captions, so they are picked up while a long transcript is being made.
        asyncio.get_event_loop().create_task(collect("live"))
        asyncio.get_event_loop().create_task(collect("live,final"))

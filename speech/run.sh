#!/bin/sh
# Starts the speech service on the host that has the GPU. Run from the folder that holds server.py.
#   SPEECH_TOKEN   the shared secret the app sends (required)
#   SPEECH_IMAGE   an image with Python, faster-whisper, fastapi, uvicorn, PyAV and CUDA
#   SPEECH_MODELS  a folder of faster-whisper models in Hugging Face cache layout (read-only here)
#   SPEECH_API_URL the app's address, when the app cannot reach this machine: the service then collects its work
# Every other setting in server.py can be passed the same way. Nothing is downloaded: models must already be there.
set -eu
: "${SPEECH_TOKEN:?set SPEECH_TOKEN}"
: "${SPEECH_IMAGE:?set SPEECH_IMAGE}"
: "${SPEECH_MODELS:?set SPEECH_MODELS}"
PORT="${SPEECH_PORT:-8455}"
if docker ps -a --format '{{.Names}}' | grep -qx supportsync-speech; then docker stop supportsync-speech >/dev/null; docker container rm supportsync-speech >/dev/null; fi
docker run -d --name supportsync-speech --restart unless-stopped --gpus all \
  -p "${PORT}:8455" \
  -v "$(pwd)/server.py:/srv/server.py:ro" -v "${SPEECH_MODELS}:/models:ro" \
  -e SPEECH_TOKEN -e SPEECH_MODEL_DIR=/models -e HF_HUB_OFFLINE=1 \
  -e SPEECH_DEVICE="${SPEECH_DEVICE:-cuda}" -e SPEECH_COMPUTE="${SPEECH_COMPUTE:-int8_float16}" \
  -e SPEECH_LIVE_MODEL="${SPEECH_LIVE_MODEL:-small}" -e SPEECH_FINAL_MODEL="${SPEECH_FINAL_MODEL:-small}" \
  -e SPEECH_API_URL="${SPEECH_API_URL:-}" \
  -e SPEECH_IDLE_SECONDS="${SPEECH_IDLE_SECONDS:-120}" -e SPEECH_CPU_THREADS="${SPEECH_CPU_THREADS:-4}" \
  --memory "${SPEECH_MEMORY:-3g}" --workdir /srv --entrypoint python3 \
  "${SPEECH_IMAGE}" -m uvicorn server:app --host 0.0.0.0 --port 8455 --no-access-log

# Speech service

Speech to text for video visits on the agency's own hardware (faster-whisper). No outside service receives audio.

- `server.py` is the whole service. Its header lists the endpoints and every setting.
- `run.sh` starts it in a container on the machine with the GPU. It needs an image that already has Python,
  faster-whisper, FastAPI, uvicorn, httpx, PyAV and CUDA, and a folder of models. Nothing is downloaded.

Two ways to connect it to the app:

1. The app can reach the machine: set `SPEECH_URL` and `SPEECH_TOKEN` on the API.
2. The app cannot reach the machine (another network, or a virtual machine cut off from its host): set only
   `SPEECH_TOKEN` on the API, and start the service with `SPEECH_API_URL` set to the API's address. The service then
   asks the app for work and posts the words back.

Measured on an NVIDIA T400 (2 GB), int8_float16:

| Model | GPU memory | 8 s of speech |
|---|---|---|
| small (live captions) | 339 MB | 1.9 s |
| medium (post-call transcript) | 851 MB | about 6 s |

Both loaded together use about 1.15 GB. To change models or hardware, change `SPEECH_LIVE_MODEL`,
`SPEECH_FINAL_MODEL`, `SPEECH_DEVICE` and `SPEECH_COMPUTE`. `SPEECH_LANGUAGES` (default `en,es`) lists the languages
spoken in visits.

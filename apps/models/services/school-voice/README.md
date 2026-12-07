# school-voice

The voice of Casperaki's piano school tutor: the Kokoro text-to-speech model
([hexgrad/Kokoro-82M](https://huggingface.co/hexgrad/Kokoro-82M), 82M parameters, Apache-2.0)
running on the GPU.

## Setup

The virtual environment lives in `.venv` on the Linux filesystem (never under `/mnt/d`).
Blackwell GPUs need a CUDA 12.8+ build of torch, so install it first:

```bash
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python torch --index-url https://download.pytorch.org/whl/cu128
uv pip install --python .venv/bin/python "kokoro>=0.9" "misaki[en]" soundfile
uv pip install --python .venv/bin/python "en_core_web_sm @ https://github.com/explosion/spacy-models/releases/download/en_core_web_sm-3.8.0/en_core_web_sm-3.8.0-py3-none-any.whl"
```

The model weights download from Hugging Face on first use. espeak-ng comes bundled
through the `espeakng-loader` package (no system install needed).

## Run

```bash
.venv/bin/python say.py --voice af_heart --text "Let's play! Put your right thumb on middle C." --out hello.wav
```

Voices starting with `a` are American English, `b` British English
(e.g. `af_heart`, `bf_emma`, `am_michael`). Output is a 24 kHz mono WAV.

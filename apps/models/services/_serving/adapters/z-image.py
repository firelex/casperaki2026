"""Adapter: Z-Image-Turbo — song artwork (text to image), on the Spark.

Z-Image-Turbo (https://huggingface.co/Tongyi-MAI/Z-Image-Turbo, Apache 2.0) is a 6B distilled text-to-image model
(Qwen3-4B text encoder): 9 steps (8 model evaluations) without guidance, at 1024 px. It replaced segmind small-sd on
the RTX (owner 2026-12-05: "upgrade the Casperaki image generation with a better model"). It runs on the RTX as
svc-artwork (deploy/datigator/start.sh, port 16513): the Spark switches between DeepSeek and the MiniMax pipeline and has
no room for it beside DeepSeek (owner 2026-12-05). deploy/spark/artwork-*.sh can still run it on spark-fa14 (aarch64,
GB10), listening with --host 0.0.0.0. About 3-8 s per 1024 px cover on the RTX.

Memory: the whole pipeline stays on the GPU in bfloat16 (about 21 GB).
"""
from __future__ import annotations

from pathlib import Path

REPO_ID = "Tongyi-MAI/Z-Image-Turbo"
CHECKPOINT_FOLDER = "Tongyi-MAI__Z-Image-Turbo"
STEPS = 9  # the model card's: 8 model evaluations
SIZE = 1024
MIN_SIZE, MAX_SIZE = 512, 1536

MANIFEST = {
    "id": "z-image",
    "label": "Z-Image-Turbo",
    "description": "Song artwork: Z-Image-Turbo, a 6B distilled text-to-image model (Apache 2.0).",
    "kind": "image",
    "python": "3.12",
    "venv": ".venv",
    "setup": [
        ["$UV", "venv", "--python", "3.12", ".venv"],
        # The GB10 (sm_121) runs torch 2.11 cu128 (as the Spark's MiniMax-H3 text encoder does).
        ["$UV", "pip", "install", "--python", ".venv/bin/python",
         "torch==2.11.0", "--index-url", "https://download.pytorch.org/whl/cu128"],
        ["$UV", "pip", "install", "--python", ".venv/bin/python",
         "diffusers", "transformers", "accelerate", "huggingface_hub", "pillow"],
    ],
    "params": {
        "prompt": {"type": "string", "required": True, "description": "what the picture shows"},
        "seed": {"type": "number", "description": "random seed (the same seed and prompt draw the same picture)"},
        "steps": {"type": "number", "default": STEPS},
        "size": {"type": "number", "default": SIZE, "description": "square image side in pixels"},
    },
}


def load(ctx):
    import torch
    from diffusers import ZImagePipeline
    from huggingface_hub import snapshot_download

    model = Path(ctx.model_dir) / CHECKPOINT_FOLDER
    if not (model / "model_index.json").exists():
        ctx.log(f"downloading {REPO_ID} to {model} …")
        snapshot_download(REPO_ID, local_dir=str(model))
    pipe = ZImagePipeline.from_pretrained(str(model), torch_dtype=torch.bfloat16)
    pipe.to("cuda")
    pipe.set_progress_bar_config(disable=True)
    ctx.log("Z-Image-Turbo loaded (bfloat16, on the GPU)")
    return {"pipe": pipe, "torch": torch}


def generate(handle, params: dict, out_dir: str) -> dict:
    pipe, torch = handle["pipe"], handle["torch"]
    prompt = params.get("prompt")
    if not prompt:
        raise RuntimeError("z-image needs a `prompt`")
    size = int(params.get("size", SIZE))
    if size % 64 != 0 or not MIN_SIZE <= size <= MAX_SIZE:
        raise RuntimeError(f"size must be a multiple of 64 between {MIN_SIZE} and {MAX_SIZE}, got {size}")
    steps = int(params.get("steps", STEPS))
    generator = torch.Generator("cuda").manual_seed(int(params["seed"])) if "seed" in params else None
    image = pipe(
        prompt=prompt,
        height=size,
        width=size,
        num_inference_steps=steps,
        guidance_scale=0.0,
        generator=generator,
    ).images[0]
    out = Path(out_dir) / "artwork.png"
    image.save(out)
    return {"file": str(out), "kind": "image"}

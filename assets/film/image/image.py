"""Draws the images a film asks for with Qwen-Image, in a Modal GPU sandbox with no network.

Reads a JSON request ({"images": [{"id", "prompt", "width", "height", "seed"}]}) and writes
/work/out/<id>.webp for each image. The weights are baked into the sandbox image at
QWEN_IMAGE_DIR.
"""

import json
import os
import sys
import time

import torch
from diffusers import DiffusionPipeline

# The settings Qwen-Image's model card recommends.
STEPS = 50
TRUE_CFG_SCALE = 4.0
WEBP_QUALITY = 90


def main(request_path: str) -> None:
    with open(request_path, encoding="utf-8") as handle:
        request = json.load(handle)
    os.makedirs("/work/out", exist_ok=True)
    started = time.time()
    pipe = DiffusionPipeline.from_pretrained(
        os.environ["QWEN_IMAGE_DIR"], torch_dtype=torch.bfloat16
    ).to("cuda")
    print(f"loaded in {time.time() - started:.1f} s", flush=True)
    for item in request["images"]:
        started = time.time()
        picture = pipe(
            prompt=item["prompt"],
            negative_prompt=" ",
            width=item["width"],
            height=item["height"],
            num_inference_steps=STEPS,
            true_cfg_scale=TRUE_CFG_SCALE,
            generator=torch.Generator(device="cuda").manual_seed(item["seed"]),
        ).images[0]
        picture.save(f"/work/out/{item['id']}.webp", format="WEBP", quality=WEBP_QUALITY)
        print(f"{item['id']} in {time.time() - started:.1f} s", flush=True)


if __name__ == "__main__":
    main(sys.argv[1])

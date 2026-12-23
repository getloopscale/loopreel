# Generates instrumental tracks with ACE-Step 1.5 inside the Modal sandbox. No network at run time.
import json
import os
import shutil
import sys

sys.path.insert(0, "/opt/ace")
from acestep.handler import AceStepHandler  # noqa: E402
from acestep.inference import GenerationConfig, GenerationParams, generate_music  # noqa: E402

spec = json.load(open(sys.argv[1]))
dit = AceStepHandler()
message, ok = dit.initialize_service(project_root="/opt/ace", config_path="acestep-v15-turbo", device="cuda")
if not ok:
    raise SystemExit(f"initialize_service failed: {message}")
os.makedirs("/work/out", exist_ok=True)
for seed in spec["seeds"]:
    params = GenerationParams(
        caption=spec["caption"],
        lyrics="[Instrumental]",
        instrumental=True,
        bpm=spec.get("bpm"),
        duration=spec["seconds"],
        seed=seed,
        thinking=False,
        inference_steps=8,
    )
    config = GenerationConfig(batch_size=1, use_random_seed=False, seeds=[seed], audio_format="wav")
    result = generate_music(dit, None, params, config, save_dir=f"/work/run-{seed}")
    if not result.success or not result.audios:
        raise SystemExit(f"seed {seed} failed: {result.error} {result.status_message}")
    shutil.copy(result.audios[0]["path"], f"/work/out/score-{seed}.wav")
    print(f"seed {seed} -> /work/out/score-{seed}.wav", flush=True)

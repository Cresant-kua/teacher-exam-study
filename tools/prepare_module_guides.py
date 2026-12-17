#!/usr/bin/env python3
"""Create module-guide batches and manifests for the 17 modules."""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PARTS = DATA / "module-guide-parts"

GUIDE_BATCHES = {
    "G301": ("k1", ["k1m1", "k1m2", "k1m3", "k1m4", "k1m5"]),
    "G302a": ("k2", ["k2m1", "k2m2", "k2m3", "k2m4"]),
    "G302b": ("k2", ["k2m5", "k2m6", "k2m7", "k2m8"]),
    "G403": ("k3", ["k3m1", "k3m2", "k3m3", "k3m4"]),
}


def build_manifest(batch_id: str, subject_key: str, module_ids: list[str]) -> dict:
    subject = json.loads((DATA / f"{subject_key}.json").read_text(encoding="utf-8"))
    modules = {m["id"]: m for m in subject["modules"]}
    payload_modules = []
    for module_id in module_ids:
        module = modules[module_id]
        payload_modules.append(
            {
                "moduleId": module_id,
                "name": module["name"],
                "intent": module["intent"],
                "weight": module["weight"],
                "weightLabel": module.get("weightLabel", "大纲权重"),
                "chapters": [
                    {
                        "name": chapter["name"],
                        "points": [
                            {
                                "pointId": f"{module['id']}-c{ci}-p{pi}",
                                "name": point["name"],
                                "req": point["req"],
                                "types": point["types"],
                            }
                            for pi, point in enumerate(chapter["points"], 1)
                        ],
                    }
                    for ci, chapter in enumerate(module["chapters"], 1)
                ],
            }
        )
    return {
        "batchId": batch_id,
        "subject": subject["code"],
        "subjectName": subject["short"] + " · " + subject["name"],
        "guideCount": len(payload_modules),
        "styleGuide": "teacher-exam/data/module-guide-parts/_STYLE.md",
        "samples": "teacher-exam/data/lectures.json",
        "subjectData": f"teacher-exam/data/{subject_key}.json",
        "modules": payload_modules,
    }


def main() -> None:
    PARTS.mkdir(parents=True, exist_ok=True)
    seen = []
    for batch_id, (subject_key, module_ids) in GUIDE_BATCHES.items():
        seen.extend(module_ids)
        manifest = build_manifest(batch_id, subject_key, module_ids)
        (PARTS / f"_manifest-{batch_id}.json").write_text(
            json.dumps(manifest, ensure_ascii=False, indent=2) + "\n", encoding="utf-8"
        )
    expected = []
    for subject_key in ("k1", "k2", "k3"):
        subject = json.loads((DATA / f"{subject_key}.json").read_text(encoding="utf-8"))
        expected.extend(m["id"] for m in subject["modules"])
    if sorted(seen) != sorted(expected) or len(set(seen)) != len(expected):
        raise SystemExit(f"guide batch mismatch: seen={seen}, expected={expected}")
    print(json.dumps({"guideCount": len(seen), "batches": list(GUIDE_BATCHES)}, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

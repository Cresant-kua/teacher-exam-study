#!/usr/bin/env python3
"""Create per-batch manifests for the full 216-point lecture rollout.

The manifests are prompts for content subagents.  They are not part of the
built site data.  Each batch excludes the three already-written sample points.
"""
from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PARTS = DATA / "lecture-parts"
SAMPLE_IDS = {"k1m1-c1-p1", "k2m4-c2-p2", "k3m1-c1-p1"}


def load_subject(stem: str) -> dict:
    return json.loads((DATA / f"{stem}.json").read_text(encoding="utf-8"))


SUBJECTS = {
    "k1": load_subject("k1"),
    "k2": load_subject("k2"),
    "k3": load_subject("k3"),
}
SUBJECT_BY_CODE = {subject["code"]: subject for subject in SUBJECTS.values()}


def point_ids(subject_key: str, module_id: str, chapters: list[int] | None = None):
    subject = SUBJECTS[subject_key]
    for module in subject["modules"]:
        if module["id"] != module_id:
            continue
        for ci, chapter in enumerate(module["chapters"], 1):
            if chapters is not None and ci not in chapters:
                continue
            for pi in range(1, len(chapter["points"]) + 1):
                yield f"{module['id']}-c{ci}-p{pi}"
        return
    raise KeyError(module_id)


def build_batches() -> list[dict]:
    specs = [
        ("B01", "k1", [("k1m1", None)]),
        ("B02", "k1", [("k1m2", [1, 2, 3, 4, 5])]),
        ("B03", "k1", [("k1m2", [6, 7, 8, 9]), ("k1m3", None)]),
        ("B04", "k1", [("k1m4", None)]),
        ("B05", "k1", [("k1m5", None)]),
        ("B06", "k2", [("k2m1", None)]),
        ("B07", "k2", [("k2m2", None)]),
        ("B08", "k2", [("k2m3", None)]),
        ("B09", "k2", [("k2m4", [1, 2])]),
        ("B10", "k2", [("k2m4", [3, 4, 5])]),
        ("B11", "k2", [("k2m5", None)]),
        ("B12", "k2", [("k2m6", None), ("k2m7", [1])]),
        ("B13", "k2", [("k2m7", [2, 3, 4])]),
        ("B14", "k2", [("k2m8", None)]),
        ("B15", "k3", [("k3m1", [1, 2, 3])]),
        ("B16", "k3", [("k3m1", [4, 5, 6, 7])]),
        ("B17", "k3", [("k3m2", None)]),
        ("B18", "k3", [("k3m3", None)]),
        ("B19", "k3", [("k3m4", None)]),
    ]
    batches = []
    for batch_id, subject_key, selectors in specs:
        ids: list[str] = []
        for module_id, chapters in selectors:
            ids.extend(point_ids(subject_key, module_id, chapters))
        ids = [pid for pid in ids if pid not in SAMPLE_IDS]
        batches.append({"batchId": batch_id, "subjectKey": subject_key, "subject": SUBJECTS[subject_key]["code"], "ids": ids})
    return batches


def manifest_for(batch: dict) -> dict:
    subject = SUBJECT_BY_CODE[batch["subject"]]
    module_by_id = {m["id"]: m for m in subject["modules"]}
    by_id = {}
    for module in subject["modules"]:
        for ci, chapter in enumerate(module["chapters"], 1):
            for pi, point in enumerate(chapter["points"], 1):
                by_id[f"{module['id']}-c{ci}-p{pi}"] = (module, ci, chapter, point)
    points = []
    for pid in batch["ids"]:
        module, ci, chapter, point = by_id[pid]
        points.append(
            {
                "pointId": pid,
                "name": point["name"],
                "moduleId": module["id"],
                "moduleName": module["name"],
                "chapterIndex": ci,
                "chapterName": chapter["name"],
                "req": point["req"],
                "types": point["types"],
                "core": point["core"],
                "tip": point["tip"],
            }
        )
    return {
        "batchId": batch["batchId"],
        "subject": subject["code"],
        "subjectName": subject["short"] + " · " + subject["name"],
        "pointCount": len(points),
        "styleGuide": "teacher-exam/data/lecture-parts/_STYLE.md",
        "samples": "teacher-exam/data/lectures.json",
        "points": points,
    }


def main() -> None:
    PARTS.mkdir(parents=True, exist_ok=True)
    batches = build_batches()
    all_ids: list[str] = []
    for batch in batches:
        all_ids.extend(batch["ids"])
        payload = manifest_for(batch)
        path = PARTS / f"_manifest-{batch['batchId']}.json"
        path.write_text(json.dumps(payload, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    expected = []
    for subject in SUBJECTS.values():
        for module in subject["modules"]:
            for ci, chapter in enumerate(module["chapters"], 1):
                for pi in range(1, len(chapter["points"]) + 1):
                    pid = f"{module['id']}-c{ci}-p{pi}"
                    if pid not in SAMPLE_IDS:
                        expected.append(pid)
    missing = sorted(set(expected) - set(all_ids))
    extra = sorted(set(all_ids) - set(expected))
    dupes = sorted({pid for pid in all_ids if all_ids.count(pid) > 1})
    if missing or extra or dupes:
        raise SystemExit(f"Batch plan mismatch: missing={missing}, extra={extra}, dupes={dupes}")
    summary = {
        "totalPoints": len(all_ids) + len(SAMPLE_IDS),
        "newPoints": len(all_ids),
        "samplePoints": sorted(SAMPLE_IDS),
        "batches": [{"batchId": b["batchId"], "subject": b["subject"], "count": len(b["ids"])} for b in batches],
    }
    (PARTS / "_lecture-batches.json").write_text(json.dumps(summary, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(json.dumps(summary, ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Assemble raw module-guide parts into the final data/module-guides.json.

Usage:
    python tools/assemble_guides.py --check
    python tools/assemble_guides.py --allow-incomplete
    python tools/assemble_guides.py
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PARTS = DATA / "module-guide-parts"
OUTPUT_FILE = DATA / "module-guides.json"
SUBJECT_BY_PREFIX = {"k1": "301", "k2": "302", "k3": "403"}


def is_text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_modules() -> tuple[list[str], dict[str, dict]]:
    ordered: list[str] = []
    meta: dict[str, dict] = {}
    for stem, code in SUBJECT_BY_PREFIX.items():
        subject = load_json(DATA / f"{stem}.json")
        for module in subject["modules"]:
            mid = module["id"]
            ordered.append(mid)
            meta[mid] = {
                "subject": code,
                "subjectName": subject.get("name", ""),
                "title": module["name"],
                "weight": module.get("weight", ""),
                "weightLabel": module.get("weightLabel", "大纲权重"),
                "intent": module.get("intent", ""),
                "chapterCount": len(module.get("chapters", [])),
                "pointCount": sum(len(c.get("points", [])) for c in module.get("chapters", [])),
            }
    return ordered, meta


def validate_guide(raw: object, label: str, meta: dict[str, dict]) -> tuple[dict | None, list[str]]:
    problems: list[str] = []
    if not isinstance(raw, dict):
        return None, [f"{label}: guide must be an object"]
    mid = raw.get("moduleId")
    if not is_text(mid):
        return None, [f"{label}: missing moduleId"]
    if mid not in meta:
        return None, [f"{label}: unknown moduleId {mid!r}"]

    if not is_text(raw.get("subtitle")):
        problems.append(f"{label} ({mid}): missing subtitle")
    if not is_text(raw.get("lead")):
        problems.append(f"{label} ({mid}): missing lead")
    overview = raw.get("overview")
    if not (isinstance(overview, list) and len(overview) == 2 and all(is_text(x) for x in overview)):
        problems.append(f"{label} ({mid}): overview must have exactly 2 paragraphs")

    questions = raw.get("questions")
    if not (isinstance(questions, list) and len(questions) == 3):
        problems.append(f"{label} ({mid}): questions must have exactly 3 items")
    else:
        for question in questions:
            if not isinstance(question, dict) or not is_text(question.get("q")) or not is_text(question.get("a")):
                problems.append(f"{label} ({mid}): question item needs q and a")

    sequence = raw.get("sequence")
    if not (isinstance(sequence, list) and 3 <= len(sequence) <= 4):
        problems.append(f"{label} ({mid}): sequence must have 3..4 steps")
    else:
        for step in sequence:
            if not isinstance(step, dict) or not is_text(step.get("title")) or not is_text(step.get("text")):
                problems.append(f"{label} ({mid}): sequence item needs title and text")

    exam = raw.get("exam")
    if not (isinstance(exam, list) and len(exam) == 2 and all(is_text(x) for x in exam)):
        problems.append(f"{label} ({mid}): exam must have exactly 2 paragraphs")
    memory = raw.get("memory")
    if not (isinstance(memory, list) and 3 <= len(memory) <= 4 and all(is_text(x) for x in memory)):
        problems.append(f"{label} ({mid}): memory must have 3..4 items")

    return (raw if not problems else None), problems


def guide_chars(guide: dict) -> int:
    chunks: list[str] = [
        guide["subtitle"],
        guide["lead"],
        *guide["overview"],
        *guide["exam"],
        *guide["memory"],
    ]
    for question in guide["questions"]:
        chunks.extend([question["q"], question["a"]])
    for step in guide["sequence"]:
        chunks.extend([step["title"], step["text"]])
    return len("".join("".join(chunks).split()))


def build_guide(raw: dict, module_meta: dict) -> dict:
    mid = raw["moduleId"]
    return {
        "id": mid,
        "subject": module_meta["subject"],
        "moduleId": mid,
        "title": module_meta["title"],
        "subtitle": raw["subtitle"],
        "readMinutes": 5,
        "lead": raw["lead"],
        "overview": raw["overview"],
        "questions": raw["questions"],
        "sequence": raw["sequence"],
        "exam": raw["exam"],
        "memory": raw["memory"],
    }


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="validate parts and report progress; do not write output")
    parser.add_argument("--allow-incomplete", action="store_true", help="allow writing while some module guides are still missing")
    args = parser.parse_args()

    ordered, meta = load_modules()
    errors: list[str] = []
    raws_by_module: dict[str, dict] = {}
    raw_files = sorted(PARTS.glob("raw-guide-*.json"))
    for path in raw_files:
        try:
            payload = load_json(path)
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(f"{path.name}: JSON error: {exc}")
            continue
        guides = payload.get("guides") if isinstance(payload, dict) else None
        if not isinstance(guides, list):
            errors.append(f"{path.name}: top-level 'guides' must be a list")
            continue
        for index, raw in enumerate(guides, 1):
            label = f"{path.name}#{index}"
            if not isinstance(raw, dict) or not raw.get("moduleId"):
                errors.append(f"{label}: missing moduleId")
                continue
            mid = raw["moduleId"]
            if mid in raws_by_module:
                errors.append(f"{label}: duplicate moduleId {mid}")
                continue
            validated, problems = validate_guide(raw, label, meta)
            errors.extend(problems)
            if validated is not None:
                raws_by_module[mid] = validated

    total = len(ordered)
    missing = [mid for mid in ordered if mid not in raws_by_module]
    print(f"raw files: {len(raw_files)}; raw guides: {len(raws_by_module)}")
    print(f"coverage: {total - len(missing)}/{total} ({len(missing)} missing)")
    if missing:
        print("missing:", ", ".join(missing))
    if errors:
        print(f"errors: {len(errors)}")
        for error in errors[:50]:
            print(" -", error)
        if len(errors) > 50:
            print(f" ... and {len(errors) - 50} more")
        return 1
    if args.check:
        return 0
    if missing and not args.allow_incomplete:
        print("module guide coverage is incomplete; refusing to write", file=sys.stderr)
        return 2

    guides: list[dict] = []
    for mid in ordered:
        if mid in raws_by_module:
            guides.append(build_guide(raws_by_module[mid], meta[mid]))
    counts = [guide_chars(guide) for guide in guides]
    output = {"schemaVersion": 1, "guides": guides}
    OUTPUT_FILE.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(
        f"Wrote {OUTPUT_FILE.relative_to(ROOT)}: {len(guides)} guides; "
        f"material chars min={min(counts)} max={max(counts)} avg={round(sum(counts) / len(counts))}"
    )
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

#!/usr/bin/env python3
"""Assemble raw lecture parts into the final data/lectures.json.

Usage:
    python tools/assemble_lectures.py --check   # validate and report progress
    python tools/assemble_lectures.py           # require full coverage and write
"""
from __future__ import annotations

import argparse
import json
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"
PARTS = DATA / "lecture-parts"
SAMPLES_FILE = DATA / "lecture-samples.json"
OUTPUT_FILE = DATA / "lectures.json"

SUBJECT_BY_PREFIX = {"k1": "301", "k2": "302", "k3": "403"}
SECTION_TITLES = {
    "scene": "从一个熟悉的场景开始",
    "definition": "把概念说准",
    "examples": "例子与反例",
    "contrast": "容易混淆的地方",
    "memory": "记住这一组",
    "exam": "考场里怎么用",
    "check": "做一道题试试",
}
CHECK_NOTE = "选完后对答案。这道检测不写入错题本和掌握度，正式刷题仍按原方式记录。"


def text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def text_list(value: object) -> bool:
    return isinstance(value, list) and bool(value) and all(text(v) for v in value)


def load_json(path: Path):
    return json.loads(path.read_text(encoding="utf-8"))


def load_points() -> tuple[list[str], dict[str, dict], dict[str, list[dict]]]:
    ordered: list[str] = []
    meta: dict[str, dict] = {}
    by_point: dict[str, list[dict]] = {}
    for stem, code in SUBJECT_BY_PREFIX.items():
        subject = load_json(DATA / f"{stem}.json")
        for module in subject["modules"]:
            for ci, chapter in enumerate(module["chapters"], 1):
                for pi, point in enumerate(chapter["points"], 1):
                    pid = f"{module['id']}-c{ci}-p{pi}"
                    ordered.append(pid)
                    meta[pid] = {
                        "subject": code,
                        "name": point["name"],
                        "moduleId": module["id"],
                        "moduleName": module["name"],
                        "chapterName": chapter["name"],
                        "req": point["req"],
                        "types": point["types"],
                        "core": point["core"],
                        "tip": point["tip"],
                    }
    for stem, code in SUBJECT_BY_PREFIX.items():
        questions = load_json(DATA / "questions" / f"{code}.json")["questions"]
        for question in sorted(questions, key=lambda q: str(q["id"])):
            if question.get("type") == "单选" and question.get("pointId"):
                by_point.setdefault(question["pointId"], []).append(question)
    return ordered, meta, by_point


def validate_raw(raw: object, label: str, meta: dict[str, dict]) -> tuple[dict | None, list[str]]:
    problems: list[str] = []
    if not isinstance(raw, dict):
        return None, [f"{label}: raw lecture must be an object"]
    pid = raw.get("pointId")
    if not text(pid):
        return None, [f"{label}: missing pointId"]
    if pid not in meta:
        return None, [f"{label}: unknown pointId {pid!r}"]
    for field in ("subtitle", "lead"):
        if not text(raw.get(field)):
            problems.append(f"{label} ({pid}): missing {field}")
    if not (isinstance(raw.get("scene"), list) and len(raw["scene"]) == 2 and all(text(p) for p in raw["scene"])):
        problems.append(f"{label} ({pid}): scene must have exactly 2 paragraphs")
    for kind, max_items in (("definition", 6), ("contrast", 3)):
        section = raw.get(kind)
        if not isinstance(section, dict) or not text(section.get("intro")):
            problems.append(f"{label} ({pid}): {kind} needs intro")
            continue
        items = section.get("items")
        if not isinstance(items, list) or not 1 <= len(items) <= max_items:
            problems.append(f"{label} ({pid}): {kind} must have 1..{max_items} items")
            continue
        for item in items:
            if not isinstance(item, dict):
                problems.append(f"{label} ({pid}): {kind} item must be an object")
                continue
            required = ("left", "right", "text") if kind == "contrast" else ("term", "text")
            if not all(text(item.get(field)) for field in required):
                problems.append(f"{label} ({pid}): {kind} item needs {', '.join(required)}")
    examples = raw.get("examples")
    if not isinstance(examples, dict) or not text(examples.get("intro")):
        problems.append(f"{label} ({pid}): examples needs intro")
    else:
        items = examples.get("items")
        if not isinstance(items, list) or len(items) != 2:
            problems.append(f"{label} ({pid}): examples must have exactly 2 items")
        else:
            tones = []
            for item in items:
                if (
                    not isinstance(item, dict)
                    or item.get("tone") not in {"good", "bad"}
                    or not text(item.get("label"))
                    or not text(item.get("text"))
                ):
                    problems.append(f"{label} ({pid}): example item needs tone good/bad, label, text")
                else:
                    tones.append(item["tone"])
            if sorted(tones) != ["bad", "good"]:
                problems.append(f"{label} ({pid}): examples need one good and one bad example")
    memory = raw.get("memory")
    if not (isinstance(memory, list) and 3 <= len(memory) <= 6 and all(text(item) for item in memory)):
        problems.append(f"{label} ({pid}): memory must have 3..6 items")
    exam = raw.get("exam")
    if not (isinstance(exam, list) and len(exam) == 2 and all(text(p) for p in exam)):
        problems.append(f"{label} ({pid}): exam must have exactly 2 paragraphs")
    return (raw if not problems else None), problems


def build_lecture(raw: dict, point_meta: dict, check_question: dict) -> dict:
    pid = raw["pointId"]
    return {
        "id": pid,
        "subject": point_meta["subject"],
        "pointId": pid,
        "title": raw.get("title") if text(raw.get("title")) else point_meta["name"],
        "subtitle": raw["subtitle"],
        "readMinutes": 4,
        "lead": raw["lead"],
        "sections": [
            {
                "kind": "scene",
                "title": SECTION_TITLES["scene"],
                "paragraphs": raw["scene"],
            },
            {
                "kind": "definition",
                "title": SECTION_TITLES["definition"],
                "intro": raw["definition"]["intro"],
                "items": raw["definition"]["items"],
            },
            {
                "kind": "examples",
                "title": SECTION_TITLES["examples"],
                "intro": raw["examples"]["intro"],
                "items": raw["examples"]["items"],
            },
            {
                "kind": "contrast",
                "title": SECTION_TITLES["contrast"],
                "intro": raw["contrast"]["intro"],
                "items": raw["contrast"]["items"],
            },
            {
                "kind": "memory",
                "title": SECTION_TITLES["memory"],
                "items": raw["memory"],
            },
            {
                "kind": "exam",
                "title": SECTION_TITLES["exam"],
                "paragraphs": raw["exam"],
            },
            {
                "kind": "check",
                "title": SECTION_TITLES["check"],
                "questionId": check_question["id"],
                "note": CHECK_NOTE,
            },
        ],
    }


def material_chars(lecture: dict) -> int:
    chunks: list[str] = []
    for section in lecture["sections"]:
        kind = section["kind"]
        if kind in {"scene", "exam"}:
            chunks.extend(section.get("paragraphs", []))
        elif kind in {"memory"}:
            chunks.extend(section.get("items", []))
        elif kind in {"definition", "examples", "contrast"}:
            chunks.append(section.get("intro", ""))
            for item in section.get("items", []):
                chunks.extend(str(v) for k, v in item.items() if k != "tone")
    return len("".join("".join(chunks).split()))


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="validate parts and report missing points; do not write output")
    args = parser.parse_args()

    ordered, meta, questions_by_point = load_points()
    sample_ids = []
    if SAMPLES_FILE.exists():
        samples = load_json(SAMPLES_FILE).get("lectures", [])
        sample_ids = [lecture["id"] for lecture in samples]
    else:
        samples = []
    errors: list[str] = []
    raws_by_point: dict[str, dict] = {}
    raw_files = sorted(PARTS.glob("raw-*.json"))
    for path in raw_files:
        try:
            payload = load_json(path)
        except (OSError, json.JSONDecodeError) as exc:
            errors.append(f"{path.name}: JSON error: {exc}")
            continue
        lectures = payload.get("lectures") if isinstance(payload, dict) else None
        if not isinstance(lectures, list):
            errors.append(f"{path.name}: top-level 'lectures' must be a list")
            continue
        for index, raw in enumerate(lectures, 1):
            label = f"{path.name}#{index}"
            if not isinstance(raw, dict) or not raw.get("pointId"):
                errors.append(f"{label}: missing pointId")
                continue
            pid = raw["pointId"]
            if pid in sample_ids:
                errors.append(f"{label}: pointId {pid} is an approved sample and must not be rewritten")
                continue
            if pid in raws_by_point:
                errors.append(f"{label}: duplicate pointId {pid}")
                continue
            validated, problems = validate_raw(raw, label, meta)
            errors.extend(problems)
            if validated is not None:
                raws_by_point[pid] = validated

    total = len(ordered)
    expected_new = [pid for pid in ordered if pid not in sample_ids]
    missing = [pid for pid in expected_new if pid not in raws_by_point]
    print(f"raw files: {len(raw_files)}; raw points: {len(raws_by_point)}; samples: {len(samples)}")
    print(f"coverage: {total - len(missing)}/{total} ({len(missing)} missing)")
    if missing:
        print("missing:", ", ".join(missing[:30]) + (" ..." if len(missing) > 30 else ""))
    if errors:
        print(f"errors: {len(errors)}")
        for error in errors[:50]:
            print(" -", error)
        if len(errors) > 50:
            print(f" ... and {len(errors) - 50} more")
        return 1
    if args.check or missing:
        return 0 if not missing else 2

    lectures: list[dict] = []
    for sample in samples:
        sample = dict(sample)
        sample.pop("isSample", None)
        lectures.append(sample)
    for pid in expected_new:
        question_list = questions_by_point.get(pid, [])
        if not question_list:
            print(f"missing single-choice question for {pid}", file=sys.stderr)
            return 1
        lectures.append(build_lecture(raws_by_point[pid], meta[pid], question_list[0]))
    lectures.sort(key=lambda lecture: ordered.index(lecture["pointId"]))
    counts = [material_chars(lecture) for lecture in lectures]
    output = {"schemaVersion": 1, "lectures": lectures}
    OUTPUT_FILE.write_text(json.dumps(output, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    print(f"Wrote {OUTPUT_FILE.relative_to(ROOT)}: {len(lectures)} lectures; material chars min={min(counts)} max={max(counts)} avg={round(sum(counts) / len(counts))}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

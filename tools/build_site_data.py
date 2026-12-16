#!/usr/bin/env python3
"""Bundle subject knowledge trees and question banks into assets/data.js."""

from __future__ import annotations

import argparse
import json
import sys
from collections import Counter
from datetime import datetime, timezone
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
DATA = ROOT / "data"
QUESTIONS_DIR = DATA / "questions"
OUT = ROOT / "assets" / "data.js"

ALLOWED_TYPES = {
    "301": {"单选", "材料分析", "写作"},
    "302": {"单选", "辨析", "简答", "材料分析"},
    "403": {"单选", "案例分析", "教学设计"},
}
SUBJECT_FILES = ["k1.json", "k2.json", "k3.json"]


def clean_id(value: str) -> str:
    return "".join(ch for ch in value if ch.isalnum() or ch in "-_")


def build_subjects() -> list[dict]:
    subjects = []
    for filename in SUBJECT_FILES:
        path = DATA / filename
        subject = json.loads(path.read_text(encoding="utf-8"))
        subject["id"] = clean_id(subject.get("id") or path.stem)
        for mi, module in enumerate(subject["modules"], start=1):
            module["id"] = clean_id(module.get("id") or f"{subject['id']}m{mi}")
            for ci, chapter in enumerate(module["chapters"], start=1):
                chapter["id"] = f"{module['id']}-c{ci}"
                for pi, point in enumerate(chapter["points"], start=1):
                    point["id"] = f"{module['id']}-c{ci}-p{pi}"
        subjects.append(subject)
    return subjects


def read_questions(subjects: list[dict]) -> list[dict]:
    by_code = {s["code"]: s for s in subjects}
    point_ids = {
        p["id"]
        for s in subjects
        for m in s["modules"]
        for c in m["chapters"]
        for p in c["points"]
    }
    questions: list[dict] = []
    problems: list[str] = []
    seen_ids: set[str] = set()

    for path in sorted(QUESTIONS_DIR.glob("*.json")):
        if path.name not in {f"{code}.json" for code in by_code}:
            continue
        raw = json.loads(path.read_text(encoding="utf-8"))
        subject_code = str(raw.get("subject", ""))
        if subject_code not in by_code:
            problems.append(f"{path.name}: unknown subject {subject_code!r}")
            continue
        allowed = ALLOWED_TYPES[subject_code]

        for qi, question in enumerate(raw.get("questions", []), start=1):
            label = f"{path.name}#{qi}"
            qid = str(question.get("id", "")).strip()
            if not qid:
                problems.append(f"{label}: missing id")
                continue
            if qid in seen_ids:
                problems.append(f"{label}: duplicate id {qid}")
                continue
            seen_ids.add(qid)
            question["subject"] = subject_code
            question["id"] = qid

            point_id = question.get("pointId")
            if point_id not in point_ids:
                problems.append(f"{label} ({qid}): unknown pointId {point_id!r}")
            elif not str(point_id).startswith(f"{by_code[subject_code]['id']}m"):
                problems.append(f"{label} ({qid}): pointId {point_id!r} does not belong to {subject_code}")

            qtype = question.get("type")
            if qtype not in allowed:
                problems.append(f"{label} ({qid}): type {qtype!r} not allowed for {subject_code}")
            if question.get("difficulty") not in {"基础", "提升", "综合"}:
                problems.append(f"{label} ({qid}): invalid difficulty {question.get('difficulty')!r}")
            if not isinstance(question.get("stem"), str) or not question["stem"].strip():
                problems.append(f"{label} ({qid}): missing stem")

            if qtype == "单选":
                options = question.get("options")
                if not isinstance(options, list) or len(options) != 4 or any(not str(o).strip() for o in options):
                    problems.append(f"{label} ({qid}): single choice needs exactly 4 non-empty options")
                answer = question.get("answer")
                if not isinstance(answer, int) or isinstance(answer, bool) or answer not in range(4):
                    problems.append(f"{label} ({qid}): answer must be integer 0-3")
                if not isinstance(question.get("explanation"), str) or not question["explanation"].strip():
                    problems.append(f"{label} ({qid}): missing explanation")
                if str(question.get("stem", "")).strip() in {str(o).strip() for o in (options or [])}:
                    problems.append(f"{label} ({qid}): stem duplicates an option")
            elif qtype is not None:
                ref = question.get("referenceAnswer")
                if not isinstance(ref, list) or not ref or any(not str(x).strip() for x in ref):
                    problems.append(f"{label} ({qid}): subjective question needs non-empty referenceAnswer list")

            questions.append(question)

    # Every point must have at least one single-choice question.
    covered = {q["pointId"] for q in questions if q.get("type") == "单选" and q.get("pointId")}
    for s in subjects:
        for m in s["modules"]:
            for c in m["chapters"]:
                for p in c["points"]:
                    if p["id"] not in covered:
                        problems.append(f"point {p['id']} ({p['name']}) has no 单选 question")

    return questions, problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-incomplete", action="store_true", help="do not fail on missing coverage / missing question files")
    args = parser.parse_args()

    subjects = build_subjects()
    questions, problems = read_questions(subjects)

    if args.allow_incomplete:
        coverage_problems = [p for p in problems if p.startswith("point ")]
        hard_problems = [p for p in problems if not p.startswith("point ")]
        if hard_problems:
            print("Question data problems:", file=sys.stderr)
            for p in hard_problems:
                print(" -", p, file=sys.stderr)
            return 1
        if coverage_problems:
            print(f"Coverage warning: {len(coverage_problems)} points have no single-choice question")
    elif problems:
        print("Question data validation failed:", file=sys.stderr)
        for p in problems:
            print(" -", p, file=sys.stderr)
        return 1

    module_count = sum(len(s["modules"]) for s in subjects)
    chapter_count = sum(len(m["chapters"]) for s in subjects for m in s["modules"])
    point_count = sum(len(c["points"]) for s in subjects for m in s["modules"] for c in m["chapters"])
    type_counts = Counter(q["type"] for q in questions)
    subject_counts = Counter(q["subject"] for q in questions)

    payload = {
        "meta": {
            "generatedAt": datetime.now(timezone.utc).isoformat(timespec="seconds"),
            "subjectCount": len(subjects),
            "moduleCount": module_count,
            "chapterCount": chapter_count,
            "pointCount": point_count,
            "questionCount": len(questions),
            "questionTypes": dict(type_counts),
            "questionsBySubject": dict(subject_counts),
        },
        "subjects": subjects,
        "questions": questions,
    }

    OUT.parent.mkdir(parents=True, exist_ok=True)
    OUT.write_text(
        "/* Generated by tools/build_site_data.py — edit data/*.json instead. */\n"
        "window.TEACHER_EXAM = " + json.dumps(payload, ensure_ascii=False, indent=1) + ";\n",
        encoding="utf-8",
    )

    print(f"Wrote {OUT.relative_to(ROOT)} ({OUT.stat().st_size:,} bytes)")
    print(f"Subjects: {len(subjects)}; modules: {module_count}; chapters: {chapter_count}; points: {point_count}")
    print(f"Questions: {len(questions)} — " + ", ".join(f"{k}: {v}" for k, v in sorted(type_counts.items())))
    print("By subject: " + ", ".join(f"{k}: {v}" for k, v in sorted(subject_counts.items())))
    if problems and args.allow_incomplete:
        print(f"Warnings: {len(problems)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

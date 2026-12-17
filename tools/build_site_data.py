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
LECTURES_FILE = DATA / "lectures.json"
MODULE_GUIDES_FILE = DATA / "module-guides.json"
LECTURE_SECTIONS = ["scene", "definition", "examples", "contrast", "memory", "exam", "check"]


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


def non_empty_text(value: object) -> bool:
    return isinstance(value, str) and bool(value.strip())


def non_empty_text_list(value: object) -> bool:
    return (
        isinstance(value, list)
        and bool(value)
        and all(non_empty_text(item) for item in value)
    )


def read_lectures(subjects: list[dict], questions: list[dict]) -> tuple[list[dict], list[str]]:
    if not LECTURES_FILE.exists():
        return [], []

    by_code = {s["code"]: s for s in subjects}
    point_ids = {
        p["id"]
        for s in subjects
        for m in s["modules"]
        for c in m["chapters"]
        for p in c["points"]
    }
    question_by_id = {q["id"]: q for q in questions}
    lectures: list[dict] = []
    problems: list[str] = []
    seen_ids: set[str] = set()

    try:
        raw = json.loads(LECTURES_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [], [f"{LECTURES_FILE.name}: {exc}"]

    items = raw.get("lectures")
    if not isinstance(items, list):
        return [], [f"{LECTURES_FILE.name}: top-level 'lectures' must be a list"]

    for li, lecture in enumerate(items, start=1):
        label = f"{LECTURES_FILE.name}#{li}"
        if not isinstance(lecture, dict):
            problems.append(f"{label}: lecture must be an object")
            continue

        lid = str(lecture.get("id", "")).strip()
        if not lid:
            problems.append(f"{label}: missing id")
        elif lid in seen_ids:
            problems.append(f"{label}: duplicate id {lid}")
        seen_ids.add(lid)
        label = f"{label} ({lid or 'no-id'})"

        subject_code = str(lecture.get("subject", ""))
        if subject_code not in by_code:
            problems.append(f"{label}: unknown subject {subject_code!r}")
        point_id = lecture.get("pointId")
        if point_id not in point_ids:
            problems.append(f"{label}: unknown pointId {point_id!r}")
        elif subject_code in by_code and not str(point_id).startswith(f"{by_code[subject_code]['id']}m"):
            problems.append(f"{label}: pointId {point_id!r} does not belong to {subject_code}")

        for field in ("title", "subtitle", "lead"):
            if not non_empty_text(lecture.get(field)):
                problems.append(f"{label}: missing {field}")
        minutes = lecture.get("readMinutes")
        if not isinstance(minutes, int) or isinstance(minutes, bool) or not 1 <= minutes <= 60:
            problems.append(f"{label}: readMinutes must be an integer from 1 to 60")

        sections = lecture.get("sections")
        if not isinstance(sections, list):
            problems.append(f"{label}: sections must be a list")
            continue

        actual_kinds = [str(section.get("kind", "")) for section in sections if isinstance(section, dict)]
        if actual_kinds != LECTURE_SECTIONS:
            problems.append(
                f"{label}: sections must be ordered {LECTURE_SECTIONS}, got {actual_kinds}"
            )

        for section in sections:
            if not isinstance(section, dict):
                problems.append(f"{label}: section must be an object")
                continue
            kind = section.get("kind")
            if not non_empty_text(section.get("title")):
                problems.append(f"{label}: section {kind!r} is missing title")

            if kind == "scene":
                if not non_empty_text_list(section.get("paragraphs")):
                    problems.append(f"{label}: scene needs non-empty paragraphs")
            elif kind == "definition":
                if not non_empty_text(section.get("intro")):
                    problems.append(f"{label}: definition needs intro")
                section_items = section.get("items")
                if not isinstance(section_items, list) or not section_items:
                    problems.append(f"{label}: definition needs items")
                else:
                    for item in section_items:
                        if not isinstance(item, dict) or not non_empty_text(item.get("term")) or not non_empty_text(item.get("text")):
                            problems.append(f"{label}: definition item needs term and text")
            elif kind == "examples":
                if not non_empty_text(section.get("intro")):
                    problems.append(f"{label}: examples needs intro")
                section_items = section.get("items")
                if not isinstance(section_items, list) or not section_items:
                    problems.append(f"{label}: examples needs items")
                else:
                    for item in section_items:
                        if (
                            not isinstance(item, dict)
                            or item.get("tone") not in {"good", "bad"}
                            or not non_empty_text(item.get("label"))
                            or not non_empty_text(item.get("text"))
                        ):
                            problems.append(f"{label}: example item needs tone good/bad, label and text")
            elif kind == "contrast":
                if not non_empty_text(section.get("intro")):
                    problems.append(f"{label}: contrast needs intro")
                section_items = section.get("items")
                if not isinstance(section_items, list) or not section_items:
                    problems.append(f"{label}: contrast needs items")
                else:
                    for item in section_items:
                        if (
                            not isinstance(item, dict)
                            or not non_empty_text(item.get("left"))
                            or not non_empty_text(item.get("right"))
                            or not non_empty_text(item.get("text"))
                        ):
                            problems.append(f"{label}: contrast item needs left, right and text")
            elif kind == "memory":
                if not non_empty_text_list(section.get("items")):
                    problems.append(f"{label}: memory needs non-empty items")
            elif kind == "exam":
                if not non_empty_text_list(section.get("paragraphs")):
                    problems.append(f"{label}: exam needs non-empty paragraphs")
            elif kind == "check":
                qid = section.get("questionId")
                question = question_by_id.get(qid)
                if not non_empty_text(qid):
                    problems.append(f"{label}: check needs questionId")
                elif not question:
                    problems.append(f"{label}: check question {qid!r} does not exist")
                elif question.get("type") != "单选":
                    problems.append(f"{label}: check question {qid!r} must be 单选")
                elif subject_code and question.get("subject") != subject_code:
                    problems.append(f"{label}: check question {qid!r} belongs to another subject")
                if not non_empty_text(section.get("note")):
                    problems.append(f"{label}: check needs note")

        lectures.append(lecture)

    covered_points = {lecture.get("pointId") for lecture in lectures}
    for subject in subjects:
        for module in subject["modules"]:
            for chapter in module["chapters"]:
                for point in chapter["points"]:
                    if point["id"] not in covered_points:
                        problems.append(
                            f"lecture coverage: {point['id']} ({point['name']}) has no lecture"
                        )

    return lectures, problems


def read_module_guides(subjects: list[dict]) -> tuple[list[dict], list[str]]:
    if not MODULE_GUIDES_FILE.exists():
        return [], []

    by_code = {subject["code"]: subject for subject in subjects}
    module_by_id = {
        module["id"]: (subject, module)
        for subject in subjects
        for module in subject["modules"]
    }
    guides: list[dict] = []
    problems: list[str] = []
    seen_ids: set[str] = set()

    try:
        raw = json.loads(MODULE_GUIDES_FILE.read_text(encoding="utf-8"))
    except (OSError, json.JSONDecodeError) as exc:
        return [], [f"{MODULE_GUIDES_FILE.name}: {exc}"]

    items = raw.get("guides")
    if not isinstance(items, list):
        return [], [f"{MODULE_GUIDES_FILE.name}: top-level 'guides' must be a list"]

    for gi, guide in enumerate(items, start=1):
        label = f"{MODULE_GUIDES_FILE.name}#{gi}"
        if not isinstance(guide, dict):
            problems.append(f"{label}: guide must be an object")
            continue
        gid = str(guide.get("id", "")).strip()
        module_id = guide.get("moduleId")
        if not gid:
            problems.append(f"{label}: missing id")
        elif gid in seen_ids:
            problems.append(f"{label}: duplicate id {gid}")
        seen_ids.add(gid)
        label = f"{label} ({gid or 'no-id'})"
        if module_id not in module_by_id:
            problems.append(f"{label}: unknown moduleId {module_id!r}")
            continue

        subject, module = module_by_id[module_id]
        subject_code = str(guide.get("subject", ""))
        if subject_code not in by_code:
            problems.append(f"{label}: unknown subject {subject_code!r}")
        elif subject_code != subject["code"]:
            problems.append(f"{label}: subject {subject_code!r} does not match module {module_id!r}")
        if gid != module_id:
            problems.append(f"{label}: id must equal moduleId {module_id!r}")

        for field in ("title", "subtitle", "lead"):
            if not non_empty_text(guide.get(field)):
                problems.append(f"{label}: missing {field}")
        minutes = guide.get("readMinutes")
        if not isinstance(minutes, int) or isinstance(minutes, bool) or not 1 <= minutes <= 60:
            problems.append(f"{label}: readMinutes must be an integer from 1 to 60")

        overview = guide.get("overview")
        if not (isinstance(overview, list) and len(overview) == 2 and all(non_empty_text(x) for x in overview)):
            problems.append(f"{label}: overview must have exactly 2 paragraphs")

        questions = guide.get("questions")
        if not (isinstance(questions, list) and len(questions) == 3):
            problems.append(f"{label}: questions must have exactly 3 items")
        else:
            for question in questions:
                if not isinstance(question, dict) or not non_empty_text(question.get("q")) or not non_empty_text(question.get("a")):
                    problems.append(f"{label}: question item needs q and a")

        sequence = guide.get("sequence")
        if not (isinstance(sequence, list) and 3 <= len(sequence) <= 4):
            problems.append(f"{label}: sequence must have 3..4 steps")
        else:
            for step in sequence:
                if not isinstance(step, dict) or not non_empty_text(step.get("title")) or not non_empty_text(step.get("text")):
                    problems.append(f"{label}: sequence item needs title and text")

        exam = guide.get("exam")
        if not (isinstance(exam, list) and len(exam) == 2 and all(non_empty_text(x) for x in exam)):
            problems.append(f"{label}: exam must have exactly 2 paragraphs")
        memory = guide.get("memory")
        if not (isinstance(memory, list) and 3 <= len(memory) <= 4 and all(non_empty_text(x) for x in memory)):
            problems.append(f"{label}: memory must have 3..4 items")
        guides.append(guide)

    covered_modules = {guide.get("moduleId") for guide in guides}
    for module_id, (_, module) in module_by_id.items():
        if module_id not in covered_modules:
            problems.append(
                f"module guide coverage: {module_id} ({module['name']}) has no guide"
            )

    return guides, problems


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--allow-incomplete", action="store_true", help="do not fail on missing coverage / missing question files")
    args = parser.parse_args()

    subjects = build_subjects()
    questions, problems = read_questions(subjects)
    lectures, lecture_problems = read_lectures(subjects, questions)
    problems.extend(lecture_problems)
    guides, guide_problems = read_module_guides(subjects)
    problems.extend(guide_problems)

    if args.allow_incomplete:
        coverage_prefixes = ("point ", "lecture coverage: ", "module guide coverage: ")
        coverage_problems = [p for p in problems if p.startswith(coverage_prefixes)]
        hard_problems = [p for p in problems if not p.startswith(coverage_prefixes)]
        if hard_problems:
            print("Question data problems:", file=sys.stderr)
            for p in hard_problems:
                print(" -", p, file=sys.stderr)
            return 1
        if coverage_problems:
            print(f"Coverage warning: {len(coverage_problems)} missing coverage items")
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
            "lectureCount": len(lectures),
            "guideCount": len(guides),
            "questionTypes": dict(type_counts),
            "questionsBySubject": dict(subject_counts),
        },
        "subjects": subjects,
        "questions": questions,
        "lectures": lectures,
        "moduleGuides": guides,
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
    print(f"Lectures: {len(lectures)}; Module guides: {len(guides)}")
    if problems and args.allow_incomplete:
        print(f"Warnings: {len(problems)}")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

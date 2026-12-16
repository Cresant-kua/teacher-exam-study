from __future__ import annotations

import json
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
DATA_DIR = ROOT / "data"
TEMPLATE_PATH = ROOT / "preview" / "template.html"
OUTPUT_PATH = ROOT / "preview" / "knowledge-system-preview.html"
PLACEHOLDER = "__KNOWLEDGE_DATA__"

REQUIRED_POINT_FIELDS = {"name", "req", "types", "core", "tip"}


def validate_subject(subject: dict, expected_code: str) -> dict:
    for field in ("id", "code", "short", "name", "fullName", "score", "duration", "examRows", "weightNote", "modules"):
        if field not in subject:
            raise ValueError(f"{expected_code}: missing subject field {field}")
    if subject["code"] != expected_code:
        raise ValueError(f"expected code {expected_code}, got {subject['code']}")
    points = 0
    chapters = 0
    for module in subject["modules"]:
        for field in ("id", "name", "weight", "intent", "chapters"):
            if field not in module:
                raise ValueError(f"{expected_code}/{module.get('name')}: missing module field {field}")
        for chapter in module["chapters"]:
            chapters += 1
            for point in chapter["points"]:
                points += 1
                missing = REQUIRED_POINT_FIELDS - set(point)
                if missing:
                    raise ValueError(f"{expected_code}/{point.get('name')}: missing point fields {sorted(missing)}")
                if not point["core"]:
                    raise ValueError(f"{expected_code}/{point['name']}: core is empty")
    return {
        "code": subject["code"],
        "modules": len(subject["modules"]),
        "chapters": chapters,
        "points": points,
    }


def main() -> None:
    subjects = []
    for filename, code in (("k1.json", "301"), ("k2.json", "302"), ("k3.json", "403")):
        subject = json.loads((DATA_DIR / filename).read_text(encoding="utf-8"))
        subjects.append(subject)
        print(validate_subject(subject, code))

    total = {
        "subjects": len(subjects),
        "modules": sum(len(subject["modules"]) for subject in subjects),
        "chapters": sum(len(module["chapters"]) for subject in subjects for module in subject["modules"]),
        "points": sum(
            len(chapter["points"])
            for subject in subjects
            for module in subject["modules"]
            for chapter in module["chapters"]
        ),
    }
    payload = {"meta": {"version": "0.2", "generatedAt": "2026.12", **total}, "subjects": subjects}
    data_json = json.dumps(payload, ensure_ascii=False, separators=(",", ":")).replace("<", "\\u003c")

    template = TEMPLATE_PATH.read_text(encoding="utf-8")
    if template.count(PLACEHOLDER) != 1:
        raise RuntimeError(f"template must contain exactly one {PLACEHOLDER} placeholder")
    html = template.replace(PLACEHOLDER, data_json)
    OUTPUT_PATH.parent.mkdir(parents=True, exist_ok=True)
    OUTPUT_PATH.write_text(html, encoding="utf-8")
    print(f"wrote {OUTPUT_PATH} ({OUTPUT_PATH.stat().st_size:,} bytes)")
    print(f"totals: {total}")


if __name__ == "__main__":
    main()

import argparse
import csv
import json
import os
import re
import shutil
import subprocess
import sys
import tempfile
from collections import defaultdict

from PIL import Image, ImageOps


MIN_CONFIDENCE = 50
MAX_VALUE_DISTANCE = 150
OCR_CROP_WINDOWS = ((0.06, 0.28), (0.14, 0.36))
FIELD_ALIASES = {
    "eodId": ("current eod id", "eod id"),
    "mainEodState": ("main eod state",),
    "subEodState": ("sub eod state",),
    "totalProcessCount": ("total process count",),
    "successfulProcessCount": (
        "success process count",
        "successful process count",
    ),
    "errorProcessCount": ("error process count",),
}
COUNT_FIELDS = {
    "eodId",
    "totalProcessCount",
    "successfulProcessCount",
    "errorProcessCount",
}


def normalize(text):
    return " ".join(re.findall(r"[a-z0-9]+", text.lower()))


def parse_tsv(tsv_text):
    grouped = defaultdict(list)
    reader = csv.DictReader(tsv_text.splitlines(), delimiter="\t")

    for row in reader:
        text = (row.get("text") or "").strip()
        try:
            confidence = float(row.get("conf", "-1"))
            left = int(row.get("left", "0"))
            top = int(row.get("top", "0"))
            width = int(row.get("width", "0"))
            height = int(row.get("height", "0"))
            line_key = (
                row.get("page_num"),
                row.get("block_num"),
                row.get("par_num"),
                row.get("line_num"),
            )
        except (TypeError, ValueError):
            continue

        if not text or confidence < 0:
            continue

        grouped[line_key].append(
            {
                "text": text,
                "confidence": confidence,
                "left": left,
                "top": top,
                "width": width,
                "height": height,
            }
        )

    return [
        sorted(words, key=lambda word: word["left"])
        for words in grouped.values()
    ]


def find_label(words, aliases):
    texts = [normalize(word["text"]) for word in words]
    for alias in aliases:
        target = alias.split()
        for start in range(len(texts) - len(target) + 1):
            if texts[start : start + len(target)] == target:
                label_words = words[start : start + len(target)]
                return {
                    "left": min(word["left"] for word in label_words),
                    "right": max(
                        word["left"] + word["width"] for word in label_words
                    ),
                    "top": min(word["top"] for word in label_words),
                    "bottom": max(
                        word["top"] + word["height"] for word in label_words
                    ),
                    "confidence": min(
                        word["confidence"] for word in label_words
                    ),
                }
    return None


def is_valid_value(field, text):
    if field in COUNT_FIELDS:
        return bool(re.fullmatch(r"\d+", text))
    return bool(re.fullmatch(r"[A-Za-z0-9_/-]+", text))


def extract_field(lines, field, aliases, min_confidence):
    labels = []
    for line_index, words in enumerate(lines):
        label = find_label(words, aliases)
        if label:
            labels.append((line_index, label))

    for label_line_index, label in labels:
        candidates = []

        for line_index, words in enumerate(lines):
            for word in words:
                if not is_valid_value(field, word["text"]):
                    continue

                vertical_distance = word["top"] - label["bottom"]
                if vertical_distance < 0 or vertical_distance > MAX_VALUE_DISTANCE:
                    continue

                word_center = word["left"] + word["width"] / 2
                label_center = (label["left"] + label["right"]) / 2
                horizontal_padding = max(
                    60, (label["right"] - label["left"]) * 0.75
                )
                if abs(word_center - label_center) > horizontal_padding:
                    continue

                line_penalty = 0 if line_index == label_line_index else 1
                candidates.append(
                    (
                        vertical_distance,
                        line_penalty,
                        abs(word_center - label_center),
                        word,
                    )
                )

        if not candidates:
            return {"value": None, "confidence": None}

        candidate = min(candidates, key=lambda item: item[:3])[3]
        confidence = min(label["confidence"], candidate["confidence"])
        if confidence < min_confidence:
            return {"value": None, "confidence": round(confidence, 1)}

        value = candidate["text"]
        if field in COUNT_FIELDS:
            value = int(value)
        return {"value": value, "confidence": round(confidence, 1)}

    return {"value": None, "confidence": None}


def extract_fields(tsv_text, min_confidence=MIN_CONFIDENCE):
    lines = parse_tsv(tsv_text)
    results = {
        field: extract_field(lines, field, aliases, min_confidence)
        for field, aliases in FIELD_ALIASES.items()
    }

    fields = {name: result["value"] for name, result in results.items()}
    confidences = {
        name: result["confidence"] for name, result in results.items()
    }
    return {
        "fields": fields,
        "confidence": confidences,
        "errorProcessCount": fields["errorProcessCount"],
    }


def locate_tesseract():
    configured = os.environ.get("TESSERACT_CMD")
    if configured:
        return configured
    discovered = shutil.which("tesseract")
    if discovered:
        return discovered
    windows_default = r"C:\Program Files\Tesseract-OCR\tesseract.exe"
    if os.path.isfile(windows_default):
        return windows_default
    return None


def preprocess_image(image, top_fraction, bottom_fraction):
    width, height = image.size
    top = round(height * top_fraction)
    bottom = round(height * bottom_fraction)
    dashboard = image.crop((0, top, width, max(top + 1, bottom)))
    target_width = min(3200, max(1800, dashboard.width * 2))
    target_height = max(
        1, round(dashboard.height * target_width / dashboard.width)
    )
    dashboard = ImageOps.autocontrast(dashboard.convert("L"), cutoff=1)
    return dashboard.resize(
        (target_width, target_height), Image.Resampling.LANCZOS
    )


def merge_extractions(extractions):
    fields = {}
    confidences = {}
    conflicts = []

    for field in FIELD_ALIASES:
        candidates = [
            (result["confidence"][field], result["fields"][field])
            for result in extractions
            if result["fields"][field] is not None
            and result["confidence"][field] is not None
        ]
        values = {value for _, value in candidates}
        if len(values) > 1:
            fields[field] = None
            confidences[field] = max(score for score, _ in candidates)
            conflicts.append(field)
        elif candidates:
            confidence, value = max(candidates, key=lambda item: item[0])
            fields[field] = value
            confidences[field] = confidence
        else:
            fields[field] = None
            available_confidences = [
                result["confidence"][field]
                for result in extractions
                if result["confidence"][field] is not None
            ]
            confidences[field] = (
                max(available_confidences) if available_confidences else None
            )

    return {
        "fields": fields,
        "confidence": confidences,
        "errorProcessCount": fields["errorProcessCount"],
        "conflicts": conflicts,
    }


def run_ocr(image_path, tesseract_command):
    prepared_path = None
    try:
        with tempfile.NamedTemporaryFile(suffix=".png", delete=False) as handle:
            prepared_path = handle.name

        extractions = []
        with Image.open(image_path) as source:
            image = ImageOps.exif_transpose(source).convert("RGB")
            for top_fraction, bottom_fraction in OCR_CROP_WINDOWS:
                preprocess_image(
                    image, top_fraction, bottom_fraction
                ).save(prepared_path, format="PNG")
                process = subprocess.run(
                    [
                        tesseract_command,
                        prepared_path,
                        "stdout",
                        "tsv",
                        "--psm",
                        "11",
                    ],
                    check=False,
                    capture_output=True,
                    text=True,
                    encoding="utf-8",
                    errors="replace",
                    timeout=120,
                )
                if process.returncode != 0:
                    detail = (
                        process.stderr.strip()
                        or "Tesseract returned a non-zero exit code"
                    )
                    raise RuntimeError(detail)
                extractions.append(extract_fields(process.stdout))

        return merge_extractions(extractions)
    finally:
        if prepared_path and os.path.exists(prepared_path):
            os.remove(prepared_path)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("image_path")
    args = parser.parse_args()

    if not os.path.isfile(args.image_path):
        raise FileNotFoundError("Screenshot file does not exist")

    tesseract_command = locate_tesseract()
    if not tesseract_command:
        raise RuntimeError(
            "Tesseract was not found. Install Tesseract OCR or set TESSERACT_CMD."
        )

    result = run_ocr(args.image_path, tesseract_command)
    print(json.dumps(result, ensure_ascii=True))


if __name__ == "__main__":
    try:
        main()
    except Exception as error:
        print(f"OCR extraction failed: {error}", file=sys.stderr)
        sys.exit(1)

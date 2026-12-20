import os
import sys
import tempfile
import unittest
from PIL import Image, ImageDraw, ImageFont

sys.path.insert(
    0, os.path.join(os.path.dirname(__file__), "..", "src", "ocr")
)

from extractor import (
    extract_error_count_at_position,
    extract_fields,
    locate_tesseract,
    run_ocr,
)


def word(
    text,
    left,
    top,
    confidence=96,
    width=None,
    line=1,
):
    if width is None:
        width = max(len(text) * 9, 8)
    return (
        f"5\t1\t1\t1\t{line}\t1\t{left}\t{top}\t{width}\t18\t"
        f"{confidence}\t{text}"
    )


def tsv(*rows):
    header = (
        "level\tpage_num\tblock_num\tpar_num\tline_num\tword_num\tleft\t"
        "top\twidth\theight\tconf\ttext"
    )
    return "\n".join([header, *rows])


class ExtractorTests(unittest.TestCase):
    def test_extracts_zero_error_count_below_label(self):
        result = extract_fields(
            tsv(
                word("Error", 200, 30, line=1),
                word("Process", 250, 30, line=1),
                word("Count", 315, 30, line=1),
                word("0", 260, 55, line=2),
            )
        )

        self.assertEqual(result["errorProcessCount"], 0)
        self.assertGreaterEqual(
            result["confidence"]["errorProcessCount"], 50
        )

    def test_extracts_nonzero_error_count(self):
        result = extract_fields(
            tsv(
                word("Error", 200, 30, line=1),
                word("Process", 250, 30, line=1),
                word("Count", 315, 30, line=1),
                word("3", 260, 55, line=2),
            )
        )

        self.assertEqual(result["errorProcessCount"], 3)

    def test_extracts_dashboard_fields_below_their_labels(self):
        labels = [
            ("Current", 20),
            ("EOD", 95),
            ("ID", 140),
            ("Main", 300),
            ("EOD", 355),
            ("State", 400),
            ("Sub", 560),
            ("EOD", 600),
            ("State", 650),
            ("Total", 820),
            ("Process", 870),
            ("Count", 945),
            ("Success", 1080),
            ("Process", 1155),
            ("Count", 1230),
            ("Error", 1400),
            ("Process", 1450),
            ("Count", 1525),
        ]
        rows = [
            word(text, left, 30, line=1)
            for text, left in labels
        ]
        rows.extend(
            [
                word("12345", 20, 65, line=2),
                word("INIT", 300, 65, line=2),
                word("COMP", 560, 65, line=2),
                word("7", 820, 65, line=2),
                word("7", 1080, 65, line=2),
                word("0", 1400, 65, line=2),
            ]
        )
        result = extract_fields(tsv(*rows))

        self.assertEqual(result["fields"]["eodId"], 12345)
        self.assertEqual(result["fields"]["mainEodState"], "INIT")
        self.assertEqual(result["fields"]["subEodState"], "COMP")
        self.assertEqual(result["fields"]["totalProcessCount"], 7)
        self.assertEqual(result["fields"]["successfulProcessCount"], 7)
        self.assertEqual(result["errorProcessCount"], 0)

    def test_missing_error_count_remains_unknown(self):
        result = extract_fields(
            tsv(
                word("Success", 20, 30),
                word("Process", 85, 30),
                word("Count", 150, 30),
                word("7", 90, 55, line=2),
            )
        )

        self.assertIsNone(result["errorProcessCount"])

    def test_low_confidence_error_count_remains_unknown(self):
        result = extract_fields(
            tsv(
                word("Error", 200, 30, line=1),
                word("Process", 250, 30, line=1),
                word("Count", 315, 30, line=1),
                word("0", 260, 55, confidence=20, line=2),
            )
        )

        self.assertIsNone(result["errorProcessCount"])
        self.assertLess(result["confidence"]["errorProcessCount"], 50)

    def test_position_fallback_extracts_zero_and_one_from_error_count_column(self):
        for value in ("0", "1"):
            result = extract_error_count_at_position(
                tsv(word(value, 896, 385, confidence=92)),
                image_size=(1280, 640),
                crop_top=64,
            )

            self.assertEqual(result["value"], int(value))
            self.assertEqual(result["confidence"], 92)

    def test_position_fallback_rejects_values_outside_error_count_column(self):
        result = extract_error_count_at_position(
            tsv(word("0", 120, 385, confidence=92)),
            image_size=(1280, 640),
            crop_top=64,
        )

        self.assertIsNone(result)

    def test_position_fallback_rejects_ambiguous_values(self):
        result = extract_error_count_at_position(
            tsv(
                word("0", 896, 385, confidence=92),
                word("1", 900, 390, confidence=93, line=2),
            ),
            image_size=(1280, 640),
            crop_top=64,
        )

        self.assertIsNone(result)

    @unittest.skipUnless(locate_tesseract(), "Tesseract OCR is not installed")
    def test_preprocessed_synthetic_dashboard_extracts_error_counts(self):
        font = ImageFont.load_default()

        for expected_count in (0, 1):
            image = Image.new("RGB", (1600, 795), "white")
            draw = ImageDraw.Draw(image)
            fields = [
                ("Current EOD ID", "12345", 30, 165),
                ("Main EOD State", "INIT", 615, 165),
                ("Sub EOD State", "COMP", 810, 165),
                ("Total Process Count", "7", 1200, 165),
                ("Success Process Count", "7", 30, 215),
                ("Error Process Count", str(expected_count), 225, 215),
            ]
            for label, value, left, top in fields:
                draw.text((left, top), label, fill="#666666", font=font)
                draw.text((left, top + 20), value, fill="#333333", font=font)

            with tempfile.NamedTemporaryFile(
                suffix=".png", delete=False
            ) as handle:
                image_path = handle.name
            try:
                image.save(image_path)
                result = run_ocr(image_path, locate_tesseract())
            finally:
                os.remove(image_path)

            self.assertEqual(result["errorProcessCount"], expected_count)
            self.assertGreaterEqual(
                result["confidence"]["errorProcessCount"], 50
            )


if __name__ == "__main__":
    unittest.main()

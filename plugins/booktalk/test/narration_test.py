import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1] / "app"))
from narrate_review import paragraphs, spoken_parts


class NarrationTest(unittest.TestCase):
    def test_copy_block_preserves_title_and_paragraph_order(self):
        self.assertEqual(
            paragraphs("```markdown\n# 제목\n\n첫 문장입니다.\n\n**둘째 문장**입니다.\n```"),
            ["제목", "첫 문장입니다.", "둘째 문장입니다."],
        )

    def test_dates_and_chapter_numbers_are_pronounced(self):
        self.assertEqual(
            list(spoken_parts("2025년 7월 25일에 쓴 14장 『책』입니다.")),
            ["이천이십오 년 칠 월 이십오 일에 쓴 십사 장 책입니다."],
        )

    def test_copy_block_with_a_longer_fence_keeps_quoted_markdown(self):
        self.assertEqual(
            paragraphs("````markdown\n# 제목\n\n`작은 문`이 나왔다.\n\n마지막 문장이다.\n````"),
            ["제목", "작은 문이 나왔다.", "마지막 문장이다."],
        )

    def test_long_passage_is_split_without_losing_words(self):
        sentence = "가나다라 " * 125 + "마지막입니다."
        parts = list(spoken_parts(sentence))
        self.assertGreater(len(parts), 1)
        self.assertTrue(all(len(part) <= 250 for part in parts))
        self.assertEqual(" ".join(parts), " ".join(sentence.split()))

    def test_decorative_section_has_no_pronunciation(self):
        self.assertEqual(list(spoken_parts("『』—")), [])


if __name__ == "__main__":
    unittest.main()

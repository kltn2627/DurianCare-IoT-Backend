import unittest
from io import BytesIO

from PIL import Image

from app.services.material_label import LabelImageError, LabelUnreadableError, parse_label, prepare_image


class MaterialLabelTest(unittest.TestCase):
    def test_parses_fenced_json_and_drops_unknown_values(self):
        result = parse_label('```json\n{"productName":" Thuốc  A ","category":"WEIRD","manufacturer":null,'
                             '"activeIngredients":[{"name":"Mancozeb","concentration":80,"concentrationUnit":"%"},'
                             '{"name":null},{"name":"X","concentration":"abc"}]}\n```')
        self.assertEqual(result, {"productName": "Thuốc A", "activeIngredients": [
            {"name": "Mancozeb", "concentration": 80, "concentrationUnit": "%"}, {"name": "X"}]})

    def test_unreadable_label_is_an_error(self):
        for answer in ("", "no json", '{"productName": null}', "{broken}"):
            with self.assertRaises(LabelUnreadableError):
                parse_label(answer)

    def test_image_is_checked_and_reduced(self):
        with self.assertRaises(LabelImageError):
            prepare_image(b"not an image")
        source = BytesIO()
        Image.new("RGB", (4000, 1000)).save(source, "PNG")
        with Image.open(BytesIO(prepare_image(source.getvalue()))) as image:
            self.assertEqual(image.size, (1600, 400))


if __name__ == "__main__":
    unittest.main()

import unittest

from PIL import Image, ImageDraw

from app.services.disease_classifier import DoubleModelDiseaseClassifier


class LeafColorGateTest(unittest.TestCase):
    def setUp(self) -> None:
        self.classifier = DoubleModelDiseaseClassifier.__new__(DoubleModelDiseaseClassifier)

    def _frame(self, background, wall) -> Image.Image:
        image = Image.new("RGB", (320, 240), background)
        ImageDraw.Draw(image).rectangle((220, 0, 320, 240), fill=wall)
        return image

    def test_rejects_a_ceiling_tinted_green_by_a_dim_room(self) -> None:
        ceiling = self._frame((52, 72, 48), (90, 130, 88))

        self.assertGreaterEqual(self.classifier._vegetation_fraction(ceiling), 0.12)
        self.assertFalse(self.classifier._image_has_leaf_color(ceiling))

    def test_keeps_a_leaf_under_the_same_tint(self) -> None:
        image = self._frame((52, 72, 48), (90, 130, 88))
        ImageDraw.Draw(image).ellipse((30, 40, 190, 200), fill=(45, 95, 18))

        self.assertTrue(self.classifier._image_has_leaf_color(image))

    def test_keeps_a_leaf_in_neutral_light(self) -> None:
        image = self._frame((170, 170, 170), (235, 235, 235))
        ImageDraw.Draw(image).ellipse((30, 40, 190, 200), fill=(70, 130, 40))

        self.assertTrue(self.classifier._image_has_leaf_color(image))


if __name__ == "__main__":
    unittest.main()

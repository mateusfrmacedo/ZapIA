import json
import os
from pathlib import Path
import subprocess
import sys
import tempfile
import unittest
from unittest.mock import patch
from PIL import Image, ImageOps
from worker import remove_background, UserError

MODEL = Path(os.environ.get("REMBG_TEST_MODEL", "missing-model.onnx"))
FIXTURE = Path(__file__).parent / "tests/animal.jpg"


class WorkerTests(unittest.TestCase):
    def test_rejects_invalid_data_before_inference(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "input"; source.write_bytes(b"not an image")
            with self.assertRaises(UserError): remove_background(source, Path(folder) / "output.png", MODEL)

    def test_rejects_missing_model_without_downloading(self):
        with tempfile.TemporaryDirectory() as folder, patch("urllib.request.urlopen", side_effect=AssertionError("No network")):
            with self.assertRaisesRegex(UserError, "modelo"):
                remove_background(FIXTURE, Path(folder) / "output.png", Path(folder) / "missing.onnx")

    def test_rejects_animated_images(self):
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "animated.png"
            Image.new("RGB", (20, 20), "red").save(source, save_all=True, append_images=[Image.new("RGB", (20, 20), "blue")], duration=100, loop=0)
            with self.assertRaisesRegex(UserError, "estática"):
                remove_background(source, Path(folder) / "output.png", MODEL)

    @unittest.skipUnless(MODEL.is_file(), "requires bundled U2Net model")
    def test_real_rembg_removes_background_offline_preserving_size_and_foreground(self):
        with tempfile.TemporaryDirectory() as folder, patch("socket.socket.connect", side_effect=AssertionError("Runtime must stay offline")):
            output = Path(folder) / "result.png"
            remove_background(FIXTURE, output, MODEL)
            with Image.open(output) as result, Image.open(FIXTURE) as original:
                self.assertEqual(result.format, "PNG"); self.assertEqual(result.mode, "RGBA")
                original = ImageOps.exif_transpose(original).convert("RGB")
                self.assertEqual(result.size, original.size)
                hist = result.getchannel("A").histogram()
                self.assertGreater(hist[0], 100); self.assertGreater(hist[255], 100)
                foreground = next((x, y) for y in range(0, result.height, 4) for x in range(0, result.width, 4) if result.getpixel((x, y))[3] == 255)
                self.assertEqual(result.getpixel(foreground)[:3], original.getpixel(foreground))
                partial = original.convert("RGBA"); partial.putalpha(128)
                transparent_input = Path(folder) / "partial.png"; partial.save(transparent_input)
            remove_background(transparent_input, output, MODEL)
            with Image.open(output) as result: self.assertEqual(result.getchannel("A").getextrema(), (0, 128))

    @unittest.skipUnless(MODEL.is_file(), "requires bundled U2Net model")
    def test_real_cli_returns_json_and_png(self):
        with tempfile.TemporaryDirectory() as folder:
            output = Path(folder) / "output.png"
            response = subprocess.check_output([sys.executable, str(Path(__file__).with_name("worker.py")), "--input", str(FIXTURE), "--output", str(output), "--model", str(MODEL)], env={**os.environ, "NUMBA_DISABLE_JIT": "1"}, timeout=90)
            self.assertEqual(json.loads(response), {"ok": True})
            with Image.open(output) as image: self.assertEqual(image.getchannel("A").getextrema(), (0, 255))


if __name__ == "__main__": unittest.main()

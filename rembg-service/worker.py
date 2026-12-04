"""Offline rembg worker. No remote image URLs or automatic model downloads."""
import argparse
import json
import os
from pathlib import Path
import sys
import warnings
from model import valid_model

MAX_BYTES = 20 * 1024 * 1024
MAX_PIXELS = 40_000_000
MAX_OUTPUT_BYTES = 100 * 1024 * 1024


class UserError(Exception): pass


def remove_background(source: Path, output: Path, model: Path) -> None:
    from PIL import Image, ImageOps, ImageChops, UnidentifiedImageError
    Image.MAX_IMAGE_PIXELS = MAX_PIXELS
    if not source.is_file() or not 0 < source.stat().st_size <= MAX_BYTES:
        raise UserError("Envie uma imagem JPEG, PNG ou WebP de até 20 MB.")
    try:
        with warnings.catch_warnings():
            warnings.simplefilter("error", Image.DecompressionBombWarning)
            with Image.open(source) as original:
                if original.format not in ("JPEG", "PNG", "WEBP") or original.width * original.height > MAX_PIXELS or getattr(original, "n_frames", 1) != 1:
                    raise UserError("Envie uma foto estática JPEG, PNG ou WebP de até 40 megapixels.")
                original.load()
                image = ImageOps.exif_transpose(original).convert("RGBA")
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError, Image.DecompressionBombWarning, ValueError) as error:
        raise UserError("Não consegui abrir essa imagem. Envie outra foto JPEG, PNG ou WebP.") from error
    if not valid_model(model):
        raise UserError("O modelo de remoção de fundo está ausente ou inválido. Reinstale a versão completa do ZapIA.")
    import onnxruntime as ort
    from rembg import remove
    from rembg.sessions.u2net import U2netSession

    class LocalU2NetSession(U2netSession):
        @classmethod
        def download_models(cls, *args, **kwargs): return str(model)

    options = ort.SessionOptions()
    options.intra_op_num_threads = 2
    options.inter_op_num_threads = 1
    session = LocalU2NetSession("u2net", options, providers=["CPUExecutionProvider"])
    result = remove(image.convert("RGB"), session=session).convert("RGBA")
    # Preserve transparency that was already present in the original image.
    result.putalpha(ImageChops.multiply(result.getchannel("A"), image.getchannel("A")))
    result.save(output, format="PNG")
    if not 0 < output.stat().st_size <= MAX_OUTPUT_BYTES:
        output.unlink(missing_ok=True)
        raise UserError("O PNG ficou muito grande. Tente uma imagem menor.")


def main():
    parser = argparse.ArgumentParser()
    for field in ("input", "output", "model"): parser.add_argument("--" + field, required=True)
    args = parser.parse_args()
    try:
        remove_background(Path(args.input), Path(args.output), Path(args.model))
        print(json.dumps({"ok": True}))
    except UserError as error:
        print(json.dumps({"ok": False, "message": str(error)}, ensure_ascii=False))
    except Exception as error:
        print(str(error), file=sys.stderr)
        print(json.dumps({"ok": False, "message": "Não consegui remover o fundo dessa imagem. Tente outra foto; se persistir, reinstale a versão completa do ZapIA."}, ensure_ascii=False))


if __name__ == "__main__": main()

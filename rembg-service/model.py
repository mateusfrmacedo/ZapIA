from pathlib import Path
import hashlib
import urllib.request

MODEL_URL = "https://github.com/danielgatis/rembg/releases/download/v0.0.0/u2net.onnx"
MODEL_MD5 = "60024c5c889badc19c04ad937298a77b"


def valid_model(path: Path) -> bool:
    if not path.is_file(): return False
    checksum = hashlib.md5()
    with path.open("rb") as file:
        for block in iter(lambda: file.read(1024 * 1024), b""): checksum.update(block)
    return checksum.hexdigest() == MODEL_MD5


def prepare_model(folder: Path) -> Path:
    folder.mkdir(parents=True, exist_ok=True)
    target = folder / "u2net.onnx"
    if valid_model(target): return target
    temporary = folder / "u2net.onnx.part"
    try:
        with urllib.request.urlopen(MODEL_URL, timeout=60) as response, temporary.open("wb") as file:
            while block := response.read(1024 * 1024): file.write(block)
        if not valid_model(temporary): raise RuntimeError("Checksum do modelo U2Net inválido.")
        temporary.replace(target)
    finally:
        temporary.unlink(missing_ok=True)
    return target


if __name__ == "__main__":
    import sys
    print(prepare_model(Path(sys.argv[1])))

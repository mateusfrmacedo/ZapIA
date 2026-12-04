import contextlib
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import struct
import tempfile
import threading
import unittest
from unittest.mock import patch

from worker import validate_source, validate_public_request, UserError, download_video, prepare_output, probe_media, MAX_BYTES


class PolicyTests(unittest.TestCase):
    def test_accepts_supported_video_links(self):
        for url in ("https://www.youtube.com/watch?v=abc", "https://youtu.be/abc", "https://www.instagram.com/reel/abc/", "https://www.tiktok.com/@user/video/123", "https://vm.tiktok.com/abc/", "https://x.com/user/status/123", "https://vimeo.com/123", "https://www.facebook.com/reel/123"):
            validate_source(url)

    def test_rejects_local_files_profiles_playlists_and_open_redirect_pages(self):
        for url in ("file:///etc/passwd", "http://youtube.com/watch?v=abc", "https://localhost/video.mp4", "https://127.0.0.1", "https://www.youtube.com.evil.test/watch?v=abc", "https://www.youtube.com/redirect?q=http://localhost", "https://youtube.com/playlist?list=abc", "https://instagram.com/user", "https://l.facebook.com/l.php?u=http://localhost", "https://user:pass@youtube.com/watch?v=abc"):
            with self.assertRaises(UserError, msg=url): validate_source(url)

    def test_rejects_private_dns_addresses_for_media_requests(self):
        with patch("socket.getaddrinfo", return_value=[(2, 1, 6, "", ("127.0.0.1", 443))]):
            with self.assertRaises(UserError): validate_public_request("https://cdn.example/video.mp4")


@unittest.skipUnless(importlib.util.find_spec("yt_dlp") and os.environ.get("DOWNLOAD_TEST_FFMPEG"), "requires packaged yt-dlp and FFmpeg")
class RealDownloadTests(unittest.TestCase):
    def test_actual_yt_dlp_preserves_file_bytes_and_audio(self):
        import yt_dlp
        with tempfile.TemporaryDirectory() as root:
            root = Path(root); original = root / "original.mp4"
            ffmpeg = os.environ["DOWNLOAD_TEST_FFMPEG"]; ffprobe = os.environ["DOWNLOAD_TEST_FFPROBE"]
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=160x120:r=12:d=2", "-f", "lavfi", "-i", "sine=frequency=440:duration=2", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", "-shortest", str(original)], check=True)
            class QuietHandler(SimpleHTTPRequestHandler):
                def __init__(self, *args, **kwargs): super().__init__(*args, directory=str(root), **kwargs)
                def log_message(self, *args): pass
            server = ThreadingHTTPServer(("127.0.0.1", 0), QuietHandler)
            thread = threading.Thread(target=server.serve_forever, daemon=True); thread.start()
            try:
                progress = []
                # Inject only the test fixture's local transport; the production CLI never accepts local URLs.
                with patch("worker.validate_public_request", lambda _: None):
                    result = download_video(f"http://127.0.0.1:{server.server_port}/original.mp4", root / "job", ffmpeg, ffprobe, os.environ.get("DOWNLOAD_TEST_NODE", "node"), report=progress.append, validator=lambda _: None)
                output = Path(result["path"])
                self.assertEqual(hashlib.sha256(original.read_bytes()).digest(), hashlib.sha256(output.read_bytes()).digest())
                streams = json.loads(subprocess.check_output([ffprobe, "-v", "error", "-show_streams", "-of", "json", str(output)]))["streams"]
                self.assertTrue(any(s["codec_type"] == "audio" for s in streams))
                self.assertTrue(any(p["event"] == "progress" for p in progress))
                self.assertEqual(result["event"], "result")
                for media_format in ("mp4", "mov", "m4a", "mp3"):
                    with patch("worker.validate_public_request", lambda _: None):
                        selected = download_video(f"http://127.0.0.1:{server.server_port}/original.mp4", root / ("job-" + media_format), ffmpeg, ffprobe, os.environ.get("DOWNLOAD_TEST_NODE", "node"), report=progress.append, validator=lambda _: None, media_format=media_format, resolution="720", delivery="chat" if media_format == "mp4" else "document")
                    self.assertEqual(Path(selected["path"]).suffix, "." + media_format)
                    if media_format == "mp4": self.assertTrue(selected["thumbnail"])
                    streams = probe_media(Path(selected["path"]), ffprobe)["streams"]
                    self.assertEqual(any(s["codec_type"] == "video" for s in streams), media_format in ("mp4", "mov"))
            finally:
                server.shutdown(); server.server_close(); thread.join()

    def test_converts_mp4_mov_m4a_mp3_and_preserves_audio_and_video_dimensions(self):
        ffmpeg, ffprobe = os.environ["DOWNLOAD_TEST_FFMPEG"], os.environ["DOWNLOAD_TEST_FFPROBE"]
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "source.mkv"
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x480:r=8:d=1", "-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:v", "mpeg4", "-threads", "1", "-c:a", "libmp3lame", "-shortest", str(source)], check=True)
            for media_format in ("mp4", "mov", "m4a", "mp3"):
                progress = []
                output, metadata = prepare_output(source, ffmpeg, ffprobe, media_format, "360", "document", progress.append)
                self.assertEqual(output.suffix, "." + media_format)
                streams = metadata["streams"]
                self.assertTrue(any(s["codec_type"] == "audio" for s in streams))
                video = next((s for s in streams if s["codec_type"] == "video"), None)
                if media_format in ("mp4", "mov"):
                    self.assertIsNotNone(video); self.assertEqual((video["width"], video["height"]), (480, 360))
                    self.assertEqual(video["codec_name"], "h264")
                else:
                    self.assertIsNone(video)
                self.assertTrue(any(p["phase"] == "convertendo" for p in progress))
            output, metadata = prepare_output(source, ffmpeg, ffprobe, "mov", "best", "chat", lambda _: None)
            self.assertEqual(output.suffix, ".mp4")
            video = next(s for s in metadata["streams"] if s["codec_type"] == "video")
            self.assertEqual((video["width"], video["height"]), (640, 480))

    def test_keeps_portrait_aspect_after_camera_rotation_and_resolution_change(self):
        ffmpeg, ffprobe = os.environ["DOWNLOAD_TEST_FFMPEG"], os.environ["DOWNLOAD_TEST_FFPROBE"]
        with tempfile.TemporaryDirectory() as folder:
            flat, rotated = Path(folder) / "flat.mp4", Path(folder) / "rotated.mp4"
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "testsrc2=s=640x480:r=5:d=1", "-c:v", "libx264", "-threads", "1", str(flat)], check=True)
            # Write an actual camera rotation matrix; -metadata rotate is ignored by newer FFmpeg.
            data = bytearray(flat.read_bytes())
            track = data.index(b"tkhd")
            self.assertEqual(data[track + 4], 0)
            matrix = track + 44
            data[matrix:matrix + 36] = struct.pack(">9i", 0, -65536, 0, 65536, 0, 0, 0, 0, 1073741824)
            rotated.write_bytes(data)
            output, metadata = prepare_output(rotated, ffmpeg, ffprobe, "mp4", "360", "chat", lambda _: None)
            video = next(s for s in metadata["streams"] if s["codec_type"] == "video")
            self.assertEqual((video["width"], video["height"]), (360, 480))

    def test_mp4_copy_does_not_upscale_or_reencode_compatible_source(self):
        ffmpeg, ffprobe = os.environ["DOWNLOAD_TEST_FFMPEG"], os.environ["DOWNLOAD_TEST_FFPROBE"]
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / "source.mp4"
            subprocess.run([ffmpeg, "-v", "error", "-y", "-f", "lavfi", "-i", "color=s=120x160:d=1:r=5", "-f", "lavfi", "-i", "sine=duration=1", "-c:v", "libx264", "-threads", "1", "-c:a", "aac", "-shortest", str(source)], check=True)
            before = hashlib.sha256(source.read_bytes()).digest()
            output, metadata = prepare_output(source, ffmpeg, ffprobe, "mp4", "1080", "document", lambda _: None)
            self.assertEqual(hashlib.sha256(output.read_bytes()).digest(), before)
            video = next(s for s in metadata["streams"] if s["codec_type"] == "video")
            self.assertEqual((video["width"], video["height"]), (120, 160))

    def test_accepts_long_videos_above_old_size_limit_and_up_to_whatsapp_limit(self):
        class FakeYDL:
            def __init__(self, options): self.options = options
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def extract_info(self, *args, **kwargs):
                return {"duration": 7200, "title": "Vídeo de duas horas"}
            def process_ie_result(self, info, download=True):
                output = Path(self.options["outtmpl"].replace("%(ext)s", "mp4"))
                # Sparse fixtures verify actual filesystem sizes without allocating GB of data.
                with output.open("wb") as file: file.truncate(size)
                self.options["progress_hooks"][0]({"status": "finished"})
                return info
        metadata = json.dumps({"format": {"duration": "7200"}, "streams": [{"codec_type": "video"}, {"codec_type": "audio"}]}).encode()
        with tempfile.TemporaryDirectory() as root:
            for index, size in enumerate((300 * 1024 * 1024, MAX_BYTES)):
                with patch("subprocess.check_output", return_value=metadata):
                    result = download_video("https://youtu.be/example", Path(root) / str(index), os.environ["DOWNLOAD_TEST_FFMPEG"], os.environ["DOWNLOAD_TEST_FFPROBE"], "node", ydl_factory=FakeYDL)
                self.assertEqual(result["bytes"], size)
                self.assertEqual(result["duration"], 7200)

    def test_rejects_live_and_oversized_metadata_before_download(self):
        class FakeYDL:
            info = {"is_live": True}
            def __init__(self, options): pass
            def __enter__(self): return self
            def __exit__(self, *args): pass
            def extract_info(self, *args, **kwargs): return self.info
            def process_ie_result(self, *args, **kwargs): raise AssertionError("Must not download")
        with tempfile.TemporaryDirectory() as root:
            for i, info in enumerate(({"is_live": True}, {"filesize": MAX_BYTES + 1}, {"_type": "playlist"})):
                FakeYDL.info = info
                with self.assertRaises(UserError):
                    download_video("https://youtu.be/example", Path(root) / str(i), os.environ["DOWNLOAD_TEST_FFMPEG"], os.environ["DOWNLOAD_TEST_FFPROBE"], "node", ydl_factory=FakeYDL)


if __name__ == "__main__": unittest.main()

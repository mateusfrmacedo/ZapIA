import contextlib
import hashlib
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
import importlib.util
import json
import os
from pathlib import Path
import subprocess
import tempfile
import threading
import unittest
from unittest.mock import patch

from worker import validate_source, validate_public_request, UserError, download_video, MAX_BYTES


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
            finally:
                server.shutdown(); server.server_close(); thread.join()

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

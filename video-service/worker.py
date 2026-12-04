"""One public video per job; stdout is a JSON-lines progress/result protocol."""
from __future__ import annotations

import argparse
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import socket
import sys
from urllib.parse import urlparse

MAX_BYTES = 250 * 1024 * 1024
MAX_SECONDS = 20 * 60
SITES = {
    "youtube.com": r"^/(watch|shorts/[^/]+|live/[^/]+|embed/[^/]+)/?$",
    "www.youtube.com": r"^/(watch|shorts/[^/]+|live/[^/]+|embed/[^/]+)/?$",
    "m.youtube.com": r"^/(watch|shorts/[^/]+|live/[^/]+|embed/[^/]+)/?$",
    "youtu.be": r"^/[A-Za-z0-9_-]+/?$",
    "www.instagram.com": r"^/(p|reel|reels|tv)/[^/]+/?$",
    "instagram.com": r"^/(p|reel|reels|tv)/[^/]+/?$",
    "www.tiktok.com": r"^/(@[^/]+/video/[0-9]+|t/[A-Za-z0-9]+)/?$",
    "tiktok.com": r"^/(@[^/]+/video/[0-9]+|t/[A-Za-z0-9]+)/?$",
    "vm.tiktok.com": r"^/[A-Za-z0-9]+/?$", "vt.tiktok.com": r"^/[A-Za-z0-9]+/?$",
    "x.com": r"^/[^/]+/status/[0-9]+/?$", "www.x.com": r"^/[^/]+/status/[0-9]+/?$",
    "twitter.com": r"^/[^/]+/status/[0-9]+/?$", "www.twitter.com": r"^/[^/]+/status/[0-9]+/?$",
    "vimeo.com": r"^/([0-9]+|channels/[^/]+/[0-9]+|groups/[^/]+/videos/[0-9]+)/?$",
    "www.vimeo.com": r"^/[0-9]+/?$", "player.vimeo.com": r"^/video/[0-9]+/?$",
    "facebook.com": r"^/(watch/?|reel/[0-9]+/?|[^/]+/videos/[0-9]+/?|share/[vr]/[^/]+/?)$",
    "www.facebook.com": r"^/(watch/?|reel/[0-9]+/?|[^/]+/videos/[0-9]+/?|share/[vr]/[^/]+/?)$",
    "m.facebook.com": r"^/(watch/?|reel/[0-9]+/?|[^/]+/videos/[0-9]+/?)$",
    "fb.watch": r"^/[A-Za-z0-9_-]+/?$",
}


class UserError(Exception):
    pass


def validate_source(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme != "https" or parsed.username or parsed.password or parsed.port not in (None, 443):
        raise UserError("Envie um link público HTTPS de um vídeo, sem usuário ou senha.")
    pattern = SITES.get((parsed.hostname or "").lower())
    if not pattern or not re.fullmatch(pattern, parsed.path):
        raise UserError("Envie o link de um vídeo do YouTube, Instagram, TikTok, X/Twitter, Facebook ou Vimeo. Perfis, playlists e outros sites não são aceitos nesta versão.")


def validate_public_request(url: str) -> None:
    parsed = urlparse(url)
    if parsed.scheme not in ("https", "http") or not parsed.hostname or parsed.username or parsed.password:
        raise UserError("O site retornou um endereço de mídia inválido.")
    for record in socket.getaddrinfo(parsed.hostname, parsed.port or (443 if parsed.scheme == "https" else 80), type=socket.SOCK_STREAM):
        address = ipaddress.ip_address(record[4][0].split("%")[0])
        if not address.is_global:
            raise UserError("Links para endereços locais ou redes privadas não são aceitos.")


def emit(event: dict) -> None:
    print(json.dumps(event, ensure_ascii=False), flush=True)


def download_video(url: str, folder: Path, ffmpeg: str, ffprobe: str, node: str,
                   report=emit, validator=validate_source, ydl_factory=None) -> dict:
    validator(url)
    import yt_dlp
    if ydl_factory is None:
        from yt_dlp.networking._urllib import UrllibRH, RedirectHandler

        class PublicUrllibRH(UrllibRH):
            def _create_instance(self, *args, **kwargs):
                opener = super()._create_instance(*args, **kwargs)
                for handler in opener.handlers:
                    if isinstance(handler, RedirectHandler):
                        original = handler.redirect_request
                        def guarded(req, fp, code, msg, headers, newurl, original=original):
                            validate_public_request(newurl)
                            return original(req, fp, code, msg, headers, newurl)
                        handler.redirect_request = guarded
                return opener

        class PublicYoutubeDL(yt_dlp.YoutubeDL):
            def build_request_director(self, handlers, preferences=None):
                return super().build_request_director([PublicUrllibRH])
            def urlopen(self, request):
                validate_public_request(request if isinstance(request, str) else request.url)
                return super().urlopen(request)
        ydl_factory = PublicYoutubeDL
    folder.mkdir(parents=True, exist_ok=True)
    tools = folder / "tools"
    tools.mkdir(exist_ok=True)
    for name, binary in (("ffmpeg", ffmpeg), ("ffprobe", ffprobe)):
        (tools / name).symlink_to(Path(binary).resolve())

    def match(info, *, incomplete=False):
        if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
            raise UserError("Transmissões ao vivo não são aceitas. Envie um vídeo já publicado.")
        duration = info.get("duration")
        if duration is not None and (not math.isfinite(duration) or duration > MAX_SECONDS):
            raise UserError("O limite para baixar é de 20 minutos por vídeo.")
        if info.get("has_drm"):
            raise UserError("Esse vídeo é protegido e não pode ser baixado pelo ZapIA.")
        if (info.get("filesize") or 0) > MAX_BYTES:
            raise UserError("O vídeo ultrapassa o limite de 250 MB. A qualidade não será reduzida automaticamente.")

    def progress(data):
        if sum(p.stat().st_size for p in folder.iterdir() if p.is_file()) > MAX_BYTES:
            raise UserError("O download ultrapassou 250 MB. Tente um vídeo menor.")
        if data.get("status") == "downloading":
            total = data.get("total_bytes") or data.get("total_bytes_estimate")
            downloaded = data.get("downloaded_bytes") or 0
            info = data.get("info_dict") or {}
            report({"event": "progress", "eta": data.get("eta"),
                    "percent": round(downloaded * 100 / total, 1) if total else None,
                    "phase": "áudio" if info.get("vcodec") == "none" else "vídeo"})

    class Logger:
        def debug(self, message): pass
        def info(self, message): pass
        def warning(self, message): print(message, file=sys.stderr)
        def error(self, message): print(message, file=sys.stderr)

    options = {
        "format": "bestvideo+bestaudio/best", "merge_output_format": "mp4/mkv",
        "outtmpl": str(folder / "source.%(ext)s"),
        "ffmpeg_location": str(tools), "js_runtimes": {"node": {"path": node}},
        "remote_components": [], "noplaylist": True, "playlistend": 1,
        "max_filesize": MAX_BYTES,
        "socket_timeout": 15, "retries": 2, "fragment_retries": 2,
        "concurrent_fragment_downloads": 1, "skip_unavailable_fragments": False,
        "cachedir": False, "quiet": True, "noprogress": True,
        "enable_file_urls": False, "continuedl": False, "hls_prefer_native": True,
        "progress_hooks": [progress], "match_filter": match, "logger": Logger(),
        "postprocessor_hooks": [lambda data: report({"event": "progress", "phase": "preparando arquivo", "eta": None, "percent": None}) if data.get("status") == "started" else None],
    }
    with ydl_factory(options) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info or info.get("_type") in ("playlist", "multi_video"):
            raise UserError("Envie o link de um único vídeo, não uma playlist ou coleção.")
        match(info)
        info = ydl.process_ie_result(info, download=True)
    candidates = [p for p in folder.glob("source.*") if p.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".flv", ".avi")]
    if len(candidates) != 1:
        raise UserError("Não foi possível reunir o vídeo e o áudio. Tente outro link.")
    output = candidates[0]
    if not 0 < output.stat().st_size <= MAX_BYTES:
        raise UserError("O arquivo ultrapassa 250 MB. A qualidade não será reduzida automaticamente.")
    import subprocess
    metadata = json.loads(subprocess.check_output([ffprobe, "-v", "error", "-protocol_whitelist", "file,pipe,crypto,data", "-format_whitelist", "mov,matroska,webm,flv,avi,mpegts", "-show_streams", "-show_format", "-of", "json", str(output)], timeout=20))
    if not any(s.get("codec_type") == "video" for s in metadata.get("streams", [])):
        raise UserError("Esse link não contém um vídeo.")
    duration = float(metadata.get("format", {}).get("duration", "nan"))
    if not math.isfinite(duration) or duration <= 0 or duration > MAX_SECONDS:
        raise UserError("O vídeo precisa ter duração conhecida e até 20 minutos.")
    title = re.sub(r'[\\/\x00-\x1f<>:"|?*]', "_", str(info.get("title") or "video")).strip(" .")[:100] or "video"
    return {"event": "result", "path": str(output), "filename": title + output.suffix,
            "bytes": output.stat().st_size, "duration": duration}


def main():
    parser = argparse.ArgumentParser()
    for field in ("url", "folder", "ffmpeg", "ffprobe", "node"):
        parser.add_argument("--" + field, required=True)
    args = parser.parse_args()
    try:
        emit(download_video(args.url, Path(args.folder), args.ffmpeg, args.ffprobe, args.node))
    except UserError as error:
        emit({"event": "error", "message": str(error)})
    except Exception as error:
        print(str(error), file=sys.stderr)
        emit({"event": "error", "message": "O site não permitiu baixar esse vídeo. Confira se o link é público e tente novamente. Alguns sites exigem login ou bloqueiam downloads."})


if __name__ == "__main__":
    main()

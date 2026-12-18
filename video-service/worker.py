"""One public video per job; stdout is a JSON-lines progress/result protocol."""
from __future__ import annotations

import argparse
import base64
import ipaddress
import json
import math
import os
from pathlib import Path
import re
import shutil
import socket
import sys
import subprocess
import tempfile
import time
from urllib.parse import urlparse

# WhatsApp documents: 2 GB. No video-duration limit.
MAX_BYTES = 2_000_000_000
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


def probe_media(output: Path, ffprobe: str) -> dict:
    return json.loads(subprocess.check_output([ffprobe, "-v", "error", "-protocol_whitelist", "file,pipe,crypto,data", "-format_whitelist", "mov,matroska,webm,flv,avi,mpegts,mp3,aac,ogg,wav", "-show_streams", "-show_format", "-of", "json", str(output)], timeout=30))


def prepare_output(source: Path, ffmpeg: str, ffprobe: str, media_format: str, resolution: str,
                   delivery: str, report) -> tuple[Path, dict]:
    metadata = probe_media(source, ffprobe)
    video = next((s for s in metadata.get("streams", []) if s.get("codec_type") == "video"), None)
    audio = next((s for s in metadata.get("streams", []) if s.get("codec_type") == "audio"), None)
    audio_only = media_format in ("m4a", "mp3")
    if audio_only and not audio:
        raise UserError("Esse link não contém áudio para extrair.")
    if not audio_only and not video:
        raise UserError("Esse link não contém um vídeo.")
    duration = float(metadata.get("format", {}).get("duration", "nan"))
    if not math.isfinite(duration) or duration <= 0:
        raise UserError("Não foi possível verificar a duração dessa mídia.")
    if media_format == "original":
        return source, metadata
    # MOV is kept for documents; the chat choice explicitly offers MP4 compatibility.
    target_format = "mp4" if media_format == "mov" and delivery == "chat" else media_format
    resize = None
    if video and not audio_only and resolution != "best":
        width, height = int(video.get("width") or 0), int(video.get("height") or 0)
        if min(width, height) > int(resolution):
            # Evaluate dimensions after FFmpeg applies camera rotation metadata.
            size = int(resolution)
            resize = f"scale=w='if(gte(iw,ih),-2,{size})':h='if(gte(iw,ih),{size},-2)'"
    video_copy = bool(video and video.get("codec_name") == "h264" and not resize and (delivery != "chat" or video.get("pix_fmt") in ("yuv420p", "yuvj420p")))
    audio_copy = bool(audio and audio.get("codec_name") == ("mp3" if target_format == "mp3" else "aac"))
    if source.suffix.lower() == "." + target_format and not resize and (
        (audio_only and not video and audio_copy) or (not audio_only and video_copy and (not audio or audio_copy))
    ):
        return source, metadata
    output = source.parent / ("ready." + target_format)
    command = [ffmpeg, "-v", "error", "-y", "-protocol_whitelist", "file,pipe,crypto,data", "-i", str(source)]
    if audio_only:
        command += ["-map", "0:a:0", "-vn", "-c:a", "copy" if audio_copy else "libmp3lame" if target_format == "mp3" else "aac"]
        if not audio_copy:
            command += ["-b:a", "192k"]
    else:
        command += ["-map", "0:v:0", "-map", "0:a:0?", "-c:v", "copy" if video_copy else "libx264"]
        if not video_copy:
            command += ["-preset", "veryfast", "-crf", "18", "-pix_fmt", "yuv420p", "-threads", "2"]
        if resize:
            command += ["-vf", resize]
        command += ["-c:a", "copy" if audio_copy else "aac"]
        if audio and not audio_copy:
            command += ["-b:a", "192k"]
    if target_format in ("mp4", "mov", "m4a"):
        command += ["-movflags", "+faststart"]
    command += ["-progress", "pipe:1", "-nostats", str(output)]
    report({"event": "progress", "phase": "convertendo", "eta": None, "percent": None})
    started, converted = time.monotonic(), 0.0
    with tempfile.TemporaryFile(mode="w+") as errors:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=errors, text=True)
        try:
            for line in process.stdout:
                key, _, value = line.strip().partition("=")
                if key == "out_time_us":
                    try: converted = max(0.0, float(value) / 1_000_000)
                    except ValueError: pass
                if key == "progress":
                    if output.exists() and output.stat().st_size > MAX_BYTES:
                        raise UserError("O arquivo convertido ultrapassa os 2 GB aceitos pelo WhatsApp. Escolha uma resolução menor.")
                    elapsed = time.monotonic() - started
                    report({"event": "progress", "phase": "convertendo", "percent": min(100, converted / duration * 100),
                            "eta": max(0, duration - converted) * elapsed / converted if converted > 0 else None})
            if process.wait() != 0:
                errors.seek(0); print(errors.read()[-2000:], file=sys.stderr)
                raise UserError("Não foi possível converter para o formato escolhido. Tente outro formato ou link.")
        finally:
            if process.poll() is None:
                process.kill(); process.wait()
            if process.stdout: process.stdout.close()
    if not output.exists() or not 0 < output.stat().st_size <= MAX_BYTES:
        raise UserError("O arquivo convertido ultrapassa os 2 GB aceitos pelo WhatsApp. Escolha uma resolução menor.")
    return output, probe_media(output, ffprobe)


def download_video(url: str, folder: Path, ffmpeg: str, ffprobe: str, node: str,
                   report=emit, validator=validate_source, ydl_factory=None, media_format="original", resolution="best", delivery="document") -> dict:
    validator(url)
    if media_format not in ("original", "mp4", "mov", "m4a", "mp3") or str(resolution) not in ("best", "360", "480", "720", "1080", "1440", "2160") or delivery not in ("document", "chat"):
        raise UserError("Formato, resolução ou envio inválido.")
    audio_only = media_format in ("m4a", "mp3")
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
        source = Path(binary).resolve()
        if os.name == "nt":
            target = tools / (name + ".exe")
            try:
                os.link(source, target)
            except OSError:
                shutil.copy2(source, target)
        else:
            (tools / name).symlink_to(source)

    def match(info, *, incomplete=False):
        if info.get("is_live") or info.get("live_status") in ("is_live", "is_upcoming"):
            raise UserError("Transmissões ao vivo não são aceitas. Envie um vídeo já publicado.")
        if info.get("has_drm"):
            raise UserError("Esse vídeo é protegido e não pode ser baixado pelo ZapIA.")
        if media_format == "original" and (info.get("filesize") or 0) > MAX_BYTES:
            raise UserError("O vídeo ultrapassa os 2 GB aceitos pelo WhatsApp. A qualidade não será reduzida automaticamente.")

    def progress(data):
        if sum(p.stat().st_size for p in folder.iterdir() if p.is_file()) > MAX_BYTES:
            raise UserError("O download ultrapassou os 2 GB aceitos pelo WhatsApp. Tente um vídeo menor.")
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
        "format": "bestaudio/best" if audio_only else "bestvideo+bestaudio/best", "merge_output_format": "mp4/mkv",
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
    if resolution != "best" and not audio_only:
        options["format_sort"] = [f"res:{resolution}"]
    with ydl_factory(options) as ydl:
        info = ydl.extract_info(url, download=False)
        if not info or info.get("_type") in ("playlist", "multi_video"):
            raise UserError("Envie o link de um único vídeo, não uma playlist ou coleção.")
        match(info)
        info = ydl.process_ie_result(info, download=True)
    candidates = [p for p in folder.glob("source.*") if p.suffix.lower() in (".mp4", ".mkv", ".webm", ".mov", ".m4v", ".flv", ".avi", ".m4a", ".mp3", ".aac", ".ogg", ".opus", ".wav")]
    if len(candidates) != 1:
        raise UserError("Não foi possível reunir o vídeo e o áudio. Tente outro link.")
    output = candidates[0]
    if not 0 < output.stat().st_size <= MAX_BYTES:
        raise UserError("O arquivo ultrapassa os 2 GB aceitos pelo WhatsApp. A qualidade não será reduzida automaticamente.")
    output, metadata = prepare_output(output, ffmpeg, ffprobe, media_format, str(resolution), delivery, report)
    duration = float(metadata.get("format", {}).get("duration", "nan"))
    if not math.isfinite(duration) or duration <= 0:
        raise UserError("Não foi possível verificar a duração dessa mídia.")
    title = re.sub(r'[\\/\x00-\x1f<>:"|?*]', "_", str(info.get("title") or "video")).strip(" .")[:100] or "video"
    video = next((stream for stream in metadata.get("streams", []) if stream.get("codec_type") == "video"), None)
    thumbnail = None
    if delivery == "chat" and video:
        try:
            data = subprocess.check_output([ffmpeg, "-v", "error", "-protocol_whitelist", "file,pipe,crypto,data", "-i", str(output), "-frames:v", "1", "-vf", "scale=320:320:force_original_aspect_ratio=decrease", "-threads", "1", "-f", "image2pipe", "-vcodec", "mjpeg", "pipe:1"], timeout=30)
            if len(data) <= 24_000: thumbnail = base64.b64encode(data).decode("ascii")
        except (subprocess.SubprocessError, OSError): pass
    return {"event": "result", "path": str(output), "filename": title + output.suffix,
            "bytes": output.stat().st_size, "duration": duration, "thumbnail": thumbnail,
            "width": video.get("width") if video else None, "height": video.get("height") if video else None}


def main():
    parser = argparse.ArgumentParser()
    for field in ("url", "folder", "ffmpeg", "ffprobe", "node"):
        parser.add_argument("--" + field, required=True)
    parser.add_argument("--format", choices=("original", "mp4", "mov", "m4a", "mp3"), default="original")
    parser.add_argument("--resolution", choices=("best", "360", "480", "720", "1080", "1440", "2160"), default="best")
    parser.add_argument("--delivery", choices=("document", "chat"), default="document")
    args = parser.parse_args()
    try:
        emit(download_video(args.url, Path(args.folder), args.ffmpeg, args.ffprobe, args.node, media_format=args.format, resolution=args.resolution, delivery=args.delivery))
    except UserError as error:
        emit({"event": "error", "message": str(error)})
    except Exception as error:
        print(str(error), file=sys.stderr)
        emit({"event": "error", "message": "O site não permitiu baixar esse vídeo. Confira se o link é público e tente novamente. Alguns sites exigem login ou bloqueiam downloads."})


if __name__ == "__main__":
    main()

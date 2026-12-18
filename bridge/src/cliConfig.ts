import fs from "node:fs";
import path from "node:path";
import os from "node:os";

export const DEFAULT_OPENROUTER_MODEL = "deepseek/deepseek-v4.1-flash-1214";

export function allowedChats(raw = ""): Set<string> {
  const result = new Set<string>();
  for (const item of raw.split(/[\s,;]+/).filter(Boolean)) {
    // Exact private WhatsApp addresses only; a phone number uses E.164 without "+".
    if (/^\+?[1-9]\d{5,14}$/.test(item)) result.add(`${item.replace(/^\+/, "")}@s.whatsapp.net`);
    else if (/^[1-9]\d{5,14}@s\.whatsapp\.net$/.test(item) || /^\d{1,22}@lid$/.test(item)) result.add(item);
    else throw new Error("ZAPIA_ALLOWED_CHATS inválida. Use números internacionais ou IDs privados @lid; grupos não são aceitos.");
  }
  return result;
}

export function executable(name: string, env: NodeJS.ProcessEnv = process.env): string | undefined {
  const candidates = path.isAbsolute(name) || name.includes("/") || name.includes("\\")
    ? [path.resolve(name)]
    : (env.PATH ?? env.Path ?? "").split(path.delimiter)
      .filter(Boolean).map(folder => path.resolve(folder.replace(/^"|"$/g, ""), name));
  for (const item of candidates) {
    const variants = process.platform === "win32" && !path.extname(item) ? [item + ".exe", item] : [item];
    for (const entry of variants) {
      try {
        fs.accessSync(entry, fs.constants.X_OK);
        if (fs.statSync(entry).isFile()) return entry;
      } catch { /* try next entry */ }
    }
  }
}

export function cliConfig(env: NodeJS.ProcessEnv = process.env) {
  return {
    directory: path.resolve(env.ZAPIA_DATA_DIR?.trim() || path.join(os.homedir(), ".zapia", "terminal")),
    allowed: allowedChats(env.ZAPIA_ALLOWED_CHATS),
    python: executable(env.ZAPIA_VIDEO_PYTHON || (process.platform === "win32" ? "python" : "python3"), env),
    ffmpeg: executable(env.ZAPIA_FFMPEG_PATH || "ffmpeg", env),
    ffprobe: executable(env.ZAPIA_FFPROBE_PATH || "ffprobe", env),
    apiKey: env.OPENROUTER_API_KEY?.trim(),
    model: env.OPENROUTER_MODEL?.trim() || DEFAULT_OPENROUTER_MODEL,
    showChatIds: env.ZAPIA_SHOW_CHAT_IDS === "1",
  };
}

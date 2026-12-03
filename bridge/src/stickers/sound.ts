// Adaptado de FigurinhaZap (MIT), Mateus Freitas, 2026. Ver THIRD_PARTY_NOTICES.md.
import { proto } from "@whiskeysockets/baileys";
import protobuf from "protobufjs";

// Formato experimental usado pelo FigurinhaZap: Message.134 → wrapper.1 → sticker.26.
const audioKey = Symbol.for("zapia.sticker-audio");
const installedKey = Symbol.for("zapia.sticker-audio-encoder");
type SoundSticker = proto.Message.IStickerMessage & { [audioKey]?: proto.Message.IAudioMessage };

export function attachSound(message: proto.IMessage, audio: proto.Message.IAudioMessage): void {
  if (!message.stickerMessage) throw new Error("Figurinha ausente");
  (message.stickerMessage as SoundSticker)[audioKey] = audio;
}

export function installSoundStickerEncoder(): void {
  const Message = proto.Message as typeof proto.Message & { [installedKey]?: boolean };
  if (Message[installedKey]) return;
  const original = Message.encode;
  Message.encode = function(message, writer) {
    const audio = (message.stickerMessage as SoundSticker | undefined)?.[audioKey];
    if (!audio) return original.call(this, message, writer);
    const sticker = proto.Message.StickerMessage.encode(message.stickerMessage!);
    sticker.uint32(24 * 8).uint32(0);
    sticker.uint32(26 * 8 + 2).bytes(proto.Message.AudioMessage.encode(audio).finish());
    const inner = protobuf.Writer.create().uint32(26 * 8 + 2).bytes(sticker.finish()).finish();
    const wrapper = protobuf.Writer.create().uint32(10).bytes(inner).finish();
    const rest = { ...message };
    delete rest.stickerMessage;
    return original.call(this, rest, writer).uint32(134 * 8 + 2).bytes(wrapper);
  };
  Message[installedKey] = true;
}

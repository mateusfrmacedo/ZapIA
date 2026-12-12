import { proto } from '@whiskeysockets/baileys';
import protobuf from 'protobufjs';

// Compatibilidade experimental, isolada do restante do bot.
// Estrutura observada: Message.134 -> FutureProofMessage.1 -> StickerMessage.26,
// com AudioMessage no campo 26 do sticker. Fonte: Baileys issue #2932.
const audioKey = Symbol.for('bot-figurinha.sound-audio');
const installedKey = Symbol.for('bot-figurinha.sound-installed');
export function attachSound(message, audioMessage) {
  if (!message.stickerMessage) throw new Error('Figurinha ausente');
  message.stickerMessage[audioKey] = audioMessage;
  return message;
}
export function installSoundStickerEncoder() {
  if (proto.Message[installedKey]) return;
  const original = proto.Message.encode;
  proto.Message.encode = function (message, writer) {
    const audio = message.stickerMessage?.[audioKey];
    if (!audio) return original.call(this, message, writer);
    const stickerWriter = proto.Message.StickerMessage.encode(message.stickerMessage);
    stickerWriter.uint32(24 * 8).uint32(0);
    stickerWriter.uint32(26 * 8 + 2).bytes(proto.Message.AudioMessage.encode(audio).finish());
    const inner = protobuf.Writer.create().uint32(26 * 8 + 2).bytes(stickerWriter.finish()).finish();
    const wrapper = protobuf.Writer.create().uint32(10).bytes(inner).finish();
    const rest = { ...message }; delete rest.stickerMessage;
    const result = original.call(this, rest, writer);
    return result.uint32(134 * 8 + 2).bytes(wrapper);
  };
  proto.Message[installedKey] = true;
}

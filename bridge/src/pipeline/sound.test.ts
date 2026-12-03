import { it } from "node:test";
import assert from "node:assert/strict";
import { proto } from "@whiskeysockets/baileys";
import protobuf from "protobufjs";
import { attachSound, installSoundStickerEncoder } from "../stickers/sound.js";

function fields(bytes: Uint8Array): Map<number, Uint8Array | number> {
  const reader = protobuf.Reader.create(bytes), result = new Map<number, Uint8Array | number>();
  while (reader.pos < reader.len) {
    const tag = reader.uint32();
    if ((tag & 7) === 2) result.set(tag >>> 3, reader.bytes());
    else if ((tag & 7) === 0) result.set(tag >>> 3, reader.uint32());
    else reader.skipType(tag & 7);
  }
  return result;
}
const nested = (map: Map<number, Uint8Array | number>, field: number) => {
  const value = map.get(field); assert.ok(value instanceof Uint8Array); return fields(value);
};

it("preserves ordinary messages and embeds sticker audio in the native wrapper, including device copies", () => {
  const normal = { stickerMessage: { url: "https://example.com/sticker", width: 512, height: 512, mimetype: "image/webp" } };
  const before = proto.Message.encode(normal).finish();
  installSoundStickerEncoder(); installSoundStickerEncoder();
  assert.deepEqual(proto.Message.encode(normal).finish(), before);
  const message: proto.IMessage = { ...normal, messageContextInfo: { messageSecret: Buffer.from("secret") } };
  attachSound(message, { url: "https://example.com/audio", mimetype: "audio/ogg; codecs=opus", seconds: 7 });
  const packet = fields(proto.Message.encode(message).finish());
  assert.ok(packet.has(35)); assert.ok(!packet.has(26));
  const sticker = nested(nested(nested(packet, 134), 1), 26);
  assert.equal(sticker.get(24), 0);
  const bytes = sticker.get(26); assert.ok(bytes instanceof Uint8Array);
  const audio = proto.Message.AudioMessage.decode(bytes);
  assert.equal(audio.seconds, 7); assert.equal(audio.mimetype, "audio/ogg; codecs=opus");
  const copy = fields(proto.Message.encode({ deviceSentMessage: { destinationJid: "test@s.whatsapp.net", message } }).finish());
  assert.ok(nested(nested(copy, 31), 2).has(134));
});

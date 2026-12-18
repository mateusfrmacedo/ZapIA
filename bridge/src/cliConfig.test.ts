import test from "node:test";
import assert from "node:assert/strict";
import { allowedChats, executable, cliConfig } from "./cliConfig.js";

test("empty allow-list never enables arbitrary chats and normalizes only private addresses", () => {
  assert.deepEqual([...allowedChats()], []);
  assert.deepEqual([...allowedChats("+5511999990000; 5511999990000@s.whatsapp.net 12345@lid")], [
    "5511999990000@s.whatsapp.net", "12345@lid",
  ]);
  for (const bad of ["*", "123@g.us", "status@broadcast", "not-a-number", "5511999990000@something.com"]) {
    assert.throws(() => allowedChats(bad), /inválida/);
  }
});
test("resolves executable paths without shell expansion", () => {
  assert.equal(executable(process.execPath), process.execPath);
  assert.equal(executable("zapia-binary-does-not-exist", { PATH: "" }), undefined);
});
test("OpenRouter remains disabled and account data stays separate by default", () => {
  const config = cliConfig({});
  assert.equal(config.apiKey, undefined);
  assert.equal(config.model, "deepseek/deepseek-v4.1-flash-1214");
  assert.equal(cliConfig({ OPENROUTER_MODEL: "example/override" }).model, "example/override");
  assert.match(config.directory, /\.zapia[/\\]terminal$/);
});

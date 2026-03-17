import { describe, expect, it } from "vitest";
import {
  discordConversationId,
  parseDiscordConversationId,
  parseTelegramConversationId,
  parseWhatsAppConversationId,
  telegramConversationId,
  whatsappConversationId,
} from "../src/gateway/conversation-id.js";
import { parseOutboundMessage } from "../src/gateway/messages.js";

describe("conversation IDs", () => {
  it("round-trips WhatsApp conversation IDs", () => {
    const id = whatsappConversationId("123@s.whatsapp.net");
    expect(parseWhatsAppConversationId(id)).toBe("123@s.whatsapp.net");
  });

  it("round-trips Telegram conversation IDs", () => {
    const id = telegramConversationId("123456");
    expect(parseTelegramConversationId(id)).toBe("123456");
  });

  it("round-trips Discord conversation IDs", () => {
    const id = discordConversationId("987654321");
    expect(parseDiscordConversationId(id)).toBe("987654321");
  });
});

describe("outbound message parsing", () => {
  it("extracts attachment directives from agent text", () => {
    const parsed = parseOutboundMessage([
      "here you go",
      "",
      "[[attachment:/tmp/report.txt]]",
      "[[attachment:/tmp/chart.png]]",
    ].join("\n"));

    expect(parsed.text).toBe("here you go");
    expect(parsed.attachments).toEqual([
      "/tmp/report.txt",
      "/tmp/chart.png",
    ]);
  });

  it("keeps regular text untouched when there are no directives", () => {
    expect(parseOutboundMessage("plain reply")).toEqual({
      text: "plain reply",
      attachments: [],
    });
  });
});

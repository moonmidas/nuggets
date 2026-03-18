import { Bot, type Context } from "grammy";
import pino from "pino";
import { isAllowedTelegramChat } from "./config.js";
import { parseTelegramConversationId, telegramConversationId } from "./conversation-id.js";
import { ProgressController, type ProgressTransport } from "./progress.js";
import {
  buildUnsupportedAttachmentNotice,
  splitMessage,
  type OutboundMessage,
} from "./messages.js";
import type { IncomingMessage } from "./incoming-message.js";

const log = pino({ name: "telegram" });
const TG_MAX_LENGTH = 4000;
const TYPING_INTERVAL_MS = 4000;
const ACK_REACTION = "👀";

export type TelegramMessageHandler = (message: IncomingMessage) => Promise<void>;

export interface TelegramConnection {
  bot: Bot;
  sendMessage: (conversationId: string, payload: OutboundMessage) => Promise<void>;
  stop: () => void;
}

export function connectTelegram(
  token: string,
  onMessage: TelegramMessageHandler,
): TelegramConnection {
  const bot = new Bot(token);

  // Track sent message IDs to avoid echo (not needed for Telegram bots,
  // but kept for consistency — bots don't receive their own messages)

  bot.on("message:text", async (ctx: Context) => {
    const chatId = String(ctx.chat!.id);
    const text = ctx.message!.text!;
    const messageId = Number(ctx.message!.message_id || 0);
    const from = ctx.from;

    log.info(
      { chatId, from: from?.username || from?.id, text: text.slice(0, 80) },
      "Incoming Telegram message",
    );

    // Allowlist check (use chatId as the identifier)
    if (!isAllowedTelegramChat(chatId)) {
      log.warn({ chatId, from: from?.username }, "Message from non-allowlisted chat — add this chatId to TELEGRAM_ALLOWLIST");
      return;
    }

    const progress = createTelegramProgress(bot, chatId, messageId);

    try {
      await progress.start();
      await onMessage({
        conversationId: telegramConversationId(chatId),
        text,
        progress,
      });
    } catch (err) {
      await progress.fail("Hit a problem.");
      await progress.dispose();
      throw err;
    }
  });

  bot.catch((err) => {
    log.error({ err: err.message }, "Bot error");
  });

  // Start polling
  bot.start({
    onStart: () => log.info("Telegram bot started (polling)"),
  });

  async function sendMessage(conversationId: string, payload: OutboundMessage) {
    const chatId = parseTelegramConversationId(conversationId);
    const suffix = buildUnsupportedAttachmentNotice(payload.attachments || []);
    const text = [payload.text, suffix].filter(Boolean).join("\n\n");
    const chunks = splitMessage(text, TG_MAX_LENGTH);
    for (const chunk of chunks) {
      try {
        // Try sending as HTML first (for formatted responses)
        await bot.api.sendMessage(Number(chatId), chunk, {
          parse_mode: "HTML",
        });
      } catch {
        // Fallback to plain text if HTML parsing fails
        await bot.api.sendMessage(Number(chatId), chunk);
      }
    }
  }

  function stop() {
    bot.stop();
    log.info("Telegram bot stopped");
  }

  return { bot, sendMessage, stop };
}

function createTelegramProgress(
  bot: Bot,
  chatId: string,
  sourceMessageId: number,
): ProgressController {
  let typingTimer: ReturnType<typeof setInterval> | null = null;

  const typingPulse = async () => {
    await bot.api.sendChatAction(Number(chatId), "typing");
  };

  const transport: ProgressTransport = {
    addReaction: async (emoji: string) => {
      if (!sourceMessageId || emoji !== ACK_REACTION) return;
      await bot.api.setMessageReaction(Number(chatId), sourceMessageId, [
        { type: "emoji", emoji },
      ]);
    },
    removeReaction: async (emoji: string) => {
      if (!sourceMessageId || emoji !== ACK_REACTION) return;
      await bot.api.setMessageReaction(Number(chatId), sourceMessageId, []);
    },
    beginTyping: async () => {
      if (typingTimer) return;
      await typingPulse();
      typingTimer = setInterval(() => {
        void typingPulse().catch(() => {});
      }, TYPING_INTERVAL_MS);
    },
    endTyping: async () => {
      if (!typingTimer) return;
      clearInterval(typingTimer);
      typingTimer = null;
    },
  };

  return new ProgressController(transport);
}

import { afterEach, describe, expect, it, vi } from "vitest";

const startMock = vi.fn();
const onMock = vi.fn();
const catchMock = vi.fn();
const stopMock = vi.fn();
const sendMessageMock = vi.fn();
const setMessageReactionMock = vi.fn();
const sendChatActionMock = vi.fn();

vi.mock("grammy", () => ({
  Bot: vi.fn().mockImplementation(() => ({
    on: onMock,
    catch: catchMock,
    start: startMock,
    stop: stopMock,
    api: {
      sendMessage: sendMessageMock,
      setMessageReaction: setMessageReactionMock,
      sendChatAction: sendChatActionMock,
    },
  })),
}));

import { connectTelegram } from "../src/gateway/telegram.js";

afterEach(() => {
  vi.useRealTimers();
  vi.clearAllMocks();
});

describe("telegram polling", () => {
  it("does not drop pending updates when reconnecting", () => {
    connectTelegram("test-token", async () => {});

    expect(startMock).toHaveBeenCalledTimes(1);

    const options = startMock.mock.calls[0]?.[0];
    expect(options?.drop_pending_updates).not.toBe(true);
  });

  it("attaches progress to inbound messages and starts Telegram activity indicators", async () => {
    const onMessage = vi.fn(async (message) => {
      await message.progress?.complete();
      await message.progress?.dispose();
    });

    connectTelegram("test-token", onMessage);

    const handler = onMock.mock.calls.find(([event]) => event === "message:text")?.[1];
    expect(handler).toBeTypeOf("function");

    await handler({
      chat: { id: 12345 },
      message: { text: "hello", message_id: 77 },
      from: { id: 9, username: "moon" },
    });

    expect(onMessage).toHaveBeenCalledTimes(1);
    expect(onMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        conversationId: "telegram:12345",
        text: "hello",
        progress: expect.any(Object),
      }),
    );
    expect(setMessageReactionMock).toHaveBeenCalledWith(
      12345,
      77,
      [{ type: "emoji", emoji: "👀" }],
    );
    expect(setMessageReactionMock).not.toHaveBeenCalledWith(
      12345,
      77,
      [{ type: "emoji", emoji: "✅" }],
    );
    expect(sendChatActionMock).toHaveBeenCalledWith(12345, "typing");
  });

  it("stops Telegram typing updates when inbound handling fails", async () => {
    vi.useFakeTimers();

    const onMessage = vi.fn(async () => {
      throw new Error("boom");
    });

    connectTelegram("test-token", onMessage);

    const handler = onMock.mock.calls.find(([event]) => event === "message:text")?.[1];
    expect(handler).toBeTypeOf("function");

    await expect(
      handler({
        chat: { id: 12345 },
        message: { text: "hello", message_id: 88 },
        from: { id: 9, username: "moon" },
      }),
    ).rejects.toThrow("boom");

    expect(sendChatActionMock).toHaveBeenCalledTimes(1);

    await vi.advanceTimersByTimeAsync(10_000);

    expect(sendChatActionMock).toHaveBeenCalledTimes(1);
  });
});

# Telegram Progress Feedback Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add Telegram progress feedback so inbound messages get an immediate `👀` reaction and show Telegram's native typing indicator while the agent is working, without posting extra progress messages in chat.

**Architecture:** Reuse the existing shared `ProgressController` instead of adding Telegram-specific lifecycle code in the router. Extend the Telegram gateway to create a Telegram-backed progress transport for each inbound message, wiring only reactions and typing so the shared phase handling continues to work without status-message churn.

**Tech Stack:** TypeScript, `grammy`, Vitest

---

### Task 1: Cover Telegram progress transport behavior with tests

**Files:**
- Modify: `tests/telegram.test.ts`
- Reference: `src/gateway/telegram.ts`

- [ ] **Step 1: Write the failing tests**

```ts
it("attaches Telegram progress to inbound messages", async () => {
  // trigger the registered Telegram message handler
  // assert progress.start() adds 👀 reaction and starts typing
  // assert the forwarded message includes a progress controller
});

it("stops typing when inbound handling fails", async () => {
  // reject onMessage and assert typing cleanup still runs
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npm test -- tests/telegram.test.ts`
Expected: FAIL because Telegram inbound messages do not yet create or start a progress controller.

- [ ] **Step 3: Write minimal implementation**

```ts
const progress = createTelegramProgress(bot, chatId, messageId);
await progress.start();
await onMessage({ ..., progress });
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npm test -- tests/telegram.test.ts`
Expected: PASS

### Task 2: Implement Telegram progress transport

**Files:**
- Modify: `src/gateway/telegram.ts`
- Reference: `src/gateway/progress.ts`

- [ ] **Step 1: Add the failing transport expectations from Task 1**

Ensure the tests assert:
- `setMessageReaction` receives `👀` for the source message
- `sendChatAction` is called with `typing`
- cleanup removes the reaction and stops repeating typing on completion/failure

- [ ] **Step 2: Implement a Telegram progress factory**

```ts
function createTelegramProgress(bot: Bot, chatId: string, sourceMessageId: string): ProgressController {
  // reactions via bot.api.setMessageReaction
  // typing via bot.api.sendChatAction + interval
  // no status-message methods
}
```

- [ ] **Step 3: Use the factory from the inbound Telegram handler**

Forward the constructed `progress` controller on the `IncomingMessage` object and make sure cleanup happens on both success and error paths.

- [ ] **Step 4: Run the focused tests**

Run: `npm test -- tests/telegram.test.ts tests/progress.test.ts`
Expected: PASS

### Task 3: Run the full verification suite

**Files:**
- Verify only: `src/gateway/telegram.ts`, `tests/telegram.test.ts`

- [ ] **Step 1: Run the full test suite**

Run: `npm test`
Expected: PASS with all tests green

- [ ] **Step 2: Run typecheck**

Run: `npm run typecheck`
Expected: PASS

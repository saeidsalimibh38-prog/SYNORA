# Telegram → GitHub → ChatGPT → Manus

## Current implementation

- The Telegram bot shows an inline **ثبت درخواست جدید** button.
- The sender replies to the bot's prompt with the request text.
- The server creates a GitHub issue titled `[SYNORA-INBOX] ...`.
- The issue body contains a private routing marker with the originating Telegram chat ID.
- Inbox issues deliberately do not contain `<!-- SYNORA_MANUS_REQUEST -->`; the existing automatic Manus workflow must not execute them.
- After ChatGPT reviews an inbox issue, it can submit an approved task through the existing `[SYNORA]` + `SYNORA_MANUS_REQUEST` GitHub bridge.
- ChatGPT can then send the reviewed result to the originating group through `POST /api/telegram/reply`.

## Important automation boundary

A GitHub issue does not wake a ChatGPT conversation or run a persistent ChatGPT agent by itself. ChatGPT must be invoked to inspect the inbox issue and perform the review/approval step. This is intentional: it keeps ChatGPT in the decision loop and prevents Telegram messages from spending Manus quota automatically.

## Required runtime configuration

Set these values in the Node service's deployment environment; never commit real values:

- `SYNORA_API_TOKEN`
- `GITHUB_TOKEN` with permission to create and read repository issues and create issue comments
- `GITHUB_REPOSITORY=saeidsalimibh38-prog/SYNORA`
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `TELEGRAM_ALLOWED_CHAT_IDS` (comma-separated numeric Telegram chat IDs)
- `TELEGRAM_ALLOWED_USER_IDS` (comma-separated numeric Telegram user IDs)

Set Telegram's webhook URL to `https://<deployed-node-service>/telegram/webhook` and configure the same webhook secret in `TELEGRAM_WEBHOOK_SECRET`.

## Current limitations / rollout checklist

- Text-only requests are supported; attachments are not implemented in this first pass.
- The Node service must be deployed to an HTTPS host that can receive Telegram webhooks. The existing Cloudflare Preview Worker URL is a different runtime and does not automatically serve these Node routes.
- Required environment values and Telegram allowlists have not been configured here.
- The Telegram webhook has not been changed.
- No production deployment or live Telegram/Manus request has been performed.
- Before enabling the bot, add an owner-only way to discover and configure the Telegram chat/user IDs, then test with a harmless inbox-only message.

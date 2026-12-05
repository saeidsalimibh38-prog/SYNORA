# Preview setup — new Telegram bot only

This guide is for the isolated v1 Preview Worker. It does not modify the legacy SYNORA Worker, old bot, old group, or any existing webhook.

## Values already committed as non-secret configuration

- Worker name: `synora-telegram-hub-preview`
- Allowed group ID: `-5338351363`
- Allowed owner user ID: `5777213371`
- Telegram webhook route: `/telegram/webhook`
- Manus completion webhook route: `/manus/webhook`
- Health route: `/health`

## Required secrets on the new Preview Worker

Add these only to the new Preview Worker:

- `TELEGRAM_BOT_TOKEN`: token issued by BotFather for the new bot.
- `TELEGRAM_WEBHOOK_SECRET`: a newly generated random string, 32–64 characters, using only letters, numbers, underscores or hyphens.
- `MANUS_API_KEY`: the API key used by this isolated integration to create and inspect Manus tasks.

Never commit any of these values, paste them into chat, or reuse Telegram secrets from the legacy bot/Worker.

## Safe activation order

1. Deploy the new Worker as Preview only. Do not configure either webhook yet.
2. Add the three secrets above to this Worker only.
3. Open `GET /health`; expect JSON with `ok: true` and service `SYNORA Telegram Hub`.
4. Test the Telegram route with a deliberately invalid secret; expect HTTP 401. Do not send a real Telegram update during this test.
5. After explicit owner approval, set the new Telegram bot webhook to the Preview Worker's `/telegram/webhook` URL and use the same `TELEGRAM_WEBHOOK_SECRET` as Telegram's `secret_token`.
6. After explicit owner approval, configure the Manus Developers webhook URL as the same Preview Worker's `/manus/webhook` endpoint. Manus sends signed lifecycle events; the Worker verifies the RSA-SHA256 signature and timestamp before processing. The Manus public key is fetched from the official v2 public-key endpoint and cached in the Worker isolate for one hour.
7. Send a harmless text test from the configured owner account in the configured private group. Confirm one job is created, Manus receives it, and the initial acknowledgement is delivered.
8. Complete a harmless test task in Manus and confirm the signed `task_stopped` event returns the result and any HTTPS file links to the same Telegram group.
9. Do not switch or delete any old bot webhook.

## Current implementation boundary

The Preview code supports text intake, Manus task creation, task lookup, signed Manus completion events, idempotent event handling, and automatic Telegram delivery of the final message and HTTPS attachment links. It does not yet support Telegram file intake or automatically answer Manus clarification questions. A `task_stopped` event with `stop_reason: "ask"` is reported to the group as waiting for input; interactive reply handling is a later step.

## Rollback

For this isolated Preview Worker, remove only its new Telegram webhook and Manus webhook registration, then disable/delete only this Preview Worker if needed. Do not touch the production `synora-web` Worker or any legacy Telegram resources.

# Preview setup — new Telegram bot only

This guide is for the isolated v1 Preview Worker. It does not modify the legacy SYNORA Worker, old bot, old group, or any existing webhook.

## Values already committed as non-secret configuration

- Worker name: `synora-telegram-hub-preview`
- Allowed group ID: `-5338351363`
- Allowed owner user ID: `5777213371`
- Webhook route: `/telegram/webhook`
- Health route: `/health`

## Required secrets

Add these two values only to the new Preview Worker:

- `TELEGRAM_BOT_TOKEN`: token issued by BotFather for the new bot.
- `TELEGRAM_WEBHOOK_SECRET`: a newly generated random string, 32–64 characters, using only letters, numbers, underscores or hyphens.

Never commit either value, paste either value into chat, or reuse a secret from the legacy bot/Worker.

## Safe activation order

1. Deploy the new Worker as Preview only. Do not configure a Telegram webhook yet.
2. Add the two secrets to this Worker only.
3. Open `GET /health`; expect JSON with `ok: true` and service `SYNORA Telegram Hub`.
4. Test the webhook route with a deliberately invalid secret; expect HTTP 401. Do not send a real Telegram update during this test.
5. Only after the owner explicitly approves activation, set the new bot's webhook to the Preview Worker's `/telegram/webhook` URL and supply the same webhook secret as Telegram's `secret_token`.
6. Send a harmless text test from the configured owner account in the configured private group. Confirm one job is created and one acknowledgement is delivered.
7. Do not switch or delete any old bot webhook.

## Current implementation boundary

The current Preview build accepts text requests and durably records them with update-ID idempotency. It does not yet execute Manus jobs or accept attachments. The acknowledgement explicitly says execution will be connected in a later step. Do not describe this intake-only build as a completed AI agent.

## Rollback

For this isolated Preview Worker, remove only its Telegram webhook and disable/delete only this Preview Worker if needed. Do not touch the production `synora-web` Worker or any legacy Telegram resources.

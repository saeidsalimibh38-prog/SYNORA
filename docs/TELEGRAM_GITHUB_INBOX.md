# SYNORA Telegram Inbox → ChatGPT → Manus

This is a Preview-only, inbox-first integration. It does not call Manus from Telegram.

## Flow
1. Telegram posts to the dedicated `synora-telegram-inbox-preview` Worker.
2. The Worker accepts only the paired group, then creates a `[SYNORA-INBOX]` GitHub issue containing `<!-- SYNORA_TELEGRAM_CHAT_ID:<chat_id> -->`.
3. ChatGPT reviews the inbox issue. If the request is suitable, ChatGPT creates a separate issue titled with `[SYNORA]` and includes BOTH exact markers in its body:
   - `<!-- SYNORA_MANUS_REQUEST -->`
   - `<!-- SYNORA_TELEGRAM_CHAT_ID:<chat_id> -->` copied from the inbox issue.
4. The existing SYNORA Manus Preview bridge processes the execution issue.
5. The bridge posts Manus output as an issue comment. The Telegram delivery workflow forwards that comment to the originating group.

ChatGPT is not automatically awakened or polled by this Worker. Reviewing the inbox and creating the approved execution issue is an explicit ChatGPT step.

## Required GitHub Actions secrets
- `CLOUDFLARE_ACCOUNT_ID`
- `SYNORA_PREVIEW_CLOUDFLARE_API_TOKEN` (Workers deploy + secrets permissions)
- `SYNORA_PREVIEW_KV_NAMESPACE_ID` (existing Preview KV namespace ID)
- `TELEGRAM_BOT_TOKEN`
- `TELEGRAM_WEBHOOK_SECRET`
- `TELEGRAM_PAIRING_CODE` (strong random one-time pairing code)
- `SYNORA_GITHUB_ACTIONS_TOKEN` (repo Issues read/write)

The Worker reuses the existing Preview KV namespace for group pairing, pending button prompts, and update deduplication. No Production Worker, Production binding, or Production secret is changed.

## Activation
1. Run **Deploy SYNORA Telegram Inbox Preview** manually.
2. Verify `https://synora-telegram-inbox-preview.saeidsalimissb76.workers.dev/health` returns `ok: true`.
3. Only when ready, manually run **Set SYNORA Telegram webhook to Inbox Preview** and enter `SET_INBOX_PREVIEW_WEBHOOK`. This explicitly changes the bot webhook from its previous target.
4. In the group, send `/pair YOUR_PAIRING_CODE`, then use the **درخواست جدید** button or `/ask your request`.

Do not enable the webhook before the dedicated Worker is deployed and health-checked.

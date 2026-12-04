# SYNORA HTTP API — v0.1

All routes except `GET /health` require:

`Authorization: Bearer <SYNORA_API_TOKEN>`

## Health

`GET /health`

Returns service name and version. Does not reveal configuration or credentials.

## Create a Manus task

`POST /api/tasks`

JSON body:

```json
{
  "message": "Research the topic and return a concise report.",
  "title": "Research task"
}
```

Returns `task_id`, `task_title`, and `task_url`.

## Read task events

`GET /api/tasks/{task_id}/messages?order=desc&limit=50`

Optional query parameters: `order` (`asc` or `desc`), `limit` (1–200), and `cursor`.

## Send a follow-up

`POST /api/tasks/{task_id}/messages`

JSON body:

```json
{ "message": "Please revise the report to include sources." }
```


## Read a task result

`GET /api/tasks/{task_id}/result`

Returns the latest assistant answer independently of image availability. The optional `media` field continues to represent the existing image/video path. The optional `files` array contains validated generic Manus attachments with `id`, `type`, `filename`, `mimeType`, `size`, optional `checksum` and `validation`, and `downloadUrl` fields. Supported downloadable file kinds are LOG/TXT, JSON, ZIP, and APK. A missing image is reported only in image diagnostics and does not invalidate a text or file result.

## Download a Manus file attachment

`GET /api/files/{file_id}`

Requires the same bearer token as other API routes. The file ID is a 32-character lowercase hexadecimal identifier returned by the task result. The response uses a validated MIME type, `Content-Disposition: attachment` (including RFC 5987 UTF-8 filename support), `Cache-Control: private, no-store`, and `X-Content-Type-Options: nosniff`. Files are stored separately from image KV records and expire after 30 days. ZIP/APK files are signature-checked but never extracted or executed; JSON with invalid syntax remains downloadable with validation metadata.

## Important limitations

This bridge supports task creation, event retrieval, follow-up messages, task results, and authenticated downloads of validated Manus attachments. It does not confirm external actions, execute arbitrary code, or extract or execute received ZIP/APK files. Deploy behind HTTPS before connecting any external client.

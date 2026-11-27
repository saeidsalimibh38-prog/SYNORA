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

## Important limitations

This first bridge supports task creation, event retrieval, and follow-up messages only. It intentionally does not confirm external actions, execute arbitrary code, or accept file uploads. Deploy behind HTTPS before connecting any external client.

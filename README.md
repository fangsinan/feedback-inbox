# Feedback Inbox

An Orca plugin (right-sidebar panel + trusted worker) for collecting, triaging and tracking frontend feedback as plain Markdown files.

Feedback is stored under the directory configured in the plugin settings, one file per item in `YYYY-MM-DD/<slug>.md` date folders. It also works when pointed directly at a single date folder.

## Features

- **List & triage**: filter by category (Bug / 任务 / 未知), status, date and API ownership tag; search; paginate (50 per page); batch select all / none; batch set status, batch delete.
- **Item detail**: edit status, view the full markdown record, one-click **复现并排查** (reproduce & investigate) or **修复** (fix) — the item is handed off to the configured Orca bot as a new chat and marked 处理中.
- **Batch hand-off**: select multiple items and send them all for reproduce/fix in one go.
- **Submit feedback** form: title, category (Bug / 任务), URL, request params, response, error message, reporter, environment; writes a record into today's date folder. If the directory has an `api-routes.md`, the record is tagged 我的 / 他人 / 未知 automatically.
- **Status bar badge**: open Bug / Task counts; clicking refreshes.
- **Webhook intake**: pair with any webhook automation that writes records in the same format; paste its URL in settings to show an example `curl` in the submit tab.

## API ownership tags

If `<docsDir>/api-routes.md` exists with a Markdown table like:

| 方法 | 完整路径 | ... |
| --- | --- | --- |
| GET | `/media/accounts/list` | ... |
| POST | `/ads/orientation/delete` | ... |

feedback whose method + path matches a row is tagged **我的**; a path not in the table is tagged **他人**; when the path cannot be determined (or the file is missing) it is **未知**. The tag filter defaults to **我的**.

Bots writing records should add the field `- **标签**：我的` (or `他人` / `未知`).

## Webhook payload (optional)

POST JSON with `Content-Type: application/json`:

```json
{
  "title": "订单列表接口筛选时报 500",
  "url": "https://test.example.com/order/list",
  "params": { "status": "已完成", "page": 1 },
  "response": "{}",
  "error": "HTTP 500 Internal Server Error",
  "env": "测试",
  "reporter": "张三"
}
```

Only `title` is required; the rest are recommended. `category` is decided by the receiving bot.

## Settings

- **反馈记录目录** (`docsDir`): root directory for feedback records.
- **Webhook 地址** (`webhookUrl`, optional): full webhook URL shown in the submit tab as an example `curl`.
- **处理 Bot** (optional): bot that receives 复现并排查 / 修复 hand-offs; leave empty to use the current bot.

## Install & develop

```sh
# from a local clone
orca plugin install ./feedback-inbox

# checks
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .   # hot reload while developing; Ctrl-C unloads
```

## Layout

- `orca-plugin.json` — manifest (panel, command, status bar item, settings).
- `src/panel.tsx` — UI components panel.
- `src/worker.ts` — trusted worker: scanning/parsing markdown, status updates, deleting, submitting, tag matching, bot hand-off.
- `src/protocol.ts` — panel ↔ worker request/response contract.
- `src/*.test.ts(x)` — tests run by `orca plugin test`.

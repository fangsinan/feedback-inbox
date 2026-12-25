# Feedback Inbox

English | [中文](#中文说明)

An Orca plugin (right-sidebar panel + trusted worker) for collecting, triaging and tracking frontend feedback — **bugs** and **missing-API / feature tasks** — as plain Markdown files in your repo's docs folder, with optional webhook intake and one-click hand-off to an Orca bot.

## Highlights

- **Zero-dependency storage**: every feedback item is a Markdown file under `YYYY-MM-DD/<slug>.md`; no database, no proprietary format. The directory is configured in plugin settings (and can point directly at a single date folder).
- **Triage list**: flat filter chips for category (Bug / 任务 / 未知), status, date and API ownership tag; full-text search; pagination (50 per page); select all / none; batch status update and batch delete.
- **Batch or single hand-off**: send one or many items to an Orca bot with **复现并排查** (reproduce & investigate) or **修复** (fix). The plugin opens the hand-off as a new bot chat and marks the record `处理中`.
- **Quick submit form**: record a bug/task from inside Orca; when `<docsDir>/api-routes.md` exists, the item is automatically tagged **我的** / **他人** / **未知**.
- **Webhook intake**: pair with an Orca webhook automation; paste the webhook URL in settings to show a ready-to-copy `curl` example in the submit tab.
- **Status bar badge**: shows open Bug / Task counts; click to refresh.

## Requirements

- Orca `>= 1.4.248` with plugins enabled.
- `orca` CLI on `PATH` (used to list bots and hand items off).

## Install

```sh
# from a GitHub repository
orca plugin install fangsinan/feedback-inbox

# or from a local clone
git clone https://github.com/fangsinan/feedback-inbox.git feedback-inbox
orca plugin install ./feedback-inbox
```

The plugin is a trusted worker and will ask for approval once (capabilities: `storage:own`, `settings:own`).

After installing, open **Settings → Plugins → Feedback Inbox** and set at least **反馈记录目录** (`docsDir`). On first open, the panel jumps to its **设置** tab until the directory is configured.

## Record format

```md
# 列表接口筛选时报 500

- **类别**：Bug
- **状态**：未处理
- **一句话摘要**：`POST /items/list` 带 `status=open` 时返回 HTTP 500。
- **涉及接口**：`POST /items/list`
- **标签**：我的
- **来源**：前端反馈 webhook
- **反馈时间**：2026-12-23T08:48:51.124Z
- **反馈人**：张三
- **环境**：测试

## 问题描述
...
```

Statuses: `未处理` · `处理中` · `已处理` · `已修复` · `暂不处理` · `已归档`.

## Webhook payload (optional)

POST JSON to the webhook URL with `Content-Type: application/json`:

```bash
curl -X POST '<webhook-url>' \
  -H 'Content-Type: application/json' \
  -d '{"title":"列表接口筛选时报 500","url":"https://api.example.com/items/list","params":{"status":"open"},"response":"{}","error":"HTTP 500","env":"测试","reporter":"张三"}'
```

| Field | Required | Meaning |
| --- | --- | --- |
| `title` | yes | One-line summary |
| `url` | recommended | Endpoint URL / page URL |
| `params` | recommended | Request params (query / body) |
| `response` | recommended | Response body / status code |
| `error` | recommended | Error message / log |
| `env` | recommended | Environment (测试 / 预发 / 线上) |
| `reporter` | optional | Reporter name |
| `extra` | optional | Any extra JSON |

Only `title` is required. `category` is decided by the receiving bot, not the sender.

## API ownership tags

If `<docsDir>/api-routes.md` exists, list your own routes in a Markdown table:

| Method | Path | Notes |
| --- | --- | --- |
| GET | `/items/list` | ... |
| POST | `/projects/delete` | ... |

A feedback item whose method + path matches a row is tagged **我的**; a path not in the table is tagged **他人**; when the path cannot be determined (or the file is missing) it is **未知**. The tag filter defaults to **我的**.

Records written by a bot/webhook should include `- **标签**：我的` (or `他人` / `未知`).

## Settings

| Setting | Key | Description |
| --- | --- | --- |
| 反馈记录目录 | `docsDir` | Root directory for feedback records (contains `YYYY-MM-DD/` folders, or is itself a date folder) |
| Webhook 地址 | `webhookUrl` | Optional; full webhook URL shown in the submit tab as a `curl` example |
| 处理 Bot | `bot` | Optional; bot that receives hand-offs. Leave empty to use the current bot |

## Development

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .   # load into Orca with hot reload; Ctrl-C unloads
```

## Layout

- `orca-plugin.json` — manifest (panel, command, status bar item, settings).
- `src/panel.tsx` — components panel UI (no build step).
- `src/worker.ts` — trusted worker: scanning/parsing Markdown, status updates, delete, submit, API tag matching, bot hand-off.
- `src/protocol.ts` — panel ↔ worker request/response types.
- `src/*.test.ts(x)` — tests run by `orca plugin test`.

## License

MIT — see [LICENSE](LICENSE).

---

# 中文说明

[English](#feedback-inbox)

一个 Orca 插件（右侧边栏面板 + 独立 worker）：用纯 Markdown 文件收集、分诊、跟踪前端反馈——**Bug** 与**接口缺失 / 任务**——可选接入 webhook，并可一键转交给 Orca Bot 处理。

## 主要特性

- **零依赖存储**：每条反馈是 `YYYY-MM-DD/<slug>.md` 下的一个 Markdown 文件，无数据库、无专有格式。目录在插件设置中配置（也可直接指向某个日期文件夹）。
- **分诊列表**：类别（Bug / 任务 / 未知）、状态、日期、API 归属标签均为平铺筛选按钮；全文搜索；分页（每页 50 条）；全选 / 全不选；批量改状态、批量删除。
- **单个 / 批量转交**：把一条或多条反馈以「复现并排查」或「修复」发给 Orca Bot；插件会新建该 Bot 的聊天并把记录标记为「处理中」。
- **快速提交**：在 Orca 内直接录入；若 `<docsDir>/api-routes.md` 存在，自动打上 **我的** / **他人** / **未知** 标签。
- **Webhook 接入**：配合 Orca webhook 自动化使用；在设置里填入 webhook URL 后，提交页会给出可直接复制的 `curl` 示例。
- **接口测试（GET / POST）**：每条反馈详情会自动带入接口方法、URL、请求头和参数，直接发送请求并显示状态码、耗时和响应体；独立的「接口测试」标签页支持自定义 URL 的 GET/POST 请求；请求头可保存为预设（存在插件设置里），之后每次请求自动带上。
- **状态栏徽标**：显示未处理的 Bug / 任务数；点击刷新。

## 环境要求

- Orca `>= 1.4.248`，已开启插件系统。
- `PATH` 中有 `orca` CLI（用于列出 Bot 和转交任务）。

## 安装

```sh
# 从 GitHub 仓库安装
orca plugin install fangsinan/feedback-inbox

# 或从本地目录安装
git clone https://github.com/fangsinan/feedback-inbox.git feedback-inbox
orca plugin install ./feedback-inbox
```

插件是 trusted worker，安装时会请求一次授权（能力：`storage:own`、`settings:own`）。

安装后打开 **设置 → 插件 → Feedback Inbox**，至少配置 **反馈记录目录**（`docsDir`）。首次打开面板若未配置目录，会自动跳到「设置」页。

## 记录格式

```md
# 列表接口筛选时报 500

- **类别**：Bug
- **状态**：未处理
- **一句话摘要**：`POST /items/list` 带 `status=open` 时返回 HTTP 500。
- **涉及接口**：`POST /items/list`
- **标签**：我的
- **来源**：前端反馈 webhook
- **反馈时间**：2026-12-23T08:48:51.124Z
- **反馈人**：张三
- **环境**：测试

## 问题描述
...
```

状态：`未处理` · `处理中` · `已处理` · `已修复` · `暂不处理` · `已归档`。

## Webhook 请求格式（可选）

POST JSON 到 webhook URL，请求头 `Content-Type: application/json`：

```bash
curl -X POST '<webhook-url>' \
  -H 'Content-Type: application/json' \
  -d '{"title":"列表接口筛选时报 500","url":"https://api.example.com/items/list","params":{"status":"open"},"response":"{}","error":"HTTP 500","env":"测试","reporter":"张三"}'
```

| 字段 | 必填 | 说明 |
| --- | --- | --- |
| `title` | 是 | 一句话标题 |
| `url` | 建议 | 接口地址 / 页面地址 |
| `params` | 建议 | 请求参数（query / body） |
| `response` | 建议 | 响应结果 / 状态码 |
| `error` | 建议 | error message / 日志 |
| `env` | 建议 | 环境（测试 / 预发 / 线上） |
| `reporter` | 可选 | 反馈人 |
| `extra` | 可选 | 其他补充 JSON |

只有 `title` 必填；`category` 由接收方 Bot 判定，不需要前端填写。

## API 归属标签

如果 `<docsDir>/api-routes.md` 存在，把自己写的接口列成 Markdown 表格：

| 方法 | 完整路径 | 说明 |
| --- | --- | --- |
| GET | `/items/list` | ... |
| POST | `/projects/delete` | ... |

反馈的方法 + 路径命中表内某行时标记为 **我的**；不在表内标记为 **他人**；无法确定路径（或文件不存在）时为 **未知**。标签筛选默认只看 **我的**。

由 Bot / webhook 写入的记录应包含字段 `- **标签**：我的`（或 `他人` / `未知`）。

## 设置

| 设置项 | 键 | 说明 |
| --- | --- | --- |
| 反馈记录目录 | `docsDir` | 反馈记录根目录（包含 `YYYY-MM-DD/` 子目录，或其本身就是日期目录） |
| Webhook 地址 | `webhookUrl` | 可选；完整 webhook URL，提交页会显示对应 `curl` 示例 |
| 处理 Bot | `bot` | 可选；接收转交任务的 Bot，留空则使用当前 Bot |

## 开发

```sh
orca plugin validate .
orca plugin test .
orca plugin check .
orca plugin dev watch .   # 加载到 Orca 并热更新；Ctrl-C 卸载
```

## 目录结构

- `orca-plugin.json` —— 清单（面板、命令、状态栏、设置）。
- `src/panel.tsx` —— 组件面板 UI（无需构建）。
- `src/worker.ts` —— worker：扫描/解析 Markdown、改状态、删除、提交、标签匹配、Bot 转交。
- `src/protocol.ts` —— 面板 ↔ worker 的请求/响应类型。
- `src/*.test.ts(x)` —— `orca plugin test` 运行的测试。

## 许可证

MIT —— 见 [LICENSE](LICENSE)。

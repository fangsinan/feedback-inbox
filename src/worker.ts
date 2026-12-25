// The plugin's own worker: reads and writes feedback records under docsDir (one folder per date),
// keeps a status bar count, and answers the panel.
import { execFile } from 'node:child_process'
import { existsSync, promises as fs } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'
import type { OrcaWorkerApi } from 'orca/worker'
import type { FeedbackCounts, FeedbackItem, FeedbackSubmitInput } from './protocol'

const execFileAsync = promisify(execFile)
const ID_PATTERN = /^\d{4}-\d{2}-\d{2}\/[A-Za-z0-9._-]+\.md$/
const STATUSES = ['未处理', '处理中', '已处理', '已修复', '暂不处理', '已归档']
const CLOSED_STATUSES = ['已处理', '已修复', '暂不处理', '已归档']

function orcaBin(): string {
  const candidates = [
    process.env.ORCA_CLI_COMMAND,
    '/Applications/Orca.app/Contents/Resources/bin/orca',
    '/usr/local/bin/orca',
    '/opt/homebrew/bin/orca'
  ].filter((p): p is string => Boolean(p))
  return candidates.find((p) => existsSync(p)) ?? 'orca'
}

async function runOrca(args: string[]): Promise<string> {
  try {
    const { stdout } = await execFileAsync(orcaBin(), args, { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 })
    return stdout
  } catch (error) {
    const e = error as { message?: string; stderr?: string; stdout?: string }
    const stderr = typeof e.stderr === 'string' ? e.stderr.trim() : ''
    const stdout = typeof e.stdout === 'string' ? e.stdout.trim() : ''
    const detail = (stderr || stdout || e.message || String(error)).slice(0, 700)
    throw Object.assign(new Error(detail), { code: 'action_failed' })
  }
}

function buildWorkerSpec(content: string, mode: 'repro' | 'fix'): string {
  const intro =
    mode === 'repro'
      ? '请复现并排查下面这条前端反馈（只复现与定位，不要改代码、不要提交修复），完成后汇报根因、涉及文件与建议修复方案：'
      : '请复现并修复下面这条前端反馈：先定位根因，再修复并补充/运行相关测试；遵循项目约定（project-conventions skill），完成后汇报根因、改动文件和验证结果：'
  return `${intro}\n\n反馈记录：\n\n${content}`
}

async function writeStatus(root: string, id: string, status: string): Promise<void> {
  const file = resolveFile(root, id)
  const content = await fs.readFile(file, 'utf8')
  const line = `- **状态**：${status}`
  const updated = /^- \*\*状态\*\*[：:].*$/m.test(content)
    ? content.replace(/^- \*\*状态\*\*[：:].*$/m, line)
    : content.replace(/^(#\s+.*)$/m, `$1\n\n${line}`)
  await fs.writeFile(file, updated, 'utf8')
}

async function docsDir(orca: OrcaWorkerApi): Promise<string> {
  const value = await orca.settings.get('docsDir')
  return typeof value === 'string' ? value.trim() : ''
}

async function requireDocsDir(orca: OrcaWorkerApi): Promise<string> {
  const root = await docsDir(orca)
  if (!root) {
    throw Object.assign(new Error('请先在「设置」里填写反馈记录目录'), { code: 'invalid_params' })
  }
  return root
}

async function webhookUrl(orca: OrcaWorkerApi): Promise<string> {
  const value = await orca.settings.get('webhookUrl')
  return typeof value === 'string' ? value.trim() : ''
}

async function defaultHeadersSetting(orca: OrcaWorkerApi): Promise<string> {
  const value = await orca.settings.get('defaultHeaders')
  return typeof value === 'string' ? value.trim() : ''
}

async function botSetting(orca: OrcaWorkerApi): Promise<string> {
  const value = await orca.settings.get('bot')
  return typeof value === 'string' ? value.trim() : ''
}

let cachedCurrentBot: { name: string; at: number } | null = null

async function detectCurrentBot(): Promise<string> {
  const env = (process.env.ORCA_BOT_NAME || process.env.ORCA_BOT || '').trim()
  if (env) return env
  try {
    const out = await runOrca(['bot', 'chats', '--json'])
    const parsed = JSON.parse(out) as { result?: { bot?: unknown } }
    if (typeof parsed.result?.bot === 'string' && parsed.result.bot.trim()) return parsed.result.bot.trim()
  } catch {
    // not running inside a bot chat
  }
  if (cachedCurrentBot && Date.now() - cachedCurrentBot.at < 15000) return cachedCurrentBot.name
  try {
    const listOut = await runOrca(['bot', 'list', '--json'])
    const parsed = JSON.parse(listOut) as { result?: { bots?: Array<{ name?: unknown }> } }
    const names = (parsed.result?.bots ?? []).map((b) => String(b.name ?? '')).filter(Boolean)
    let best = { name: '', ts: -1 }
    for (const name of names) {
      try {
        const chatsOut = await runOrca(['bot', 'chats', '--json', '--bot', name])
        const chats = (JSON.parse(chatsOut) as { result?: { chats?: Array<{ lastActivityAt?: unknown }> } }).result?.chats ?? []
        for (const chat of chats) {
          const ts = Number(chat.lastActivityAt ?? 0)
          if (ts > best.ts) best = { name, ts }
        }
      } catch {
        // skip this bot
      }
    }
    cachedCurrentBot = { name: best.name, at: Date.now() }
    return best.name
  } catch {
    return ''
  }
}

function field(content: string, name: string): string {
  const match = content.match(new RegExp(`^- \\*\\*${name}\\*\\*[：:]\\s*(.*)$`, 'm'))
  return match ? match[1].trim() : ''
}

function normalizeTag(raw: string): string {
  if (raw === '我的API' || raw === '我的') return '我的'
  if (raw === '非我的API' || raw === '他人') return '他人'
  return raw
}

function normalizeCategory(raw: string): string {
  const text = raw.toLowerCase()
  if (text.includes('bug')) return 'Bug'
  if (text.includes('任务') || text.includes('task')) return '任务'
  return '未知'
}

function parseItem(id: string, date: string, content: string): FeedbackItem {
  const titleMatch = content.match(/^#\s+(.*)$/m)
  const categoryRaw = field(content, '类别')
  const statusRaw = field(content, '状态')
  return {
    id,
    date,
    title: titleMatch ? titleMatch[1].trim() : id.replace(/\.md$/, ''),
    category: normalizeCategory(categoryRaw),
    status: STATUSES.includes(statusRaw) ? statusRaw : statusRaw || '未处理',
    summary: field(content, '一句话摘要'),
    endpoint: field(content, '涉及接口'),
    reporter: field(content, '反馈人'),
    time: field(content, '反馈时间'),
    tag: normalizeTag(field(content, '标签'))
  }
}

function isDateDir(name: string): boolean {
  return /^\d{4}-\d{2}-\d{2}$/.test(name)
}


type ProbeDraft = { method: 'GET' | 'POST'; url: string; headers: string; body: string }

function cleanUrlToken(raw: string): string {
  return raw.replace(/[\\`"'<>\]\[(){}，。；：、]/g, '').replace(/[.,;]+$/, '')
}

export function extractProbe(content: string, id: string): ProbeDraft {
  const methodField = field(content, '请求方法').toUpperCase()
  const methodMatch = content.match(/\b(GET|POST)\b\s*`?(\/[A-Za-z0-9_\-./{}:]+)`?/i)
  const method: 'GET' | 'POST' =
    methodField === 'GET' || methodField === 'POST'
      ? methodField
      : methodMatch && methodMatch[1].toUpperCase() === 'GET'
        ? 'GET'
        : methodMatch && methodMatch[1].toUpperCase() === 'POST'
          ? 'POST'
          : 'GET'
  const urlField =
    field(content, 'URL / 接口') ||
    field(content, 'URL') ||
    field(content, 'url') ||
    field(content, '涉及接口') ||
    ''
  const path =
    (methodMatch && methodMatch[2]) ||
    (urlField.match(/\/[A-Za-z0-9_\-./{}:]+/) || [''])[0]
  const urlCandidates = Array.from(content.matchAll(/https?:\/\/[^\s`'"<>)\]，。]+/g)).map((m) => cleanUrlToken(m[0]))
  let url = ''
  const fieldUrl = urlField.match(/https?:\/\/[^\s`'"<>)\]，。]+/)
  if (fieldUrl) url = cleanUrlToken(fieldUrl[0])
  if (!url) url = urlCandidates.find((u) => path && u.includes(path)) || urlCandidates[0] || ''
  if (!url && path) url = path
  let body = ''
  // 1) 反馈原文 JSON params/body/data
  const jsonBlocks = Array.from(content.matchAll(/```json\s*([\s\S]*?)```/g))
  for (const block of jsonBlocks.reverse()) {
    try {
      const parsed = JSON.parse(block[1]) as Record<string, unknown>
      if (parsed && typeof parsed === 'object') {
        const candidate = parsed.params ?? parsed.body ?? parsed.data
        if (candidate !== undefined && candidate !== null && candidate !== '') {
          body = typeof candidate === 'string' ? candidate : JSON.stringify(candidate, null, 2)
          if (body.trim() && body.trim() !== '{}') break
        }
      }
    } catch {
      // ignore non-JSON blocks
    }
  }
  // 2) 「### 请求参数」代码块或段落
  if (!body || body.trim() === '{}') {
    const section = content.match(/###\s*请求参数[^\n]*\n+\`\`\`[^\n]*\n([\s\S]*?)\n\`\`\`/)
    if (section && section[1].trim()) body = section[1].trim()
  }
  // 3) 「- **请求参数**：...」行
  if (!body || body.trim() === '{}') {
    const inline = content.match(/^- \*\*请求参数\*\*[：:][ \t]*(.*)$/m)
    if (inline) {
      const raw = inline[1].trim().replace(/^`+|`+$/g, '')
      if (raw && /^([{\[]|.*=)/.test(raw)) body = raw
    }
  }
  if (body.trim() === '{}' || body.trim() === 'null') body = ''
  if (!url) url = id.replace(/\.md$/, '')
  const headers = body ? '{"Content-Type":"application/json"}' : ''
  return { method, url, headers, body }
}
async function scan(orca: OrcaWorkerApi): Promise<FeedbackItem[]> {
  const root = await docsDir(orca)
  if (!root) return []
  const items: FeedbackItem[] = []
  const readDateDir = async (dir: string, date: string): Promise<void> => {
    let files: string[] = []
    try {
      files = await fs.readdir(dir)
    } catch {
      return
    }
    for (const file of files.filter((f) => f.endsWith('.md')).sort()) {
      try {
        const content = await fs.readFile(path.join(dir, file), 'utf8')
        items.push(parseItem(`${date}/${file}`, date, content))
      } catch {
        // skip unreadable record
      }
    }
  }
  const walk = async (dir: string, depth: number): Promise<void> => {
    const base = path.basename(dir)
    if (isDateDir(base)) {
      await readDateDir(dir, base)
      return
    }
    if (depth > 5) return
    let entries: import('node:fs').Dirent[] = []
    try {
      entries = await fs.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const entry of entries) {
      if (entry.isDirectory() && !entry.name.startsWith('.')) {
        await walk(path.join(dir, entry.name), depth + 1)
      }
    }
  }
  await walk(root, 0)
  items.sort((a, b) => (a.date === b.date ? b.id.localeCompare(a.id) : b.date.localeCompare(a.date)))
  return items
}

function countsOf(items: FeedbackItem[]): FeedbackCounts {
  const open = items.filter((i) => !CLOSED_STATUSES.includes(i.status))
  return {
    openBugs: open.filter((i) => i.category === 'Bug').length,
    openTasks: open.filter((i) => i.category === '任务').length,
    total: items.length
  }
}

async function pushCounts(orca: OrcaWorkerApi, items: FeedbackItem[]): Promise<void> {
  const counts = countsOf(items)
  await orca.host
    .call('statusBar.update', {
      id: 'feedback-status',
      text: `Bug ${counts.openBugs} · 任务 ${counts.openTasks}`,
      tone: counts.openBugs > 0 ? 'danger' : counts.openTasks > 0 ? 'warning' : 'neutral',
      tooltip: `未处理的前端反馈：${counts.openBugs} 个 Bug，${counts.openTasks} 个任务`
    })
    .catch(() => {})
}

function resolveFile(root: string, id: string): string {
  if (!ID_PATTERN.test(id)) throw Object.assign(new Error('invalid feedback id'), { code: 'invalid_params' })
  if (isDateDir(path.basename(root))) {
    const idx = id.indexOf('/')
    return path.join(root, id.slice(idx + 1))
  }
  return path.join(root, id)
}

async function dateTarget(root: string, date: string): Promise<{ dir: string; date: string }> {
  if (isDateDir(path.basename(root))) return { dir: root, date: path.basename(root) }
  return { dir: path.join(root, date), date }
}

function localDate(now: Date): string {
  const y = now.getFullYear()
  const m = String(now.getMonth() + 1).padStart(2, '0')
  const d = String(now.getDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

function slugify(input: FeedbackSubmitInput): string {
  const ascii = `${input.title} ${input.url ?? ''}`
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
  return ascii || 'feedback'
}

type ApiRoute = { method: string; path: string }

async function readApiRoutes(root: string): Promise<ApiRoute[]> {
  let text = ''
  try {
    text = await fs.readFile(path.join(root, 'api-routes.md'), 'utf8')
  } catch {
    return []
  }
  const routes: ApiRoute[] = []
  const re = /^\|\s*(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s*\|\s*`?([^`|\s]+)`?\s*\|/gim
  for (const line of text.split(/\r?\n/)) {
    re.lastIndex = 0
    const match = re.exec(line)
    if (match) routes.push({ method: match[1].toUpperCase(), path: normalizePath(match[2]) })
  }
  return routes
}

function normalizePath(raw: string): string {
  let value = raw.trim().replace(/^[`'"]+|[`'"]+$/g, '')
  if (/^https?:\/\//i.test(value)) {
    try {
      value = new URL(value).pathname
    } catch {
      // keep raw
    }
  }
  value = value.split('?')[0].split('#')[0].trim()
  if (!value.startsWith('/')) return ''
  return value.length > 1 ? value.replace(/\/+$/, '') : value
}

function extractTarget(text: string): { method: string; path: string } {
  const methodMatch = text.match(/\b(GET|POST|PUT|DELETE|PATCH|HEAD|OPTIONS)\s+([\/][^\s\?`'"，,;)]*)/i)
  if (methodMatch) return { method: methodMatch[1].toUpperCase(), path: normalizePath(methodMatch[2]) }
  const urlMatch = text.match(/https?:\/\/[^\s`'")]+/i)
  if (urlMatch) return { method: '', path: normalizePath(urlMatch[0]) }
  const pathMatch = text.match(/(?:^|[\s`'"(])(\/[A-Za-z0-9_\-./{}:]+)/)
  return { method: '', path: pathMatch ? normalizePath(pathMatch[1]) : '' }
}

async function routeTag(root: string, input: FeedbackSubmitInput): Promise<{ tag: string; reason: string }> {
  const routes = await readApiRoutes(root)
  const target = extractTarget(`${input.url ?? ''} ${input.title ?? ''}`)
  if (!target.path) return { tag: '未知', reason: '反馈里无法确定接口路径' }
  if (routes.length === 0) return { tag: '未知', reason: 'api-routes.md 不存在或没有路由' }
  const hit = routes.find((r) => r.path === target.path && (!target.method || r.method === target.method))
  if (hit) return { tag: '我的', reason: `匹配到 ${hit.method} ${hit.path}` }
  return { tag: '他人', reason: `${target.method ? target.method + ' ' : ''}${target.path} 不在 api-routes.md 中` }
}

function buildRecord(input: FeedbackSubmitInput, time: string, tag = '未知'): string {
  const label = input.category === 'bug' ? 'Bug' : '任务'
  const lines = [
    `# ${input.title.trim()}`,
    '',
    `- **类别**：${label}`,
    '- **状态**：未处理',
    `- **一句话摘要**：${input.title.trim()}`,
    `- **涉及接口**：${input.url?.trim() || '（未填）'}`,
    '- **来源**：Orca 插件「前端反馈」表单',
    `- **反馈时间**：${time}`,
    `- **反馈人**：${input.reporter?.trim() || '（未填）'}`,
    `- **环境**：${input.env?.trim() || '（未填）'}`,
    `- **标签**：${tag}`,
    '',
    '## 问题描述',
    '',
    input.url?.trim() ? `- URL：${input.url.trim()}` : '- URL：（未填）'
  ]
  if (input.params?.trim()) lines.push('', '### 请求参数', '', '```', input.params.trim(), '```')
  if (input.response?.trim()) lines.push('', '### 响应结果', '', '```', input.response.trim(), '```')
  if (input.error?.trim()) lines.push('', '### 错误信息', '', '```', input.error.trim(), '```')
  lines.push('', '## 反馈原文', '', '```json', JSON.stringify(input, null, 2), '```', '')
  return lines.join('\n')
}

export default async function activate(orca: OrcaWorkerApi): Promise<void> {
  const refresh = async () => {
    const items = await scan(orca)
    await pushCounts(orca, items)
    return { items, counts: countsOf(items) }
  }

  orca.panels.handle('feedback.list', async (input) => {
    const { items } = await refresh()
    const category = input?.category ?? 'all'
    const status = input?.status ?? 'all'
    const query = (input?.query ?? '').trim().toLowerCase()
    const filtered = items.filter((item) => {
      if (category !== 'all' && item.category !== category) return false
      if (status !== 'all' && item.status !== status) return false
      if (query) {
        const hay = `${item.title} ${item.summary} ${item.endpoint} ${item.reporter}`.toLowerCase()
        if (!hay.includes(query)) return false
      }
      return true
    })
    return { items: filtered, counts: countsOf(items) }
  })

  orca.panels.handle('feedback.read', async ({ id }) => {
    const root = await requireDocsDir(orca)
    const content = await fs.readFile(resolveFile(root, id), 'utf8')
    return { content, probe: extractProbe(content, id) }
  })

  orca.panels.handle('feedback.probe', async (input) => {
    const method = String(input?.method ?? '').toUpperCase()
    if (method !== 'GET' && method !== 'POST') {
      throw Object.assign(new Error('method must be GET or POST'), { code: 'invalid_params' })
    }
    const rawUrl = String(input?.url ?? '').trim()
    let target: URL
    try {
      target = new URL(rawUrl)
    } catch {
      throw Object.assign(new Error('请输入完整 URL（http:// 或 https:// 开头）'), { code: 'invalid_params' })
    }
    if (target.protocol !== 'http:' && target.protocol !== 'https:') {
      throw Object.assign(new Error('只支持 http / https URL'), { code: 'invalid_params' })
    }
    const headers: Record<string, string> = {}
    const rawHeaders = String(input?.headers ?? '').trim()
    if (rawHeaders) {
      let parsed: unknown
      try {
        parsed = JSON.parse(rawHeaders)
      } catch {
        throw Object.assign(new Error('请求头需要是 JSON 对象，如 {"Authorization":"Bearer ..."}'), { code: 'invalid_params' })
      }
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) headers[k] = String(v)
      }
    }
    const body = method === 'POST' ? String(input?.body ?? '') : undefined
    const rawBody = String(input?.body ?? '').trim()
    if (method === 'GET' && rawBody) {
      try {
        const parsed = JSON.parse(rawBody)
        if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
            target.searchParams.set(k, typeof v === 'string' ? v : JSON.stringify(v))
          }
        }
      } catch {
        // ignore non-JSON params for GET
      }
    }
    if (body && !Object.keys(headers).some((k) => k.toLowerCase() === 'content-type')) {
      headers['Content-Type'] = 'application/json'
    }
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), 15_000)
    const started = Date.now()
    try {
      const response = await fetch(target.toString(), {
        method,
        headers,
        body: body ? body : undefined,
        signal: controller.signal
      })
      const text = await response.text()
      return {
        ok: response.ok,
        status: response.status,
        statusText: response.statusText,
        durationMs: Date.now() - started,
        headers: Object.fromEntries(response.headers.entries()),
        body: text.slice(0, 20_000)
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error)
      throw Object.assign(new Error(message.includes('aborted') ? '请求超时（15 秒）' : message), { code: 'action_failed' })
    } finally {
      clearTimeout(timer)
    }
  })

  orca.panels.handle('feedback.setStatus', async ({ id, status }) => {
    if (!STATUSES.includes(status)) {
      throw Object.assign(new Error(`unknown status: ${status}`), { code: 'invalid_params' })
    }
    const root = await requireDocsDir(orca)
    await writeStatus(root, id, status)
    const { items } = await refresh()
    orca.panels.post('feedback.changed', { items, counts: countsOf(items) })
    return { ok: true as const }
  })

  orca.panels.handle('feedback.setStatusMany', async ({ ids, status }) => {
    if (!STATUSES.includes(status)) {
      throw Object.assign(new Error(`unknown status: ${status}`), { code: 'invalid_params' })
    }
    const root = await requireDocsDir(orca)
    let updated = 0
    for (const id of ids) {
      try {
        await writeStatus(root, id, status)
        updated++
      } catch {
        // skip unreadable or invalid records
      }
    }
    const { items } = await refresh()
    orca.panels.post('feedback.changed', { items, counts: countsOf(items) })
    return { ok: true as const, updated }
  })

  orca.panels.handle('feedback.deleteMany', async ({ ids }) => {
    const root = await requireDocsDir(orca)
    let deleted = 0
    for (const id of ids) {
      try {
        await fs.unlink(resolveFile(root, id))
        deleted++
      } catch {
        // skip missing or invalid records
      }
    }
    const { items } = await refresh()
    orca.panels.post('feedback.changed', { items, counts: countsOf(items) })
    return { ok: true as const, deleted }
  })

  orca.panels.handle('feedback.bots', async () => {
    try {
      const stdout = await runOrca(['bot', 'list', '--json'])
      const parsed = JSON.parse(stdout) as { result?: { bots?: unknown } }
      const bots = Array.isArray(parsed.result?.bots) ? (parsed.result?.bots as Array<{ name?: unknown }>) : []
      const names = bots.map((b) => String(b.name ?? '')).filter(Boolean)
      return { bots: names }
    } catch {
      return { bots: [] }
    }
  })

  orca.panels.handle('feedback.submit', async (input) => {
    if (!input.title?.trim()) throw Object.assign(new Error('title is required'), { code: 'invalid_params' })
    const root = await requireDocsDir(orca)
    const now = new Date()
    const target = await dateTarget(root, localDate(now))
    const date = target.date
    const dir = target.dir
    await fs.mkdir(dir, { recursive: true })
    const base = slugify(input)
    let slug = base
    for (let n = 2; n < 1000; n++) {
      try {
        await fs.access(path.join(dir, `${slug}.md`))
        slug = `${base}-${n}`
      } catch {
        break
      }
    }
    const id = `${date}/${slug}.md`
    const { tag, reason } = await routeTag(root, input)
    const record = buildRecord(input, now.toISOString(), tag).replace('## 问题描述', `## 问题描述\n\n标签依据：${reason}`)
    await fs.writeFile(path.join(dir, `${slug}.md`), record, 'utf8')
    const { items } = await refresh()
    orca.panels.post('feedback.changed', { items, counts: countsOf(items) })
    return { id }
  })

  orca.panels.handle('feedback.settings', async () => ({
    docsDir: await docsDir(orca),
    webhookUrl: await webhookUrl(orca),
    bot: await botSetting(orca),
    currentBot: await detectCurrentBot(),
    defaultHeaders: await defaultHeadersSetting(orca)
  }))

  orca.panels.handle('feedback.savePresetHeaders', async ({ headers }) => {
    const value = String(headers ?? '').trim()
    if (value) {
      let parsed: unknown
      try {
        parsed = JSON.parse(value)
      } catch {
        throw Object.assign(new Error('预设请求头需要是 JSON 对象，如 {"Authorization":"Bearer ..."}'), { code: 'invalid_params' })
      }
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        throw Object.assign(new Error('预设请求头需要是 JSON 对象'), { code: 'invalid_params' })
      }
    }
    await orca.settings.set('defaultHeaders', value)
    return { defaultHeaders: value }
  })

  orca.panels.handle('feedback.saveSettings', async (input) => {
    const next = {
      docsDir: (input?.docsDir ?? '').trim(),
      webhookUrl: (input?.webhookUrl ?? '').trim(),
      bot: (input?.bot ?? '').trim(),
      defaultHeaders: (input?.defaultHeaders ?? '').trim()
    }
    await orca.settings.set('docsDir', next.docsDir)
    await orca.settings.set('webhookUrl', next.webhookUrl)
    await orca.settings.set('bot', next.bot)
    await orca.settings.set('defaultHeaders', next.defaultHeaders)
    const { items, counts } = await refresh()
    orca.panels.post('feedback.changed', { items, counts })
    return { ...next, currentBot: await detectCurrentBot() }
  })

  orca.panels.handle('feedback.startWork', async ({ id, mode, bot }) => {
    const root = await requireDocsDir(orca)
    const content = await fs.readFile(resolveFile(root, id), 'utf8')
    const titleMatch = content.match(/^#\s+(.*)$/m)
    const title = titleMatch ? titleMatch[1].trim() : id.replace(/\.md$/, '')
    const subject = mode === 'repro' ? `复现排查：${title}` : `修复：${title}`
    const botName = bot?.trim() || (await botSetting(orca)) || (await detectCurrentBot())
    if (!botName) {
      throw Object.assign(new Error('没有可用的处理 Bot，请先在「设置」里选择处理 Bot'), { code: 'invalid_params' })
    }
    const body = `来自前端反馈插件（${id}）：\n\n${buildWorkerSpec(content, mode)}`
    const tmp = path.join(os.tmpdir(), `ff-${Date.now()}.md`)
    await fs.writeFile(tmp, body, 'utf8')
    let stdout = ''
    try {
      stdout = await runOrca([
        'orchestration',
        'send',
        '--environment',
        'local',
        '--to',
        `bot:${botName}`,
        '--from',
        `bot:${botName}`,
        '--chat',
        'new',
        '--type',
        'handoff',
        '--subject',
        subject,
        '--body-file',
        tmp,
        '--json'
      ])
    } finally {
      await fs.unlink(tmp).catch(() => {})
    }
    let chatId = ''
    const findChatId = (value: unknown): string => {
      if (!value || typeof value !== 'object') return ''
      for (const [key, entry] of Object.entries(value as Record<string, unknown>)) {
        if (key.toLowerCase().includes('chat') && typeof entry === 'string' && entry.length > 0) return entry
        if (typeof entry === 'string' && /^chat_[A-Za-z0-9]+$/.test(entry)) return entry
        const nested = findChatId(entry)
        if (nested) return nested
      }
      return ''
    }
    try {
      chatId = findChatId(JSON.parse(stdout))
    } catch {
      const match = stdout.match(/chat_[A-Za-z0-9]+/)
      if (match) chatId = match[0]
    }
    if (!chatId) {
      try {
        const chatsOut = await runOrca(['bot', 'chats', '--bot', botName, '--json'])
        const parsed = JSON.parse(chatsOut) as { result?: { chats?: Array<{ id?: string; title?: string }> } }
        const chats = parsed.result?.chats ?? []
        const hit = chats.find((c) => typeof c.title === 'string' && c.title.includes(title))
        chatId = hit?.id ?? ''
      } catch {
        // chat id is best effort
      }
    }
    if (chatId) {
      await runOrca(['bot', 'chats', 'open', chatId, '--bot', botName, '--focus', '--json']).catch(() => {})
    }
    await writeStatus(root, id, '处理中').catch(() => {})
    const { items, counts } = await refresh()
    orca.panels.post('feedback.changed', { items, counts })
    const message =
      mode === 'repro'
        ? `已发给 bot「${botName}」复现排查${chatId ? `（聊天已打开）` : ''}`
        : `已发给 bot「${botName}」修复${chatId ? `（聊天已打开）` : ''}`
    return { chatId, message }
  })

  orca.commands.register('feedback-inbox.refresh', async () => {
    const { items, counts } = await refresh()
    orca.panels.post('feedback.changed', { items, counts })
    return `前端反馈：${counts.openBugs} 个未处理 Bug，${counts.openTasks} 个未处理任务`
  })

  void refresh()
}

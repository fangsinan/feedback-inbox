// No build step: Orca strips the types and compiles the JSX when the panel loads.
import {
  atom,
  Badge,
  Button,
  Checkbox,
  Code,
  Collapsible,
  EmptyState,
  Heading,
  IconButton,
  Input,
  Markdown,
  plugin,
  read,
  Row,
  Separator,
  set,
  Stack,
  Tab,
  Tabs,
  Text,
  Textarea,
  update,
  type PanelContext
} from 'orca'
import type { FeedbackCounts, FeedbackItem } from './protocol'

const STATUSES = ['未处理', '处理中', '已处理', '已修复', '暂不处理', '已归档']
const CATEGORIES = ['Bug', '任务', '未知']
const TAGS = ['我的', '他人', '未知']

const items = atom<FeedbackItem[] | null>(null)
const counts = atom<FeedbackCounts | null>(null)
const tab = atom<'list' | 'new' | 'settings' | 'probe'>('list')
const categoryFilter = atom('categoryFilter', 'all')
const statusFilter = atom('statusFilter', 'all')
const dateFilter = atom('dateFilter', 'all')
const tagFilter = atom('tagFilter', '我的')
const page = atom('page', 1)
const query = atom('query', '')
const PAGE_SIZE = 50

const selectedId = atom<string | null>(null)
const detail = atom<string | null>(null)
const checkedIds = atom<string[]>([])
const batchMessage = atom<string | null>(null)
const bots = atom<string[]>([])

const fTitle = atom('fTitle', '')
const fCategory = atom('fCategory', 'bug')
const fUrl = atom('fUrl', '')
const fParams = atom('fParams', '')
const fResponse = atom('fResponse', '')
const fError = atom('fError', '')
const fReporter = atom('fReporter', '')
const fEnv = atom('fEnv', '')
const formMessage = atom<string | null>(null)
const submitting = atom(false)

const settings = atom<{ docsDir: string; webhookUrl: string; bot: string; currentBot: string; defaultHeaders: string } | null>(null)
const sDocsDir = atom('sDocsDir', '')
const sWebhookUrl = atom('sWebhookUrl', '')
const sBot = atom('sBot', '')
const sDefaultHeaders = atom('sDefaultHeaders', '')
const presetMessage = atom<string | null>(null)
const settingsMessage = atom<string | null>(null)
const savingSettings = atom(false)
const workMessage = atom<string | null>(null)
const working = atom(false)

const probeMethod = atom<'GET' | 'POST'>('GET')
const probeUrl = atom('probeUrl', '')
const probeHeaders = atom('probeHeaders', '')
const probeBody = atom('probeBody', '')
const probeResult = atom<{ ok: boolean; status: number; statusText: string; durationMs: number; headers: Record<string, string>; body: string } | null>(null)
const probeError = atom<string | null>(null)
const probing = atom(false)

async function refresh(): Promise<void> {
  const answer = await plugin.request('feedback.list', undefined)
  set(items, answer.items)
  set(counts, answer.counts)
}

async function loadSettings(): Promise<void> {
  try {
    const info = await plugin.request('feedback.settings')
    set(settings, info)
    set(sDocsDir, info.docsDir)
    set(sWebhookUrl, info.webhookUrl)
    set(sBot, info.bot || '')
    set(sDefaultHeaders, info.defaultHeaders || '')
    if (!info.docsDir) set(tab, 'settings')
  } catch {
    // settings are optional for the list view
  }
}

async function loadBots(): Promise<void> {
  try {
    const answer = await plugin.request('feedback.bots')
    set(bots, answer.bots)
  } catch {
    set(bots, [])
  }
}

async function saveSettings(): Promise<void> {
  set(savingSettings, true)
  set(settingsMessage, null)
  try {
    const saved = await plugin.request('feedback.saveSettings', {
      docsDir: read(sDocsDir),
      webhookUrl: read(sWebhookUrl),
      bot: read(sBot),
      defaultHeaders: read(sDefaultHeaders)
    })
    set(settings, saved)
    set(settingsMessage, '设置已保存')
    await refresh()
  } catch (error) {
    set(settingsMessage, `保存失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    set(savingSettings, false)
  }
}

function openDetail(item: FeedbackItem): void {
  set(selectedId, item.id)
  set(detail, null)
  set(workMessage, null)
  void plugin.request('feedback.read', { id: item.id }).then((answer) => {
    if (read(selectedId) === item.id) {
      set(detail, answer.content)
      if (answer.probe) {
        set(probeMethod, answer.probe.method === 'POST' ? 'POST' : 'GET')
        set(probeUrl, answer.probe.url || '')
        set(probeHeaders, answer.probe.headers || '')
        set(probeBody, answer.probe.body || '')
        set(probeResult, null)
        set(probeError, null)
      }
    }
  })
}

async function startWork(id: string, mode: 'repro' | 'fix'): Promise<void> {
  set(working, true)
  set(workMessage, mode === 'repro' ? '正在安排复现排查…' : '正在安排修复…')
  try {
    const answer = await plugin.request('feedback.startWork', { id, mode })
    set(workMessage, answer.message)
    await refresh()
    const answerRead = await plugin.request('feedback.read', { id })
    if (read(selectedId) === id) set(detail, answerRead.content)
  } catch (error) {
    set(workMessage, `发送失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    set(working, false)
  }
}

function mergeHeaders(preset: string, current: string): string {
  const merged: Record<string, string> = {}
  const apply = (raw: string) => {
    const text = raw.trim()
    if (!text) return
    try {
      const parsed = JSON.parse(text)
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) merged[k] = String(v)
      }
    } catch {
      // leave to worker validation
    }
  }
  apply(preset)
  apply(current)
  return Object.keys(merged).length > 0 ? JSON.stringify(merged, null, 2) : ''
}

async function savePresetHeaders(): Promise<void> {
  try {
    const answer = await plugin.request('feedback.savePresetHeaders', { headers: read(probeHeaders) })
    set(sDefaultHeaders, answer.defaultHeaders)
    const cur = read(settings)
    if (cur) set(settings, { ...cur, defaultHeaders: answer.defaultHeaders })
    set(presetMessage, read(probeHeaders).trim() ? '已保存为预设请求头（之后每次接口测试自动带上）' : '已清空预设请求头')
  } catch (error) {
    set(presetMessage, `保存失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function sendProbe(): Promise<void> {
  const url = read(probeUrl).trim()
  if (!url) {
    set(probeError, '请输入 URL')
    return
  }
  set(probing, true)
  set(probeError, null)
  set(probeResult, null)
  try {
    const preset = read(settings)?.defaultHeaders ?? read(sDefaultHeaders)
    const answer = await plugin.request('feedback.probe', {
      method: read(probeMethod),
      url,
      headers: mergeHeaders(preset, read(probeHeaders)),
      body: read(probeBody)
    })
    set(probeResult, answer)
  } catch (error) {
    set(probeError, error instanceof Error ? error.message : String(error))
  } finally {
    set(probing, false)
  }
}

function toggleChecked(id: string, checked: boolean): void {
  update(checkedIds, (prev) => (checked ? (prev.includes(id) ? prev : [...prev, id]) : prev.filter((x) => x !== id)))
}

async function batchSetStatus(status: string): Promise<void> {
  const ids = [...read(checkedIds)]
  if (ids.length === 0) return
  try {
    const answer = await plugin.request('feedback.setStatusMany', { ids, status })
    set(batchMessage, `已把 ${answer.updated} 条标记为「${status}」`)
    set(checkedIds, [])
    await refresh()
  } catch (error) {
    set(batchMessage, `批量更新失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

async function batchStartWork(mode: 'repro' | 'fix'): Promise<void> {
  const ids = [...read(checkedIds)]
  if (ids.length === 0) return
  set(working, true)
  set(workMessage, mode === 'repro' ? `正在批量安排 ${ids.length} 条复现排查…` : `正在批量安排 ${ids.length} 条修复…`)
  let ok = 0
  let fail = 0
  for (const id of ids) {
    try {
      await plugin.request('feedback.startWork', { id, mode })
      ok++
    } catch {
      fail++
    }
  }
  set(workMessage, `已批量发送：成功 ${ok} 条${fail > 0 ? `，失败 ${fail} 条` : ''}`)
  set(checkedIds, [])
  await refresh()
  set(working, false)
}

async function batchDelete(): Promise<void> {
  const ids = [...read(checkedIds)]
  if (ids.length === 0) return
  try {
    const answer = await plugin.request('feedback.deleteMany', { ids })
    set(batchMessage, `已删除 ${answer.deleted} 条`)
    set(checkedIds, [])
    await refresh()
  } catch (error) {
    set(batchMessage, `批量删除失败：${error instanceof Error ? error.message : String(error)}`)
  }
}

function closeDetail(): void {
  set(selectedId, null)
  set(detail, null)
}

async function changeStatus(id: string, status: string): Promise<void> {
  await plugin.request('feedback.setStatus', { id, status })
  await refresh()
  const answer = await plugin.request('feedback.read', { id })
  if (read(selectedId) === id) set(detail, answer.content)
}

async function submit(): Promise<void> {
  const title = read(fTitle).trim()
  if (!title) {
    set(formMessage, '标题必填')
    return
  }
  set(submitting, true)
  set(formMessage, null)
  try {
    const answer = await plugin.request('feedback.submit', {
      title,
      category: read(fCategory) === 'task' ? 'task' : 'bug',
      url: read(fUrl),
      params: read(fParams),
      response: read(fResponse),
      error: read(fError),
      reporter: read(fReporter),
      env: read(fEnv)
    })
    set(fTitle, '')
    set(fUrl, '')
    set(fParams, '')
    set(fResponse, '')
    set(fError, '')
    set(formMessage, `已记录：${answer.id}`)
    await refresh()
    set(tab, 'list')
  } catch (error) {
    set(formMessage, `提交失败：${error instanceof Error ? error.message : String(error)}`)
  } finally {
    set(submitting, false)
  }
}

export function setup(ctx: PanelContext): void {
  ctx.subscriptions.push(
    plugin.on('feedback.changed', (payload) => {
      set(items, payload.items)
      set(counts, payload.counts)
    })
  )
  void refresh()
  void loadSettings()
  void loadBots()
}

function categoryTone(category: string) {
  return category === 'Bug' ? ('danger' as const) : category === '任务' ? ('accent' as const) : ('neutral' as const)
}

function statusTone(status: string) {
  return status === '已修复' ? ('success' as const) : status === '处理中' ? ('warning' as const) : ('neutral' as const)
}

function autoRows(text: string, min = 3, max = 20): number {
  const lines = text.split('\n').length + 1
  return Math.min(max, Math.max(min, lines))
}

function looksLikeHtml(text: string): boolean {
  return /^\s*(<!doctype|<html|<head|<body|<div|<table|<p[ >]|<span|<h[1-6][ >])/i.test(text)
}

function htmlToText(raw: string): string {
  return raw
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<style[\s\S]*?<\/style>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|tr|li|h[1-6]|table|section)>/gi, '\n')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/g, ' ')
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/[ \t]+/g, ' ')
    .replace(/ *\n */g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
}

function ProbeFields() {
  const result = read(probeResult)
  const pretty = (() => {
    if (!result) return ''
    try {
      return JSON.stringify(JSON.parse(result.body), null, 2)
    } catch {
      return result.body
    }
  })()
  return (
    <Stack gap="sm">
      <Stack gap="xs">
        <Text size="xs" muted>请求方法</Text>
        <Row gap="xs" wrap>
          {(['GET', 'POST'] as const).map((m) => (
            <Button
              key={m}
              size="xs"
              variant={read(probeMethod) === m ? 'outline' : 'ghost'}
              tone={read(probeMethod) === m ? 'accent' : undefined}
              onPress={() => set(probeMethod, m)}
            >
              {m}
            </Button>
          ))}
        </Row>
      </Stack>
      <Input label="URL" placeholder="https://api.example.com/items/list" value={read(probeUrl)} onChange={(v) => set(probeUrl, v)} />
      <Textarea label="请求头（JSON，可选）" rows={autoRows(read(probeHeaders), 2)} placeholder='{"Authorization":"Bearer ..."}' value={read(probeHeaders)} onChange={(v) => set(probeHeaders, v)} />
      <Row gap="xs" wrap align="center">
        <Button size="xs" variant="outline" onPress={() => void savePresetHeaders()}>
          保存为预设请求头
        </Button>
        {read(settings)?.defaultHeaders ? (
          <Badge tone="accent">已带预设请求头</Badge>
        ) : null}
      </Row>
      {read(presetMessage) ? (
        <Text size="xs" tone="accent">
          {read(presetMessage)}
        </Text>
      ) : null}
      <Textarea
        label={read(probeMethod) === 'GET' ? '请求参数（GET 会拼到 query）' : '请求体 / 参数'}
        rows={autoRows(read(probeBody), 3)}
        placeholder='{"status":"open"}'
        value={read(probeBody)}
        onChange={(v) => set(probeBody, v)}
      />
      <Row gap="xs" align="center">
        <Button tone="accent" size="sm" icon="play" disabled={read(probing)} onPress={() => void sendProbe()}>
          {read(probing) ? '请求中…' : '发送请求'}
        </Button>
      </Row>
      {read(probeError) ? (
        <Text size="xs" tone="danger">
          {read(probeError)}
        </Text>
      ) : null}
      {result ? (
        <Stack gap="xs">
          <Row gap="xs" wrap align="center">
            <Badge tone={result.ok ? 'success' : 'danger'}>{`${result.status} ${result.statusText}`}</Badge>
            <Text size="xs" muted>{`${result.durationMs} ms`}</Text>
            {looksLikeHtml(result.body) ? <Badge tone="accent">HTML</Badge> : null}
          </Row>
          {looksLikeHtml(result.body) ? (
            <Stack gap="xs">
              <Text size="xs" muted>响应内容（文本预览）</Text>
              <Code block>{htmlToText(result.body) || '（空响应）'}</Code>
              <Collapsible title="原始 HTML">
                <Code block>{result.body}</Code>
              </Collapsible>
            </Stack>
          ) : (
            <Code block>{pretty || '（空响应）'}</Code>
          )}
        </Stack>
      ) : null}
    </Stack>
  )
}

function ProbeView() {
  return (
    <Stack gap="md">
      <Text muted size="xs">
        发送 GET / POST 请求查看测试结果；在反馈详情里会自动带入该条记录的接口与参数。
      </Text>
      <ProbeFields />
    </Stack>
  )
}

function DetailView({ item }: { item: FeedbackItem }) {
  const content = read(detail)
  const hasBot = botAvailable(read(settings), read(sBot))
  const currentStatus = read(items)?.find((i) => i.id === item.id)?.status ?? item.status
  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Button variant="ghost" size="sm" icon="next" onPress={closeDetail}>
          返回列表
        </Button>
        <Row gap="xs" align="center">
          {item.tag ? <Badge tone={item.tag === '我的' ? 'accent' : 'neutral'}>{item.tag}</Badge> : null}
          <Badge tone={categoryTone(item.category)}>{item.category}</Badge>
        </Row>
      </Row>
      <Heading level={2}>{item.title}</Heading>
      <Stack gap="xs">
        <Text size="xs" muted>状态</Text>
        <Row gap="xs" wrap>
          {STATUSES.map((s) => (
            <Button
              key={s}
              size="xs"
              variant={currentStatus === s ? 'outline' : 'ghost'}
              tone={currentStatus === s ? 'accent' : undefined}
              onPress={() => void changeStatus(item.id, s)}
            >
              {s}
            </Button>
          ))}
        </Row>
      </Stack>
      <Row gap="xs" wrap>
        <Button size="sm" variant="outline" icon="search" disabled={read(working) || !hasBot} onPress={() => void startWork(item.id, 'repro')}>
          复现并排查
        </Button>
        <Button size="sm" tone="accent" icon="wrench" disabled={read(working) || !hasBot} onPress={() => void startWork(item.id, 'fix')}>
          修复
        </Button>
      </Row>
      {!hasBot ? (
        <Text size="xs" tone="warning">
          没有可用的处理 Bot，请先在「设置」里选择处理 Bot
        </Text>
      ) : null}
      {read(workMessage) ? (
        <Text size="xs" tone="accent">
          {read(workMessage)}
        </Text>
      ) : null}
      <Separator />
      <Text size="sm">接口测试</Text>
      <ProbeFields />
      <Separator />
      {content === null ? (
        <Text muted size="xs">
          加载中…
        </Text>
      ) : (
        <Markdown content={content} />
      )}
    </Stack>
  )
}

function toggleAllChecked(ids: string[], checked: boolean): void {
  if (checked) update(checkedIds, (prev) => [...prev, ...ids.filter((id) => !prev.includes(id))])
  else update(checkedIds, (prev) => prev.filter((id) => !ids.includes(id)))
}

function ListView() {
  const all = read(items)
  const hasBot = botAvailable(read(settings), read(sBot))
  const category = read(categoryFilter)
  const status = read(statusFilter)
  const date = read(dateFilter)
  const tag = read(tagFilter)
  const search = read(query).trim().toLowerCase()
  const dates = Array.from(new Set((all ?? []).map((i) => i.date))).sort().reverse()
  const filtered = (all ?? []).filter((item) => {
    if (category !== 'all' && item.category !== category) return false
    if (status !== 'all' && item.status !== status) return false
    if (date !== 'all' && item.date !== date) return false
    if (tag !== 'all' && item.tag !== tag) return false
    if (search) {
      const hay = `${item.title} ${item.summary} ${item.endpoint} ${item.reporter} ${item.tag ?? ''}`.toLowerCase()
      if (!hay.includes(search)) return false
    }
    return true
  })
  const totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
  const currentPage = Math.min(read(page), totalPages)
  const paged = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
  const filteredIds = filtered.map((i) => i.id)
  const checked = read(checkedIds)
  const allChecked = filteredIds.length > 0 && filteredIds.every((id) => checked.includes(id))

  return (
    <Stack gap="md">
      <Row gap="xs" wrap align="center">
        {['all', ...CATEGORIES].map((c) => (
          <Button
            key={c}
            size="xs"
            variant={category === c ? 'outline' : 'ghost'}
            tone={category === c ? 'accent' : undefined}
            onPress={() => {
              set(categoryFilter, c)
              set(page, 1)
            }}
          >
            {c === 'all' ? '全部类别' : c}
          </Button>
        ))}
      </Row>
      <Row gap="xs" wrap align="center">
        {['all', ...STATUSES].map((s) => (
          <Button
            key={s}
            size="xs"
            variant={status === s ? 'outline' : 'ghost'}
            tone={status === s ? 'accent' : undefined}
            onPress={() => {
              set(statusFilter, s)
              set(page, 1)
            }}
          >
            {s === 'all' ? '全部状态' : s}
          </Button>
        ))}
      </Row>
      <Row gap="xs" wrap align="center">
        {['all', ...TAGS].map((t) => (
          <Button
            key={t}
            size="xs"
            variant={tag === t ? 'outline' : 'ghost'}
            tone={tag === t ? 'accent' : undefined}
            onPress={() => {
              set(tagFilter, t)
              set(page, 1)
            }}
          >
            {t === 'all' ? '全部标签' : t}
          </Button>
        ))}
      </Row>
      <Row gap="xs" wrap align="center">
        {['all', ...dates].map((d) => (
          <Button
            key={d}
            size="xs"
            variant={date === d ? 'outline' : 'ghost'}
            tone={date === d ? 'accent' : undefined}
            onPress={() => {
              set(dateFilter, d)
              set(page, 1)
            }}
          >
            {d === 'all' ? '全部日期' : d}
          </Button>
        ))}
      </Row>
      <Input
        label="搜索"
        labelHidden
        type="search"
        placeholder="搜索标题 / 接口 / 摘要 / 反馈人"
        value={read(query)}
        onChange={(value) => {
          set(query, value)
          set(page, 1)
        }}
      />
      {all === null ? (
        <Text muted size="xs">
          加载中…
        </Text>
      ) : filtered.length === 0 ? (
        <EmptyState
          title={all.length === 0 ? '还没有反馈记录' : '没有匹配的反馈'}
          description={all.length === 0 ? '切到「提交反馈」填写一条。' : '调整筛选条件试试。'}
          icon="file-text"
        />
      ) : (
        <Stack gap="sm">
          <Row gap="sm" align="center" justify="between">
            <Checkbox
              label={`全选（${filtered.length} 条）`}
              checked={allChecked}
              onChange={(value) => toggleAllChecked(filteredIds, value)}
            />
            {checked.length > 0 ? (
              <Button size="xs" variant="ghost" onPress={() => set(checkedIds, [])}>
                全不选
              </Button>
            ) : null}
          </Row>
          {checked.length > 0 ? (
            <Row gap="xs" wrap align="center">
              <Badge tone="accent">{`已选 ${checked.length} 条`}</Badge>
              <Button size="xs" variant="outline" icon="search" disabled={read(working) || !hasBot} onPress={() => void batchStartWork('repro')}>
                批量排查
              </Button>
              <Button size="xs" variant="outline" tone="accent" icon="wrench" disabled={read(working) || !hasBot} onPress={() => void batchStartWork('fix')}>
                批量修复
              </Button>
              {STATUSES.map((s) => (
                <Button key={s} size="xs" variant="outline" onPress={() => void batchSetStatus(s)}>
                  {`标记为 ${s}`}
                </Button>
              ))}
              <Button size="xs" variant="outline" tone="danger" onPress={() => void batchDelete()}>
                删除
              </Button>
              <Button size="xs" variant="ghost" onPress={() => set(checkedIds, [])}>
                清空
              </Button>
            </Row>
          ) : null}
          {read(batchMessage) ? (
            <Text size="xs" tone="accent">
              {read(batchMessage)}
            </Text>
          ) : null}
          {read(workMessage) ? (
            <Text size="xs" tone="accent">
              {read(workMessage)}
            </Text>
          ) : null}
          {paged.map((item) => (
            <Row key={item.id} gap="sm" align="center" justify="between">
              <Checkbox
                label={item.title}
                description={`${item.date} · ${item.category} · ${item.status}${item.tag ? ` · ${item.tag}` : ''}${item.endpoint ? ` · ${item.endpoint}` : ''}`}
                checked={checked.includes(item.id)}
                onChange={(value) => toggleChecked(item.id, value)}
              />
              <Row gap="xs" align="center">
                <Button size="xs" variant="ghost" icon="search" disabled={read(working) || !hasBot} onPress={() => void startWork(item.id, 'repro')}>
                  排查
                </Button>
                <Button size="xs" variant="ghost" tone="accent" icon="wrench" disabled={read(working) || !hasBot} onPress={() => void startWork(item.id, 'fix')}>
                  修复
                </Button>
                <Button size="xs" variant="ghost" icon="edit" onPress={() => openDetail(item)}>
                  详情
                </Button>
              </Row>
            </Row>
          ))}
          {totalPages > 1 ? (
            <Row gap="xs" align="center" justify="between">
              <Button
                size="xs"
                variant="outline"
                disabled={currentPage <= 1}
                onPress={() => set(page, Math.max(1, currentPage - 1))}
              >
                上一页
              </Button>
              <Text muted size="xs">
                {`第 ${currentPage} / ${totalPages} 页 · 共 ${filtered.length} 条`}
              </Text>
              <Button
                size="xs"
                variant="outline"
                disabled={currentPage >= totalPages}
                onPress={() => set(page, Math.min(totalPages, currentPage + 1))}
              >
                下一页
              </Button>
            </Row>
          ) : null}
        </Stack>
      )}
    </Stack>
  )
}

function NewView() {
  const info = read(settings)
  const curl =
    info && info.webhookUrl
      ? `curl -X POST '${info.webhookUrl}' \\\n  -H 'Content-Type: application/json' \\\n  -d '{"title":"...","url":"https://...","params":{},"response":"","error":"","env":"测试"}'`
      : null
  return (
    <Stack gap="md">
      <Input label="标题" placeholder="一句话标题，如：列表筛选时报 500" value={read(fTitle)} onChange={(v) => set(fTitle, v)} />
      <Stack gap="xs">
        <Text size="xs" muted>类别</Text>
        <Row gap="xs" wrap>
          <Button
            size="xs"
            variant={read(fCategory) === 'bug' ? 'outline' : 'ghost'}
            tone={read(fCategory) === 'bug' ? 'accent' : undefined}
            onPress={() => set(fCategory, 'bug')}
          >
            Bug（已有接口行为不对）
          </Button>
          <Button
            size="xs"
            variant={read(fCategory) === 'task' ? 'outline' : 'ghost'}
            tone={read(fCategory) === 'task' ? 'accent' : undefined}
            onPress={() => set(fCategory, 'task')}
          >
            任务（接口缺失 / 新需求）
          </Button>
        </Row>
      </Stack>
      <Input label="URL" placeholder="接口地址 / 页面地址，如 https://api.example.com/items/list" value={read(fUrl)} onChange={(v) => set(fUrl, v)} />
      <Textarea label="请求参数" rows={autoRows(read(fParams), 3)} placeholder="query / body / 示例 JSON" value={read(fParams)} onChange={(v) => set(fParams, v)} />
      <Textarea label="响应结果" rows={autoRows(read(fResponse), 3)} placeholder="接口返回内容 / 状态码" value={read(fResponse)} onChange={(v) => set(fResponse, v)} />
      <Textarea label="error message" rows={autoRows(read(fError), 2)} placeholder="报错原文 / 日志" value={read(fError)} onChange={(v) => set(fError, v)} />
      <Row gap="sm">
        <Input label="反馈人" value={read(fReporter)} onChange={(v) => set(fReporter, v)} />
        <Input label="环境" placeholder="测试 / 预发 / 线上" value={read(fEnv)} onChange={(v) => set(fEnv, v)} />
      </Row>
      <Button tone="accent" onPress={() => void submit()} disabled={read(submitting)}>
        {read(submitting) ? '提交中…' : '提交反馈'}
      </Button>
      {read(formMessage) ? (
        <Text size="xs" tone="accent">
          {read(formMessage)}
        </Text>
      ) : null}
      <Separator />
      <Text muted size="xs">
        记录目录：{info?.docsDir || '（未设置，请在「设置」里填写）'}（按 YYYY-MM-DD 分子目录，只记录不自动修复）
      </Text>
      {curl ? (
        <Stack gap="xs">
          <Text muted size="xs">
            给前端同事的 webhook 调用：
          </Text>
          <Code block>{curl}</Code>
        </Stack>
      ) : null}
    </Stack>
  )
}

function SettingsView() {
  const info = read(settings)
  const effectiveBot = read(sBot).trim() || info?.currentBot || ''
  return (
    <Stack gap="md">
      <Input
        label="反馈记录目录"
        placeholder="如 /path/to/docs/feedback-inbox"
        value={read(sDocsDir)}
        onChange={(v) => set(sDocsDir, v)}
      />
      <Input
        label="Webhook 地址"
        placeholder="可选：前端反馈 webhook 完整 URL"
        value={read(sWebhookUrl)}
        onChange={(v) => set(sWebhookUrl, v)}
      />
      <Textarea
        label="预设请求头（JSON，接口测试自动带上）"
        rows={autoRows(read(sDefaultHeaders), 2)}
        placeholder='{"Authorization":"Bearer ..."}'
        value={read(sDefaultHeaders)}
        onChange={(v) => set(sDefaultHeaders, v)}
      />
      <Stack gap="xs">
        <Text size="xs" muted>{`处理 Bot（可选，默认 = 当前 bot：${info?.currentBot || '当前 bot'}）`}</Text>
        <Row gap="xs" wrap>
          <Button
            size="xs"
            variant={read(sBot).trim() === '' ? 'outline' : 'ghost'}
            tone={read(sBot).trim() === '' ? 'accent' : undefined}
            disabled={!info?.currentBot}
            onPress={() => set(sBot, '')}
          >
            {`当前 bot（${info?.currentBot || '不可用，请选择下方 Bot'}）`}
          </Button>
          {read(bots).filter((name) => name !== (info?.currentBot || '')).map((name) => (
            <Button
              key={name}
              size="xs"
              variant={read(sBot) === name ? 'outline' : 'ghost'}
              tone={read(sBot) === name ? 'accent' : undefined}
              onPress={() => set(sBot, name)}
            >
              {name}
            </Button>
          ))}
        </Row>
      </Stack>
      <Button tone="accent" onPress={() => void saveSettings()} disabled={read(savingSettings)}>
        {read(savingSettings) ? '保存中…' : '保存设置'}
      </Button>
      {read(settingsMessage) ? (
        <Text size="xs" tone="accent">
          {read(settingsMessage)}
        </Text>
      ) : null}
    </Stack>
  )
}

function selectedBotLabel(info: { bot: string; currentBot: string } | null, selected: string): string {
  return selected.trim() || info?.bot || info?.currentBot || '未设置'
}

function botAvailable(info: { bot: string; currentBot: string } | null, selected: string): boolean {
  return Boolean((selected.trim() || info?.bot || info?.currentBot || '').trim())
}

export default function Panel() {
  const current = read(tab)
  const all = read(items)
  const count = read(counts)
  const selected = read(selectedId)
  const selectedItem = selected ? (all ?? []).find((i) => i.id === selected) : undefined

  if (selected && selectedItem) {
    return <DetailView item={selectedItem} />
  }

  return (
    <Stack gap="md">
      <Row justify="between" align="center">
        <Heading>{`前端反馈（处理 Bot：${selectedBotLabel(read(settings), read(sBot))}）`}</Heading>
        <IconButton label="刷新" icon="refresh" variant="ghost" size="sm" onPress={() => void refresh()} />
      </Row>
      {count ? (
        <Row gap="xs" wrap>
          <Badge tone={count.openBugs > 0 ? 'danger' : 'neutral'}>{`Bug ${count.openBugs}`}</Badge>
          <Badge tone={count.openTasks > 0 ? 'accent' : 'neutral'}>{`任务 ${count.openTasks}`}</Badge>
          <Badge tone="neutral">{`共 ${count.total}`}</Badge>
        </Row>
      ) : null}
      <Tabs
        label="视图"
        value={current}
        onChange={(value) => set(tab, value === 'new' ? 'new' : value === 'probe' ? 'probe' : value === 'settings' ? 'settings' : 'list')}
      >
        <Tab value="list" label="列表" />
        <Tab value="new" label="提交反馈" />
        <Tab value="probe" label="接口测试" />
        <Tab value="settings" label="设置" />
      </Tabs>
      {current === 'list' ? <ListView /> : current === 'new' ? <NewView /> : current === 'probe' ? <ProbeView /> : <SettingsView />}
    </Stack>
  )
}

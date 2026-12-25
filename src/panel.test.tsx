// `orca plugin test .` runs this in Node with the same runtime and checks Orca uses.
import { assert, mockHost, mount, test } from 'orca/testing'
import * as panel from './panel'

const item = {
  id: '2026-12-23/list-filter-500.md',
  date: '2026-12-23',
  title: '列表接口筛选时报 500',
  category: 'Bug',
  status: '未处理',
  summary: '筛选时报 500',
  endpoint: 'POST /items/list',
  reporter: '张三',
  time: '2026-12-23T08:48:51.124Z',
  tag: '我的'
}

test('lists feedback, shows its detail and sends it to a bot', async () => {
  let status = '未处理'
  const started: unknown[] = []
  const host = mockHost({
    settings: { docsDir: '/tmp/feedback', webhookUrl: 'https://hooks.orca.dev/hooks/x/y', bot: 'bug修复' },
    requests: {
      'feedback.list': () => ({
        items: [{ ...item, status }],
        counts: { openBugs: status === '已修复' ? 0 : 1, openTasks: 0, total: 1 }
      }),
      'feedback.settings': () => ({ docsDir: '/tmp/feedback', webhookUrl: 'https://hooks.orca.dev/hooks/x/y', bot: 'bug修复' }),
      'feedback.bots': () => ({ bots: ['bug修复', '百度哥'] }),
      'feedback.read': () => ({ content: `# ${item.title}\n\n- **状态**：${status}` }),
      'feedback.setStatus': ({ status: next }: { status: string }) => {
        status = next
        return { ok: true }
      },
      'feedback.setStatusMany': ({ ids }: { ids: string[] }) => ({ ok: true, updated: ids.length }),
      'feedback.startWork': (input: unknown) => {
        started.push(input)
        return { chatId: 'chat_test', message: '已发给 bot「bug修复」修复（聊天已打开）' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  assert.ok(view.find({ text: 'Bug 1' }))

  await view.press({ role: 'button', text: '详情' })
  await view.settled()
  assert.ok(view.find({ text: '返回列表' }))

  await view.press({ role: 'button', text: '修复' })
  await view.settled()
  assert.equal(started.length, 1)
  assert.deepEqual(started[0], { id: item.id, mode: 'fix' })
  assert.ok(view.find({ text: '已发给 bot「bug修复」修复（聊天已打开）' }))

  await view.press({ role: 'button', text: '已修复' })
  await view.settled()
  assert.equal(status, '已修复')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('batch selects records and sets their status', async () => {
  const updated: unknown[] = []
  const host = mockHost({
    requests: {
      'feedback.list': () => ({ items: [item], counts: { openBugs: 1, openTasks: 0, total: 1 } }),
      'feedback.settings': () => ({ docsDir: '/tmp/feedback', webhookUrl: '', bot: 'bug修复' }),
      'feedback.bots': () => ({ bots: ['bug修复'] }),
      'feedback.read': () => ({ content: '' }),
      'feedback.setStatusMany': (input: unknown) => {
        updated.push(input)
        return { ok: true, updated: 1 }
      },
      'feedback.deleteMany': ({ ids }: { ids: string[] }) => ({ ok: true, deleted: ids.length })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.toggle({ label: item.title })
  await view.settled()
  assert.ok(view.find({ text: '已选 1 条' }))
  await view.press({ role: 'button', text: '标记为 已处理' })
  await view.settled()
  assert.equal(updated.length, 1)
  assert.deepEqual(updated[0], { ids: [item.id], status: '已处理' })
  assert.ok(view.find({ text: '已把 1 条标记为「已处理」' }))
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('submits a new feedback', async () => {
  const submitted: unknown[] = []
  const host = mockHost({
    requests: {
      'feedback.list': () => ({ items: [], counts: { openBugs: 0, openTasks: 0, total: 0 } }),
      'feedback.settings': () => ({ docsDir: '/tmp/feedback', webhookUrl: '', bot: 'bug修复' }),
      'feedback.bots': () => ({ bots: ['bug修复'] }),
      'feedback.read': () => ({ content: '' }),
      'feedback.submit': (input: unknown) => {
        submitted.push(input)
        return { id: '2026-12-23/missing-api.md' }
      }
    }
  })
  const view = await mount(panel, { host })
  await view.select({ label: '视图' }, 'new')
  await view.settled()
  await view.type({ label: '标题' }, '缺少导出接口')
  await view.type({ label: 'URL' }, 'https://test.example.com/items/export')
  await view.type({ label: '请求参数' }, '{"status":"open"}')
  await view.press({ role: 'button', text: '提交反馈' })
  await view.settled()
  assert.equal(submitted.length, 1)
  assert.equal((submitted[0] as { title: string }).title, '缺少导出接口')
  assert.deepEqual(view.errors, [])
  assert.deepEqual(view.refusals, [])
  await view.unmount()
})

test('prefills probe fields from the record on detail open', async () => {
  const host = mockHost({
    requests: {
      'feedback.list': () => ({ items: [item], counts: { openBugs: 1, openTasks: 0, total: 1 } }),
      'feedback.settings': () => ({ docsDir: '/tmp/feedback', webhookUrl: '', bot: 'bug修复', currentBot: 'bug修复', defaultHeaders: '' }),
      'feedback.bots': () => ({ bots: ['bug修复'] }),
      'feedback.read': () => ({
        content: '# record\n',
        probe: { method: 'GET', url: '/media/accounts/metric-catalog', headers: '', body: '{"page":1}' }
      })
    }
  })
  const view = await mount(panel, { host })
  await view.settled()
  await view.press({ role: 'button', text: '详情' })
  await view.settled()
  assert.equal(view.valueOf({ label: 'URL' }), '/media/accounts/metric-catalog')
  assert.equal(view.valueOf({ label: '请求参数（GET 会拼到 query）' }), '{"page":1}')
  assert.deepEqual(view.errors, [])
  await view.unmount()
})

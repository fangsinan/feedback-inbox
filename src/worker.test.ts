// Runs src/worker.ts's activate(orca) with the orca object Orca passes, over a mock host.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { assert, mockHost, mountWorker, test } from 'orca/testing'
import * as main from './worker'

const SAMPLE = `# 列表接口筛选时报 500

- **类别**：Bug
- **状态**：未处理
- **一句话摘要**：\`POST /items/list\` 筛选时报 500。
- **涉及接口**：\`POST /items/list\`
- **反馈人**：张三
- **反馈时间**：2026-12-23T08:48:51.124Z

## 问题描述

筛选取值后报错。
`

test('lists records, changes status and records a new feedback', async () => {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'ff-test-'))
  try {
    mkdirSync(path.join(dir, '2026-12-23'), { recursive: true })
    writeFileSync(path.join(dir, '2026-12-23', 'list-filter-500.md'), SAMPLE, 'utf8')

    const host = mockHost({ settings: { docsDir: dir } })
    const worker = await mountWorker(main, { host })

    const listed = await worker.request('feedback.list')
    assert.equal(listed.items.length, 1)
    assert.equal(listed.items[0].title, '列表接口筛选时报 500')
    assert.equal(listed.items[0].category, 'Bug')
    assert.equal(listed.items[0].status, '未处理')
    assert.deepEqual(listed.counts, { openBugs: 1, openTasks: 0, total: 1 })

    const read = await worker.request('feedback.read', { id: '2026-12-23/list-filter-500.md' })
    assert.ok(read.content.includes('筛选取值后报错'))
    assert.equal(read.probe.url, '/items/list')
    assert.equal(read.probe.method, 'POST')

    await worker.request('feedback.setStatus', { id: '2026-12-23/list-filter-500.md', status: '已修复' })
    const updated = readFileSync(path.join(dir, '2026-12-23', 'list-filter-500.md'), 'utf8')
    assert.ok(updated.includes('- **状态**：已修复'))

    const submitted = await worker.request('feedback.submit', {
      title: '缺少导出接口',
      category: 'task',
      url: 'https://test.example.com/items/export',
      params: '{"status":"open"}',
      response: '404 Not Found',
      error: 'no route',
      reporter: '李四',
      env: '测试'
    })
    assert.match(submitted.id, /^\d{4}-\d{2}-\d{2}\/.*\.md$/)
    const record = readFileSync(path.join(dir, submitted.id), 'utf8')
    assert.ok(record.includes('- **类别**：任务'))
    assert.ok(record.includes('- **状态**：未处理'))

    const after = await worker.request('feedback.list')
    assert.equal(after.items.length, 2)
    assert.deepEqual(worker.refusals, [])
    await worker.deactivate()
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})

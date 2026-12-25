// The panel <-> worker contract, declared once: src/panel.tsx and src/worker.ts both read it.
export {}

export type FeedbackItem = {
  /** Relative path under docsDir, e.g. `2026-12-23/list-filter-500.md`. */
  id: string
  date: string
  title: string
  /** `Bug`, `任务` or `未知`. */
  category: string
  status: string
  summary: string
  endpoint: string
  reporter: string
  time: string
  /** `我的`, `他人`, `未知` or '' */
  tag: string
}

export type FeedbackCounts = {
  openBugs: number
  openTasks: number
  total: number
}

export type FeedbackSubmitInput = {
  title: string
  category: 'bug' | 'task'
  url?: string
  params?: string
  response?: string
  error?: string
  reporter?: string
  env?: string
}

declare module 'orca' {
  interface PluginRequests {
    'feedback.list': {
      input: { category?: string; status?: string; query?: string } | undefined
      output: { items: FeedbackItem[]; counts: FeedbackCounts }
    }
    'feedback.read': {
      input: { id: string }
      output: { content: string; probe: { method: 'GET' | 'POST'; url: string; headers: string; body: string } }
    }
    'feedback.probe': {
      input: { method: string; url: string; headers?: string; body?: string }
      output: {
        ok: boolean
        status: number
        statusText: string
        durationMs: number
        headers: Record<string, string>
        body: string
      }
    }
    'feedback.setStatus': { input: { id: string; status: string }; output: { ok: true } }
    'feedback.submit': { input: FeedbackSubmitInput; output: { id: string } }
    'feedback.setStatusMany': { input: { ids: string[]; status: string }; output: { ok: true; updated: number } }
    'feedback.deleteMany': { input: { ids: string[] }; output: { ok: true; deleted: number } }
    'feedback.bots': { output: { bots: string[] } }
    'feedback.startWork': {
      input: { id: string; mode: 'repro' | 'fix'; bot?: string }
      output: { chatId: string; message: string }
    }
    'feedback.savePresetHeaders': {
      input: { headers: string }
      output: { defaultHeaders: string }
    }
    'feedback.settings': { output: { docsDir: string; webhookUrl: string; bot: string; currentBot: string; defaultHeaders: string } }
    'feedback.saveSettings': {
      input: { docsDir?: string; webhookUrl?: string; bot?: string; defaultHeaders?: string }
      output: { docsDir: string; webhookUrl: string; bot: string; currentBot: string; defaultHeaders: string }
    }
  }
  interface PluginPanelEvents {
    'feedback.changed': { items: FeedbackItem[]; counts: FeedbackCounts }
  }
}

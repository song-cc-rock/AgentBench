type Connection = {
  id: string
  displayName: string
  baseUrl: string
  model: string
  hasKey: boolean
}

type Connections = { activeId: string | null, connections: Connection[] }

type AgentStep = { title: string, summary: string, sources: string[], partial: boolean }
type AgentProgress = { label: string, steps: AgentStep[] }
type AgentRequest = { id: string, kind: 'url', url: string } |
  { id: string, kind: 'browser', missingTab: boolean } |
  { id: string, kind: 'tabs', allowPublic: boolean, background?: boolean, tabs: { id: string, title: string, url: string, position: string }[] } |
  { id: string, kind: 'preview', title: string, sources: string[], content: string, service: string, model: string }

type Reply<T> = Promise<{ data: T, error?: never } | { data?: never, error: string }>
type BrowserAction = 'status' | 'setup' | 'close' | 'copy' | 'folder' | { approve: string }
type BrowserStatus = { connected: boolean, tapd: boolean, legacy: boolean, pending?: { id: string, code: string } }

interface Window {
  bench: {
    settings(): Reply<Connections>
    browser(action: BrowserAction): Reply<BrowserStatus>
    connect(input: { id?: string, displayName: string, baseUrl: string, model: string, apiKey: string, reuseKey: boolean }): Reply<{ id: string, settings: Connections, latencyMs?: number }>
    selectModel(id: string): Reply<Connections>
    disconnect(id: string | null): Reply<Connections>
    ask(prompt: string, target: Connection): Reply<{ prompt: string, answer: string, steps: AgentStep[], partial: boolean, local?: boolean }>
    progress(callback: (value: AgentProgress) => void): () => void
    request(callback: (value: AgentRequest) => void): () => void
    decide(id: string, value: string | boolean | null): void
    saveReport(entry: import('./TaskOverview').RecordItem): Reply<string | null>
    cancel(): void
  }
}

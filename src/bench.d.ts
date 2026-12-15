type Connection = {
  id: string
  displayName: string
  baseUrl: string
  model: string
  hasKey: boolean
}

type Connections = { activeId: string | null, connections: Connection[] }

type Reply<T> = Promise<{ data: T, error?: never } | { data?: never, error: string }>

interface Window {
  bench: {
    settings(): Reply<Connections>
    connect(input: { id?: string, displayName: string, baseUrl: string, model: string, apiKey: string, reuseKey: boolean }): Reply<{ id: string, settings: Connections, latencyMs?: number }>
    selectModel(id: string): Reply<Connections>
    disconnect(id: string | null): Reply<Connections>
    ask(prompt: string, target: Connection): Reply<string>
    cancel(): void
  }
}

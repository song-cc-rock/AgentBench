type Connection = {
  baseUrl: string
  model: string
  hasKey: boolean
}

type Reply<T> = Promise<{ data: T, error?: never } | { data?: never, error: string }>

interface Window {
  bench: {
    settings(): Reply<Connection | null>
    connect(input: { baseUrl: string, model: string, apiKey: string, reuseKey: boolean }): Reply<Connection & { latencyMs: number }>
    disconnect(): Reply<void>
    ask(prompt: string): Reply<string>
    cancel(): void
  }
}

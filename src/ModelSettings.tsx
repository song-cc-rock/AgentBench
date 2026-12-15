import { useState } from 'react'
import { ArrowRight, Check, Eye, EyeOff, LoaderCircle, LockKeyhole } from 'lucide-react'

type Props = {
  saved: Connection | null
  readError: string
  update: (value: Connection | null) => void
  busy: boolean
  setBusy: (value: boolean) => void
  back: () => void
}

export function ModelSettings({ saved, readError, update, busy, setBusy, back }: Props) {
  const [baseUrl, setUrl] = useState(saved?.baseUrl ?? 'https://api.openai.com/v1')
  const [model, setModel] = useState(saved?.model ?? '')
  const [apiKey, setKey] = useState('')
  const [reveal, setReveal] = useState(false)
  const [error, setError] = useState(readError)
  const [latency, setLatency] = useState<number>()
  const [removing, setRemoving] = useState(false)
  const reuseKey = !!saved?.hasKey && saved.baseUrl === baseUrl.trim() && !apiKey
  const dirty = saved && (baseUrl !== saved.baseUrl || model !== saved.model || apiKey.length > 0)

  function clearResult() {
    setError('')
    setLatency(undefined)
    setRemoving(false)
  }

  async function connect() {
    if (busy) return
    clearResult()
    setBusy(true)
    setReveal(false)
    try {
      const reply = await window.bench.connect({ baseUrl, model, apiKey, reuseKey })
      if (reply.error !== undefined) return setError(reply.error)
      const { latencyMs, ...connection } = reply.data
      update(connection)
      setUrl(connection.baseUrl)
      setModel(connection.model)
      setKey('')
      setLatency(latencyMs)
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    const result = await window.bench.disconnect()
    if (result.error) return setError(result.error)
    update(null)
    clearResult()
    setUrl('https://api.openai.com/v1')
    setModel('')
    setKey('')
    setReveal(false)
  }

  return <main className="settings">
    <div className="line">
      <h1>模型配置</h1>
      <span className={'status ' + (busy ? '' : error ? 'bad' : saved && !dirty ? 'ready' : '')}>
        {busy ? '验证中' : error ? '不可用' : dirty ? '未保存' : saved ? '已验证' : '未配置'}
      </span>
    </div>
    <p className="intro">支持 OpenAI Chat Completions 兼容接口。</p>
    <form onSubmit={e => { e.preventDefault(); void connect() }} onChange={clearResult}>
      <fieldset disabled={busy}>
        <label htmlFor="url">服务地址</label>
        <input id="url" type="url" required spellCheck={false} placeholder="https://api.openai.com/v1"
          value={baseUrl} onChange={e => { setUrl(e.target.value); setKey(''); setReveal(false) }} />
        <label htmlFor="model">模型名称</label>
        <input id="model" required spellCheck={false} placeholder="输入模型 ID"
          value={model} onChange={e => setModel(e.target.value)} />
        <label htmlFor="key">API 密钥</label>
        <div className="password">
          <input id="key" type={reveal ? 'text' : 'password'} autoComplete="off" spellCheck={false}
            placeholder={reuseKey ? '已加密保存，留空沿用' : '本机服务可留空'}
            value={apiKey} onChange={e => setKey(e.target.value)} />
          <button type="button" className="icon" disabled={!apiKey} aria-label={reveal ? '隐藏密钥' : '显示密钥'}
            onClick={() => setReveal(!reveal)}>{reveal ? <EyeOff /> : <Eye />}</button>
        </div>
        <small><LockKeyhole size={14} />密钥在本机加密保存。验证会发送两次示例请求。</small>
      </fieldset>
      <div className="message" role="status">
        {error && <span className="bad">{error}{saved && ' 原配置已保留。'}</span>}
        {latency !== undefined && <span className="success"><Check />工具调用通过，已保存 · {latency} ms</span>}
      </div>
      <div className="line actions">
        {removing ? <><span>移除本机配置？</span><button type="button" onClick={() => setRemoving(false)}>取消</button>
          <button type="button" className="danger" onClick={remove}>确认移除</button></> :
          <>
            {(saved || readError) && !busy && <button type="button" onClick={() => setRemoving(true)}>移除配置</button>}
            <div className="spacer" />
            {busy && <button type="button" onClick={window.bench.cancel}>取消</button>}
            {latency !== undefined ? <button type="button" className="primary" onClick={back}>返回工作台 <ArrowRight /></button> :
              <button type="submit" className="primary" disabled={busy}>
                {busy && <LoaderCircle className="spin" />}{busy ? '验证中' : '验证并保存'}
              </button>}
          </>}
      </div>
    </form>
  </main>
}

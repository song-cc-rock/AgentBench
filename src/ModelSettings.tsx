import { useState } from 'react'
import { ArrowRight, Check, Eye, EyeOff, LoaderCircle, LockKeyhole, Plus } from 'lucide-react'

type Props = {
  profiles: Connections
  readError: string
  update: (value: Connections) => void
  busy: boolean
  setBusy: (value: boolean) => void
  back: () => void
}

const defaultUrl = 'https://api.openai.com/v1'

export function ModelSettings({ profiles, readError, update, busy, setBusy, back }: Props) {
  const [editingId, setEditingId] = useState(profiles.activeId)
  const saved = profiles.connections.find(item => item.id === editingId)
  const [displayName, setName] = useState(saved?.displayName ?? '')
  const [baseUrl, setUrl] = useState(saved?.baseUrl ?? defaultUrl)
  const [model, setModel] = useState(saved?.model ?? '')
  const [apiKey, setKey] = useState('')
  const [reveal, setReveal] = useState(false)
  const [error, setError] = useState(readError)
  const [success, setSuccess] = useState('')
  const [removing, setRemoving] = useState(false)
  const reuseKey = !!saved?.hasKey && saved.baseUrl === baseUrl.trim() && !apiKey
  const changed = saved && (baseUrl.trim() !== saved.baseUrl || model.trim() !== saved.model || !!apiKey)
  const rename = saved && !changed && displayName.trim() !== saved.displayName
  const dirty = changed || rename

  function clearResult() {
    setError('')
    setSuccess('')
    setRemoving(false)
  }

  function edit(item?: Connection) {
    clearResult()
    setEditingId(item?.id ?? null)
    setName(item?.displayName ?? '')
    setUrl(item?.baseUrl ?? defaultUrl)
    setModel(item?.model ?? '')
    setKey('')
    setReveal(false)
  }

  async function connect() {
    if (busy) return
    clearResult()
    setBusy(true)
    setReveal(false)
    try {
      const reply = await window.bench.connect({ id: saved?.id, displayName, baseUrl, model, apiKey, reuseKey })
      if (reply.error !== undefined) return setError(reply.error)
      const { id, settings, latencyMs } = reply.data
      update(settings)
      edit(settings.connections.find(item => item.id === id))
      setSuccess(latencyMs === undefined ? '名称已保存' : '工具调用通过，已保存 · ' + latencyMs + ' ms')
    } finally {
      setBusy(false)
    }
  }

  async function remove() {
    if ((!saved && !readError) || busy) return
    setBusy(true)
    const reply = await window.bench.disconnect(saved?.id ?? null)
    setBusy(false)
    if (reply.error !== undefined) return setError(reply.error)
    const next = reply.data
    update(next)
    edit(next.connections.find(item => item.id === next.activeId))
  }

  return <main className="settings">
    <div className="line">
      <h1>模型配置</h1>
      <span className={'status ' + (busy ? '' : error ? 'bad' : saved && !dirty ? 'ready' : '')}>
        {busy ? '处理中' : error ? '不可用' : dirty ? '未保存' : saved ? '已验证' : '未配置'}
      </span>
    </div>
    <p className="intro">支持 OpenAI Chat Completions 兼容接口。</p>
    {profiles.connections.length > 0 && <div className="line profiles">
      <select aria-label="已保存的模型" disabled={busy} value={editingId ?? ''}
        onChange={e => edit(profiles.connections.find(item => item.id === e.target.value))}>
        {!saved && <option value="" disabled>新增模型</option>}
        {profiles.connections.map(item => <option key={item.id} value={item.id}>
          {item.displayName || item.model} · {new URL(item.baseUrl).host}{item.id === profiles.activeId && '（当前）'}
        </option>)}
      </select>
      <button disabled={busy || !saved} onClick={() => edit()}><Plus />新增模型</button>
    </div>}
    <form onSubmit={e => { e.preventDefault(); void connect() }} onChange={clearResult}>
      <fieldset disabled={busy || !!readError}>
        <label htmlFor="displayName">显示名称</label>
        <input id="displayName" placeholder="选填，默认显示模型 ID" value={displayName}
          onChange={e => setName(e.target.value)} />
        <label htmlFor="url">服务地址</label>
        <input id="url" type="url" required spellCheck={false} placeholder="https://api.openai.com/v1"
          value={baseUrl} onChange={e => { setUrl(e.target.value); setKey(''); setReveal(false) }} />
        <label htmlFor="model">模型 ID</label>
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
        <small><LockKeyhole size={14} />{rename ? '仅修改显示名称，不会请求模型。' : '密钥在本机加密保存。验证会发送两次示例请求。'}</small>
      </fieldset>
      <div className="message" role="status">
        {error && <span className="bad">{error}{saved && ' 原配置已保留。'}</span>}
        {success && <span className="success"><Check />{success}</span>}
      </div>
      <div className="line actions">
        {removing ? <><span>{saved ? '移除「' + (saved.displayName || saved.model) + '」？' : '移除所有无法读取的本机模型配置？'}</span>
          <button type="button" onClick={() => setRemoving(false)}>取消</button>
          <button type="button" className="danger" disabled={busy} onClick={remove}>确认移除</button></> :
          <>
            {(saved || readError) && !busy && <button type="button" onClick={() => setRemoving(true)}>移除配置</button>}
            <div className="spacer" />
            {busy && <button type="button" onClick={window.bench.cancel}>取消</button>}
            {success ? <button type="button" className="primary" onClick={back}>返回工作台 <ArrowRight /></button> :
              <button type="submit" className="primary" disabled={busy || !!readError}>
                {busy && <LoaderCircle className="spin" />}{rename ? '保存名称' : busy ? '验证中' : '验证并保存'}
              </button>}
          </>}
      </div>
    </form>
  </main>
}

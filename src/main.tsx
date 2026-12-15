import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowRight, ArrowUp, ArrowUpRight, Bookmark, Check, ChevronDown, ClipboardList,
  Copy, FileText, History, LoaderCircle, PenLine, Plus, Search, Square, Trash2, X
} from 'lucide-react'
import { ModelSettings } from './ModelSettings'
import logo from './logo.svg'
import './style.css'

type Template = { name: string, text: string }
type RecordItem = { date: number, prompt: string, answer: string, model: string }
const templates = [
  { icon: FileText, name: '提炼要点', text: '分条列出下文的核心观点。' },
  { icon: ClipboardList, name: '会议纪要', text: '整理会议结论、待办和负责人。' },
  { icon: PenLine, name: '润色文字', text: '保留原意，让表达更自然。' }
]

function Dialog({ title, close, children }: { title: string, close: () => void, children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    ref.current?.showModal()
    ref.current?.querySelector('input')?.focus()
  }, [])
  return <dialog ref={ref} onCancel={close} aria-label={title}
    onClick={e => { if (e.target === e.currentTarget) close() }}>
    <div className="panel">
      <div className="line"><h2>{title}</h2>
        <button className="icon" aria-label="关闭" onClick={close}><X /></button>
      </div>
      {children}
    </div>
  </dialog>
}

function App() {
  const [settings, showSettings] = useState(false)
  const [model, setModel] = useState<Connection | null>(null)
  const [readError, setReadError] = useState('')
  const [busy, setBusy] = useState(false)
  const [text, setText] = useState('')
  const [error, setError] = useState('')
  const [result, setResult] = useState<RecordItem>()
  const [copied, setCopied] = useState(false)
  const [modal, setModal] = useState<'save' | 'history' | 'search' | null>(null)
  const [query, setQuery] = useState('')
  const [tasks, setTasks] = useState<Template[]>(() => JSON.parse(localStorage.getItem('tasks') ?? '[]'))
  const [history, setHistory] = useState<RecordItem[]>(() => JSON.parse(localStorage.getItem('history') ?? '[]'))
  const prompt = useRef<HTMLTextAreaElement>(null)
  const shortcuts = [...tasks.map(task => ({ ...task, icon: Bookmark })), ...templates]

  function search() {
    setQuery('')
    setModal('search')
  }

  useEffect(() => {
    window.bench.settings().then(reply => {
      setModel(reply.data ?? null)
      setReadError(reply.error ?? '')
    })
  }, [])

  useEffect(() => {
    function shortcut(event: KeyboardEvent) {
      if (event.ctrlKey && event.key.toLowerCase() === 'k' && !busy && !modal) {
        event.preventDefault()
        search()
      }
    }
    window.addEventListener('keydown', shortcut)
    return () => window.removeEventListener('keydown', shortcut)
  }, [busy, modal])

  function save(key: 'history' | 'tasks', list: RecordItem[] | Template[]) {
    try {
      localStorage.setItem(key, JSON.stringify(list))
      return true
    } catch {
      setError('本机存储空间不足，未能保存。')
      return false
    }
  }

  function openTask(value: string, entry?: RecordItem) {
    setText(value)
    setError('')
    setResult(entry)
    setCopied(false)
    setModal(null)
    showSettings(false)
    if (!entry) requestAnimationFrame(() => prompt.current?.focus())
  }

  async function run() {
    if (busy) return
    if (!model) return showSettings(true)
    if (!text.trim()) return prompt.current?.focus()
    setError('')
    setResult(undefined)
    setBusy(true)
    setCopied(false)
    try {
      const reply = await window.bench.ask(text)
      if (reply.error !== undefined) return setError(reply.error)
      const entry = { date: Date.now(), prompt: text, answer: reply.data, model: model.model }
      setResult(entry)
      const list = [entry, ...history].slice(0, 30)
      if (save('history', list)) setHistory(list)
    } finally {
      setBusy(false)
    }
  }

  const needle = query.trim().toLowerCase()
  const matches = shortcuts.filter(t => (t.name + t.text).toLowerCase().includes(needle))
  const records = history.filter(item => (item.prompt + item.answer).toLowerCase().includes(needle))

  return <div className="app">
    <header>
      <div className="brand"><img src={logo} alt="" />AgentBench</div>
      <nav aria-label="主导航">
        <button aria-current={!settings ? 'page' : undefined} disabled={busy} onClick={() => showSettings(false)}>工作台</button>
        <button aria-current={settings ? 'page' : undefined} disabled={busy} onClick={() => showSettings(true)}>模型配置</button>
      </nav>
      <div className="utilities">
        <button disabled={busy} aria-label="搜索工作区" title="搜索工作区 · Ctrl K" onClick={search}>
          <Search /><kbd>Ctrl K</kbd>
        </button>
        <button disabled={busy} aria-label="历史记录" title="历史记录" onClick={() => setModal('history')}>
          <History /><span>历史记录</span>
        </button>
      </div>
    </header>

    {settings ? <ModelSettings saved={model} readError={readError} busy={busy} setBusy={setBusy}
      update={value => { setModel(value); setReadError(''); setError('') }} back={() => showSettings(false)} /> :
      <main className="desk">
        <h1>{result ? '任务详情' : '今天想做什么？'}</h1>
        <section className="composer">
          <textarea aria-label="任务内容" ref={prompt} value={text} readOnly={busy}
            placeholder={model ? '输入的文字将发送至所选模型…' : '描述任务，或粘贴需要处理的文字…'}
            onChange={e => { setText(e.target.value); setError(''); setResult(undefined) }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void run()
              }
            }} />
          <div className="line tools">
            {model ? <button className="model" disabled={busy} onClick={() => showSettings(true)} title={model.baseUrl}>
              <span className="status ready">{model.model} · {new URL(model.baseUrl).host}</span>
              <ChevronDown size={14} />
            </button> : <span className="status">未连接模型</span>}
            <div className="spacer" />
            {busy ? <button className="primary" onClick={window.bench.cancel}><Square size={13} />停止</button>
              : !model ? <button className="primary" onClick={() => showSettings(true)}>配置模型 <ArrowRight /></button>
              : <button className="primary send" aria-label="发送" title="发送 · Enter" disabled={!text.trim()} onClick={run}><ArrowUp size={21} /></button>}
          </div>
        </section>
        {error && <p className="bad" role="alert">{error}</p>}
        {busy ? <p className="pending" role="status"><LoaderCircle className="spin" />正在处理…</p> :
          result ? <section className="answer">
            <div className="line"><h2>结果</h2><span>{result.model}</span><div className="spacer" />
              <button aria-label="复制结果" onClick={async () => { await navigator.clipboard.writeText(result.answer); setCopied(true) }}>
                {copied ? <Check /> : <Copy />}{copied ? '已复制' : '复制'}</button>
              <button onClick={() => openTask('')}><Plus />新任务</button>
            </div>
            <article>{result.answer}</article>
          </section> :
          <section className="templates">
            <div className="line"><h2>常用任务</h2>
              <button onClick={() => setModal('save')}><Plus />添加</button>
            </div>
            <div className="cards">{shortcuts.map((task, index) => {
              const Icon = task.icon
              return <div className="row" key={index}>
                <button className="use" onClick={() => openTask(task.text + '\n\n')}>
                  <span className="task-title"><Icon /><strong>{task.name}</strong>
                    {index >= tasks.length && <ArrowUpRight size={15} />}
                  </span>
                  <span className="summary">{task.text}</span>
                </button>
                {index < tasks.length && <button className="icon" aria-label={'移除' + task.name} onClick={() => {
                  const list = tasks.filter((_, i) => i !== index)
                  if (save('tasks', list)) setTasks(list)
                }}><Trash2 /></button>}
              </div>
            })}</div>
          </section>}
      </main>}

    {modal === 'search' && <Dialog title="搜索工作区" close={() => setModal(null)}>
      <input aria-label="搜索" placeholder="搜索常用任务和历史记录" value={query} onChange={e => setQuery(e.target.value)} />
      {matches.map(({ name, icon: Icon, text }, i) => <button className="match" key={i}
        onClick={() => openTask(text + '\n\n')}><Icon />{name}</button>)}
      {records.map(item => <button className="match" key={item.date}
        onClick={() => openTask(item.prompt, item)}><History /><span>{item.prompt}</span></button>)}
      {!matches.length && !records.length && <p className="hint">没有找到匹配的任务。</p>}
    </Dialog>}

    {modal === 'save' && <Dialog title="添加常用任务" close={() => setModal(null)}>
      <form onSubmit={e => {
        e.preventDefault()
        const data = new FormData(e.currentTarget)
        const task = { name: String(data.get('title')).trim(), text: String(data.get('prompt')).trim() }
        if (!task.name || !task.text) return
        const list = [task, ...tasks]
        if (save('tasks', list)) setTasks(list)
        setModal(null)
      }}>
        <label htmlFor="name">名称</label><input id="name" name="title" required maxLength={20} placeholder="例如，撰写周报" />
        <label htmlFor="instruction">指令</label>
        <textarea id="instruction" name="prompt" defaultValue={text} required placeholder="输入要重复使用的指令" />
        <button className="primary">保存</button>
      </form>
    </Dialog>}
    {modal === 'history' && <Dialog title="历史记录" close={() => setModal(null)}>
      <p className="hint">{history.length ? '最近 30 条记录保存在本机。' : '还没有任务记录。'}</p>
      {history.map((item, i) => <div className="row" key={item.date}>
        <button className="past" onClick={() => openTask(item.prompt, item)}>
          <strong>{item.prompt}</strong>
          <span>{new Date(item.date).toLocaleString('zh-CN')} · {item.model}</span>
        </button>
        <button className="icon" aria-label="删除记录" onClick={() => {
          const list = history.filter((_, n) => n !== i)
          if (save('history', list)) setHistory(list)
        }}><Trash2 /></button>
      </div>)}
    </Dialog>}
  </div>
}

createRoot(document.getElementById('root')!).render(<App />)

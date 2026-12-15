import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList,
  Copy, FileText, History, LoaderCircle, PenLine, Play, Plus, Search, SlidersHorizontal, Square, Trash2, X
} from 'lucide-react'
import { ModelSettings } from './ModelSettings'
import { TaskOverview, Elapsed, duration, type RecordItem } from './TaskOverview'
import logo from './logo.svg'
import './style.css'

type Template = { name: string, text: string }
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
  const [editing, showEditor] = useState(false)
  const [today, setToday] = useState(() => new Date())
  const [profiles, setProfiles] = useState<Connections>({ activeId: null, connections: [] })
  const model = profiles.connections.find(item => item.id === profiles.activeId)
  const menu = useRef<HTMLDivElement>(null)
  const [switching, setSwitching] = useState(false)
  const [readError, setReadError] = useState('')
  const [saving, setSaving] = useState(false)
  const [started, setStarted] = useState<number>()
  const busy = saving || started !== undefined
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

  useEffect(() => {
    const next = new Date(today).setHours(24, 0, 0, 0)
    const timer = window.setTimeout(() => setToday(new Date()), next - Date.now())
    return () => window.clearTimeout(timer)
  }, [today])

  function search() {
    menu.current?.hidePopover()
    setQuery('')
    setModal('search')
  }

  useEffect(() => {
    window.bench.settings().then(reply => {
      if (reply.data) setProfiles(reply.data)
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
    showEditor(true)
    setText(value)
    setError('')
    setResult(entry)
    setCopied(false)
    setModal(null)
    showSettings(false)
    if (!entry) requestAnimationFrame(() => prompt.current?.focus())
  }

  function update(value: Connections) {
    setProfiles(value)
    setReadError('')
    setError('')
  }

  async function choose(id: string) {
    menu.current?.hidePopover()
    if (id !== profiles.activeId) {
      setSwitching(true)
      const reply = await window.bench.selectModel(id)
      setSwitching(false)
      if (reply.error !== undefined) return setError(reply.error)
      update(reply.data)
    }
    prompt.current?.focus()
  }

  async function run() {
    if (busy || switching) return
    if (!model) return showSettings(true)
    if (!text.trim()) return prompt.current?.focus()
    setError('')
    setResult(undefined)
    const start = Date.now()
    setStarted(start)
    setCopied(false)
    try {
      const reply = await window.bench.ask(text, model)
      if (reply.error !== undefined) return setError(reply.error)
      const date = Date.now()
      const entry = { date, durationMs: date - start, prompt: text, answer: reply.data, model: model.model, displayName: model.displayName }
      setResult(entry)
      const list = [entry, ...history].slice(0, 30)
      if (save('history', list)) setHistory(list)
    } finally {
      setStarted(undefined)
    }
  }

  const needle = query.trim().toLowerCase()
  const matches = shortcuts.filter(t => (t.name + t.text).toLowerCase().includes(needle))
  const records = history.filter(item => (item.prompt + item.answer).toLowerCase().includes(needle))

  return <div className="app">
    <header>
      <div className="brand"><img src={logo} alt="" />AgentBench</div>
      <nav aria-label="主导航">
        <button aria-current={!settings ? 'page' : undefined} disabled={saving}
          onClick={() => settings ? showSettings(false) : showEditor(false)}>工作台</button>
        <button aria-current={settings ? 'page' : undefined} disabled={busy || switching} onClick={() => showSettings(true)}>模型配置</button>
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

    {settings ? <ModelSettings profiles={profiles} readError={readError} busy={saving} setBusy={setSaving}
      update={update} back={() => showSettings(false)} /> :
      editing ? <main className="desk" key="editor">
        <button className="back" onClick={() => showEditor(false)}><ArrowLeft />返回工作台</button>
        <h1>{result ? '任务详情' : busy ? '执行任务' : '新建任务'}</h1>
        <section className="composer">
          <textarea aria-label="任务内容" ref={prompt} value={text} readOnly={busy}
            placeholder="描述任务要求，粘贴需要处理的文字…"
            onChange={e => { setText(e.target.value); setError(''); setResult(undefined) }}
            onKeyDown={e => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void run()
              }
            }} />
          <div className="line tools">
            {model ? <>
              <button className="model" disabled={busy || switching} popoverTarget="model-menu"
                aria-label="切换模型" aria-haspopup="menu" title={model.model + ' · ' + model.baseUrl}>
                <span className="status ready">{model.displayName || model.model}</span>
                <ChevronDown size={14} />
              </button>
              <div id="model-menu" className="model-menu" popover="auto" ref={menu} role="menu" aria-label="选择模型"
                onToggle={e => {
                  if (e.newState === 'open') e.currentTarget.querySelector<HTMLButtonElement>('[aria-checked="true"]')?.focus()
                }}
                onKeyDown={e => {
                  if (e.key !== 'ArrowUp' && e.key !== 'ArrowDown') return
                  e.preventDefault()
                  const options = Array.from(e.currentTarget.querySelectorAll('button'))
                  const index = options.indexOf(e.target as HTMLButtonElement)
                  options[(index + (e.key === 'ArrowUp' ? -1 : 1) + options.length) % options.length].focus()
                }}>
                <div className="model-options">
                  {profiles.connections.map(item => <button key={item.id} role="menuitemradio"
                    aria-checked={item.id === model.id} onClick={() => choose(item.id)}
                    title={item.model + ' · ' + item.baseUrl}>
                    <span>{item.displayName || item.model}</span>
                    {item.id === model.id && <Check />}
                  </button>)}
                </div>
                <button onClick={() => showSettings(true)}><SlidersHorizontal />管理模型</button>
              </div>
            </> : <span className="status">未连接模型</span>}
            <div className="spacer" />
            {busy ? <button className="primary" onClick={window.bench.cancel}><Square size={13} />停止</button>
              : !model ? <button className="primary" onClick={() => showSettings(true)}>配置模型 <ArrowRight /></button>
              : <button className="primary" title="运行任务 · Enter" disabled={switching || !text.trim()} onClick={run}><Play size={15} />运行任务</button>}
          </div>
        </section>
        {error && <p className="bad" role="alert">{error}</p>}
        {started !== undefined && <p className="pending" role="status"><LoaderCircle className="spin" />运行中 · <Elapsed start={started} /></p>}
        {result && <section className="answer">
            <div className="line"><h2>结果</h2><span title={result.model}>{result.displayName || result.model}</span><div className="spacer" />
              <button aria-label="复制结果" onClick={async () => { await navigator.clipboard.writeText(result.answer); setCopied(true) }}>
                {copied ? <Check /> : <Copy />}{copied ? '已复制' : '复制'}</button>
              <button onClick={() => openTask('')}><Plus />新任务</button>
            </div>
            <article>{result.answer}</article>
          </section>}
      </main> :
      <main className="home" key="home">
        <div className="line home-title">
          <h1>工作台</h1>
          <time>{today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</time>
          <div className="spacer" />
          <button className="primary" disabled={busy} onClick={() => openTask('')}><Plus />新建任务</button>
        </div>
        {error && <p className="bad" role="alert">{error}</p>}
        {text.trim() && !result && <button className={busy ? 'ongoing' : 'draft'} onClick={() => showEditor(true)}>
          {started !== undefined ? <><LoaderCircle className="spin" />运行中 · <Elapsed start={started} /></> : <><PenLine />草稿</>}
          <span className="preview">{text}</span>{busy ? '查看任务' : '继续编辑'}<ChevronRight />
        </button>}
        <div className="dashboard">
          <section className="templates">
            <div className="line"><h2>常用任务</h2>
              <button disabled={busy} onClick={() => setModal('save')}><Plus />添加</button>
            </div>
            <div className="cards">{shortcuts.map((task, index) => {
              const Icon = task.icon
              return <div className="row" key={index}>
                <button className="use" disabled={busy} onClick={() => openTask(task.text + '\n\n')}>
                  <span className="task-title"><Icon /><strong>{task.name}</strong>
                    {index >= tasks.length && <ArrowUpRight size={15} />}
                  </span>
                  <span className="summary">{task.text}</span>
                </button>
                {index < tasks.length && <button className="icon" disabled={busy} aria-label={'移除' + task.name} onClick={() => {
                  const list = tasks.filter((_, i) => i !== index)
                  if (save('tasks', list)) setTasks(list)
                }}><Trash2 /></button>}
              </div>
            })}</div>
          </section>
          <section className="recent">
            <div className="line"><h2>最近执行</h2>
              <button disabled={busy} onClick={() => setModal('history')}>查看全部<ChevronRight size={15} /></button>
            </div>
            {history.length ? <div className="runs">
              <div className="columns"><span>任务</span><span>模型</span><span>耗时</span><span>完成时间</span></div>
              {history.slice(0, 6).map(item => <button key={item.date} className="columns recent-row"
                disabled={busy} onClick={() => openTask(item.prompt, item)}>
                <span><CircleCheck size={16} />{item.prompt}</span>
                <span>{item.displayName || item.model}</span><span>{duration(item.durationMs)}</span>
                <time>{new Date(item.date).toLocaleString('zh-CN', {
                  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit'
                })}</time>
              </button>)}
            </div> : <div className="empty"><History />还没有执行记录</div>}
          </section>
          <TaskOverview history={history} today={today} running={busy} model={model} configure={() => showSettings(true)} />
        </div>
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
          <span>{new Date(item.date).toLocaleString('zh-CN')} · {item.displayName || item.model}</span>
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

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createRoot } from 'react-dom/client'
import {
  ArrowLeft, ArrowRight, ArrowUpRight, Bookmark, Check, ChevronDown, ChevronRight, CircleCheck, ClipboardList,
  Copy, FileText, Globe, History, LoaderCircle, PenLine, Play, Plus, Search, Shield, SlidersHorizontal, Square, Trash2, X
} from 'lucide-react'
import { ModelSettings } from './ModelSettings'
import { Capture } from './ReportBody'
import { Execution, TaskResult } from './TaskResult'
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

function BrowserLink({ close, resume, missingTab, state, update }: {
  close: () => void, resume?: () => void, missingTab?: boolean,
  state: BrowserStatus, update: (value: BrowserStatus) => void
}) {
  const [copied, setCopied] = useState(false)
  const [error, setError] = useState('')
  const { connected, tapd, legacy, pending } = state
  async function browser(action: BrowserAction) {
    const reply = await window.bench.browser(action)
    if (reply.error !== undefined) return setError(reply.error)
    update(reply.data)
    if (action !== 'setup') setError('')
    if (action === 'copy') setCopied(true)
  }
  useEffect(() => {
    browser('setup')
    const timer = setInterval(() => browser('setup'), 1250)
    return () => { clearInterval(timer); window.bench.browser('close') }
  }, [])
  return <Dialog title={resume ? '连接浏览器' : '浏览器配置'} close={close}>
    <div className="browser-link">
      <div className="line"><strong><Globe />浏览器助手</strong>
        <span role="status" className={connected ? 'status ready' : 'status'}>{connected ? '已连接' : '未连接'}</span>
      </div>
      <div className="line"><strong>TAPD · 我的工作</strong>
        <span className={tapd ? 'status ready' : 'status'}>{tapd ? '已授权' : legacy ? '需更新扩展' : connected ? '未授权' : '等待连接'}</span>
      </div>
      {pending ? <div className="pair-request">
        <p>请核对扩展中显示的数字，一致时在 25 秒内确认。</p>
        <output>{pending.code}</output>
        <button className="primary" onClick={() => browser({ approve: pending.id })}>确认连接</button>
      </div> : tapd ? <>
        <p>保持浏览器运行并登录 TAPD 即可。任务会在后台打开「我的工作」，读完自动关闭临时标签页。</p>
        {missingTab && <p>若指定了其他页面，请在已授权的浏览器中打开对应列表。</p>}
      </> : legacy ? <p>请到浏览器的扩展管理页，重新加载「AgentBench 浏览器助手」。原有配对和授权会保留。</p>
        : connected ? <p>请打开浏览器工具栏中的「AgentBench 浏览器助手」，点击「授权 TAPD」。无需先打开网页。</p>
        : <>
          <p>在 Chrome 或 Edge 中打开「AgentBench 浏览器助手」，点击「连接并授权 TAPD」。</p>
          <details>
            <summary>首次安装扩展</summary>
            <p>打开 chrome://extensions 或 edge://extensions，开启开发者模式。选择「加载已解压的扩展」，选中下方目录。</p>
            <button onClick={() => browser('folder')}>打开扩展目录</button>
          </details>
        </>}
      {!pending && <details>
        <summary>手动配对</summary>
        <p>将连接码粘贴到扩展的「手动配对」中。请勿分享连接码。</p>
        <button onClick={() => browser('copy')}><Copy />{copied ? '已复制连接码' : '复制连接码'}</button>
      </details>}
      <p className="hint">已授权的远程网页会在脱敏后自动发送给所选模型。每次最多读取 5 页，可在扩展中撤销授权。</p>
      {error && <p role="alert">{error}</p>}
    </div>
    {resume && <div className="line decisions">
      <button onClick={close}>取消任务</button>
      <button className="primary" disabled={!connected || !!pending} onClick={resume}>继续任务</button>
    </div>}
  </Dialog>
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
  const [progress, setProgress] = useState<AgentProgress>()
  const [request, setRequest] = useState<AgentRequest>()
  const [link, setLink] = useState<BrowserStatus>({ connected: false, tapd: false, legacy: false })
  const [report, setReport] = useState('')
  const [revision, setRevision] = useState<string>()
  const input = revision ?? text
  const [modal, setModal] = useState<'save' | 'history' | 'search' | 'browser' | null>(null)
  const [query, setQuery] = useState('')
  const [tasks, setTasks] = useState<Template[]>(() => JSON.parse(localStorage.getItem('tasks') ?? '[]'))
  const [history, setHistory] = useState<RecordItem[]>(() => JSON.parse(localStorage.getItem('history') ?? '[]'))
  const prompt = useRef<HTMLTextAreaElement>(null)
  const shortcuts = [...tasks.map(task => ({ ...task, icon: Bookmark })), ...templates]

  useEffect(() => {
    if (modal === 'browser' || request?.kind === 'browser') return
    const check = async () => {
      const reply = await window.bench.browser('status')
      if (reply.data) setLink(reply.data)
    }
    check()
    const timer = setInterval(check, 5000)
    return () => clearInterval(timer)
  }, [modal, request?.kind])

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
    const offProgress = window.bench.progress(setProgress)
    const offRequest = window.bench.request(setRequest)
    window.bench.settings().then(reply => {
      if (reply.data) setProfiles(reply.data)
      setReadError(reply.error ?? '')
    })
    return () => { offProgress(); offRequest() }
  }, [])

  function decide(value: string | boolean | null) {
    if (request) window.bench.decide(request.id, value)
    setRequest(undefined)
  }

  async function saveReport() {
    if (!result || busy) return
    setSaving(true)
    setReport('')
    setError('')
    try {
      const reply = await window.bench.saveReport(result)
      if (reply.error !== undefined) return setError(reply.error)
      if (reply.data) setReport(reply.data)
    } finally {
      setSaving(false)
    }
  }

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
    setProgress(undefined)
    setReport('')
    showEditor(true)
    setText(value)
    setError('')
    setResult(entry)
    setRevision(undefined)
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
    if (!input.trim()) return prompt.current?.focus()
    setText(input)
    setRevision(undefined)
    setError('')
    setReport('')
    setProgress(undefined)
    setResult(undefined)
    const start = Date.now()
    setStarted(start)
    try {
      const reply = await window.bench.ask(input, model)
      if (reply.error !== undefined) return setError(reply.error)
      const date = Date.now()
      const entry = { ...reply.data, date, durationMs: date - start, model: model.model, displayName: model.displayName }
      setResult(entry)
      if (entry.partial) return
      const list = [entry, ...history].slice(0, 30)
      if (save('history', list)) setHistory(list)
    } finally {
      setRequest(undefined)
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
        <button className="browser-nav" data-ready={link.tapd ? 'yes' : link.connected ? 'connected' : 'no'}
          title={link.tapd ? 'TAPD 已授权' : link.connected ? '浏览器已连接，TAPD 待配置' : '浏览器未连接'}
          disabled={busy || switching} onClick={() => setModal('browser')}>浏览器配置</button>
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
      editing ? <main className={result ? 'desk has-result' : 'desk'} key={result?.date ?? 'editor'}>
        <div className="line">
          <button className="back" disabled={saving} onClick={() => showEditor(false)}><ArrowLeft />返回工作台</button>
          {result && <>
            <div className="spacer" />
            {revision !== undefined ? <button onClick={() => setRevision(undefined)}><X />取消编辑</button> :
              <button disabled={saving} onClick={() => {
                setRevision(text)
                requestAnimationFrame(() => prompt.current?.focus())
              }}><PenLine />编辑任务</button>}
            <button className="new-task" disabled={saving} onClick={() => openTask('')}><Plus />新任务</button>
          </>}
        </div>
        {!result && <h1>{busy ? '执行任务' : '新建任务'}</h1>}
        {!result && <p className="capabilities">{link.tapd ? 'TAPD 可在后台读取。' : '可在「浏览器配置」连接 TAPD。'}已授权的远程网页脱敏后自动发给所选模型，本机内容和日志需确认。</p>}
        <section className="composer" hidden={!!result && revision === undefined}>
          <textarea aria-label="任务内容" ref={prompt} value={input} readOnly={busy}
            placeholder="例如，整理 Codex 日志，对照指定网页分析报错原因…"
            onChange={e => {
              if (result) setRevision(e.target.value)
              else setText(e.target.value)
              setError('')
              setProgress(undefined)
            }}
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
            {started !== undefined ? <button className="primary" onClick={window.bench.cancel}><Square size={13} />停止</button>
              : !model ? <button className="primary" onClick={() => showSettings(true)}>配置模型 <ArrowRight /></button>
              : <button className="primary" title="运行任务 · Enter" disabled={saving || switching || !input.trim()} onClick={run}><Play size={15} />运行任务</button>}
          </div>
        </section>
        {error && <p className="bad" role="alert">{error}</p>}
        {started !== undefined && <div className="pending">
          <LoaderCircle className="spin" /><span role="status">{progress?.label ?? '运行中'}</span>
          <div className="spacer" /><Elapsed start={started} />
        </div>}
        {result ? <TaskResult item={result} saving={saving} report={report} save={saveReport} />
          : !!progress?.steps.length && <Execution steps={progress.steps} />}
      </main> :
      <main className="home" key="home">
        <div className="line home-title">
          <h1>工作台</h1>
          <time>{today.toLocaleDateString('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' })}</time>
          <div className="spacer" />
          <button className="primary" disabled={busy} onClick={() => openTask('')}><Plus />新建任务</button>
        </div>
        {error && <p className="bad" role="alert">{error}</p>}
        {text.trim() && (!result || result.partial) && <button className={busy ? 'ongoing' : 'draft'} onClick={() => showEditor(true)}>
          {started !== undefined ? <><LoaderCircle className="spin" />运行中 · <Elapsed start={started} /></> :
            result ? <><FileText />部分结果</> : <><PenLine />草稿</>}
          <span className="preview">{text}</span>{busy || result ? '查看任务' : '继续编辑'}<ChevronRight />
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

    {modal === 'browser' && <BrowserLink state={link} update={setLink} close={() => setModal(null)} />}
    {request?.kind === 'browser' ? <BrowserLink key={request.id} state={link} update={setLink} missingTab={request.missingTab}
      close={() => decide(null)} resume={() => decide(true)} /> :
    request && <Dialog key={request.id} title={request.kind === 'preview' ? request.title : request.kind === 'tabs' ? '选择标签页' : '读取网页'} close={() => decide(null)}>
      {request.kind === 'tabs' ? <>
        <p className="hint">{request.background ? '选择一个浏览器后台读取。' : '工作台会在所选标签页中翻页。'}远程网页脱敏后会自动发给所选模型。</p>
        {request.tabs.map(tab => <button key={tab.id} className="tab-choice" onClick={() => decide(tab.id)}>
          <strong>{tab.title}</strong><span>{tab.position} · {tab.url}</span>
        </button>)}
        {request.allowPublic && <button className="hint" onClick={() => decide('')}>手动输入公开网址</button>}
      </> : request.kind === 'url' ? <form onSubmit={e => {
        e.preventDefault()
        decide(String(new FormData(e.currentTarget).get('url')).trim())
      }}>
        <p className="hint">此处仅支持无需登录的公开单页。</p>
        <label htmlFor="page-url">网页地址</label>
        <input id="page-url" type="url" name="url" defaultValue={request.url} required placeholder="https://" />
        <button className="primary">允许读取</button>
      </form> : <div className="send-check">
        <dl>
          <dt>来源</dt>
          <dd>{request.sources.map(source => <div key={source}>{source}</div>)}</dd>
          <dt>模型</dt>
          <dd>{request.model} <span>· {request.service}</span></dd>
        </dl>
        <details>
          <summary><ChevronRight />查看发送内容<span>{request.content.length.toLocaleString()} 字符</span></summary>
          <Capture text={request.content} />
        </details>
        <p><Shield />已自动脱敏，仍可能包含敏感信息。</p>
        <div className="line decisions">
          <button onClick={() => decide(false)}>仅本地查看</button>
          <button className="primary" onClick={() => decide(true)}>发送给模型</button>
        </div>
      </div>}
    </Dialog>}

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

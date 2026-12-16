import { useEffect, useState } from 'react'
import {
  Box, CalendarDays, Check, CircleAlert, CircleCheck, CodeXml, Copy, Download, FileText,
  Globe, ListTree, LoaderCircle, Monitor, Timer
} from 'lucide-react'
import { ReportBody } from './ReportBody'
import { duration, type RecordItem } from './TaskOverview'

export function Execution({ steps }: { steps: AgentStep[] }) {
  return <ol className="execution" aria-label="执行记录">
    {steps.map((step, i) => {
      const Icon = step.title === '读取网页' ? Globe : FileText
      return <li key={i}>
        <div className="step-icon"><Icon /></div>
        <div>
          <h3>{step.title}{step.partial && <span>部分读取</span>}</h3>
          <p>{step.summary}</p>
          {step.sources.map((source, n) => <div className="source" key={n}>{source}</div>)}
        </div>
      </li>
    })}
  </ol>
}

type Props = { item: RecordItem, saving: boolean, report: string, save: () => void }

export function TaskResult({ item, saving, report, save }: Props) {
  const [trace, setTrace] = useState(false)
  const [raw, setRaw] = useState(false)
  const [notice, setNotice] = useState('')
  const steps = item.steps ?? []
  const time = new Date(item.date)
  const Status = item.local ? Monitor : item.partial ? CircleAlert : CircleCheck
  useEffect(() => {
    if (!notice) return
    const timer = setTimeout(() => setNotice(''), 2000)
    return () => clearTimeout(timer)
  }, [notice])
  async function copy() {
    try {
      await navigator.clipboard.writeText(item.answer)
      setNotice('已复制')
    } catch { setNotice('复制失败') }
  }

  return <>
    <h1 title={item.prompt}>{item.prompt}</h1>
    <div className="result-meta">
      <span className={item.partial ? 'incomplete' : 'completed'} role="status">
        <Status size={15} />{item.local ? '本地结果' : item.partial ? '部分结果' : '已完成'}
      </span>
      <span title={item.model}><Box size={15} /><bdi>{item.displayName || item.model}</bdi></span>
      {item.durationMs !== undefined && <span><Timer size={15} />{duration(item.durationMs)}</span>}
      <time dateTime={time.toISOString()}><CalendarDays size={15} />
        {time.toLocaleString('zh-CN', { month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
      </time>
    </div>
    <section className="answer">
      <div className="answer-bar">
        {steps.length ? <>
          <button aria-pressed={!trace} onClick={() => setTrace(false)}><FileText />任务结果</button>
          <button aria-label="执行记录" aria-pressed={trace} onClick={() => setTrace(true)}>
            <ListTree />执行记录<span className="step-count">{steps.length}</span>
          </button>
        </> : <h2><FileText />任务结果</h2>}
        <div className="spacer" />
        {!item.local && !trace && <button className="icon" title={raw ? '返回排版视图' : '查看原文'}
          aria-label={raw ? '返回排版视图' : '查看原文'} aria-pressed={raw} onClick={() => setRaw(!raw)}><CodeXml /></button>}
        <button className="copy-result" aria-label="复制结果" title="复制结果" onClick={copy}>
          {notice === '已复制' ? <Check /> : <Copy />}<span aria-live="polite">{notice || '复制结果'}</span>
        </button>
        <button className="primary" disabled={saving} onClick={save}>
          {saving ? <LoaderCircle className="spin" /> : <Download />}保存报告
        </button>
      </div>
      {report && <p className="success saved-report" role="status"><Check />已保存并核对 · {report}</p>}
      {trace ? <Execution steps={steps} /> : raw ? <article className="answer-raw">{item.answer}</article>
        : <ReportBody text={item.answer} local={item.local} />}
    </section>
  </>
}

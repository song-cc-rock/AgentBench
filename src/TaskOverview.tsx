import { useEffect, useState } from 'react'
import { Activity, Box, ChevronRight } from 'lucide-react'

export type RecordItem = {
  date: number, prompt: string, answer: string, model: string, displayName?: string, durationMs?: number
  steps?: AgentStep[], partial?: boolean, local?: boolean
}

export function duration(ms?: number) {
  if (ms === undefined) return '—'
  return ms < 1000 ? Math.round(ms) + ' ms' : (ms / 1000).toFixed(1) + ' 秒'
}

export function Elapsed({ start }: { start: number }) {
  const [now, setNow] = useState(Date.now)
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000)
    return () => window.clearInterval(timer)
  }, [])
  return <span>{Math.floor((now - start) / 1000)} 秒</span>
}

type Props = {
  history: RecordItem[]
  today: Date
  running: boolean
  model?: Connection
  configure: () => void
}

export function TaskOverview({ history, today, running, model, configure }: Props) {
  const days = Array.from({ length: 7 }, (_, i) => {
    const date = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 6 + i)
    const count = history.filter(item => new Date(item.date).toDateString() === date.toDateString()).length
    return { date, count }
  })
  const peak = Math.max(1, ...days.map(day => day.count))
  const times = history.filter(item => item.date >= days[0].date.getTime())
    .map(item => item.durationMs).filter(ms => ms !== undefined)
  const average = times.length ? times.reduce((sum, ms) => sum + ms, 0) / times.length : undefined

  return <section className="overview">
    <div className="line">
      <h2>运行概览</h2>
      <span className={'status' + (running ? ' active' : '')}>{running ? '运行中' : '空闲'}</span>
    </div>
    <div className="metrics" title="按本机最近 30 条成功记录统计，平均耗时取近 7 天有耗时数据的任务">
      <div className="totals">
        <div>今日完成<strong>{days[6].count}</strong></div>
        <div>平均耗时<strong>{duration(average)}</strong></div>
      </div>
      <div className="trend"><Activity size={15} />近 7 天完成任务</div>
      <div className="chart">
        {days.map(({ date, count }, i) => <div key={date.getTime()}
          title={date.toLocaleDateString('zh-CN') + ' 完成 ' + count + ' 项'}>
          <span>{count || ''}</span>
          <div className="bar" style={{ height: 64 * count / peak }} />
          <span>{i === 6 ? '今天' : date.toLocaleDateString('zh-CN', { weekday: 'short' })}</span>
        </div>)}
      </div>
      {history.length === 30 && <p className="scope">仅统计本机最近 30 条成功记录</p>}
    </div>
    <h2>当前模型</h2>
    <button className="current-model" disabled={running} onClick={configure}>
      <Box /><span>{model ? model.displayName || model.model : '配置模型'}</span><ChevronRight />
    </button>
  </section>
}

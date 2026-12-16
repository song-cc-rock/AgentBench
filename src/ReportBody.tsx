import { memo, useState, type ReactNode } from 'react'
import { marked, type MarkedToken, type Token, type Tokens } from 'marked'

// 只把文档结构映射为本地组件。网页、模型和历史记录里的 HTML、图片、链接都不执行或加载。
function render(tokens: Token[]): ReactNode {
  return tokens.map((item, i) => {
    const token = item as MarkedToken
    switch (token.type) {
      case 'space': return null
      case 'paragraph': return <p key={i}>{render(token.tokens)}</p>
      case 'heading': return <h3 key={i}>{render(token.tokens)}</h3>
      case 'strong': return <strong key={i}>{render(token.tokens)}</strong>
      case 'em': return <em key={i}>{render(token.tokens)}</em>
      case 'del': return <del key={i}>{render(token.tokens)}</del>
      case 'codespan': return <code key={i}>{token.text}</code>
      case 'code': return <pre key={i}><code>{token.text}</code></pre>
      case 'blockquote': return <blockquote key={i}>{render(token.tokens)}</blockquote>
      case 'hr': return <hr key={i} />
      case 'br': return <br key={i} />
      case 'text': return token.tokens ? render(token.tokens) : token.text
      case 'escape': return token.text
      case 'list': {
        const List = token.ordered ? 'ol' : 'ul'
        return <List key={i} start={typeof token.start === 'number' ? token.start : undefined}>
          {token.items.map((entry, j) => <li key={j}>
            {entry.task && (entry.checked ? '☑ ' : '☐ ')}{render(entry.tokens)}
          </li>)}
        </List>
      }
      case 'table': return <ReportTable key={i} {...token} />
      default: return token.raw
    }
  })
}

function ReportTable({ header, rows }: Tokens.Table) {
  const labels = header.map(cell => cell.text.replace(/\*\*/g, '').trim())
  return <div className="report-grid" tabIndex={0}>
    <table>
      <thead><tr>{header.map((cell, i) => <th scope="col" key={i}>{render(cell.tokens)}</th>)}</tr></thead>
      <tbody>{rows.map((row, index) => <tr key={index}>{row.map((cell, i) => {
        const label = labels[i]
        const value = cell.text.replace(/\*\*/g, '').trim()
        const tag = /^(类型|状态|优先级|工作项类型)$/.test(label) && value.length <= 14 && !/^[-—]?$/.test(value)
        return <td key={i} data-label={label}>
          <span className={tag ? 'field-tag' : undefined} data-value={tag ? value : undefined}>{render(cell.tokens)}</span>
        </td>
      })}</tr>)}</tbody>
    </table>
  </div>
}

// 预览只按原有的换行和制表符排列，保留无表头、列数不齐的行及表格外的全部文字。
export function Capture({ text }: { text: string }) {
  const [raw, setRaw] = useState(false)
  const lines = text.split('\n')
  const blocks: ReactNode[] = []
  for (let i = 0; i < lines.length;) {
    const start = i
    const table = lines[i].includes('\t')
    while (i < lines.length && lines[i].includes('\t') === table) i++
    const part = lines.slice(start, i)
    if (!table) {
      blocks.push(<div className="capture-text" key={start}>{part.join('\n')}</div>)
      continue
    }
    const rows = part.map(line => line.split('\t'))
    const headers = rows[0].includes('标题') && rows.every(row => row.length === rows[0].length) ? rows.shift() : null
    blocks.push(<div className="report-grid" key={start} tabIndex={0}>
      <table>
        {headers && <thead><tr>{headers.map((label, k) => <th key={k} scope="col">{label}</th>)}</tr></thead>}
        <tbody>{rows.map((row, j) => <tr key={j}>
          {row.map((cell, k) => <td key={k} data-label={headers?.[k]}>{cell}</td>)}
        </tr>)}</tbody>
      </table>
    </div>)
  }
  return <>
    {text.includes('\t') && <button className="raw-toggle" onClick={() => setRaw(!raw)}>{raw ? '表格视图' : '查看原文'}</button>}
    <div className="preview-data">{raw ? <div className="capture-text">{text}</div> : blocks}</div>
  </>
}

export const ReportBody = memo(function ReportBody({ text, local }: { text: string, local?: boolean }) {
  if (local) return <article><Capture text={text} /></article>
  try {
    return <article className="report-body">{render(marked.lexer(text))}</article>
  } catch {
    return <article className="capture-text">{text}</article>
  }
})

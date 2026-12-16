const fs = require('node:fs/promises')
const path = require('node:path')
const { setImmediate } = require('node:timers/promises')

const limit = 4 * 1024 * 1024
const levels = /\b(error|fatal|critical|warn|warning|info|debug|trace|\w*Exception)\b|错误|异常|警告/i

function classify(line, structured) {
  let text = line
  if (structured || line.startsWith('{')) {
    let item
    try { item = JSON.parse(line) } catch { return null }
    // 只取明确的日志字段。会话、聊天、工具输入输出不做全文匹配。
    if (item?.type === 'event_msg' || item?.type === 'log' && item.payload) item = item.payload
    if (!item || item.role || item.prompt || item.messages || item.tool_calls ||
        item.type && (typeof item.type !== 'string' || !/^(log|error|stream_error|warning|warn|fatal|critical)$/i.test(item.type))) return
    const level = item.level ?? item.severity ?? item.type
    if (typeof level !== 'string' || !/^(error|stream_error|warning|warn|fatal|critical|错误|警告)$/i.test(level)) return
    const message = item.message ?? item.msg ?? item.error?.message ?? item.error ?? item.fields?.message
    text = (/^stream_error$/i.test(level) ? 'error' : level) + ' ' + (typeof message === 'string' ? message : '')
  }
  const match = levels.exec(text)
  if (!match || /^(info|debug|trace)$/i.test(match[0])) return
  const severity = /^(warn|warning|警告)$/i.test(match[0]) ? '警告' : '错误'
  const offset = match.index + (/Exception$/i.test(match[0]) ? 0 : match[0].length)
  let message = text.slice(offset).replace(/^[\s\]:：-]+/, '').replace(/\s+/g, ' ').trim()
  if (/[\\/]|\.(log|txt|jsonl)\b/i.test(message)) message = '含路径或文件名，描述已省略'
  if (message.length > 120) message = message.slice(0, 119) + '…'
  return { severity, message: message || '无简短描述' }
}

async function load(file) {
  if (typeof file !== 'string' || !path.isAbsolute(file) || !/\.(txt|log|jsonl)$/i.test(file)) {
    return '仅支持选定的 LOG、TXT 和 JSONL 文件'
  }
  try {
    const stat = await fs.lstat(file)
    if (!stat.isFile() || stat.nlink !== 1) return '跳过非普通文件或链接'
    const handle = await fs.open(file, 'r')
    try {
      const current = await handle.stat()
      if (current.ino !== stat.ino || current.size !== stat.size) return '读取期间文件已变化'
      const start = Math.max(0, stat.size - limit)
      const bytes = Buffer.alloc(stat.size - start)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, start)
      if (bytesRead !== bytes.length) return '读取不完整'
      // 尾部样本从下一条完整记录开始，行号相对于样本。
      const cut = start ? bytes.indexOf(10) + 1 : 0
      if (start && !cut) return '末尾 4 MiB 中没有完整行'
      const text = new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(cut))
      if (text.includes('\0')) return '非文本文件'
      return { text, sampled: !!start, structured: /\.jsonl$/i.test(file) }
    } finally {
      await handle.close()
    }
  } catch (error) {
    return error.code === 'ERR_ENCODING_INVALID_ENCODED_DATA' ? '不是有效的 UTF-8' : '无法打开或读取'
  }
}

async function summarizeLogs(filePaths, signal) {
  if (!Array.isArray(filePaths) || !filePaths.length) throw new Error('请选择日志文件。')
  const check = () => { if (signal?.aborted) throw new Error('日志整理已取消。') }
  const counts = { 错误: 0, 警告: 0 }
  const groups = new Map()
  const scope = []
  let files = 0, partial = filePaths.length > 8, overflow = false
  if (partial) scope.push('最多处理 8 个文件，其余 ' + (filePaths.length - 8) + ' 个已跳过。')
  for (const [i, file] of filePaths.slice(0, 8).entries()) {
    check()
    const source = '文件 ' + (i + 1)
    const data = await load(file)
    check()
    if (typeof data === 'string') {
      partial = true
      scope.push(source + ' 已跳过，' + data)
      continue
    }
    files++
    let line = 0, invalid = 0
    for (let pos = 0; pos < data.text.length;) {
      if (++line % 4096 === 0) {
        await setImmediate()
        check()
      }
      const end = data.text.indexOf('\n', pos)
      const raw = data.text.slice(pos, end < 0 ? undefined : end).trim()
      pos = end < 0 ? data.text.length : end + 1
      if (!raw) continue
      const event = classify(raw, data.structured)
      if (event === null) invalid++
      if (!event) continue
      counts[event.severity]++
      const key = event.severity + ' ' + event.message
      const group = groups.get(key)
      if (group) group.count++
      else if (groups.size < 2048) {
        groups.set(key, { count: 1, location: source + (data.sampled ? ' 样本' : '') + ' 第 ' + line + ' 行' })
      } else overflow = true
    }
    if (data.sampled || invalid) partial = true
    scope.push(source + (data.sampled ? ' 末尾 4 MiB 样本' : ' 全文') + ' ' + line + ' 行' +
      (invalid ? '，跳过 ' + invalid + ' 行无效 JSON' : ''))
  }
  if (!files) throw new Error('没有可读取的有效日志文件。' + scope.join('。'))
  const summary = '读取 ' + files + '/' + filePaths.length + ' 个文件，错误 ' + counts.错误 +
    ' 行，警告 ' + counts.警告 + ' 行' + (partial ? '（部分范围）' : '')
  const rows = [...groups].sort((a, b) => b[1].count - a[1].count)
  const details = [summary, ...scope]
  if (!rows.length) details.push('在已读范围内未发现明确的错误或警告标记。')
  else details.push('按级别和简短描述归组，位置为首次出现的行。')
  for (const [key, group] of rows.slice(0, 24)) {
    details.push(group.count + ' 次 · ' + group.location + ' · ' + key)
  }
  if (overflow || rows.length > 24) details.push('仅展示已归组记录中频次最高的 24 组，其他描述已省略。')
  return { summary, details: details.join('\n'), partial }
}

module.exports = { summarizeLogs }

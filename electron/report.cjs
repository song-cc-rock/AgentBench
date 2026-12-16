const fs = require('node:fs/promises')

function redact(text) {
  return text
    .replace(/https?:\/\/[^\s<>"'，。；）]+/gi, value => {
      try {
        const url = new URL(value)
        return url.origin + url.pathname
      } catch { return '[网址已隐藏]' }
    })
    .replace(/(?:[A-Z]:[\\/]|\/)(?:Users|home)[\\/][^\s，。；]+/gi, '[本机路径]')
    .replace(/(?:authorization|(?:set-)?cookie)\s*[:=][^\r\n]*/gi, '[认证信息已隐藏]')
    .replace(/(?:bearer\s+|(?:[\w-]{0,64}(?:token|password|passwd|secret|api[_-]?key)|密钥|密码)["']?\s*[:=]\s*["']?)[^\s"',;，。]+/gi, '[凭据已隐藏]')
    .replace(/\bsk-[a-z0-9_-]{8,}|[a-z0-9._+-]{1,64}@[a-z0-9.-]+\.[a-z]{2,}/gi, '[已隐藏]')
}

async function writeReport(file, entry) {
  if (!/\.md$/i.test(file)) throw new Error('请保存为 Markdown 文件（.md）。')
  const lines = ['# AgentBench 任务报告', '', '## 任务', '', entry.prompt, '',
    '模型 · ' + (entry.displayName || entry.model), '时间 · ' + new Date(entry.date).toLocaleString('zh-CN')]
  if (entry.steps?.length) {
    lines.push('', '## 步骤与来源', '')
    for (const step of entry.steps) {
      lines.push('- ' + step.title + ' · ' + step.summary)
      for (const source of step.sources) lines.push('  - ' + source)
    }
  }
  lines.push('', entry.partial ? '## 结果（部分完成）' : '## 结果', '', entry.answer, '')
  const content = lines.join('\n')
  try {
    await fs.writeFile(file, content, { encoding: 'utf8', flag: 'wx' })
  } catch (error) {
    throw new Error(error.code === 'EEXIST' ? '文件已存在，请换一个名称。' : '无法写入报告，请检查保存位置。')
  }
  const saved = await fs.readFile(file, 'utf8').catch(() => null)
  if (saved !== content) throw new Error('文件已写入，但回读核对失败，请检查报告。')
}

module.exports = { redact, writeReport }

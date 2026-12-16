const { app, BrowserWindow, dialog, ipcMain } = require('electron')
const { randomUUID } = require('node:crypto')
const path = require('node:path')
const { ask } = require('./model.cjs')
const { summarizeLogs } = require('./logs.cjs')
const { readPage } = require('./page.cjs')
const { findPage, isRemotePage } = require('./browser.cjs')
const { redact } = require('./report.cjs')

// 只接收发起任务的窗口对本次确认的答复。取消或窗口关闭时撤回等待。
function confirm(sender, signal, request) {
  signal.throwIfAborted()
  const id = randomUUID()
  return new Promise((resolve, reject) => {
    function finish(value) {
      ipcMain.off('agent-decision', decide)
      signal.removeEventListener('abort', cancel)
      if (value == null) reject(new Error('已取消。'))
      else resolve(value)
    }
    function decide(event, reply) {
      if (event.sender === sender && event.senderFrame === sender.mainFrame && reply?.id === id) finish(reply.value)
    }
    function cancel() { finish(null) }
    ipcMain.on('agent-decision', decide)
    signal.addEventListener('abort', cancel, { once: true })
    sender.send('agent-request', { ...request, id })
  })
}

async function runTask(sender, config, prompt, signal) {
  const steps = []
  const local = []
  const task = redact(prompt)
  const status = label => sender.send('agent-progress', { label, steps })
  let partial = false, localOnly = false
  async function execute(name) {
    const logs = name === 'analyze_logs'
    const title = logs ? '整理本地日志' : '读取网页'
    let sources, result, autoSend = false
    if (logs) {
      status('等待选择日志文件')
      const choice = await dialog.showOpenDialog(BrowserWindow.fromWebContents(sender), {
        title: '选择本次允许读取的日志', buttonLabel: '读取并预览',
        defaultPath: /codex/i.test(prompt) ? path.join(app.getPath('home'), '.codex', 'log') : undefined,
        properties: ['openFile', 'multiSelections'],
        filters: [{ name: '日志文件', extensions: ['log', 'txt', 'jsonl'] }]
      })
      signal.throwIfAborted()
      if (choice.canceled) throw new Error('已取消选择日志。')
      sources = choice.filePaths.slice(0, 8).map((file, i) => '文件 ' + (i + 1) + ' · ' + redact(path.basename(file)))
      status('正在本机整理日志')
      result = await summarizeLogs(choice.filePaths, signal)
    } else {
      status('查找已授权的浏览器标签页')
      const url = prompt.match(/https?:\/\/[^\s<>"'，。；）]+/i)?.[0] ?? ''
      const page = await findPage(prompt, url, async request => {
        status(request.kind === 'tabs' ? '等待选择标签页' : '等待连接浏览器并授权 TAPD')
        const choice = await confirm(sender, signal, request)
        status('查找已授权的浏览器标签页')
        return choice
      }, signal)
      if (page) {
        status('正在读取已授权的网页并检查下一页')
        result = await page.read()
        sources = result.sources.map(redact)
        autoSend = isRemotePage(page.url)
      } else {
        status('等待确认网页')
        const approved = await confirm(sender, signal, { kind: 'url', url })
        const target = URL.parse(approved)
        if (!target || !['http:', 'https:'].includes(target.protocol) || target.username || target.password) {
          throw new Error('请输入不含账号和密码的 HTTP 或 HTTPS 网址。')
        }
        sources = [redact(target.href)]
        status('正在独立浏览器中读取网页')
        result = await readPage(target.href, signal)
      }
    }
    signal.throwIfAborted()
    const content = redact(result.sources ? result.summary + '\n' + result.details : result.details) +
      (!logs && result.partial ? '\n（仅提取部分网页内容）' : '')
    const step = { title, sources, summary: redact(result.summary), partial: result.partial }
    steps.push(step)
    partial ||= result.partial
    local.push(title + '\n' + content)
    if (!autoSend) {
      status('等待确认是否发送给模型')
      const share = await confirm(sender, signal, {
        kind: 'preview', title: logs ? '发送日志摘要？' : '发送网页内容？',
        sources, content, service: new URL(config.baseUrl).host, model: config.model
      })
      if (share !== true) {
        partial = true
        localOnly = true
        return { localOnly: true, content: '本次内容未发送，已停止后续调用。\n\n' + local.join('\n\n') }
      }
    }
    status('模型正在分析工具结果')
    return { content }
  }

  status('模型正在分析任务')
  try {
    const answer = await ask(config, task, signal, execute)
    signal.throwIfAborted()
    return { prompt: task, answer: steps.length ? redact(answer) : answer, steps, partial, local: localOnly }
  } catch (error) {
    if (!steps.length || signal.aborted) throw error
    return { prompt: task, answer: '任务未完成。' + error.message + '\n\n' + local.join('\n\n'), steps, partial: true, local: true }
  }
}

module.exports = { runTask }

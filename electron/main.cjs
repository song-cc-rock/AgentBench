const { app, BrowserWindow, dialog, ipcMain, safeStorage, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { runTask } = require('./agent.cjs')
const { startBrowser, browserSettings } = require('./browser.cjs')
const { writeReport } = require('./report.cjs')
const { readConnections, summary, findModel, selectModel, removeModel, saveModel } = require('./connections.cjs')

const entry = path.join(__dirname, '../dist/index.html')
let active

function installHandlers() {
  const file = path.join(app.getPath('userData'), 'connection.bin')
  const trusted = event => event.senderFrame?.url === pathToFileURL(entry).href
  function read() {
    if (!fs.existsSync(file)) return readConnections()
    try {
      return readConnections(JSON.parse(safeStorage.decryptString(fs.readFileSync(file))))
    } catch {
      throw new Error('无法读取本机模型配置，请检查当前 Windows 用户和系统加密服务。')
    }
  }

  function write(state) {
    try {
      if (!state.connections.length) {
        fs.rmSync(file + '.tmp', { force: true })
        fs.rmSync(file, { force: true })
      } else {
        fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(state)))
        fs.renameSync(file + '.tmp', file)
      }
      return summary(state)
    } catch {
      throw new Error('无法保存模型配置，请检查本机存储权限。')
    }
  }

  function handle(channel, action) {
    ipcMain.handle(channel, async (event, value) => {
      // 任务等待授权时允许操作配对面板，保留原任务的取消信号。
      const pairing = channel === 'browser'
      if (!trusted(event) || (active && !pairing)) return { error: '当前请求尚未结束。' }
      const current = new AbortController()
      if (!pairing) active = current
      try {
        return { data: await action(value, current.signal, event.sender) }
      } catch (error) {
        return { error: current.signal.aborted ? '已取消。' : error.message }
      } finally {
        if (!pairing) active = null
      }
    })
  }

  handle('settings', () => summary(read()))
  handle('browser', browserSettings)
  handle('connect', async (input, signal) => {
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密服务不可用，无法保存配置。')
    const state = read()
    const before = JSON.stringify(state)
    const result = await saveModel(state, input, signal)
    if (JSON.stringify(read()) !== before) {
      throw new Error('其他窗口已修改模型配置，请刷新后重试。')
    }
    return { ...result, settings: write(state) }
  })
  handle('selectModel', id => {
    const state = read()
    selectModel(state, id)
    return write(state)
  })
  handle('disconnect', id => {
    // 仅在用户确认移除损坏的配置，且文件仍无法读取时允许整体移除。
    if (id === null) {
      try { read() } catch { return write(readConnections()) }
      throw new Error('配置已变更，请刷新后重试。')
    }
    const state = read()
    removeModel(state, id)
    return write(state)
  })
  handle('ask', async ({ prompt, target }, signal, sender) => {
    // 以发送时界面选中的模型为准，避免其他窗口切换配置导致请求发错地址。
    const config = findModel(read(), target.id)
    if (target.baseUrl !== config.baseUrl || target.model !== config.model) {
      throw new Error('模型配置已更改，请重新选择。')
    }
    return runTask(sender, config, prompt, signal)
  })
  handle('saveReport', async (entry, signal, sender) => {
    const choice = await dialog.showSaveDialog(BrowserWindow.fromWebContents(sender), {
      title: '保存报告', defaultPath: 'AgentBench-' + entry.date + '.md',
      filters: [{ name: 'Markdown 报告', extensions: ['md'] }]
    })
    if (choice.canceled) return null
    signal.throwIfAborted()
    await writeReport(choice.filePath, entry)
    return choice.filePath
  })
  ipcMain.on('cancel', event => { if (trusted(event)) active?.abort() })
}

app.whenReady().then(() => {
  startBrowser()
  installHandlers()
  session.defaultSession.setPermissionRequestHandler((_, __, allow) => allow(false))
  const win = new BrowserWindow({
    width: 1160, height: 810, minWidth: 480, minHeight: 540,
    backgroundColor: '#191919', titleBarStyle: 'hidden',
    titleBarOverlay: { color: '#191919', symbolColor: '#b5b5b5', height: 39 },
    icon: path.join(__dirname, '../build/icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true, sandbox: true, nodeIntegration: false
    }
  })
  win.removeMenu()
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }))
  win.webContents.on('will-navigate', event => event.preventDefault())
  win.webContents.on('did-start-loading', () => active?.abort())
  win.on('closed', () => active?.abort())
  win.loadFile(entry)
})

const { app, BrowserWindow, ipcMain, safeStorage, session } = require('electron')
const path = require('node:path')
const fs = require('node:fs')
const { pathToFileURL } = require('node:url')
const { normalizeConfig, probe, ask } = require('./model.cjs')

const entry = path.join(__dirname, '../dist/index.html')
let active

function installHandlers() {
  const file = path.join(app.getPath('userData'), 'connection.bin')
  const trusted = event => event.senderFrame?.url === pathToFileURL(entry).href
  const summary = config => config && ({
    baseUrl: config.baseUrl, model: config.model, hasKey: !!config.apiKey
  })

  function read() {
    if (!fs.existsSync(file)) return null
    try {
      return normalizeConfig(JSON.parse(safeStorage.decryptString(fs.readFileSync(file))))
    } catch {
      throw new Error('无法读取本机配置，请移除后重新连接。')
    }
  }

  function handle(channel, action) {
    ipcMain.handle(channel, async (event, value) => {
      if (!trusted(event) || active) return { error: '当前请求尚未结束。' }
      active = new AbortController()
      try {
        return { data: await action(value, active.signal) }
      } catch (error) {
        return { error: active.signal.aborted ? '已取消。' : error.message }
      } finally {
        active = null
      }
    })
  }

  handle('settings', () => summary(read()))
  handle('connect', async (input, signal) => {
    // 已保存的密钥只能复用于原地址，绝不随新地址发送。
    if (input.reuseKey) {
      const old = read()
      if (!old || input.baseUrl.trim() !== old.baseUrl) throw new Error('地址已更改，请重新输入密钥。')
      input.apiKey = old.apiKey
    }
    const config = normalizeConfig(input)
    if (!safeStorage.isEncryptionAvailable()) throw new Error('系统加密服务不可用，无法保存配置。')
    const { latencyMs } = await probe(config, signal)
    signal.throwIfAborted()
    try {
      fs.writeFileSync(file + '.tmp', safeStorage.encryptString(JSON.stringify(config)))
      fs.renameSync(file + '.tmp', file)
    } catch {
      throw new Error('无法保存模型配置，请检查本机存储权限。')
    }
    return { ...summary(config), latencyMs }
  })
  handle('disconnect', () => {
    fs.rmSync(file + '.tmp', { force: true })
    fs.rmSync(file, { force: true })
  })
  handle('ask', async (prompt, signal) => {
    const config = read()
    if (!config) throw new Error('请先连接模型。')
    const answer = await ask(config, prompt, signal)
    signal.throwIfAborted()
    return answer
  })
  ipcMain.on('cancel', event => { if (trusted(event)) active?.abort() })
}

app.whenReady().then(() => {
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

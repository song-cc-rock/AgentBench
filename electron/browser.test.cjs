const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs')
const path = require('node:path')
const vm = require('node:vm')
const { isRemotePage, findPage } = require('./browser.cjs')

const script = fs.readFileSync(path.join(__dirname, '../browser-extension/tabs.js'), 'utf8')
const origin = 'https://tapd.example'
const tab = { id: 1, index: 0, url: origin + '/bugs?project=private', title: '测试列表' }

test('已授权的远程网页可自动发送，本机地址和非网页地址仍需确认', () => {
  assert.equal(isRemotePage('https://www.tapd.cn/tapd_fe/my/work'), true)
  assert.equal(isRemotePage('http://notes.example:8080/project'), true)
  for (const url of ['http://localhost:3000', 'http://admin.localhost.', 'http://127.1/', 'http://127.20.2.3',
    'http://0.0.0.0', 'http://[::1]', 'http://[::]', 'http://[::ffff:127.0.0.1]', 'http://workstation',
    'file:///D:/app.log', 'https://user@example.com', '']) {
    assert.equal(isRemotePage(url), false, url)
  }
})

test('按当前网卡地址和主机名识别本机网页，其他内网站点仍可自动发送', t => {
  const os = require('node:os')
  t.mock.method(os, 'hostname', () => 'Bench-PC')
  t.mock.method(os, 'networkInterfaces', () => ({ lan: [
    { address: '192.168.20.9', family: 'IPv4' }, { address: 'fd00::2', family: 'IPv6' }
  ] }))
  assert.equal(isRemotePage('https://bench-pc.example.test'), false)
  assert.equal(isRemotePage('http://192.168.20.9:3010'), false)
  assert.equal(isRemotePage('http://[fd00::2]'), false)
  assert.equal(isRemotePage('http://192.168.20.11'), true)
})

test('没有连接时 TAPD 任务等待配对，取消后不回退到公开网址', async () => {
  const signal = new AbortController().signal
  for (const address of ['', 'https://www.tapd.cn/bugs']) {
    await assert.rejects(findPage('帮我看看 TAPD 还有哪些未关闭的 BUG ' + address, address, request => {
      assert.deepEqual(request, { kind: 'browser', missingTab: false })
      throw new Error('已取消。')
    }, signal), /已取消/)
  }
  assert.equal(await findPage('读取网页', '', assert.fail, signal), null)
  assert.equal(await findPage('读取 https://example.com', 'https://example.com', assert.fail, signal), null)
})

// 模拟浏览器的标签页、授权和脚本返回值，检查每次读取前的权限与翻页边界。
function fixture() {
  const state = { sites: [origin], permission: true, page: 1, tab: { ...tab } }
  const chrome = {
    storage: { local: { get: async () => ({ sites: state.sites, allSites: state.allSites }) } },
    permissions: { contains: async () => state.permission },
    tabs: { query: async () => [state.tab], get: async () => state.tab },
    scripting: { executeScript: async ({ args }) => {
      if (args[0] === 'next') { state.page++; return [{ result: { clicked: true } }] }
      return [{ result: { text: '数据\t' + state.page, next: true } }]
    } }
  }
  const context = { chrome, URL, crypto, inspectPage() {}, setTimeout: fn => fn() }
  const api = vm.runInNewContext(script + '\n;({listTabs, collectTab, collectTapd})', context)
  return { state, chrome, ...api }
}

test('一个站点只需一次授权，多个标签页分别选择，撤销同时生效', async () => {
  const { state, chrome, listTabs } = fixture()
  chrome.tabs.query = async () => [tab, { ...tab, id: 2, url: origin + '/stories' }]
  const pages = await listTabs()
  assert.equal(pages.length, 2)
  assert.notEqual(pages[0].id, pages[1].id)
  state.sites = []
  assert.equal((await listTabs()).length, 0)
})

test('所有网站需同时满足开关和浏览器授权，关闭保留原站点且旧选择失效', async () => {
  const { state, chrome, listTabs, collectTab } = fixture()
  const other = { ...tab, id: 2, url: 'https://notes.example/work' }
  chrome.tabs.query = async () => [tab, other]
  chrome.tabs.get = async () => other
  assert.equal((await listTabs()).length, 1)
  state.allSites = true
  const pages = await listTabs()
  assert.equal(pages.length, 2)
  const read = () => collectTab(pages[1].id, pages[1].url)
  state.allSites = false
  await assert.rejects(read, /未获授权/)
  state.allSites = true
  chrome.permissions.contains = async ({ origins }) => !origins.includes('https://*/*')
  await assert.rejects(read, /未获授权/)
  assert.equal((await listTabs()).length, 1)
})

test('允许所有网站时仍排除隐私窗口、本地文件、浏览器内部页和含口令的网址', async () => {
  const { state, chrome, listTabs } = fixture()
  state.allSites = true
  chrome.tabs.query = async () => [{ ...tab, incognito: true }, { ...tab, url: 'file:///D:/log.txt' },
    { ...tab, url: 'edge://extensions/' }, { ...tab, url: 'https://user:pass@test.example' }]
  assert.equal((await listTabs()).length, 0)
})

test('只匹配获权的具体站点，忽略隐私窗口、不同端口和子域名', async () => {
  const { state, listTabs } = fixture()
  for (const change of [{ incognito: true }, { discarded: true }, { url: origin + ':8443/' },
    { url: 'http://tapd.example/' }, { url: 'https://sub.tapd.example/' }]) {
    state.tab = { ...tab, ...change }
    assert.equal((await listTabs()).length, 0)
  }
})

test('选择后撤销站点或浏览器权限、切换项目时，旧选择失效', async () => {
  const { state, listTabs, collectTab } = fixture()
  const [choice] = await listTabs()
  const read = () => collectTab(choice.id, choice.url)
  state.sites = []
  await assert.rejects(read, /未获授权/)
  state.sites = [origin]
  state.permission = false
  await assert.rejects(read, /未获授权/)
  state.permission = true
  state.tab.url = origin + '/bugs?project=other'
  await assert.rejects(read, /跳转/)
  assert.equal(state.page, 1)
})

test('取消后不翻页，正常读取最多五页，来源和候选项不含查询参数', async () => {
  const { state, listTabs, collectTab } = fixture()
  const [choice] = await listTabs()
  await assert.rejects(collectTab(choice.id, choice.url, AbortSignal.abort()), /已取消/)
  assert.equal(state.page, 1)
  const result = await collectTab(choice.id, choice.url)
  assert.equal(state.page, 5)
  assert.equal(result.sources.length, 5)
  assert.equal(result.partial, true)
  assert.doesNotMatch(JSON.stringify({ choice, result }), /private/)
})

function backgroundFixture() {
  const { chrome, state, collectTapd } = fixture()
  state.sites = ['https://www.tapd.cn']
  const created = [], removed = []
  let activate
  chrome.tabs = {
    query: async () => [{ ...tab, active: true, windowId: 7 }],
    create: async options => {
      created.push({ ...options })
      return { ...options, id: 42 }
    },
    get: async id => ({ id, url: created[0].url, active: false }),
    remove: async id => removed.push(id),
    onActivated: {
      addListener: fn => { activate = fn },
      removeListener: fn => { assert.equal(fn, activate); activate = null }
    }
  }
  return { chrome, state, collectTapd, created, removed, takeOver: () => activate({ tabId: 42 }) }
}

test('后台读取同时要求精确的 TAPD 来源与浏览器权限，未授权或已取消时不开页', async () => {
  const { state, collectTapd, created } = backgroundFixture()
  state.permission = false
  await assert.rejects(collectTapd(), /授权/)
  state.permission = true
  for (const site of ['http://www.tapd.cn', 'https://tapd.cn', 'https://www.tapd.cn:8443']) {
    state.sites = [site]
    await assert.rejects(collectTapd(), /授权/)
  }
  state.sites = ['https://www.tapd.cn']
  await assert.rejects(collectTapd(AbortSignal.abort()), /取消/)
  assert.deepEqual(created, [])
})

test('不依赖已有 TAPD 标签，固定后台打开我的工作，翻页后只回收临时页', async () => {
  const { collectTapd, created, removed } = backgroundFixture()
  const result = await collectTapd()
  assert.deepEqual(created, [{ url: 'https://www.tapd.cn/tapd_fe/my/work', active: false, windowId: 7 }])
  assert.equal(result.sources.length, 5)
  assert.deepEqual(removed, [42])
})

test('后台页登录跳转、取消或超时均会回收，用户切入过的标签保留', async () => {
  for (const mode of ['登录', '取消', '超时', '接管']) {
    const { chrome, collectTapd, removed, takeOver } = backgroundFixture()
    const controller = new AbortController()
    if (mode === '登录') chrome.tabs.get = async id => ({ id, url: 'https://www.tapd.cn/login' })
    chrome.scripting.executeScript = async () => {
      if (mode === '取消') controller.abort()
      if (mode === '接管') takeOver()
      return [{ result: { loading: true } }]
    }
    await assert.rejects(collectTapd(controller.signal), new RegExp(mode))
    assert.deepEqual(removed, mode === '接管' ? [] : [42])
  }
})

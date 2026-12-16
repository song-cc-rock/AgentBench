const test = require('node:test')
const assert = require('node:assert/strict')
const http = require('node:http')
const { normalizeConfig, probe, ask } = require('./model.cjs')
const { readConnections, summary, saveModel, selectModel, removeModel } = require('./connections.cjs')

// 本地服务按顺序返回预置响应，记录真实收到的请求，便于独立核验。
async function fixture(t, ...responses) {
  const requests = []
  const server = http.createServer(async (req, res) => {
    let data = ''
    for await (const chunk of req) data += chunk
    const payload = JSON.parse(data)
    requests.push({ url: req.url, auth: req.headers.authorization, payload })
    const next = responses.shift()
    const message = typeof next === 'function' ? next(payload, res) : next
    if (!res.writableEnded) res.end(JSON.stringify({ choices: [{ message }] }))
  })
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  t.after(() => {
    server.close()
    server.closeAllConnections()
  })
  const config = { baseUrl: 'http://127.0.0.1:' + server.address().port + '/v1/', model: 'local' }
  return { config, requests }
}

const call = {
  role: 'assistant', content: null, tool_calls: [
    { id: 'id1', type: 'function', function: { name: 'bench_check', arguments: '{}' } }
  ]
}

test('旧版配置可直接改显示名称，不重新请求模型，不暴露密钥', async () => {
  const old = { baseUrl: 'https://example.invalid/v1', model: 'model-id', apiKey: 'old-key' }
  const state = readConnections(old)
  const id = state.activeId
  const { latencyMs } = await saveModel(state, { id, ...old, displayName: ' 日常 ', reuseKey: true, apiKey: '' })
  assert.equal(latencyMs, undefined)
  assert.deepEqual(summary(state), {
    activeId: id, connections: [{ id, baseUrl: old.baseUrl, model: old.model, displayName: '日常', hasKey: true }]
  })
  assert.equal(readConnections(state).connections[0].apiKey, old.apiKey)
  await assert.rejects(saveModel(state, {
    ...old, id, reuseKey: true, apiKey: '', baseUrl: 'https://other.invalid/v1'
  }), /地址/)
})

test('相同模型 ID 的配置独立切换，按所选凭据请求，删除当前项才回退', async t => {
  const { config, requests } = await fixture(t, call, body => ({ content: body.messages.at(-1).content }),
    { content: 'ok' }, { content: 'ok' }, (_, res) => res.writeHead(401).end())
  const state = readConnections({ ...config, apiKey: 'first-key' })
  const first = state.activeId
  const { id: second } = await saveModel(state, { ...config, apiKey: 'second-key', displayName: '备用' })
  assert.notEqual(first, second)
  assert.equal(state.activeId, second)
  await ask(selectModel(state, first), '一')
  await ask(selectModel(state, second), '二')
  assert.deepEqual(requests.slice(2).map(r => r.auth), ['Bearer first-key', 'Bearer second-key'])
  assert.ok(requests.every(r => r.payload.model === config.model && !r.payload.displayName))
  const before = structuredClone(state)
  await assert.rejects(saveModel(state, { id: first, ...config, apiKey: 'invalid' }), /认证/)
  assert.deepEqual(state, before)
  const copy = structuredClone(state)
  removeModel(copy, first)
  assert.equal(copy.activeId, second)
  removeModel(state, second)
  assert.equal(state.activeId, first)
  assert.throws(() => selectModel(state, second), /配置/)
  removeModel(state, first)
  assert.deepEqual(state, { activeId: null, connections: [] })
})

test('规范化地址，拒绝 URL 凭据、查询、片段和非回环明文传输', () => {
  const config = { baseUrl: ' https://example.org/v1/ ', model: ' model-a ', apiKey: ' key ' }
  assert.deepEqual(normalizeConfig(config), { baseUrl: 'https://example.org/v1', model: 'model-a', apiKey: 'key' })
  for (const baseUrl of ['http://localhost:11434/v1', 'http://[::1]/v1']) {
    assert.equal(normalizeConfig({ baseUrl, model: 'local' }).apiKey, '')
  }
  for (const baseUrl of ['file:///tmp', 'http://localhost.example.org', 'https://a:b@example.org',
    'https://example.org/v1?a=b', 'https://example.org/v1#frag', 'http://192.168.0.1', '']) {
    assert.throws(() => normalizeConfig({ ...config, baseUrl }))
  }
  assert.throws(() => normalizeConfig({ ...config, model: '  ' }))
  assert.throws(() => normalizeConfig({ ...config, apiKey: '' }), /密钥/)
})

test('完成两轮工具往返，第二次测试使用新的随机值', async t => {
  const echo = body => ({ content: body.messages.at(-1).content })
  const { config, requests } = await fixture(t, call, echo, call, echo)
  assert.ok((await probe(config)).latencyMs >= 0)
  await probe(config)
  assert.equal(requests.length, 4)
  const first = requests[0]
  assert.equal(first.url, '/v1/chat/completions')
  assert.equal(first.auth, undefined)
  assert.equal(first.payload.model, 'local')
  assert.equal(first.payload.tools[0].function.name, 'bench_check')
  const result = requests[1].payload.messages.at(-1)
  assert.equal(result.role, 'tool')
  assert.equal(result.tool_call_id, 'id1')
  assert.ok(result.content)
  assert.notEqual(result.content, requests[3].payload.messages.at(-1).content)
})

test('仅能对话、请求其他工具或未正确读回结果时不能通过验证', async t => {
  const other = structuredClone(call)
  other.tool_calls[0].function.name = 'other'
  const { config, requests } = await fixture(t, { content: '你好' }, other, call, { content: '错误' })
  for (let i = 0; i < 3; i++) await assert.rejects(probe(config), /工具/)
  assert.equal(requests.length, 4)
})

test('文本请求使用指定模型和凭据，拒绝空输入和空响应', async t => {
  const { config, requests } = await fixture(t, { content: ' 你好 ' }, { content: ' ' })
  config.apiKey = 'local-test'
  await assert.rejects(ask(config, '  '))
  assert.equal(await ask(config, '整理'), '你好')
  assert.equal(requests[0].auth, 'Bearer local-test')
  assert.equal(requests[0].payload.messages.at(-1).content, '整理')
  await assert.rejects(ask(config, '总结'))
  assert.equal(requests.length, 2)
})

test('拒绝重定向，不透传服务端错误正文，不发送已取消的请求', async t => {
  const { config, requests } = await fixture(t,
    (_, res) => res.writeHead(307, { Location: '/other' }).end(),
    (_, res) => res.writeHead(401).end('private-error'))
  await assert.rejects(probe(config), /重定向/)
  await assert.rejects(probe(config), e => /401|密钥/.test(e.message) && !e.message.includes('private-error'))
  await assert.rejects(ask(config, '你好', AbortSignal.abort()), /取消/)
  assert.equal(requests.length, 2)
})

const action = (name, id, args = '{}') => ({
  id, type: 'function', function: { name, arguments: args }
})

test('任务由模型连续选择日志与网页，保留工具关联及推理模型所需的上下文', async t => {
  const { config, requests } = await fixture(t,
    { role: 'assistant', reasoning_content: '上下文', tool_calls: [action('analyze_logs', 'a')] },
    { role: 'assistant', tool_calls: [action('read_page', 'b')] },
    { role: 'assistant', content: '核对完成' })
  const invoked = []
  const result = await ask(config, '对照文档分析日志', undefined, async name => {
    invoked.push(name)
    return { content: name + ' 的结果' }
  })
  assert.equal(result, '核对完成')
  assert.deepEqual(invoked, ['analyze_logs', 'read_page'])
  assert.deepEqual(requests[0].payload.tools.map(tool => tool.function.name), invoked)
  assert.equal(requests[1].payload.messages.at(-2).reasoning_content, '上下文')
  assert.equal(requests[2].payload.tools, undefined)
  assert.deepEqual(requests[2].payload.messages.filter(m => m.role === 'tool').map(m => [m.tool_call_id, m.content]),
    [['a', 'analyze_logs 的结果'], ['b', 'read_page 的结果']])
})

test('工具拒绝未知动作、指定本地路径或重复调用，选择仅本地时不再请求模型', async t => {
  const first = action('analyze_logs', 'a')
  const { config, requests } = await fixture(t, ...[
    [action('unknown', 'x')], [action('analyze_logs', 'y', '{"path":"other"}')],
    [first, first], [first]
  ].map(tool_calls => ({ role: 'assistant', tool_calls })))
  let calls = 0
  const execute = async () => { calls++; return { content: '本机摘要', localOnly: true } }
  for (let i = 0; i < 3; i++) await assert.rejects(ask(config, '日志', undefined, execute), /工具/)
  assert.equal(calls, 0)
  assert.equal(await ask(config, '日志', undefined, execute), '本机摘要')
  assert.equal(requests.length, 4)
  assert.equal(calls, 1)
})

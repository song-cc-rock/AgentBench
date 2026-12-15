const { randomBytes } = require('node:crypto')

function normalizeConfig(input) {
  const address = String(input?.baseUrl ?? '').trim()
  const url = URL.parse(address)
  if (!url || url.username || url.password || /[?#]/.test(address)) {
    throw new Error('请填写不含账号、密码、查询参数或片段的 API 地址。')
  }
  const local = ['localhost', '[::1]'].includes(url.hostname) || /^127\.\d+\.\d+\.\d+$/.test(url.hostname)
  if (url.protocol !== 'https:' && !(local && url.protocol === 'http:')) {
    throw new Error('请使用 HTTPS 地址，仅本机回环地址允许 HTTP。')
  }
  const model = String(input.model ?? '').trim()
  const apiKey = String(input.apiKey ?? '').trim()
  if (!model) throw new Error('请填写模型 ID。')
  if (!local && !apiKey) throw new Error('非本机服务需要提供 API 密钥。')
  if (/[\r\n]/.test(apiKey)) throw new Error('API 密钥中不能包含换行。')
  return { baseUrl: url.href.replace(/\/+$/, ''), model, apiKey }
}

async function complete(config, body, signal) {
  const { baseUrl, model, apiKey } = config
  const headers = { 'Content-Type': 'application/json' }
  if (apiKey) headers.Authorization = 'Bearer ' + apiKey
  const timeout = AbortSignal.timeout(60000)
  let response, data
  try {
    response = await fetch(baseUrl + '/chat/completions', {
      method: 'POST', headers, redirect: 'manual',
      signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      body: JSON.stringify({ model, ...body })
    })
    if (response.ok) data = await response.json()
    else await response.body?.cancel()
  } catch {
    if (signal?.aborted) throw new Error('请求已取消。')
    if (timeout.aborted) throw new Error('模型请求超时，请稍后重试。')
    if (response) throw new Error('无法解析模型响应，请确认接口兼容 Chat Completions。')
    throw new Error('无法连接模型服务，请检查 API 地址、网络和证书。')
  }
  // 不回显服务端错误正文，其中可能携带凭据或用户输入。
  const status = response.status
  if (status >= 300 && status < 400) throw new Error('已阻止重定向，请使用最终 API 地址。')
  if (status === 401 || status === 403) throw new Error('认证失败，请检查 API 密钥和模型访问权限。')
  if (status === 429) throw new Error('请求过于频繁或额度不足，请检查服务配额。')
  if (!response.ok) throw new Error('模型服务返回 HTTP ' + status + '，请检查地址、模型 ID 和接口兼容性。')
  return data?.choices?.[0]?.message
}

async function probe(input, signal) {
  const config = normalizeConfig(input)
  const start = performance.now()
  const tools = [{
    type: 'function',
    function: {
      name: 'bench_check', description: '获取本次连接验证的随机校验码。',
      parameters: { type: 'object', properties: {}, additionalProperties: false }
    }
  }]
  const messages = [{ role: 'user', content: '请调用一次 bench_check 工具，然后仅输出工具返回的校验码，不加其他文字。' }]
  const first = await complete(config, { messages, tools }, signal)
  const calls = first?.tool_calls
  const call = calls?.[0]
  if (calls?.length !== 1 || !call?.id || call.type !== 'function' ||
      call.function?.name !== 'bench_check' || !/^\s*\{\s*\}\s*$/.test(call.function.arguments)) {
    throw new Error('模型未正确发起工具调用，请确认模型和服务支持工具调用。')
  }
  const code = randomBytes(6).toString('hex')
  messages.push(first, { role: 'tool', tool_call_id: call.id, content: code })
  const second = await complete(config, { messages, tools }, signal)
  if (typeof second?.content !== 'string' || second.content.trim() !== code || second.tool_calls?.length) {
    throw new Error('模型未正确返回工具结果，验证未通过。')
  }
  return { latencyMs: Math.round(performance.now() - start) }
}

async function ask(input, prompt, signal) {
  const config = normalizeConfig(input)
  if (typeof prompt !== 'string' || !prompt.trim()) throw new Error('请输入任务内容。')
  const messages = [
    { role: 'system', content: '你是 AgentBench 文本助手。仅根据用户提供的文字回答。当前无法访问网站、文件或外部工具，不能声称已执行这些操作。需要外部信息时请说明限制并请用户提供原文。' },
    { role: 'user', content: prompt.trim() }
  ]
  const result = await complete(config, { messages }, signal)
  if (typeof result?.content !== 'string' || !result.content.trim()) throw new Error('模型没有返回文本内容。')
  return result.content.trim()
}

module.exports = { normalizeConfig, probe, ask }

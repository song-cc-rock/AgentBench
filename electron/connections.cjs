const { randomUUID } = require('node:crypto')
const { normalizeConfig, probe } = require('./model.cjs')

function readConnections(data) {
  if (!data) return { activeId: null, connections: [] }
  // 单模型旧配置只在内存中转换，首次变更时才写入新版格式。
  if (!Array.isArray(data.connections)) {
    return { activeId: 'legacy', connections: [{ id: 'legacy', displayName: '', ...normalizeConfig(data) }] }
  }
  return {
    activeId: data.activeId,
    connections: data.connections.map(item => ({
      id: item.id, displayName: item.displayName, ...normalizeConfig(item)
    }))
  }
}

function summary({ activeId, connections }) {
  return {
    activeId,
    connections: connections.map(({ id, displayName, model, baseUrl, apiKey }) =>
      ({ id, displayName, model, baseUrl, hasKey: !!apiKey }))
  }
}

function findModel(state, id) {
  const item = state.connections.find(entry => entry.id === id)
  if (!item) throw new Error('该模型配置已不存在，请重新选择。')
  return item
}

function selectModel(state, id) {
  const item = findModel(state, id)
  state.activeId = id
  return item
}

function removeModel(state, id) {
  const item = findModel(state, id)
  state.connections = state.connections.filter(entry => entry !== item)
  if (state.activeId === id) state.activeId = state.connections[0]?.id ?? null
}

async function saveModel(state, input, signal) {
  const old = input.id ? findModel(state, input.id) : null
  const displayName = input.displayName?.trim() ?? ''
  if (input.reuseKey && (!old || input.baseUrl.trim() !== old.baseUrl)) {
    throw new Error('地址已更改，请重新输入密钥。')
  }
  const config = normalizeConfig({ ...input, apiKey: input.reuseKey ? old.apiKey : input.apiKey })
  const rename = old && old.displayName !== displayName && old.model === config.model &&
    old.baseUrl === config.baseUrl && !input.apiKey && old.apiKey === config.apiKey
  const result = rename ? {} : await probe(config, signal)
  signal?.throwIfAborted()

  const id = old?.id ?? randomUUID()
  if (old) Object.assign(old, config, { displayName })
  else {
    state.connections.push({ id, displayName, ...config })
    state.activeId = id
  }
  return { id, ...result }
}

module.exports = { readConnections, summary, findModel, selectModel, removeModel, saveModel }

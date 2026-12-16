const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const os = require('node:os')
const path = require('node:path')
const { summarizeLogs } = require('./logs.cjs')

async function fixtures(t) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bench-synthetic-'))
  t.after(async () => {
    for (const file of await fs.readdir(dir, { withFileTypes: true })) {
      const entry = path.join(dir, file.name)
      if (file.isDirectory()) await fs.rmdir(entry)
      else await fs.unlink(entry)
    }
    await fs.rmdir(dir)
  })
  return async (name, data) => {
    const file = path.join(dir, name)
    await fs.writeFile(file, data)
    return file
  }
}

test('多文件按级别汇总，按异常归组并保留编号和行号，排除原路径', async t => {
  const write = await fixtures(t)
  const a = await write('private.LOG', '\uFEFF09:03 INFO no error\r\n09:04 [ERROR] 连接中断\r\n09:05 WARN 重试中\r\n')
  const b = await write('batch.txt', '09:12 ERROR 连接中断\n错误：无法读取 C:\\Users\\alice\\private.LOG\n警告：/var/tmp/batch.txt')
  const result = await summarizeLogs([a, b])
  assert.equal(result.partial, false)
  assert.match(result.summary, /2.*错误 3.*警告 2/)
  assert.match(result.details, /2 次.*文件 1.*第 2 行.*连接中断/)
  assert.doesNotMatch(result.details, /private|alice|batch|var\/tmp|no error|09:04/i)
})

test('只采集结构化日志与嵌套异常，忽略聊天、提示词、工具内容及无关字段', async t => {
  const write = await fixtures(t)
  const file = await write('rollout.jsonl', [
    { level: 'ERROR', message: '服务不可用', data: '隐藏字段' },
    { type: 'event_msg', payload: { type: 'warning', message: '资源不足' } },
    { type: 'event_msg', payload: { type: 'error', message: '请求超时' } },
    { type: 'event_msg', payload: { type: 'agent_message', message: 'ERROR 隐藏聊天' } },
    { type: 'response_item', payload: { type: 'function_call_output', output: 'WARN 隐藏输出' } },
    { type: 'session_meta', payload: { prompt: '隐藏提示词', level: 'error', message: '隐藏上下文' } },
    { role: 'user', level: 'error', message: '隐藏消息' }
  ].map(item => JSON.stringify(item)).join('\n'))
  const result = await summarizeLogs([file])
  assert.equal(result.partial, false)
  assert.match(result.summary, /错误 2.*警告 1/)
  assert.match(result.details, /请求超时/)
  assert.match(result.details, /资源不足/)
  assert.doesNotMatch(result.details, /隐藏|rollout/)
})

test('硬链接不能作为独立日志读取', async t => {
  const write = await fixtures(t)
  const linked = await write('link.txt', 'ERROR 隐藏内容')
  try {
    await fs.link(linked, linked + '.txt')
  } catch (error) {
    if (error.code === 'EPERM') return t.skip('当前环境禁止创建硬链接')
    throw error
  }
  await assert.rejects(summarizeLogs([linked]), /链接/)
})

test('无异常与不可读分别报告，跳过目录、缺失文件、编码和格式错误', async t => {
  const write = await fixtures(t)
  const good = await write('clean.txt', 'INFO 启动完成\n')
  const clean = await summarizeLogs([good])
  assert.equal(clean.partial, false)
  assert.match(clean.details, /未发现/)
  const invalid = await write('invalid.log', Buffer.from([0xff, 0xfe]))
  const other = await write('private.csv', 'ERROR 隐藏内容')
  const dir = good + '.log'
  await fs.mkdir(dir)
  const bad = [invalid, other, dir, good + '.txt', 'relative.log']
  const mixed = await summarizeLogs([good, ...bad])
  assert.equal(mixed.partial, true)
  assert.doesNotMatch(mixed.details, /隐藏|private|clean|invalid|relative/)
  await assert.rejects(summarizeLogs(bad), /可读取|有效/)
  await assert.rejects(summarizeLogs([]))
  const broken = await write('broken.jsonl', 'ERROR 隐藏内容\n{"level":"warn","msg":"重试"}')
  const partial = await summarizeLogs([broken])
  assert.equal(partial.partial, true)
  assert.match(partial.summary, /错误 0.*警告 1/)
  assert.doesNotMatch(partial.details, /隐藏/)
})

test('尾部采样舍弃截断首行，限制文件数及输出长度，支持取消', async t => {
  const write = await fixtures(t)
  const tail = await write('large.log', 'ERROR 早期记录\n' + '甲'.repeat(1500000) + '\nWARN 近期警告')
  const sample = await summarizeLogs([tail])
  assert.equal(sample.partial, true)
  assert.match(sample.details, /末尾.*4 MiB/)
  assert.match(sample.summary, /错误 0.*警告 1/)
  assert.doesNotMatch(sample.details, /早期记录/)
  const files = await Promise.all(Array.from({ length: 9 }, (_, i) => write(i + '.txt',
    Array.from({ length: 80 }, (_, j) => 'ERROR ' + i + '-' + j + '失败'.repeat(100)).join('\n'))))
  const many = await summarizeLogs(files)
  assert.equal(many.partial, true)
  assert.match(many.summary, /错误 640/)
  assert.ok(many.details.length <= 5500)
  assert.match(many.details, /省略|仅展示/)
  await assert.rejects(summarizeLogs([tail], AbortSignal.abort()), /取消/)
})

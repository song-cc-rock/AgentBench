const test = require('node:test')
const assert = require('node:assert/strict')
const fs = require('node:fs/promises')
const path = require('node:path')
const os = require('node:os')
const { redact, writeReport } = require('./report.cjs')

test('预览移除常见凭据、网址参数、用户路径和邮箱，保留错误说明', () => {
  const content = [
    '连接超时 Authorization: Bearer TEST_SECRET',
    'token=TEST_SECRET，Cookie: sid=TEST_SECRET',
    'https://test:TEST_SECRET@example.org/doc?token=TEST_SECRET#TEST_SECRET',
    'C:\\Users\\TEST_SECRET\\logs\\work.log',
    'api_key: TEST_SECRET user@example.org sk-TEST_SECRET'
  ].join('\n')
  const safe = redact(content)
  assert.doesNotMatch(safe, /TEST_SECRET|user@/)
  assert.match(safe, /连接超时/)
  assert.match(safe, /https:\/\/example.org\/doc/)
})

test('报告包含原始任务、步骤、来源和结果，拒绝写入非 Markdown 文件及覆盖旧报告', async t => {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'bench-report-'))
  const file = path.join(dir, 'result.md')
  t.after(async () => { await fs.unlink(file); await fs.rmdir(dir) })
  const entry = {
    date: Date.now(), prompt: '整理日志', answer: '遇到两处超时', model: 'test',
    steps: [{ title: '日志统计', sources: ['service.log'], summary: '错误 2 行' }]
  }
  await assert.rejects(writeReport(file + '.txt', entry), /Markdown/)
  await writeReport(file, entry)
  const content = await fs.readFile(file, 'utf8')
  assert.match(content, /整理日志.*日志统计.*错误 2 行.*service\.log.*遇到两处超时/s)
  await assert.rejects(writeReport(file, { ...entry, answer: '新结果' }), /已存在/)
  assert.equal(await fs.readFile(file, 'utf8'), content)
})

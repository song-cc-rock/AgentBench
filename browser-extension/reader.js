// 浏览器会单独序列化这个函数。只接收固定动作和已确认的页面信息。
function inspectPage(action, expectedOrigin, expectedUrl, previousText, initialUrl = expectedUrl, tapd = false) {
  const empty = { text: '', title: '', next: false, partial: false }
  const stop = blocked => action === 'next' ? { clicked: false, blocked } : { ...empty, blocked }
  if (!['read', 'next'].includes(action) || !/^https?:$/.test(location.protocol) ||
      location.origin !== expectedOrigin || location.href !== expectedUrl || window.top !== window) {
    return stop('当前页面与授权地址不一致，请重新确认。')
  }
  // 点击前检查链接，读取前再次检查真实落点。只有分页参数可以变化。
  function route(url) {
    function strip(value) {
      const [path, ...query] = value.split('?')
      const params = new URLSearchParams(query.join('?'))
      for (const key of [...params.keys()]) {
        if (/^(?:p|page|pageNo|pageNum|pageNumber|pageIndex|current|offset|cursor)$/i.test(key)) params.delete(key)
      }
      return path.replace(/\/(?:pages?|p)\/\d+\/?$/i, '') + '?' + params
    }
    return strip(url.pathname + url.search) + '#' + strip(url.hash)
  }
  const initial = route(new URL(initialUrl))
  if (route(location) !== initial) return stop('项目、路径或筛选条件已变化，已停止读取。')
  const visible = el => el?.checkVisibility({ opacityProperty: true, visibilityProperty: true }) &&
    !el.closest('[hidden],[inert],[aria-hidden="true"]')
  const showing = selector => [...document.querySelectorAll(selector)].some(visible)
  const clean = value => value
    .replace(/https?:\/\/[^\s]+/gi, '[链接]')
    .replace(/(?:authorization|(?:set-)?cookie|token|secret|password|api[_-]?key|口令|密码|密钥)\s*[:：=]\s*[^\n]+|bearer\s+\S+|\bsk-[\w-]{8,}/gi, '[凭据已隐藏]')
  const title = clean(document.title.trim()).slice(0, 150)
  const gate = /^(?:请先登录|(?:用户)?登录(?:$|[\s|·-])|身份验证|安全验证|访问受限|禁止访问|无权访问|页面不存在|sign in\b|log ?in\b|access denied|just a moment|not found|[45]\d\d\b)/i
  const heading = document.querySelector('h1')
  if (performance.getEntriesByType('navigation')[0]?.responseStatus >= 400 ||
      showing('input[type=password],input[autocomplete="one-time-code"],iframe[src*="captcha"]') ||
      gate.test(title) || (visible(heading) && gate.test(heading.innerText.trim()))) {
    return stop('页面要求登录、验证或返回访问错误，未读取内容。')
  }

  // 只取可见文本节点，不取输入框、脚本、编辑区或链接属性。将表格记录排在导航等文字前。
  let rows = '', body = '', lastRow, partial = false
  const walk = document.createTreeWalker(document.body || document.documentElement, NodeFilter.SHOW_TEXT)
  while (walk.nextNode()) {
    const el = walk.currentNode.parentElement
    if (!visible(el) || el.isContentEditable ||
        el.closest('script,style,noscript,input,textarea,select,[role=textbox],[data-sensitive]')) continue
    const value = walk.currentNode.data.trim().replace(/\s+/g, ' ')
    if (!value) continue
    const row = el.closest('tr,[role=row],.ant-table-row,.el-table__row,.ta-table-row,.t-table__row')
    if (row) {
      rows += (row === lastRow ? '\t' : '\n') + value
      lastRow = row
    } else if (body.length < 5500) body += '\n' + value
    else partial = true
    if (rows.length > 5500) { partial = true; break }
  }
  const full = clean((rows + body).trim())
  const text = full.slice(0, 5500)
  partial ||= full.length > text.length
  if (!rows && gate.test(text.split('\n', 1)[0])) return stop('页面需要登录或验证，请先在浏览器中处理。')
  // 工作页先渲染导航，再异步挂载列表。不能把导航文字当作已加载的工作项。
  const workList = /优先级|预计结束/.test(text) && /\b(?:bug|story|task)\b/i.test(text) && /共\s*[1-9]\d*\s*[个条]/.test(text)
  const waiting = tapd && !workList && !showing('tbody td,[role=row] [role=gridcell],[role=cell],.ta-table__row,.t-table__row,.ant-table-row,.el-table__row') &&
    !/(?:暂无|没有)(?:任何|相关|待处理的?)?(?:数据|记录|工作|待办|事项|任务|缺陷|需求)|\bno (?:data|results)\b|(?:需求|缺陷|bug|任务)\s*[#-]?\d{3,}/i.test(text)
  if (waiting || !text || /^(?:加载中|正在加载|loading)[.。…\s]*$/i.test(text) ||
      showing('[aria-busy=true],.ant-spin-spinning,.el-loading-mask,.ta-spin-spinning')) {
    return action === 'read' ? { ...empty, loading: true } : stop('页面仍在加载，已停止翻页。')
  }

  const pager = '.ant-pagination-next,.el-pagination .btn-next,.ta-pagination-next,.ta-pagination .next,.t-pagination__btn-next,.pagination .next,.pager .next,.pagination-next'
  const label = /^(?:下一页|下页|next\s+page)[\s›»>→]*$/i
  const candidates = document.querySelectorAll('a,button,[role=button],[title],[aria-label],' + pager)
  const controls = new Set()
  for (const item of candidates) {
    if (!visible(item) || !(item.matches(pager + ',a[rel~=next]') ||
        [item.getAttribute('title'), item.getAttribute('aria-label'), item.innerText].some(s => label.test(s?.trim())))) continue
    const el = item.closest('a,button,[role=button]') || item.querySelector('a,button,[role=button]') || item
    if (!visible(el) || el.closest(':disabled,[disabled],[aria-disabled=true],.disabled,.is-disabled,.ant-pagination-disabled,.ta-pagination-disabled') ||
        getComputedStyle(el).pointerEvents === 'none') continue
    controls.add(el)
  }
  if (action === 'read') return { text, title, partial, next: controls.size > 0 }
  if (previousText !== text) return stop('页面内容已变化，已停止翻页。')
  if (controls.size !== 1) return stop('没有唯一且可用的下一页控件。')
  const [el] = controls
  if (el.closest('form,[form],[formaction],[onclick],[download],[ping],[popovertarget]') ||
      el.parentElement?.closest('a,button') || el.matches('button[type=submit],button[type=reset]') ||
      !el.matches('a,button,[role=button],' + pager) || typeof el.click !== 'function') {
    return stop('无法确认这是只读翻页操作。')
  }
  if (el.matches('a')) {
    const dest = URL.parse(el.getAttribute('href') || '', document.baseURI)
    const target = el.target || document.querySelector('base[target]')?.target
    if (!dest || dest.origin !== expectedOrigin || !/^https?:$/.test(dest.protocol) ||
        route(dest) !== initial ||
        dest.username || dest.password || (target && target !== '_self')) {
      return stop('已拦截跨站或不明的翻页链接。')
    }
  }
  el.click()
  return { clicked: true }
}

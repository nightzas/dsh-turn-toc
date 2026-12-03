/* 会话助手 workbench logic.
   Live mode: talks to the plugin client shell over postMessage (toc-data /
   toc-jump / toc-jump-result / toc-ready / toc-diag). Dev mode (dev.html):
   window.__TOC_DEV__ seeds turns and jumps are simulated locally. */
(function () {
  'use strict'

  var DEV = window.__TOC_DEV__ || null
  var STR = {
    zh: {
      placeholder: '搜索问题或回复…',
      turns: function (n) { return n + ' 轮' },
      hits: function (n, total) { return '命中 ' + n + '/' + total },
      current: function (n) { return '当前第 ' + n + ' 轮' },
      nocurrent: '当前轮未知',
      hint: '点击条目跳转',
      slash: '搜索',
      loading: '正在读取会话历史…',
      emptyTitle: '本会话还没有轮次',
      emptyBody: '发出第一条消息后，这里会按轮次列出问题摘要，供搜索与跳转。',
      noresultTitle: '没有匹配的轮次',
      noresultBody: '换个关键词试试，或清空搜索查看全部轮次。',
      clear: '清空搜索',
      errorTitle: '会话助手桥接未就绪',
      errorBody: '宿主页面暂时没有响应。重试一次，或关闭后重开会话助手页签。',
      retry: '重试',
      jumpOk: function (n) { return '已跳转到第 ' + n + ' 轮' },
      jumpFail: function (reason) { return '跳转失败：' + reason },
      jumping: function (n) { return '正在跳转第 ' + n + ' 轮…' },
      live: '实时',
      dev: '自测',
      question: '问',
      answer: '答',
      reasonMap: {
        'rail-missing': '未找到宿主轮次导航',
        'scroller-missing': '轮次导航结构异常',
        'mark-missing': '该轮刻度未渲染',
        'chat-missing': '未找到会话滚动容器',
        'turn-not-loaded': '该轮历史未能加载',
        'timeout': '宿主未响应'
      }
    },
    en: {
      placeholder: 'Search questions or replies…',
      turns: function (n) { return n + ' turns' },
      hits: function (n, total) { return n + '/' + total + ' hits' },
      current: function (n) { return 'at turn ' + n },
      nocurrent: 'current turn unknown',
      hint: 'click to jump',
      slash: 'search',
      loading: 'Reading chat history…',
      emptyTitle: 'No turns yet',
      emptyBody: 'Once the first message is sent, every turn’s question is listed here for search and jump.',
      noresultTitle: 'No matching turns',
      noresultBody: 'Try another keyword, or clear the search to see all turns.',
      clear: 'Clear search',
      errorTitle: 'Session Assistant bridge not ready',
      errorBody: 'The host page did not respond. Retry, or close and reopen the Session Assistant tab.',
      retry: 'Retry',
      jumpOk: function (n) { return 'Jumped to turn ' + n },
      jumpFail: function (reason) { return 'Jump failed: ' + reason },
      jumping: function (n) { return 'Jumping to turn ' + n + '…' },
      live: 'live',
      dev: 'dev',
      question: 'Q',
      answer: 'A',
      reasonMap: {
        'rail-missing': 'host turn rail not found',
        'scroller-missing': 'unexpected rail structure',
        'mark-missing': 'turn mark not rendered',
        'chat-missing': 'conversation scroller not found',
        'turn-not-loaded': 'turn history did not load',
        'timeout': 'host did not respond'
      }
    }
  }

  var state = {
    lang: DEV ? (DEV.lang || 'zh') : 'zh',
    turns: DEV ? DEV.turns.slice() : [],
    current: DEV ? (DEV.current || null) : null,
    query: '',
    status: DEV ? 'ready' : 'loading',
    jumping: null,
    flash: null,
    shake: null,
    feedback: null,
    enterKey: ''
  }
  var els = {}
  var feedbackTimer = null
  var jumpTimer = null
  var bridgeTimer = null
  var listKey = ''

  function t() { return STR[state.lang] || STR.zh }
  function s(key) { var v = t()[key]; return typeof v === 'function' ? v.apply(null, [].slice.call(arguments, 1)) : v }

  function firstLine(text, max) {
    var line = String(text || '').split(/\r?\n/).map(function (x) { return x.trim() }).filter(Boolean)[0] || ''
    line = line.replace(/\s+/g, ' ')
    return line.length > max ? line.slice(0, max - 1) + '…' : line
  }

  function matches(turn, q) {
    if (!q) return { hit: true, inQ: false, inA: false, n: 0 }
    var p = turn.prompt.toLowerCase()
    var r = turn.response.toLowerCase()
    var inQ = p.indexOf(q) >= 0
    var inA = r.indexOf(q) >= 0
    var n = 0
    if (inQ) n += p.split(q).length - 1
    if (inA) n += r.split(q).length - 1
    return { hit: inQ || inA, inQ: inQ, inA: inA, n: n }
  }

  function highlight(text, q) {
    var frag = document.createDocumentFragment()
    if (!q) { frag.appendChild(document.createTextNode(text)); return frag }
    var lower = text.toLowerCase()
    var i = 0
    while (i < text.length) {
      var at = lower.indexOf(q, i)
      if (at < 0) { frag.appendChild(document.createTextNode(text.slice(i))); break }
      if (at > i) frag.appendChild(document.createTextNode(text.slice(i, at)))
      var mark = document.createElement('mark')
      mark.textContent = text.slice(at, at + q.length)
      frag.appendChild(mark)
      i = at + q.length
    }
    return frag
  }

  function el(tag, cls, text) {
    var node = document.createElement(tag)
    if (cls) node.className = cls
    if (text !== undefined) node.textContent = text
    return node
  }

  function build() {
    var root = document.getElementById('app')
    root.textContent = ''
    var head = el('div', 'ttoc-head')
    var search = el('div', 'ttoc-search')
    var icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg')
    icon.setAttribute('width', '14'); icon.setAttribute('height', '14'); icon.setAttribute('viewBox', '0 0 24 24')
    icon.setAttribute('fill', 'none'); icon.setAttribute('stroke', 'currentColor'); icon.setAttribute('stroke-width', '2')
    icon.setAttribute('stroke-linecap', 'round'); icon.setAttribute('aria-hidden', 'true')
    var circle = document.createElementNS('http://www.w3.org/2000/svg', 'circle')
    circle.setAttribute('cx', '11'); circle.setAttribute('cy', '11'); circle.setAttribute('r', '7')
    var line = document.createElementNS('http://www.w3.org/2000/svg', 'path')
    line.setAttribute('d', 'M20 20l-3.6-3.6')
    icon.appendChild(circle); icon.appendChild(line)
    search.appendChild(icon)
    els.input = document.createElement('input')
    els.input.type = 'search'
    els.input.setAttribute('aria-label', s('placeholder'))
    els.input.placeholder = s('placeholder')
    els.input.autocomplete = 'off'
    els.input.spellcheck = false
    search.appendChild(els.input)
    els.clear = el('button', 'ttoc-clear', '✕')
    els.clear.type = 'button'
    els.clear.title = s('clear')
    els.clear.setAttribute('aria-label', s('clear'))
    search.appendChild(els.clear)
    head.appendChild(search)
    var meta = el('div', 'ttoc-meta')
    els.count = el('span', 'ttoc-chip')
    els.hits = el('span', 'ttoc-chip accent')
    els.hint = el('span', 'ttoc-hint')
    meta.appendChild(els.count); meta.appendChild(els.hits); meta.appendChild(els.hint)
    head.appendChild(meta)
    root.appendChild(head)

    els.list = el('div', 'ttoc-list')
    els.list.setAttribute('role', 'list')
    root.appendChild(els.list)

    var foot = el('div', 'ttoc-foot')
    els.live = el('span', 'ttoc-live' + (DEV ? ' dev' : ''))
    els.msg = el('span', 'msg')
    foot.appendChild(els.live); foot.appendChild(els.msg)
    root.appendChild(foot)

    var debounce = null
    els.input.addEventListener('input', function () {
      clearTimeout(debounce)
      debounce = setTimeout(function () {
        state.query = els.input.value.trim().toLowerCase()
        render()
      }, 120)
    })
    els.input.addEventListener('keydown', function (ev) {
      if (ev.key === 'Escape') { els.input.value = ''; state.query = ''; render(); els.input.blur() }
      if (ev.key === 'ArrowDown') { ev.preventDefault(); focusRow(0) }
    })
    els.clear.addEventListener('click', function () {
      els.input.value = ''; state.query = ''; render(); els.input.focus()
    })
    els.list.addEventListener('keydown', function (ev) {
      if (ev.key !== 'ArrowDown' && ev.key !== 'ArrowUp') return
      var rows = [].slice.call(els.list.querySelectorAll('.ttoc-row'))
      var at = rows.indexOf(document.activeElement)
      if (at < 0) return
      ev.preventDefault()
      var next = rows[at + (ev.key === 'ArrowDown' ? 1 : -1)]
      if (next) next.focus()
    })
    document.addEventListener('keydown', function (ev) {
      if (ev.key === '/' && document.activeElement !== els.input && !/input|textarea|select/i.test(document.activeElement.tagName)) {
        ev.preventDefault(); els.input.focus()
      }
    })
  }

  function focusRow(i) {
    var rows = els.list.querySelectorAll('.ttoc-row')
    if (rows[i]) rows[i].focus()
  }

  function setFeedback(text, kind) {
    state.feedback = { text: text, kind: kind || '' }
    clearTimeout(feedbackTimer)
    feedbackTimer = setTimeout(function () { state.feedback = null; renderFoot() }, 2600)
    renderFoot()
  }

  function renderFoot() {
    var parts = []
    parts.push(DEV ? s('dev') : s('live'))
    parts.push(s('turns', state.turns.length))
    parts.push(state.current ? s('current', state.current) : s('nocurrent'))
    els.live.className = 'ttoc-live' + (DEV ? ' dev' : '') + (state.status === 'error' ? ' bad' : '')
    if (state.feedback) {
      els.msg.textContent = state.feedback.text
      els.msg.className = 'msg ' + state.feedback.kind
    } else {
      els.msg.textContent = parts.join(' · ')
      els.msg.className = 'msg'
    }
  }

  function sideSig(turn, entry, q) {
    return (state.jumping === turn.turn ? 'j' : turn.turn === state.current ? 'c' : '-') + '|' + (q && entry.m.n ? entry.m.n + (entry.m.inQ ? 'q' : '') + (entry.m.inA ? 'a' : '') : '')
  }

  function buildSide(turn, entry, q) {
    var side = el('span', 'ttoc-side')
    if (state.jumping === turn.turn) side.appendChild(el('span', 'ttoc-spin'))
    else if (turn.turn === state.current) side.appendChild(el('span', 'ttoc-dot'))
    if (q && entry.m.n) side.appendChild(el('span', 'ttoc-hit', (entry.m.inQ ? s('question') : '') + (entry.m.inQ && entry.m.inA ? '+' : '') + (entry.m.inA ? s('answer') : '') + ' ' + entry.m.n))
    return side
  }

  function render() {
    var q = state.query
    var visible = []
    for (var i = 0; i < state.turns.length; i++) {
      var m = matches(state.turns[i], q)
      if (m.hit) visible.push({ turn: state.turns[i], m: m })
    }
    // Same list + query: patch classes/side/footer in place instead of
    // rebuilding every row (full rebuilds cost a frame per current-turn tick).
    var sig = state.status + '|' + q + '|' + state.turns.map(function (t) { return t.turn }).join(',')
    if (sig === state.patchSig && visible.length && state.status !== 'loading' && state.status !== 'error') {
      var kids = els.list.children
      for (var p = 0; p < kids.length && p < visible.length; p++) {
        var rowEl = kids[p]
        var ent = visible[p]
        rowEl.classList.toggle('current', ent.turn.turn === state.current)
        rowEl.classList.toggle('flash', ent.turn.turn === state.flash)
        rowEl.classList.toggle('shake', ent.turn.turn === state.shake)
        var ss = sideSig(ent.turn, ent, q)
        if (rowEl.__sideSig !== ss) {
          rowEl.__sideSig = ss
          rowEl.replaceChild(buildSide(ent.turn, ent, q), rowEl.lastChild)
        }
      }
      els.clear.className = 'ttoc-clear' + (els.input.value ? ' show' : '')
      renderFoot()
      return
    }
    state.patchSig = sig
    els.count.textContent = s('turns', state.turns.length)
    els.hits.textContent = q ? s('hits', visible.length, state.turns.length) : ''
    els.hits.style.display = q ? '' : 'none'
    els.hint.textContent = ''
    if (!q) {
      var kbd = document.createElement('kbd')
      kbd.textContent = '/'
      els.hint.appendChild(kbd)
      els.hint.appendChild(document.createTextNode(' ' + s('slash') + ' · ' + s('hint')))
    }
    els.clear.className = 'ttoc-clear' + (els.input.value ? ' show' : '')

    els.list.textContent = ''
    if (state.status === 'loading') {
      var skel = el('div', 'ttoc-skel')
      for (var k = 0; k < 7; k++) {
        var sr = el('div', 'ttoc-skel-row')
        sr.appendChild(el('i', 'n')); sr.appendChild(el('i', 't'))
        skel.appendChild(sr)
      }
      els.list.appendChild(skel)
      renderFoot()
      return
    }
    if (state.status === 'error') {
      els.list.appendChild(stateCard('!', s('errorTitle'), s('errorBody'), s('retry'), function () {
        state.status = 'loading'; render(); armBridge()
        post({ type: 'toc-ready' })
      }, true))
      renderFoot()
      return
    }
    if (!state.turns.length) {
      els.list.appendChild(stateCard('▤', s('emptyTitle'), s('emptyBody')))
      renderFoot()
      return
    }
    if (!visible.length) {
      els.list.appendChild(stateCard('⌕', s('noresultTitle'), s('noresultBody'), s('clear'), function () {
        els.input.value = ''; state.query = ''; render()
      }))
      renderFoot()
      return
    }

    var key = state.turns.length + ':' + state.status
    var animate = key !== state.enterKey
    state.enterKey = key
    visible.forEach(function (entry, idx) {
      var turn = entry.turn
      var row = el('button', 'ttoc-row' + (animate ? ' enter' : ''))
      row.type = 'button'
      row.setAttribute('role', 'listitem')
      if (animate) row.style.animationDelay = Math.min(idx, 12) * 14 + 'ms'
      if (turn.turn === state.current) row.classList.add('current')
      if (turn.turn === state.flash) row.classList.add('flash')
      if (turn.turn === state.shake) row.classList.add('shake')
      row.title = firstLine(turn.prompt, 300)
      row.appendChild(el('span', 'ttoc-num', String(turn.turn)))
      var txt = el('span', 'ttoc-txt')
      var qline = el('span', 'ttoc-q')
      qline.appendChild(highlight(firstLine(turn.prompt, 80) || '（无问题文本）', q))
      txt.appendChild(qline)
      var sub = firstLine(turn.response, 60)
      if (sub) {
        var aline = el('span', 'ttoc-a')
        aline.appendChild(document.createTextNode(s('answer') + ' '))
        aline.appendChild(highlight(sub, q))
        txt.appendChild(aline)
      }
      row.appendChild(txt)
      row.dataset.turn = String(turn.turn)
      row.__sideSig = sideSig(turn, entry, q)
      row.appendChild(buildSide(turn, entry, q))
      row.addEventListener('click', function () { jump(turn.turn) })
      els.list.appendChild(row)
    })
    renderFoot()
  }

  function stateCard(glyph, title, body, actionLabel, onAction, primary) {
    var card = el('div', 'ttoc-state')
    card.appendChild(el('div', 'glyph', glyph))
    card.appendChild(el('h3', '', title))
    card.appendChild(el('p', '', body))
    if (actionLabel) {
      var btn = el('button', 'ttoc-btn' + (primary ? ' primary' : ''), actionLabel)
      btn.type = 'button'
      btn.addEventListener('click', onAction)
      card.appendChild(btn)
    }
    return card
  }

  function post(msg) {
    if (DEV) { devHandle(msg); return }
    try { window.parent.postMessage(msg, '*') } catch { /* shell gone */ }
  }

  function jump(turn) {
    if (state.jumping) return
    state.jumping = turn
    setFeedback(s('jumping', turn))
    render()
    post({ type: 'toc-jump', turn: turn })
    clearTimeout(jumpTimer)
    jumpTimer = setTimeout(function () {
      if (state.jumping === turn) {
        state.jumping = null
        state.shake = turn
        setFeedback(s('jumpFail', (t().reasonMap || {}).timeout || 'timeout'), 'bad')
        render()
        setTimeout(function () { state.shake = null; render() }, 450)
      }
    }, 25000)
  }

  function jumpResult(turn, ok, reason) {
    clearTimeout(jumpTimer)
    state.jumping = null
    if (ok) {
      state.flash = turn
      setFeedback(s('jumpOk', turn), 'ok')
      render()
      setTimeout(function () { state.flash = null; render() }, 950)
      var row = els.list.querySelector('.ttoc-row.current')
      if (row && row.scrollIntoView) row.scrollIntoView({ block: 'nearest' })
    } else {
      state.shake = turn
      setFeedback(s('jumpFail', (t().reasonMap || {})[reason] || reason || '?'), 'bad')
      render()
      setTimeout(function () { state.shake = null; render() }, 450)
    }
  }

  function armBridge() {
    clearTimeout(bridgeTimer)
    bridgeTimer = setTimeout(function () {
      if (state.status === 'loading') { state.status = 'error'; render() }
    }, 8000)
  }

  function onData(msg) {
    clearTimeout(bridgeTimer)
    state.status = 'ready'
    if (msg.lang === 'en' || msg.lang === 'zh') state.lang = msg.lang
    state.turns = Array.isArray(msg.turns) ? msg.turns : []
    state.current = typeof msg.currentTurn === 'number' ? msg.currentTurn : null
    els.input.placeholder = s('placeholder')
    render()
    var row = els.list.querySelector('.ttoc-row.current')
    if (row && row.scrollIntoView && !state.query) row.scrollIntoView({ block: 'nearest' })
  }

  window.addEventListener('message', function (ev) {
    var msg = ev.data || {}
    if (msg.type === 'toc-data') onData(msg)
    else if (msg.type === 'toc-jump-result') jumpResult(Number(msg.turn), !!msg.ok, msg.reason)
  })

  /* ------------------------------------------------------- dev loopback */
  function devHandle(msg) {
    if (msg.type === 'toc-jump') {
      var latency = DEV.slow ? 1200 : 220
      setTimeout(function () {
        DEV.current = msg.turn
        state.current = msg.turn
        var badge = document.getElementById('devCur')
        if (badge) badge.textContent = String(msg.turn)
        jumpResult(msg.turn, true)
      }, latency)
    }
  }
  window.addEventListener('toc-dev-update', function () {
    state.turns = DEV.turns.slice()
    state.current = DEV.current || null
    state.enterKey = ''
    render()
  })

  build()
  render()
  var bootRow = els.list.querySelector('.ttoc-row.current')
  if (bootRow && bootRow.scrollIntoView) bootRow.scrollIntoView({ block: 'center' })
  if (!DEV) {
    armBridge()
    post({ type: 'toc-ready' })
    post({ type: 'toc-diag', payload: { kind: 'ui-ready', note: 'workbench booted' } })
  }
})()
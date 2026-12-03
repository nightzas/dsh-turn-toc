/**
 * 会话助手 — Client half.
 *
 * Two surfaces: a right-pane「会话助手」tab (resource-kind tab, body is a
 * same-origin iframe workbench) and a blue session-header button in the
 * right-aligned utilities slot that opens/closes it. Turn data comes from
 * official projection hooks (useProjection, falling back to the sessions
 * roster's projectionValues). Jumping aligns the official transcript
 * scroller ([data-conversation-scroll] + [data-chat-turn], 24px offset) and
 * pages history through session.loadThrough when the turn is not mounted.
 */
window.__ModuleLoader__.load({
  id: 'dsh-turn-toc',
  factory(require) {
    const React = require('react')
    const h = React.createElement
    // Dictionaries are inline: the module loader's require only resolves react
    // and package exports at runtime; locale/*.json stays for market metadata.
    const zh = {
      ui: {
        'tab.title': '会话助手',
        'header.button': '会话助手',
        'header.open': '打开会话助手',
        'header.close': '关闭会话助手',
      },
    }
    const en = {
      ui: {
        'tab.title': 'Session Assistant',
        'header.button': 'Session Assistant',
        'header.open': 'Open session assistant',
        'header.close': 'Close session assistant',
      },
    }

    const NS = 'turn-toc'
    const KIND = 'turn-toc'
    const UI_SRC = '/toc/ui/index.html'

    function lang() {
      return String(navigator.language || 'zh').toLowerCase().indexOf('zh') === 0 ? 'zh' : 'en'
    }

    function Icon(props) {
      const size = (props && props.size) || 16
      return h('svg', {
        width: size,
        height: size,
        viewBox: '0 0 24 24',
        fill: 'none',
        stroke: 'currentColor',
        strokeWidth: 2,
        strokeLinecap: 'round',
        strokeLinejoin: 'round',
        'aria-hidden': 'true',
        style: { display: 'block', flex: 'none' },
      },
        h('circle', { cx: 5, cy: 6, r: 1.4, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 5, cy: 12, r: 1.4, fill: 'currentColor', stroke: 'none' }),
        h('circle', { cx: 5, cy: 18, r: 1.4, fill: 'currentColor', stroke: 'none' }),
        h('path', { d: 'M10 6h9' }),
        h('path', { d: 'M10 12h9' }),
        h('path', { d: 'M10 18h6' }),
      )
    }

    function injectStyle(ctx) {
      const id = 'dsh-turn-toc-style'
      ctx.effect(() => {
        const tag = document.createElement('style')
        tag.id = id
        tag.dataset.pluginCss = id
        tag.textContent = [
          '.ttoc-header-btn{display:inline-flex;align-items:center;gap:6px;height:28px;padding:0 12px;',
          'border:none;border-radius:var(--dsw-radius-sm,6px);',
          'background-color:var(--dsw-alias-onboarding-accent,#3964fe);',
          'background-image:linear-gradient(180deg,rgba(255,255,255,.22),rgba(255,255,255,.06) 52%,rgba(0,0,0,.10));',
          'color:var(--dsw-alias-label-on-color,#fff);',
          'font-size:12px;font-weight:600;line-height:1;letter-spacing:.2px;cursor:pointer;white-space:nowrap;',
          'box-shadow:0 1px 10px color-mix(in srgb, var(--dsw-alias-onboarding-accent,#3964fe) 55%, transparent),inset 0 0 0 1px rgba(255,255,255,.16);',
          'transition:filter .15s,box-shadow .15s}',
          '.ttoc-header-btn:hover{filter:brightness(1.1);box-shadow:0 2px 14px color-mix(in srgb, var(--dsw-alias-onboarding-accent,#3964fe) 75%, transparent),inset 0 0 0 1px rgba(255,255,255,.22)}',
          '.ttoc-header-btn:active{filter:brightness(.94)}',
          '.ttoc-header-btn.on{filter:brightness(.92);box-shadow:0 0 0 2px color-mix(in srgb, var(--dsw-alias-button-info-hover,#7aaaff) 55%, transparent),0 1px 10px color-mix(in srgb, var(--dsw-alias-onboarding-accent,#3964fe) 55%, transparent)}',
          '.ttoc-header-btn:focus-visible{outline:2px solid var(--dsw-alias-onboarding-accent,#3964fe);outline-offset:2px}',
        ].join('')
        document.head.appendChild(tag)
        return () => { tag.remove() }
      }, 'turn-toc: header button css')
    }

    /* ------------------------------------------------- host transcript DOM */

    // The tick rail hides itself in narrow chat containers (e.g. while the
    // right pane is open), so jumps and the current turn read the transcript
    // itself: [data-chat-turn] rows inside [data-conversation-scroll], aligned
    // 24px below the scroller top exactly like the host's own scrollToTurn.
    function chatScroller() {
      const nodes = document.querySelectorAll('[data-conversation-scroll]')
      for (const node of nodes) {
        if (node.querySelector('[data-chat-flow]') && node.getBoundingClientRect().width > 0) return node
      }
      return null
    }

    function turnRow(scroller, turn) {
      const row = scroller.querySelector('[data-chat-turn="' + turn + '"]')
      if (!row || row.closest('[hidden]')) return null
      return row
    }

    function alignRow(scroller, row) {
      requestAnimationFrame(() => {
        const delta = row.getBoundingClientRect().top - scroller.getBoundingClientRect().top - 24
        scroller.scrollTop += delta
      })
    }

    function currentTurn() {
      const scroller = chatScroller()
      if (!scroller) return null
      const rows = scroller.querySelectorAll('[data-chat-turn]')
      if (!rows.length) return null
      const following = scroller.querySelector('[data-chat-following-tail]')
      if (following) {
        let latest = null
        for (const row of rows) {
          if (row.closest('[hidden]')) continue
          const value = Number(row.getAttribute('data-chat-turn'))
          if (Number.isSafeInteger(value) && (latest === null || value > latest)) latest = value
        }
        return latest
      }
      const line = scroller.getBoundingClientRect().top + 40
      let reading = null
      for (const row of rows) {
        if (row.closest('[hidden]')) continue
        if (row.getBoundingClientRect().top > line) break
        const value = Number(row.getAttribute('data-chat-turn'))
        if (Number.isSafeInteger(value)) reading = value
      }
      return reading
    }

    function jumpToTurn(turn, seq, session) {
      return new Promise((resolve) => {
        const scroller = chatScroller()
        if (!scroller) { resolve({ ok: false, reason: 'chat-missing' }); return }
        const direct = turnRow(scroller, turn)
        if (direct) { alignRow(scroller, direct); resolve({ ok: true }); return }
        if (!session || typeof session.loadThrough !== 'function' || !seq) {
          resolve({ ok: false, reason: 'turn-not-loaded' })
          return
        }
        const deadline = Date.now() + 20000
        const tryRow = () => {
          const row = turnRow(scroller, turn)
          if (row) {
            alignRow(scroller, row)
            // Host post-load scroll restore can snap back to the tail after
            // our first align; re-assert once the mount settles.
            setTimeout(() => {
              const again = turnRow(scroller, turn)
              if (again) alignRow(scroller, again)
            }, 350)
            resolve({ ok: true, loaded: true })
            return
          }
          if (Date.now() > deadline) { resolve({ ok: false, reason: 'turn-not-loaded' }); return }
          setTimeout(tryRow, 250)
        }
        // Let the iframe paint its spinner before the host mounts history:
        // loadThrough renders synchronously and would otherwise freeze the
        // click frame with no visible feedback.
        setTimeout(() => { Promise.resolve(session.loadThrough(seq)).then(tryRow, () => tryRow()) }, 60)
      })
    }

    function postDiag(payload) {
      try {
        fetch('/toc/api/diag', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => {})
      } catch { /* host route gone */ }
    }

    function normalizeTurns(outline) {
      const rows = Array.isArray(outline) ? outline : (outline && outline.turns) || []
      const turns = []
      for (const row of rows) {
        if (!row || typeof row !== 'object') continue
        const turn = Number(row.turn)
        if (!Number.isFinite(turn)) continue
        turns.push({
          turn,
          seq: Number(row.seq) || 0,
          prompt: typeof row.prompt === 'string' ? row.prompt : '',
          response: typeof row.response === 'string' ? row.response : '',
        })
      }
      turns.sort((a, b) => a.turn - b.turn)
      return turns
    }

    /* ------------------------------------------------------------ surfaces */

    function TocBody(props) {
      const tabInfo = typeof props.useTabInfo === 'function' ? props.useTabInfo() : null
      const tab = tabInfo && tabInfo.tab
      const params = (tab && tab.navigation && tab.navigation.params) || {}
      const sid = props.sessionId || (tab && tab.sessionId) || params.sessionId || props.sid || ''
      const useSessions = props.useSessions
      const listOutline = typeof useSessions === 'function'
        ? useSessions((s) => {
          const cell = s.byId[sid]
          return cell && cell.projectionValues ? cell.projectionValues.turnOutline : undefined
        })
        : undefined
      const projected = typeof props.useProjection === 'function' ? props.useProjection('turnOutline') : undefined
      const turns = React.useMemo(() => normalizeTurns(projected || listOutline), [projected, listOutline])

      const frameRef = React.useRef(null)
      const liveRef = React.useRef({ turns: [], current: null, sid: '' })
      const [, force] = React.useState(0)

      const sendQueued = React.useRef(false)
      const send = React.useCallback(() => {
        if (sendQueued.current) return
        sendQueued.current = true
        requestAnimationFrame(() => {
          sendQueued.current = false
          const frame = frameRef.current
          if (!frame || !frame.contentWindow) return
          const live = liveRef.current
          try {
            frame.contentWindow.postMessage({
              type: 'toc-data',
              sessionId: live.sid,
              turns: live.turns,
              currentTurn: live.current,
              lang: lang(),
            }, '*')
          } catch { /* iframe gone */ }
        })
      }, [])

      React.useEffect(() => {
        liveRef.current.turns = turns
        liveRef.current.sid = sid
        send()
      }, [turns, sid, send])

      React.useEffect(() => {
        const onMessage = (event) => {
          const frame = frameRef.current
          if (!frame || event.source !== frame.contentWindow) return
          const msg = event.data || {}
          if (msg.type === 'toc-ready') {
            send()
          } else if (msg.type === 'toc-jump') {
            const turn = Number(msg.turn)
            if (!Number.isFinite(turn)) return
            const entry = liveRef.current.turns.find((x) => x.turn === turn)
            jumpToTurn(turn, entry && entry.seq, props.session).then((res) => {
              postDiag({ kind: 'jump', sessionId: sid, turn, ok: res.ok, reason: res.reason, loaded: res.loaded, chat: !!chatScroller() })
              try {
                frame.contentWindow.postMessage({ type: 'toc-jump-result', turn, ok: res.ok, reason: res.reason }, '*')
              } catch { /* iframe gone */ }
            })
          } else if (msg.type === 'toc-diag') {
            postDiag(Object.assign({ sessionId: sid }, msg.payload || {}))
          }
        }
        window.addEventListener('message', onMessage)
        const timer = setInterval(() => {
          const cur = currentTurn()
          if (cur !== liveRef.current.current) {
            liveRef.current.current = cur
            force((n) => n + 1)
            send()
          }
        }, 500)
        postDiag({ kind: 'body-mount', sessionId: sid, turns: turns.length, chat: !!chatScroller() })
        return () => {
          window.removeEventListener('message', onMessage)
          clearInterval(timer)
        }
      }, [sid, send, turns.length])

      return h('div', { style: { height: '100%', minHeight: 0, display: 'flex', flexDirection: 'column' } },
        h('iframe', {
          ref: frameRef,
          onLoad: send,
          src: UI_SRC,
          title: zh.ui['tab.title'],
          style: { flex: 1, width: '100%', border: 'none', display: 'block', background: 'transparent' },
        }),
      )
    }

    function TocTitle(props) {
      const t = props.t
      return h(React.Fragment, null,
        h(Icon, { size: 14 }),
        t ? t('tab.title') : zh.ui['tab.title'],
      )
    }

    function HeaderButton(props) {
      const sessionId = props.sessionId
      const t = props.t
      const isOpen = props.isOpen
      const [open, setOpen] = React.useState(() => isOpen(sessionId))
      React.useEffect(() => {
        setOpen(isOpen(sessionId))
        const timer = setInterval(() => setOpen(isOpen(sessionId)), 700)
        return () => clearInterval(timer)
      }, [sessionId, isOpen])
      React.useEffect(() => {
        if (open && props.clamp) props.clamp()
      }, [open])
      const label = t ? t('header.button') : zh.ui['header.button']
      const hint = t ? (open ? t('header.close') : t('header.open')) : (open ? zh.ui['header.close'] : zh.ui['header.open'])
      return h('button', {
        type: 'button',
        className: 'ttoc-header-btn' + (open ? ' on' : ''),
        'aria-pressed': open ? 'true' : 'false',
        title: hint,
        onClick: () => {
          props.toggle(sessionId)
          setOpen(isOpen(sessionId))
          setTimeout(() => setOpen(isOpen(sessionId)), 0)
        },
      }, h(Icon, { size: 14 }), h('span', null, label))
    }

    return {
      inject: ['slots', 'locale'],
      apply(ctx) {
        injectStyle(ctx)
        ctx.effect(() => ctx.locale.register(NS, { zh: zh.ui, en: en.ui }), 'turn-toc: dictionaries')
        ctx.inject(['sessions', 'sidebarRight', 'sidebarRightTabs'], (scope) => {
          const t = ctx.locale.bind(NS)
          const tabsOf = (sid) => {
            try { return scope.sidebarRight.tabsIn(sid) || [] } catch { return [] }
          }
          const isOpen = (sid) => tabsOf(sid).some((tab) => tab.kind === KIND)
          // Host opens the right bar at 45% of the viewport; the history list
          // only needs half that. Clamp on our open unless the user already
          // dragged narrower; hand-widened panes snap back to half on reopen.
          const preferHalfWidth = () => {
            try {
              const vw = window.innerWidth
              const target = Math.max(300, Math.round(vw * 0.225))
              const entries = ctx.slots.entriesOfSlot('root')
              const host = typeof ctx.slots.hostFace === 'function' ? ctx.slots.hostFace() : null
              for (const entry of entries) {
                const store = host && typeof host.storeOf === 'function' ? host.storeOf(entry) : null
                if (!store || typeof store.getSnapshot !== 'function' || !store.actions || typeof store.actions.setRightbar !== 'function') continue
                const info = store.getSnapshot().layoutInfo
                if (!info) continue
                const before = info.rightbar
                if (before === null || before > target) store.actions.setRightbar(target)
                postDiag({ kind: 'width', ok: true, note: JSON.stringify({ vw, target, before, after: store.getSnapshot().layoutInfo.rightbar }) })
                return
              }
              postDiag({ kind: 'width', ok: false, note: 'no layout store in ' + entries.length + ' root entries' })
            } catch (err) { postDiag({ kind: 'width', ok: false, note: String(err && err.message || err) }) }
          }
          const toggle = (sid) => {
            const existing = tabsOf(sid).find((tab) => tab.kind === KIND)
            if (existing) {
              scope.sidebarRight.closeIn(sid, existing.id)
              // The controller seeds a 'guide' page into the emptied dock and
              // keeps the bar shown; drop it a tick later (seeding is async)
              // so the empty dock collapses through the controller itself.
              // Direct layout.closeRightbar() would desync its presentation.
              setTimeout(() => {
                const tabs = tabsOf(sid)
                if (tabs.some((tab) => tab.kind !== KIND && tab.kind !== 'guide')) return
                const guide = tabs.find((tab) => tab.kind === 'guide')
                if (guide) scope.sidebarRight.closeIn(sid, guide.id)
              }, 120)
            } else {
              preferHalfWidth()
              scope.sidebarRight.openTab(KIND, { params: { sessionId: sid } })
              // openTab settles asynchronously; only drop the seeded guide
              // once our tab is on the books, else closing it shuts the track
              setTimeout(() => {
                const tabs = tabsOf(sid)
                if (!tabs.some((tab) => tab.kind === KIND)) return
                const guide = tabs.find((tab) => tab.kind === 'guide')
                if (guide) scope.sidebarRight.closeIn(sid, guide.id)
              }, 120)
            }
            postDiag({ kind: 'toggle', sessionId: sid, ok: true, note: existing ? 'close' : 'open' })
          }

          scope.effect(() => scope.sidebarRightTabs.register({
            id: KIND,
            kind: KIND,
            patterns: ['dsh-resource://turn-toc/**'],
            priority: 'builtin',
            canOpen: (address) => String(address).indexOf('dsh-resource://turn-toc/') === 0,
            title: () => t('tab.title'),
          }), 'turn-toc: sidebar type')

          scope.effect(() => {
            const body = scope.slots.inject('sidebar.right.pane.tab', () => scope.slots.register({
              name: 'sidebar.right.pane.tab',
              key: KIND,
              locale: NS,
              // useSessions / useProjection arrive from the root session scope;
              // a hooks face here would need real store objects (WeakMap keys).
              inject: (sid) => {
                let session
                try {
                  const binding = scope.sessions.binding(sid)
                  session = binding && binding.session
                } catch { /* session not bound yet */ }
                return { sid, session }
              },
            }, TocBody))
            const title = scope.slots.inject('sidebar.right.pane.tab.title', () => scope.slots.register({
              name: 'sidebar.right.pane.tab.title',
              key: KIND,
              locale: NS,
            }, TocTitle))
            const header = scope.slots.inject('conversation.session.header.utilities', () => scope.slots.register({
              name: 'conversation.session.header.utilities',
              id: 'turn-toc',
              order: 24,
              locale: NS,
              inject: () => ({ toggle, isOpen, clamp: preferHalfWidth }),
            }, HeaderButton))
            return () => { body(); title(); header() }
          }, 'turn-toc: surfaces')
        })
      },
    }
  },
})
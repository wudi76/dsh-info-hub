window.__ModuleLoader__.load({
  id: 'dsh-info-hub',
  factory(require) {
    const { createElement: h, useEffect, useRef, useState } = require('react')
    const api = '/api/tech-brief'
    const panel = 'tech-brief'
    const displayName = '资讯汇'
    const sourceNames = { rss: 'RSS / Atom', bili: 'B 站', web: '网页搜索', zhihu: '知乎搜索摘要' }
    const ignoredMemoryLinesKey = 'tech-brief:ignored-memory-lines'
    const date = (value) => value ? new Date(value).toLocaleString() : '未标注'
    const day = (value) => new Date(value).toLocaleDateString()
    const defaults = { name: '', prompt: '', rss: false, rssIds: [], creators: [], bili: false, web: false, zhihu: false,
      enabled: true, limit: 5 }
    const promptPlaceholder = [
      '写下想关注的内容、时间范围和推荐标准。',
      '例如：关注独立游戏的试玩和发行消息。优先推荐最近一周有官方链接或实际试玩的内容，略过重复转发。',
    ].join('\n')
    async function request(path, data) {
      const response = await fetch(api + path, data === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(data),
      })
      const result = await response.json()
      if (path === '/bili/status' && response.status === 404) {
        throw new Error('当前 DSH 进程尚未加载账号资料接口，请完全退出 DSH 后重新打开。')
      }
      if (!response.ok) throw new Error(result.error || '操作失败')
      return result
    }

    function button(label, action, attrs = {}) {
      return h('button', { type: 'button', onClick: action, ...attrs }, label)
    }

    const iconPaths = {
      inbox: 'M5 14V5a1 1 0 0 1 1-1h9m-7 9V8a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v6m-8-3h5M3 14h5l2 3h4l2-3h5v5a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1Z',
      like: 'M7 10v10H3V10Zm0 8 4 2h6a2 2 0 0 0 2-1.6l2-7A2 2 0 0 0 19 9h-5l1-4a2 2 0 0 0-2-2L7 10',
      dislike: 'M7 14V4H3v10Zm0-8 4-2h6a2 2 0 0 1 2 1.6l2 7A2 2 0 0 1 19 15h-5l1 4a2 2 0 0 1-2 2l-6-7',
      star: 'm12 3 2.8 5.6 6.2.9-4.5 4.4 1.1 6.1-5.6-2.9L6.4 20l1.1-6.1L3 9.5l6.2-.9Z',
      more: 'M5 12h.01M12 12h.01M19 12h.01',
      clock: 'M12 7v5l3 2M12 3a9 9 0 1 0 0 18 9 9 0 0 0 0-18Z',
    }

    function icon(name, size = 16) {
      return h('svg', { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor',
        strokeWidth: name === 'more' ? 3 : 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true },
        h('path', { d: iconPaths[name] }))
    }

    function Entry({ size = 20 }) {
      const [unread, setUnread] = useState(false)
      useEffect(() => {
        let alive = true
        const refresh = () => request('/status').then((state) => { if (alive) setUnread(state.unread) }).catch(() => {})
        refresh()
        const timer = setInterval(refresh, 12000)
        window.addEventListener('tech-brief-read', refresh)
        return () => {
          alive = false
          clearInterval(timer)
          window.removeEventListener('tech-brief-read', refresh)
        }
      }, [])
      return h('span', { className: 'tech-brief-entry', 'data-unread': unread || undefined,
        title: unread ? displayName + '，有未读内容' : displayName }, icon('inbox', size))
    }

    function Page() {
      const [page, setPage] = useState('list')
      const [topics, setTopics] = useState([])
      const [status, setStatus] = useState({})
      const [scheduleTimeDraft, setScheduleTimeDraft] = useState(null)
      const [topicId, setTopicId] = useState('')
      const [origin, setOrigin] = useState('')
      const [favorite, setFavorite] = useState(false)
      const [feedbackFilter, setFeedbackFilter] = useState('')
      const [articles, setArticles] = useState([])
      const [next, setNext] = useState('')
      const [runs, setRuns] = useState([])
      const [edit, setEdit] = useState(null)
      const [rssSubscriptions, setRssSubscriptions] = useState(null)
      const [rssDraft, setRssDraft] = useState(null)
      const [rssError, setRssError] = useState('')
      const [rssSelection, setRssSelection] = useState([])
      const [model, setModel] = useState({ options: [], selected: '' })
      const [webSearch, setWebSearch] = useState(null)
      const [editingSearchKey, setEditingSearchKey] = useState(null)
      const [login, setLogin] = useState(null)
      const [loginCheck, setLoginCheck] = useState(null)
      const [biliSettings, setBiliSettings] = useState(null)
      const [failedAvatar, setFailedAvatar] = useState('')
      const [openRuns, setOpenRuns] = useState([])
      const [installing, setInstalling] = useState(false)
      const [message, setMessage] = useState('')
      const [revision, setRevision] = useState(0)
      const [loading, setLoading] = useState(true)
      const [busy, setBusy] = useState(false)
      const [moreRuns, setMoreRuns] = useState(false)
      const [memoryHistoryOpen, setMemoryHistoryOpen] = useState(false)
      const [memoryRuns, setMemoryRuns] = useState(null)
      const [ignoredMemoryLines, setIgnoredMemoryLines] = useState(() => Number(window.localStorage.getItem(ignoredMemoryLinesKey)))
      const [closedMemoryLines, setClosedMemoryLines] = useState(null)
      const memoryLines = status.memory?.lines
      const [dayOpen, setDayOpen] = useState({})
      const [editorOpen, setEditorOpen] = useState(false)
      const [editError, setEditError] = useState('')
      const [topicSaved, setTopicSaved] = useState(null)
      const [selected, setSelected] = useState([])
      const [confirmation, setConfirmation] = useState(null)
      const [deleteError, setDeleteError] = useState('')
      const dialog = useRef(null)
      const collectionPromptDialog = useRef(null)
      const rssDialog = useRef(null)
      const rssDetails = useRef(null)
      const articleRequest = useRef(0)

      useEffect(() => {
        if (confirmation && !dialog.current?.open) dialog.current?.showModal()
      }, [confirmation])

      useEffect(() => { setSelected([]) }, [page, topicId, origin, favorite])
      useEffect(() => {
        if (!topicSaved) return
        const timer = setTimeout(() => setTopicSaved(null), 3000)
        return () => clearTimeout(timer)
      }, [topicSaved])

      const rows = page === 'list' ? articles : page === 'topics' ? topics : runs
      const selectedIds = rows.filter((row) => selected.includes(row.id)).map((row) => row.id)
      const deletionType = { list: ['articles', '资讯'], topics: ['topics', '关注'], runs: ['runs', '查找记录'],
        rss: ['rss', ' RSS 订阅'] }

      function pick(id, title) {
        return h('input', { className: 'tb-pick', type: 'checkbox', 'aria-label': '选择' + title,
          checked: selected.includes(id), disabled: busy, onChange: (event) => {
            const checked = event.target.checked
            setSelected((ids) => checked ? [...ids, id] : ids.filter((item) => item !== id))
          } })
      }

      function askDelete(ids, title) {
        setDeleteError('')
        setConfirmation({ page, ids, title })
      }

      function selectionTools() {
        if (!rows.length) return null
        const all = selectedIds.length === rows.length
        return h('div', { className: 'tb-row' },
          h('label', { className: 'tb-row tb-meta' },
            h('input', { className: 'tb-pick', type: 'checkbox', checked: all, disabled: busy,
              ref: (input) => { if (input) input.indeterminate = !all && selectedIds.length > 0 },
              onChange: () => setSelected(all ? [] : rows.map((row) => row.id)) }), '全选已加载'),
          selectedIds.length > 0 && button('删除所选（' + selectedIds.length + '）',
            () => askDelete(selectedIds), { disabled: busy }))
      }

      function deleteConfirmed() {
        const { page: target, ids } = confirmation
        const has = (id) => ids.includes(id)
        setDeleteError('')
        perform(async () => {
          try {
            if (target === 'rss') {
              setRssSubscriptions(await request('/rss', { id: ids[0], delete: true }))
              if (rssDraft?.id === ids[0]) setRssDraft(null)
              setEdit((current) => {
                if (!current?.rssIds.some(has)) return current
                const rssIds = current.rssIds.filter((id) => !has(id))
                const rss = current.rss && rssIds.length > 0
                return { ...current, rss, rssIds,
                  enabled: current.enabled && (rss || current.bili || current.web || current.zhihu) }
              })
              setRevision((value) => value + 1)
              setMessage('RSS 订阅已删除')
              dialog.current?.close()
              return
            }
            await request('/' + deletionType[target][0] + '/delete', { ids })
          } catch (error) {
            setDeleteError(error.message)
            return
          }
          setSelected((items) => items.filter((id) => !has(id)))
          if (target === 'list') setArticles((items) => items.filter((item) => !has(item.id)))
          if (target === 'runs') {
            setRuns((items) => items.filter((item) => !has(item.id)))
            setOpenRuns((items) => items.filter((id) => !has(id)))
            if (moreRuns && runs.every((item) => has(item.id))) setRevision((value) => value + 1)
          }
          if (target === 'topics') {
            setTopics((items) => items.filter((item) => !has(item.id)))
            if (has(topicId)) setTopicId('')
            if (has(edit?.id)) setEdit(null)
            setRevision((value) => value + 1)
          }
          dialog.current?.close()
        })
      }

      function perform(task) {
        setBusy(true)
        setMessage('')
        void Promise.resolve().then(task).catch((error) => setMessage(error.message)).finally(() => setBusy(false))
      }

      function saveFeedback(article, change) {
        perform(async () => {
          const feedback = await request('/articles/feedback', { id: article.id, ...change })
          setArticles((items) => items.map((item) => item.id === article.id ? { ...item, feedback } : item))
          if (feedbackFilter && String(feedback?.value) !== feedbackFilter) setRevision((value) => value + 1)
          if (Object.hasOwn(change, 'reason')) setMessage('反馈原因已保存')
        })
      }

      useEffect(() => {
        let alive = true
        const refresh = async () => {
          try {
            const [nextStatus, nextTopics] = await Promise.all([request('/status'), request('/topics')])
            if (alive) {
              setStatus(nextStatus)
              setTopics(nextTopics)
            }
          } catch (error) { if (alive) setMessage(error.message) }
        }
        refresh()
        const timer = setInterval(refresh, 6000)
        return () => { alive = false; clearInterval(timer) }
      }, [revision])

      useEffect(() => {
        if (memoryLines === undefined) return
        if (ignoredMemoryLines && ignoredMemoryLines !== memoryLines) {
          window.localStorage.removeItem(ignoredMemoryLinesKey)
          setIgnoredMemoryLines(0)
        }
        if (closedMemoryLines !== null && closedMemoryLines !== memoryLines) setClosedMemoryLines(null)
      }, [memoryLines, ignoredMemoryLines, closedMemoryLines])

      useEffect(() => {
        if (page !== 'settings' || !memoryHistoryOpen) return
        let alive = true
        request('/memory/runs').then((result) => { if (alive) setMemoryRuns(result) })
          .catch((error) => { if (alive) setMessage(error.message) })
        return () => { alive = false }
      }, [page, memoryHistoryOpen, status.memory?.lastRun])

      useEffect(() => {
        if (page !== 'topics' && page !== 'settings') return
        let alive = true
        request('/rss').then((result) => { if (alive) setRssSubscriptions(result) })
          .catch((error) => { if (alive) setMessage(error.message) })
        return () => { alive = false }
      }, [page])

      const search = new URLSearchParams({ topic: topicId, origin, favorite: favorite ? '1' : '0', feedback: feedbackFilter }).toString()
      useEffect(() => {
        let alive = true
        if (page === 'list') {
          articleRequest.current += 1
          setLoading(true)
          request('/articles?' + search).then(async (result) => {
            if (!alive) return
            setArticles(result.articles)
            setNext(result.next)
            if (result.through) {
              await request('/read', { through: result.through })
              window.dispatchEvent(new Event('tech-brief-read'))
            }
          }).catch((error) => { if (alive) setMessage(error.message) })
            .finally(() => { if (alive) setLoading(false) })
        }
        if (page === 'runs') {
          request('/runs').then((result) => {
            if (alive) { setRuns(result); setMoreRuns(result.length === 40) }
          }).catch((error) => { if (alive) setMessage(error.message) })
        }
        if (page === 'settings') {
          request('/models').then((value) => { if (alive) setModel(value) })
            .catch((error) => { if (alive) setMessage(error.message) })
        }
        return () => {
          alive = false
          if (page === 'list') articleRequest.current += 1
        }
      }, [page, search, revision, status.active, status.pending, status.unread])

      useEffect(() => {
        if (page !== 'settings') {
          setEditingSearchKey(null)
          return
        }
        let alive = true
        request('/web-search').then((result) => { if (alive) setWebSearch(result) })
          .catch((error) => { if (alive) setMessage(error.message) })
        return () => { alive = false }
      }, [page])

      useEffect(() => {
        if (page !== 'settings') return
        let alive = true
        request('/bili/status').then(async (result) => {
          if (!alive) return
          setBiliSettings(result)
          if (result.runtime === 'ready' && result.account !== 'disconnected' && !result.profile && login?.state !== 'waiting') {
            const checked = await request('/bili/check', {})
            if (alive) setBiliSettings({ ...checked, runtime: 'ready' })
          }
          if (alive) setLoginCheck(null)
        }).catch((error) => { if (alive) setLoginCheck({ text: error.message }) })
        return () => { alive = false }
      }, [page, revision, status.account])

      useEffect(() => {
        if (page !== 'settings' || login?.state !== 'waiting') return
        let cancelled = false
        let timer
        const poll = async () => {
          try {
            const result = await request('/bili/poll', {})
            if (cancelled) return
            if (result.state === 'waiting') timer = setTimeout(poll, 2000)
            else {
              if (result.state === 'connected') {
                setBiliSettings({ ...result, runtime: 'ready' })
                setStatus((current) => ({ ...current, account: result.account }))
              }
              setLogin(result.state === 'connected' ? null : result)
              setRevision((value) => value + 1)
            }
          } catch (error) {
            if (cancelled) return
            setMessage(error.message)
            setLogin(null)
          }
        }
        timer = setTimeout(poll, 2000)
        return () => { cancelled = true; clearTimeout(timer) }
      }, [page, login])

      function runTopic(id) {
        perform(async () => {
          await request('/run', { id })
          setRevision((value) => value + 1)
          setMessage('已安排查找。完成后可在「查找记录」查看结果。')
        })
      }

      function field(label, key, { unit, ...options } = {}) {
        return h('label', { className: unit ? 'tb-number' : 'tb-field', key }, label,
          h('input', { ...options, value: edit[key], onChange: (event) => {
            const value = event.target.value
            setEdit((current) => ({ ...current, [key]: value }))
          } }), unit && h('span', null, unit))
      }

      function entryTable(title, singular, key, max, options = {}) {
        const rows = edit[key]
        const table = rows.length > 0 && h('table', { className: 'tb-entry-table', 'aria-label': title },
          h('tbody', null, rows.map((value, index) => h('tr', { key: index },
            h('td', null, h('input', {
              ...options, value, 'aria-label': `${singular} ${index + 1}`, onChange: (event) => {
                const value = event.target.value
                setEdit((current) => ({ ...current, [key]: current[key].map((row, i) => i === index ? value : row) }))
              },
            })),
            h('td', null, button('移除', () => setEdit((current) => ({
              ...current, [key]: current[key].filter((_, i) => i !== index),
            })), { 'aria-label': `移除${singular} ${index + 1}` }))))))
        return h('fieldset', null,
          h('legend', null, title),
          table,
          button('添加' + singular, () => setEdit((current) => ({ ...current, [key]: [...current[key], ''] })),
            { disabled: rows.length >= max }))
      }

      function openEditor(topic) {
        setEdit({ ...(topic || defaults) })
        setEditError('')
        setEditorOpen(true)
      }

      function toggle(label, key) {
        return h('label', { key }, h('input', { type: 'checkbox', checked: Boolean(edit[key]), onChange: (event) => {
          const checked = event.target.checked
          setEdit((current) => ({ ...current, [key]: checked }))
        } }), ' ', label)
      }

      const grouped = new Map()
      for (const article of articles) {
        const label = day(article.collected)
        if (!grouped.has(label)) grouped.set(label, [])
        grouped.get(label).push(article)
      }
      const articleToolbar = h('div', { className: 'tb-row tb-toolbar', role: 'group', 'aria-label': '资讯筛选' },
        h('select', { value: topicId, 'aria-label': '关注', onChange: (event) => setTopicId(event.target.value) },
          h('option', { value: '' }, '全部关注'), topics.map((topic) => h('option', { key: topic.id, value: topic.id }, topic.name))),
        h('select', { value: origin, 'aria-label': '资讯来源', onChange: (event) => setOrigin(event.target.value) },
          h('option', { value: '' }, '全部来源'), Object.entries(sourceNames).map(([id, name]) => h('option', { key: id, value: id }, name))),
        h('select', { value: feedbackFilter, 'aria-label': '反馈筛选', onChange: (event) => setFeedbackFilter(event.target.value) },
          h('option', { value: '' }, '全部反馈'), h('option', { value: '1' }, '喜欢'), h('option', { value: '-1' }, '不喜欢')),
        button(h('span', { className: 'tb-icon-label' }, icon('star'), '收藏'), () => setFavorite(!favorite), { 'aria-pressed': favorite }),
        button('查找资讯', () => runTopic(topicId), { 'data-primary': 'outline', disabled: busy ||
          !(topicId ? topics.some((topic) => topic.id === topicId) : topics.some((topic) => topic.enabled)),
          title: topicId ? '查找当前关注的资讯' : '为所有参与定时查找的关注查找资讯' }))

      const list = h('section', { className: 'tb-stack', 'aria-label': '资讯列表', 'aria-busy': loading },
        page === 'list' && selectionTools(),
        !articles.length && h('div', { className: 'tb-card tb-empty' },
          h('p', { role: 'status' }, loading ? '正在加载资讯…' : topics.length
            ? topicId || origin || favorite || feedbackFilter ? '没有符合当前筛选条件的资讯。' : '还没有推荐资讯。可在「关注」中点击「查找资讯」。'
            : '先添加一条关注，告诉资讯汇你想了解什么。'),
          !loading && !topics.length && button('添加关注', () => {
            openEditor()
            setPage('topics')
          }, { 'data-primary': true }),
          !loading && Boolean(topicId || origin || favorite || feedbackFilter) && button('清除筛选', () => {
            setTopicId('')
            setOrigin('')
            setFavorite(false)
            setFeedbackFilter('')
          })),
        Array.from(grouped, ([label, items], index) => {
          const open = dayOpen[label] ?? index === 0
          const ids = new Set(items.map(({ id }) => id))
          const picked = items.filter(({ id }) => selected.includes(id)).length
          const mayHaveMore = Boolean(next) && index === grouped.size - 1
          const allPicked = !mayHaveMore && picked === items.length
          const groupId = 'tb-day-' + items[0].id
          return h('section', { key: label, className: 'tb-group' },
            h('div', { className: 'tb-day-heading' },
              h('input', { className: 'tb-pick', type: 'checkbox', checked: allPicked, disabled: busy || loading,
                'aria-label': '选择 ' + label + ' 的资讯', title: '选择当天资讯',
                ref: (input) => { if (input) input.indeterminate = !allPicked && picked > 0 },
                onChange: (event) => {
                  const checked = event.target.checked
                  if (!checked) {
                    setSelected((current) => current.filter((id) => !ids.has(id)))
                    return
                  }
                  if (!mayHaveMore) {
                    setSelected((current) => [...new Set([...current, ...ids])])
                    return
                  }
                  const requestVersion = articleRequest.current
                  perform(async () => {
                    const additional = []
                    let cursor = next
                    while (cursor) {
                      const result = await request('/articles?' + search + '&before=' + encodeURIComponent(cursor))
                      if (articleRequest.current !== requestVersion) return
                      additional.push(...result.articles)
                      cursor = result.next
                      if (result.articles.some((article) => day(article.collected) !== label)) break
                    }
                    for (const article of additional) {
                      if (day(article.collected) === label) ids.add(article.id)
                    }
                    setArticles((current) => {
                      const loaded = new Set(current.map(({ id }) => id))
                      return [...current, ...additional.filter(({ id }) => !loaded.has(id))]
                    })
                    setNext(cursor)
                    setSelected((current) => [...new Set([...current, ...ids])])
                  })
                } }),
              h('h2', null, button([
                h('span', { key: 'day' }, label),
                h('span', { key: 'count', className: 'tb-meta' }, items.length + ' 条'),
                h('span', { key: 'state', className: 'tb-chevron', 'aria-hidden': true }),
              ], () => setDayOpen((current) => ({ ...current, [label]: !open })),
              { 'aria-expanded': open, 'aria-controls': groupId }))),
            h('div', { id: groupId, className: 'tb-articles', hidden: !open },
              open && items.map((article) => h('article', { key: article.id, className: 'tb-card tb-article' },
                h('header', { className: 'tb-article-head' },
                  h('h3', null, h('a', { href: article.url, target: '_blank', rel: 'noreferrer' }, article.title)),
                  h('details', { className: 'tb-article-more',
                    onBlur: (event) => { if (!event.currentTarget.contains(event.relatedTarget)) event.currentTarget.open = false },
                    onKeyDown: (event) => {
                      if (event.key !== 'Escape' || !event.currentTarget.open) return
                      event.currentTarget.open = false
                      event.currentTarget.querySelector('summary').focus()
                    } },
                    h('summary', { title: '更多操作', 'aria-label': '更多操作：' + article.title }, icon('more')),
                    h('div', { className: 'tb-more-actions' },
                      button('删除资讯', (event) => {
                        const menu = event.currentTarget.closest('details')
                        menu.querySelector('summary').focus()
                        menu.open = false
                        askDelete([article.id], article.title)
                      }, { disabled: busy })))),
                h('div', { className: 'tb-row tb-meta' },
                  h('span', { className: 'tb-source' }, sourceNames[article.origin] ?? article.origin),
                  h('span', null, article.published ? '发布于 ' + day(article.published) : '发布日期未标注')),
                article.recommendations.length > 0 && h('div', { className: 'tb-reasons', 'aria-label': '推荐理由' },
                  article.recommendations.filter((item) => !topicId || item.id === topicId)
                    .map((item) => h('p', { key: item.id }, h('strong', null, item.name), item.reason))),
                h('div', { className: 'tb-row tb-article-actions' },
                  [[1, '喜欢', 'like'], [-1, '不喜欢', 'dislike']].map(([value, label, symbol]) => button(
                    h('span', { className: 'tb-icon-label' }, icon(symbol), label),
                    () => saveFeedback(article, { value: article.feedback?.value === value ? 0 : value }),
                    { key: value, disabled: busy, 'aria-pressed': article.feedback?.value === value,
                      'aria-label': label + '：' + article.title })),
                  button(h('span', { className: 'tb-icon-label' }, icon('star'), '收藏'), () => perform(async () => {
                    await request('/articles/favorite', { id: article.id, favorite: !article.favorite })
                    setArticles((items) => favorite ? items.filter((row) => row.id !== article.id)
                      : items.map((row) => row.id === article.id ? { ...row, favorite: !row.favorite } : row))
                  }), { disabled: busy, 'aria-pressed': Boolean(article.favorite), 'aria-label': '收藏：' + article.title }),
                  h('label', { className: 'tb-row tb-meta tb-article-select' }, pick(article.id, article.title), '选择')),
                Boolean(article.feedback?.value) && h('details', { key: article.feedback.value },
                  h('summary', { className: 'tb-meta' }, article.feedback.reason ? '修改反馈原因' : '补充反馈原因（选填）'),
                  h('form', { className: 'tb-stack', onSubmit: (event) => {
                    event.preventDefault()
                    saveFeedback(article, { reason: new FormData(event.currentTarget).get('reason') })
                  } }, h('label', { className: 'tb-field' }, '反馈原因（选填）',
                    h('textarea', { key: article.feedback.reason, name: 'reason', maxLength: 1000,
                      defaultValue: article.feedback.reason })),
                  h('button', { type: 'submit', disabled: busy }, '保存原因')))))))
        }),
        next && button('加载更早资讯', () => perform(async () => {
          const result = await request('/articles?' + search + '&before=' + encodeURIComponent(next))
          setArticles((items) => [...items, ...result.articles.filter((row) => !items.some((item) => item.id === row.id))])
          setNext(result.next)
        }), { disabled: busy }))

      function topicEditor() {
        return h('form', { id: 'tb-topic-editor', className: 'tb-topic-editor', hidden: !editorOpen,
          onInvalid: (event) => {
            const details = event.target.closest('details')
            if (details) details.open = true
          },
          onSubmit: (event) => {
            event.preventDefault()
            perform(async () => {
              setEditError('')
              setTopicSaved(null)
              let savedTopic
              try {
                savedTopic = await request('/topics', edit)
              } catch (error) {
                setEditError(error.message)
                return
              }
              setTopics((items) => items.some((topic) => topic.id === savedTopic.id)
                ? items.map((topic) => topic.id === savedTopic.id ? savedTopic : topic)
                : [...items, savedTopic])
              setEdit((current) => current === edit ? savedTopic : { ...current, id: savedTopic.id, nextRun: savedTopic.nextRun })
              setTopicSaved(savedTopic)
              setRevision((value) => value + 1)
            })
          },
        },
        !edit.id && h('h2', null, '添加关注'),
        field('名称', 'name', { required: true, maxLength: 100 }),
        field('每次推荐目标', 'limit', { type: 'number', min: 1, max: 60, required: true, unit: '条' }),
        h('p', { className: 'tb-meta' }, '内容少时可以少推荐，最多为目标条数的 1.5 倍（向上取整）。'),
        h('label', { className: 'tb-field' }, '内容要求',
          h('span', { className: 'tb-growing' },
            h('textarea', { value: edit.prompt, maxLength: 8000, placeholder: promptPlaceholder,
              onChange: (event) => {
                const prompt = event.target.value
                setEdit((current) => ({ ...current, prompt }))
              } }),
            h('span', { 'aria-hidden': true }, (edit.prompt || promptPlaceholder) + '\n\u00a0'))),
        toggle('启用 RSS / Atom', 'rss'),
        edit.rss && h('fieldset', { className: 'tb-topic-rss tb-stack' }, h('legend', null, '已选订阅'),
          rssSubscriptions === null && h('p', { className: 'tb-meta' }, '正在加载订阅…'),
          rssSubscriptions !== null && !edit.rssIds.length && h('p', { className: 'tb-meta' }, '尚未选择订阅。'),
          rssSubscriptions?.filter(({ id }) => edit.rssIds.includes(id)).map(({ id, name, url }) =>
            h('label', { key: id, className: 'tb-row', title: url },
              h('input', { type: 'checkbox', checked: true, disabled: busy,
                onChange: () => setEdit((current) => ({
                  ...current, rssIds: current.rssIds.filter((value) => value !== id),
                })) }), name)),
          edit.rssIds.length >= 50 && h('p', { className: 'tb-meta' }, '每条关注最多选择 50 个订阅。'),
          button('选择订阅', () => {
            setRssSelection(edit.rssIds)
            rssDialog.current.showModal()
          }, { disabled: busy || rssSubscriptions === null, 'aria-haspopup': 'dialog' })),
        toggle('启用 B 站', 'bili'),
        edit.bili && entryTable('关注的 B 站 UP 主', 'UP 主 UID', 'creators', 30,
          { inputMode: 'numeric', pattern: '[0-9]{1,20}' }),
        toggle('启用网页搜索', 'web'),
        toggle('启用知乎站内搜索', 'zhihu'),
        toggle('参与定时查找', 'enabled'),
        editError && h('p', { role: 'alert', className: 'tb-notice' }, editError),
        h('div', { className: 'tb-row' }, h('button', { type: 'submit', disabled: busy, 'data-primary': true }, '保存'),
          button('取消', () => setEdit(null), { disabled: busy })))
      }

      const subscriptions = () => h('section', { className: 'tb-stack', 'aria-label': '关注' },
        h('div', { className: 'tb-row tb-page-heading' }, h('h2', null, '关注'),
          button('添加关注', () => {
            if (edit && !edit.id) setEditorOpen(!editorOpen)
            else openEditor()
          }, { 'data-primary': 'outline', disabled: busy,
            'aria-expanded': Boolean(edit && !edit.id && editorOpen),
            'aria-controls': edit && !edit.id ? 'tb-topic-editor' : undefined })),
        selectionTools(),
        edit && !edit.id && h('article', { className: 'tb-card', hidden: !editorOpen }, topicEditor()),
        !topics.length && !edit && h('p', { className: 'tb-card tb-empty' }, '还没有添加关注。'),
        topics.map((topic) => h('article', { key: topic.id, className: 'tb-card' },
          h('header', { className: 'tb-row tb-topic-header' },
            h('div', { className: 'tb-row' }, pick(topic.id, topic.name),
              h('h3', null, topic.name)),
            h('div', { className: 'tb-row' },
              button('查找资讯', () => runTopic(topic.id), { disabled: busy }),
              button(edit?.id === topic.id && editorOpen ? '收起编辑' : '编辑', () => {
                if (edit?.id === topic.id) setEditorOpen(!editorOpen)
                else openEditor(topic)
              }, { disabled: busy, 'aria-expanded': edit?.id === topic.id && editorOpen,
                'aria-label': (edit?.id === topic.id && editorOpen ? '收起编辑：' : '编辑关注：') + topic.name,
                'aria-controls': edit?.id === topic.id ? 'tb-topic-editor' : undefined }),
              button('删除', () => askDelete([topic.id], topic.name),
                { disabled: busy, 'aria-label': '删除关注：' + topic.name }))),
          h('div', { className: 'tb-row tb-meta' },
            Object.entries(sourceNames).filter(([key]) => topic[key]).map(([key, name]) =>
              h('span', { key, className: 'tb-source' }, name)),
            h('span', null, !topic.enabled ? '不参与定时查找'
              : status.scheduleEnabled === false ? '全局定时查找已关闭'
                : status.scheduleEnabled === true ? '下次查找 ' + date(topic.nextRun) : null)),
          edit?.id === topic.id && topicEditor())))

      const history = () => h('section', { className: 'tb-stack', 'aria-label': '查找记录' },
        h('div', { className: 'tb-row tb-page-heading' }, h('h2', { className: 'tb-icon-label' }, icon('clock'), '查找记录'),
          page === 'runs' && selectionTools()),
        !runs.length && h('p', { className: 'tb-card tb-empty' }, '还没有查找记录。开始查找资讯后，可在这里查看结果。'),
        runs.map((run) => {
          const open = openRuns.includes(run.id)
          const heading = run.topic + ' · ' + date(run.started)
          const count = run.sources.reduce((total, source) => total + (source.accepted ?? 0), 0)
          const elapsed = run.finished >= run.started ? Math.round((run.finished - run.started) / 1000) : null
          const duration = elapsed === null ? '' : elapsed < 60 ? elapsed + ' 秒' : Math.floor(elapsed / 60) + ' 分 ' + (elapsed % 60) + ' 秒'
          const seconds = (ms) => (ms / 1000).toFixed(1) + ' 秒'
          const modelConnection = run.failureKind === 'model-connection' ||
            (run.action === 'model' && /proxy[- ]?reset|ECONNRESET|ECONNREFUSED|circuit open/i.test(run.error ?? ''))
          const failureHint = modelConnection
            ? '模型连接中断。请确认模型服务或本地中转已启动，再重试。' +
              (run.agent?.discoveryCount === 0 ? '本轮尚未请求资讯来源。' : '')
            : run.failureKind === 'sources' ? '本轮查询的来源均失败，可展开下方来源查看原因。'
              : run.status === '超时' ? '查找超过时间上限。可重试，或缩小关注范围。'
                : run.action === 'model' ? 'Agent 执行失败，可检查模型设置和下方错误详情。' : ''
          const currentTopic = topics.find((topic) => topic.id === run.topicId)
          return h('article', { key: run.id, className: 'tb-run' },
            h('header', { className: 'tb-run-header' },
              pick(run.id, heading),
              h('div', { className: 'tb-row' }, h('strong', null, run.topic),
                h('span', { className: 'tb-status', 'data-state': run.status === '完成' ? '成功' : run.status }, run.status),
                h('span', { className: 'tb-meta' }, [date(run.started), run.trigger, duration, '收录 ' + count + ' 条'].filter(Boolean).join(' · '))),
              h('div', { className: 'tb-row' },
                button('删除', () => askDelete([run.id], heading), { disabled: busy, 'aria-label': '删除查找记录：' + heading }),
                button(h('span', { className: 'tb-chevron', 'aria-hidden': true }),
                  () => setOpenRuns((ids) => open ? ids.filter((id) => id !== run.id) : [...ids, run.id]),
                  { className: 'tb-icon-button', 'aria-expanded': open, 'aria-controls': 'tb-run-' + run.id,
                    'aria-label': (open ? '收起查找记录：' : '展开查找记录：') + heading }))),
            h('div', { id: 'tb-run-' + run.id, className: 'tb-run-body', hidden: !open }, open && h('div', { className: 'tb-stack' },
              failureHint && h('p', null, failureHint),
              run.error && (failureHint ? h('details', null, h('summary', null, '错误详情'), h('p', null, run.error)) : h('p', null, run.error)),
              (modelConnection || run.action === 'model' ||
                (currentTopic && ['失败', '超时', '部分成功'].includes(run.status))) && h('div', { className: 'tb-row' },
                (modelConnection || run.action === 'model') && button('查看模型设置', () => {
                  setPage('settings')
                  requestAnimationFrame(() => document.getElementById('tb-model-settings')?.scrollIntoView({ block: 'start' }))
                }),
                currentTopic && ['失败', '超时', '部分成功'].includes(run.status) &&
                  button('重试查找', () => runTopic(currentTopic.id), { disabled: busy || status.active === currentTopic.id })),
              run.timing && h('p', { className: 'tb-meta' },
                'Agent 非工具耗时 ' + seconds(run.timing.agentWaitMs) + ' · 工具执行 ' + seconds(run.timing.toolWallMs) +
                '。前者包括等待模型和宿主处理，工具重叠时间只计一次。下方是各来源已结束请求的累计耗时。'),
              account === 'disconnected' && [run.error, ...run.sources.map((source) => source.error)]
                .some((error) => /B 站.*登录|扫码登录/.test(error ?? '')) &&
                button('前往 B 站登录设置', () => {
                  setPage('settings')
                  requestAnimationFrame(() => document.getElementById('tb-bili-settings')?.scrollIntoView({ block: 'start' }))
                }),
              run.sessionPath && h('p', { className: 'tb-meta' }, 'DSH 会话日志目录 ', h('code', null, run.sessionPath)),
              run.agent && h('div', null,
                h('p', null, `Agent 调用来源 ${run.agent.discoveryCount} 次，阅读 ${run.agent.readingCount} 条，返回 ${run.agent.returnedCount} 条推荐。`),
                run.agent.rejectedCount > 0 && h('details', null, h('summary', null, `跳过 ${run.agent.rejectedCount} 条推荐`),
                  h('ul', null, run.agent.rejected.map(({ position, reason }) =>
                    h('li', { key: position }, `第 ${position} 条 · ${reason}`))))),
              run.screening?.length > 0 && h('ul', { 'aria-label': '筛选阶段' }, run.screening.map((stage) =>
                h('li', { key: stage.name },
                  stage.name + ` · 输入 ${stage.inputCount} 条 · 选中 ${stage.selectedCount} 条 · 耗时 ${(stage.durationMs / 1000).toFixed(1)} 秒` +
                    (stage.error ? ' · 失败' : stage.inputCount ? '' : ' · 无候选') +
                    (stage.validation ? ' · 跳过 ' + stage.validation.skippedCount + ' 条' : ''),
                  stage.validation && h('details', null, h('summary', null, '查看模型结果校验详情'),
                    h('p', null, `模型返回 ${stage.validation.returnedCount} 条，${stage.validation.skippedCount} 条未通过校验。`),
                    h('ul', null, stage.validation.issues.map((issue) => h('li', { key: issue.position },
                      `第 ${issue.position} 条${issue.reason}。返回 ID：` + (issue.returnedId ??
                        `类型 ${issue.idType}${issue.idLength === undefined ? '' : '，长度 ' + issue.idLength}`)))),
                    stage.validation.skippedCount > stage.validation.issues.length &&
                      h('p', null, `显示前 ${stage.validation.issues.length} 条校验问题。`),
                    h('p', null, '本阶段候选 ID：' + stage.validation.candidateIds.join('、'))),
                  stage.detail && h('details', null, h('summary', null, '查看模型结果校验详情'),
                    h('p', null, `返回 ${stage.detail.returnedCount} 条，第 ${stage.detail.position} 条出错，此前 ${stage.detail.validatedCount} 条通过校验。`),
                    h('p', null, '返回 ID：' + (stage.detail.returnedId ??
                      `类型 ${stage.detail.idType}${stage.detail.idLength === undefined ? '' : '，长度 ' + stage.detail.idLength}`)),
                    h('p', null, '本阶段候选 ID：' + stage.detail.candidateIds.join('、')))))),
              run.sources.length > 0 && h('ul', null, run.sources.map((source) => {
                const readingCount = source.reading?.count ?? source.analyzed
                const types = Object.entries(source.reading?.types ?? {})
                const failures = Object.entries(source.reading?.failures ?? source.skipped ?? {})
                return h('li', { key: source.key },
                  source.label + (source.attempted === false ? ' · 未查询'
                    : ` · 发现 ${source.found} · 收录 ${source.accepted}`),
                  source.attempted && !source.succeeded && !source.error && h('p', null, '查询未完成'),
                  source.deliveryComplete === false && h('p', null, '本次未取完新增内容，下次继续。'),
                  source.error && h('p', null, source.error),
                  (source.discoveryMs !== undefined || source.readingMs !== undefined) && h('p', { className: 'tb-meta' },
                    [source.discoveryMs !== undefined && '来源查询 ' + seconds(source.discoveryMs),
                      source.readingMs !== undefined && '材料读取 ' + seconds(source.readingMs)].filter(Boolean).join(' · ')),
                  readingCount !== undefined && source.attempted !== false && h('details', null,
                    h('summary', null, source.reading ? '阅读详情' : '分析详情'),
                    h('p', null, (source.reading ? '调用阅读工具 ' : '分析 ') + readingCount + ' 条候选'),
                    ...types.map(([type, count]) => h('p', { key: 'type-' + type }, type + ' · ' + count)),
                    ...failures.map(([reason, count]) => h('p', { key: 'failure-' + reason }, reason + ' · ' + count))))
              })))))
        }),
        moreRuns && runs.length > 0 && button('加载更早记录', () => perform(async () => {
          const result = await request('/runs?before=' + runs.at(-1).id)
          setRuns((items) => [...items, ...result])
          setMoreRuns(result.length === 40)
        }), { disabled: busy }))

      function searchKeyForm({ id, name, keyUrl, configured, maskedKey }, helpId) {
        const editing = editingSearchKey?.id === id && editingSearchKey.key !== undefined
        return h('form', { className: 'tb-search-key', key: id, onSubmit: (event) => {
          event.preventDefault()
          if (busy) return
          if (editing) {
            perform(async () => {
              setWebSearch(await request('/web-search', { provider: id, key: editingSearchKey.key.trim() }))
              setEditingSearchKey(null)
            })
            return
          }
          setEditingSearchKey({ id })
          perform(async () => {
            try {
              const { key } = await request('/web-search/key', { provider: id })
              setEditingSearchKey((current) => current?.id === id ? { id, key } : current)
            } catch (error) {
              setEditingSearchKey((current) => current?.id === id ? null : current)
              throw error
            }
          })
        } },
          h('label', { htmlFor: 'tb-search-key-' + id }, name),
          h('input', { key: editing ? 'edit' : 'display', id: 'tb-search-key-' + id,
            type: 'text', autoComplete: 'off', autoFocus: editing, spellCheck: false,
            value: editing ? editingSearchKey.key : maskedKey,
            maxLength: 512, readOnly: !editing || busy,
            placeholder: editing ? '输入新密钥' : configured ? '已配置' : '未配置',
            'aria-describedby': helpId,
            onChange: (event) => setEditingSearchKey({ id, key: event.target.value }),
          }),
          h('button', { type: 'submit', disabled: busy || Boolean(editingSearchKey && !editing),
            'aria-label': (editing ? '保存 ' : '编辑 ') + name + ' 密钥' }, editing ? '保存' : '编辑'),
          h('a', { href: keyUrl, target: '_blank', rel: 'noopener noreferrer' }, name + ' 官网'))
      }

      const runtime = biliSettings?.runtime
      const account = biliSettings?.account || status.account
      const profile = account === 'connected' ? biliSettings?.profile : null
      const settingsRow = (description, ...controls) => h('div', { className: 'tb-settings-row' },
        h('div', { className: 'tb-settings-copy' }, description),
        h('div', { className: 'tb-settings-controls' }, ...controls))
      const memorySettings = () => h('section', { className: 'tb-card tb-settings-block', 'aria-labelledby': 'tb-strategy-memory-title' },
          h('h3', { id: 'tb-strategy-memory-title' }, '搜索策略与记忆'),
          settingsRow(h('div', null,
            h('h4', null, '搜索策略'),
            h('p', { id: 'tb-collection-prompt-help', className: 'tb-meta' },
              '在文件夹中找到 ', h('code', null, 'COLLECTION_PROMPT.md'), '，用编辑器修改。保存后下次查找生效。')),
            button('打开搜索策略文件夹', () => perform(() => request('/collection-prompt/open', {})),
              { disabled: busy, 'aria-describedby': 'tb-collection-prompt-help' }),
            button('恢复默认', () => collectionPromptDialog.current.showModal(),
              { disabled: busy, 'aria-label': '恢复默认搜索策略' })),
          settingsRow(h('div', null,
            h('h4', null, '记忆'),
            h('p', { id: 'tb-memory-file-help', className: 'tb-meta' }, '查找和推荐内容时会参考 ', h('code', null, 'MEMORY.md'), ' 中的偏好和经验，可用编辑器修改。')),
            button('打开记忆文件夹', () => perform(() => request('/memory/open', {})),
              { disabled: busy, 'aria-describedby': 'tb-memory-file-help' })),
          status.memory?.error && h('p', { role: 'alert', className: 'tb-notice' }, status.memory.error),
          settingsRow(h('div', null,
            h('h4', null, '整理历史'),
            h('p', { id: 'tb-memory-history-help', className: 'tb-meta' }, '每次整理的时间、主要改动和失败原因。')),
            button(memoryHistoryOpen ? '收起历史' : '查看历史', () => setMemoryHistoryOpen(!memoryHistoryOpen),
              { 'aria-expanded': memoryHistoryOpen, 'aria-controls': 'tb-memory-runs', 'aria-describedby': 'tb-memory-history-help' })),
          h('div', { id: 'tb-memory-runs', hidden: !memoryHistoryOpen }, memoryHistoryOpen && (
            memoryRuns === null ? h('p', { className: 'tb-meta', role: 'status' }, '正在加载记忆整理历史…')
              : memoryRuns.length ? h('ul', { className: 'tb-settings-list' }, memoryRuns.map((run) =>
                h('li', { key: run.id }, h('p', { className: 'tb-meta' }, date(run.started), ' · ', run.trigger),
                  h('p', null, run.ok ? run.summary : '整理失败 · ' + run.summary))))
                : h('p', { className: 'tb-meta', role: 'status' }, '还没有整理过记忆。'))))

      const rssEditor = () => h('form', { className: 'tb-rss-editor', onSubmit: (event) => {
            event.preventDefault()
            setRssError('')
            perform(async () => {
              try {
                setRssSubscriptions(await request('/rss', rssDraft))
                setRssDraft(null)
                setMessage('RSS 订阅已保存')
              } catch (error) { setRssError(error.message) }
            })
          } },
          [['name', '订阅名称'], ['url', 'RSS / Atom 地址']].map(([key, label]) =>
            h('label', { className: 'tb-field', key }, label,
              h('input', { value: rssDraft[key], required: true, type: key === 'url' ? 'url' : 'text',
                maxLength: key === 'name' ? 100 : undefined, autoFocus: key === 'name', disabled: busy,
                'aria-describedby': rssError ? 'tb-rss-error' : undefined,
                onChange: (event) => {
                  const value = event.target.value
                  setRssDraft((current) => ({ ...current, [key]: value }))
                  setRssError('')
                } }))),
          h('div', { className: 'tb-settings-controls' },
            h('button', { type: 'submit', disabled: busy, 'data-primary': 'outline' }, '保存订阅'),
            button('取消', () => setRssDraft(null), { disabled: busy })),
          rssError && h('p', { id: 'tb-rss-error', role: 'alert' }, rssError))

      const rssSettings = () => h('section', { className: 'tb-card tb-settings-block', 'aria-label': 'RSS / Atom 订阅' },
          settingsRow(h('h3', null, 'RSS / Atom 订阅'),
            rssSubscriptions && button('添加订阅', () => {
              if (rssDetails.current) rssDetails.current.open = true
              setRssError('')
              setRssDraft({ name: '', url: '' })
            }, { disabled: busy })),
          h('details', { className: 'tb-advanced tb-rss-subscriptions', ref: rssDetails },
            h('summary', null, '订阅列表'),
            h('p', { className: 'tb-meta' }, '可从 ',
              h('a', { href: 'https://wechat2rss.xlab.app/list/all', target: '_blank', rel: 'noopener noreferrer' },
                'Wechat2RSS 公众号目录'),
              '复制公众号名称的链接地址。'),
            rssSubscriptions === null ? h('p', { className: 'tb-meta', role: 'status' }, '正在加载 RSS 订阅…')
              : h('ul', { className: 'tb-settings-list' },
                rssSubscriptions.map((subscription) => h('li', { key: subscription.id },
                  rssDraft?.id === subscription.id ? rssEditor() : settingsRow(
                    h('span', { title: subscription.url }, subscription.name),
                    button('编辑', () => {
                      setRssError('')
                      setRssDraft(subscription)
                    }, { disabled: busy, 'aria-label': '编辑 RSS 订阅 ' + subscription.name }),
                    button('删除', () => {
                      setDeleteError('')
                      setConfirmation({ page: 'rss', ids: [subscription.id], title: subscription.name })
                    }, { disabled: busy, 'aria-label': '删除 RSS 订阅 ' + subscription.name })))),
                rssDraft && !rssDraft.id && h('li', { key: 'new-rss' }, rssEditor()))))

      const biliAccount = () => h('section', { id: 'tb-bili-settings', className: 'tb-card tb-settings-block', 'aria-label': 'B 站登录' },
        settingsRow(
          h('div', { className: 'tb-account-info' },
            h('span', { className: 'tb-avatar', 'aria-hidden': true },
              profile?.avatar && profile.avatar !== failedAvatar
                ? h('img', { src: profile.avatar, alt: '', referrerPolicy: 'no-referrer', onError: () => setFailedAvatar(profile.avatar) })
                : h('span', null, 'B 站')),
            h('div', null, h('h3', null, 'B 站登录'),
              h('p', { className: 'tb-meta', role: 'status' },
                account === 'connected' ? (profile?.nickname ? '已登录 · ' + profile.nickname : '已登录')
                  : account === 'unknown' ? '待验证' : account ? '未登录' : '正在读取状态…'))),
          (runtime === 'missing' || runtime === 'installing') && button(installing || runtime === 'installing' ? '正在安装…' : '安装运行环境', () => {
            setInstalling(true)
            perform(async () => {
              try {
                await request('/bili/install', {})
                setBiliSettings((current) => ({ ...current, runtime: 'ready' }))
                setRevision((value) => value + 1)
              } finally { setInstalling(false) }
            })
          }, { disabled: busy || runtime === 'installing' }),
          runtime === 'ready' && account !== 'connected' && login?.state !== 'waiting' && button('扫码登录', () => {
            setLoginCheck(null)
            perform(async () => setLogin(await request('/bili/login', {})))
          }, { disabled: busy, 'data-primary': true }),
          runtime === 'ready' && account === 'unknown' && button('检查登录状态', () => {
            setLoginCheck({ text: '正在检查登录状态…' })
            perform(async () => {
              try {
                const result = await request('/bili/check', {})
                setBiliSettings({ ...result, runtime: 'ready' })
                setStatus((current) => ({ ...current, account: result.account }))
                setLogin(null)
                setRevision((value) => value + 1)
                setLoginCheck(null)
              } catch (error) {
                setLoginCheck({ text: '检查登录状态失败：' + error.message })
              }
            })
          }, { disabled: busy || login?.state === 'waiting' }),
          account === 'connected' && button('退出登录', () => perform(async () => {
            const result = await request('/bili/logout', {})
            setBiliSettings({ ...result, runtime: 'ready' })
            setStatus((current) => ({ ...current, account: result.account }))
            setLogin(null)
            setLoginCheck(null)
            setRevision((value) => value + 1)
          }), { disabled: busy })),
        login?.state === 'waiting' && h('div', { className: 'tb-qr' },
          h('img', { src: login.image, alt: 'B 站登录二维码', width: 148, height: 148 }),
          h('p', { role: 'status', className: 'tb-meta' }, '请用 B 站 App 扫码并确认')),
        login?.state === 'expired' && h('p', { role: 'status', className: 'tb-meta' }, '二维码已过期，可重新扫码。'),
        loginCheck && h('p', { role: 'status', className: 'tb-meta' }, loginCheck.text))

      const webSettings = () => webSearch && h('section', { className: 'tb-card tb-settings-block', 'aria-label': '网页搜索' },
          settingsRow(h('h3', null, h('label', { htmlFor: 'tb-search-engine' }, '网页搜索')),
            h('select', { id: 'tb-search-engine', value: webSearch.selected, disabled: busy, onChange: (event) => {
            const selected = event.target.value
            perform(async () => setWebSearch(await request('/web-search', { selected })))
          } }, h('option', { value: '' }, '自动切换'),
          webSearch.providers.map(({ id, name }) => h('option', { key: id, value: id }, name)))),
          h('details', { className: 'tb-advanced tb-search-keys' }, h('summary', null, 'API 密钥'),
            h('p', { className: 'tb-meta', id: 'tb-search-key-help' }, '点击编辑查看或修改密钥。清空后点击保存即可删除。'),
            webSearch.providers.map((provider) => searchKeyForm(provider, 'tb-search-key-help'))))

      const zhihuSettings = () => webSearch?.zhihu && h('section', { className: 'tb-card tb-settings-block', 'aria-label': '知乎站内搜索' },
          settingsRow(h('div', null,
            h('h3', null, '知乎站内搜索'),
            h('p', { className: 'tb-meta', id: 'tb-zhihu-key-help' }, '在知乎数据开放平台个人中心生成 Access Secret，再为需要的关注启用。清空并保存可删除密钥。'))),
          searchKeyForm(webSearch.zhihu, 'tb-zhihu-key-help'))

      const scheduleSettings = () => h('section', { className: 'tb-card tb-settings-block', 'aria-label': '定时查找' },
          settingsRow(h('div', null,
            h('h3', null, h('label', { htmlFor: 'tb-schedule-enabled' }, '定时查找')),
            h('p', { id: 'tb-schedule-help', className: 'tb-meta' }, '每天按设定时间为参与定时查找的关注查找资讯。关闭后仍可手动查找。')),
            h('input', { id: 'tb-schedule-enabled', className: 'tb-pick tb-settings-switch', type: 'checkbox', role: 'switch',
              checked: status.scheduleEnabled === true, disabled: busy || typeof status.scheduleEnabled !== 'boolean',
              'aria-describedby': 'tb-schedule-help', onChange: (event) => {
                const enabled = event.target.checked
                perform(async () => {
                  const result = await request('/schedule', { enabled })
                  setStatus((current) => ({ ...current, ...result }))
                  setRevision((value) => value + 1)
                })
              } })),
          h('form', { className: 'tb-settings-row', onSubmit: (event) => {
            event.preventDefault()
            if (busy || !scheduleTimeDraft || scheduleTimeDraft === status.scheduleTime) return
            perform(async () => {
              const result = await request('/schedule', { time: scheduleTimeDraft })
              setStatus((current) => ({ ...current, ...result }))
              setScheduleTimeDraft(null)
              setRevision((value) => value + 1)
              setMessage('每日查找时间已保存')
            })
          } },
            h('div', { className: 'tb-settings-copy' },
              h('label', { htmlFor: 'tb-schedule-time' }, '每日查找时间'),
              h('p', { id: 'tb-schedule-time-help', className: 'tb-meta' }, '按本机时间执行，默认 01:00。')),
            h('div', { className: 'tb-settings-controls' },
              h('input', { id: 'tb-schedule-time', type: 'time', required: true,
                value: scheduleTimeDraft ?? status.scheduleTime ?? '',
                disabled: busy || !status.scheduleTime, 'aria-describedby': 'tb-schedule-time-help',
                onChange: (event) => setScheduleTimeDraft(event.target.value) }),
              h('button', { type: 'submit', disabled: busy || !scheduleTimeDraft || scheduleTimeDraft === status.scheduleTime },
                '保存时间'))))

      const modelSettings = () => h('section', { id: 'tb-model-settings', className: 'tb-card tb-settings-block', 'aria-label': 'Agent 模型' },
        settingsRow(h('h3', null, h('label', { htmlFor: 'tb-collection-model' }, 'Agent 模型')),
          h('select', { id: 'tb-collection-model', value: model.selected, onChange: (event) => {
          const selected = event.target.value
          perform(async () => {
            await request('/settings', { model: selected })
            setModel((current) => ({ ...current, selected }))
          })
        } }, h('option', { value: '' }, '跟随 DSH 当前模型'),
        model.selected && !model.options.some((option) => option.id === model.selected)
          ? h('option', { value: model.selected }, model.selected + '（不可用）') : null,
        model.options.map((option) => h('option', { key: option.id, value: option.id }, option.label)))))

      const settings = () => h('section', { className: 'tb-stack', 'aria-labelledby': 'tb-settings-title' },
        h('div', { className: 'tb-row tb-page-heading' }, h('h2', { id: 'tb-settings-title' }, '设置')),
        h('section', { className: 'tb-settings-group', 'aria-labelledby': 'tb-processing-settings' },
          h('h3', { id: 'tb-processing-settings' }, '查找设置'),
          modelSettings(), scheduleSettings()),
        h('section', { className: 'tb-settings-group', 'aria-labelledby': 'tb-source-settings' },
          h('h3', { id: 'tb-source-settings' }, '来源与账号'),
          biliAccount(), rssSettings(), webSettings(), zhihuSettings()),
        memorySettings())

      return h('main', { className: 'tech-brief' }, h('div', { className: 'tb-shell' },
        h('div', { className: 'tb-top' },
          h('header', { className: 'tb-masthead' },
            h('div', { className: 'tb-brand' },
              h('span', { className: 'tb-mark' }, icon('inbox', 20)), h('h1', null, displayName)),
            h('nav', { 'aria-label': displayName + '导航' },
              [['list', '资讯'], ['topics', '关注'], ['runs', '查找记录'], ['settings', '设置']].map(([id, label]) => button(label, () => {
                setPage(id)
                setMessage('')
              }, { key: id, 'aria-current': page === id ? 'page' : undefined }))),
            status.active && h('span', { role: 'status', className: 'tb-meta tb-active' },
              '正在查找资讯' + (status.pending ? ' · 排队 ' + status.pending + ' 条关注' : ''))),
          page === 'list' && articleToolbar),
        message && h('p', { role: 'status', className: 'tb-notice' }, message),
        status.issue && h('p', { role: 'alert', className: 'tb-notice' }, status.issue),
        status.modelIssueRun && page !== 'runs' && h('div', { className: 'tb-notice tb-row' },
          h('p', { role: 'status' }, '有关注查找失败，可查看原因并重试。'),
          button('查看查找记录', () => {
            setOpenRuns((ids) => ids.includes(status.modelIssueRun) ? ids : [...ids, status.modelIssueRun])
            setPage('runs')
          })),
        status.biliEnabled && status.account === 'disconnected' &&
          h('p', { className: 'tb-notice' }, 'B 站需要重新登录。 ', button('打开设置', () => setPage('settings'))),
        memoryLines > 200 && memoryLines !== ignoredMemoryLines && memoryLines !== closedMemoryLines &&
          h('div', { className: 'tb-notice tb-row tb-memory-reminder' },
            h('p', { id: 'tb-memory-reminder-message', role: 'status' }, status.memory.running ? '正在整理记忆…'
              : status.memory.queued ? '本次查找结束后会开始整理记忆。'
                : `记忆已超过 200 行（当前 ${memoryLines} 行）。可以整理并合并重复内容。`),
            h('div', { className: 'tb-row' },
              button('整理记忆', () => perform(async () => {
                const result = await request('/memory/tidy', {})
                setStatus((current) => ({ ...current, memory: { ...current.memory, ...result } }))
                setRevision((value) => value + 1)
              }), { disabled: busy || status.memory.running || status.memory.queued, 'aria-describedby': 'tb-memory-reminder-message' }),
              button('忽略', () => {
                window.localStorage.setItem(ignoredMemoryLinesKey, String(memoryLines))
                setIgnoredMemoryLines(memoryLines)
              }),
              button('×', () => setClosedMemoryLines(memoryLines), { className: 'tb-memory-close', 'aria-label': '关闭记忆整理提醒' }))),
        page === 'list' ? list : page === 'topics' ? subscriptions() : page === 'runs' ? history() : settings(),
        h('div', { role: 'status', className: 'tb-save-toast' }, page === 'topics' && topicSaved &&
          h('p', { className: 'tb-notice' }, '关注已保存')),
        h('dialog', { ref: rssDialog, className: 'tb-dialog', 'aria-labelledby': 'tb-add-rss-title' },
          h('div', { className: 'tb-stack' },
            h('h2', { id: 'tb-add-rss-title' }, '选择 RSS / Atom 订阅'),
            rssSubscriptions?.length > 0
              ? h('div', { className: 'tb-rss-options' }, rssSubscriptions.map(({ id, name, url }, index) =>
                h('label', { key: id, title: url }, h('input', { type: 'checkbox', autoFocus: index === 0,
                  checked: rssSelection.includes(id),
                  disabled: !rssSelection.includes(id) && rssSelection.length >= 50,
                  onChange: (event) => {
                    const checked = event.target.checked
                    setRssSelection((ids) => checked ? [...ids, id] : ids.filter((value) => value !== id))
                  } }), ' ', name)))
              : h('p', { className: 'tb-meta' }, '请先在设置中添加订阅。'),
            rssSelection.length >= 50 &&
              h('p', { className: 'tb-meta' }, '每条关注最多选择 50 个订阅。'),
            h('div', { className: 'tb-row tb-dialog-actions' },
              button('管理订阅', () => {
                rssDialog.current.close()
                setPage('settings')
              }),
              button('取消', () => rssDialog.current.close(), { autoFocus: !rssSubscriptions?.length }),
              button('应用', () => {
                const ids = rssSubscriptions.filter(({ id }) => rssSelection.includes(id)).map(({ id }) => id)
                setEdit((current) => ({ ...current, rssIds: ids }))
                rssDialog.current.close()
              }, { disabled: !rssSubscriptions?.length, 'data-primary': true })))),
        h('dialog', { ref: collectionPromptDialog, className: 'tb-dialog', 'aria-labelledby': 'tb-prompt-reset-title',
          'aria-describedby': 'tb-prompt-reset-description' },
          h('h2', { id: 'tb-prompt-reset-title' }, '恢复默认搜索策略'),
          h('p', { id: 'tb-prompt-reset-description' }, '自定义搜索策略文件将被移除。下次查找会使用插件内置的策略。'),
          h('div', { className: 'tb-row tb-dialog-actions' },
            button('取消', () => collectionPromptDialog.current.close(), { autoFocus: true }),
            button('确认恢复', () => {
              collectionPromptDialog.current.close()
              perform(async () => {
                await request('/collection-prompt/reset', {})
                setMessage('已恢复默认搜索策略，下次查找生效。')
              })
            }, { className: 'tb-danger' }))),
        h('dialog', { ref: dialog, className: 'tb-dialog', 'aria-labelledby': 'tb-delete-title', 'aria-describedby': 'tb-delete-description',
          onCancel: (event) => { if (busy) event.preventDefault() }, onClose: () => setConfirmation(null) },
          confirmation && h('div', null,
            h('h2', { id: 'tb-delete-title' }, '删除' + deletionType[confirmation.page][1]),
            h('p', { id: 'tb-delete-description' }, confirmation.title
              ? '确定删除「' + confirmation.title + '」？'
              : '确定删除所选的 ' + confirmation.ids.length + ' 条' + deletionType[confirmation.page][1] + '？',
            confirmation.page === 'rss' && '删除后会从所有关注中移除此订阅。如果移除后某条关注没有来源，该关注将暂停定时查找。'),
            deleteError && h('p', { role: 'alert' }, deleteError),
            h('div', { className: 'tb-row tb-dialog-actions' },
              button('取消', () => dialog.current.close(), { autoFocus: true, disabled: busy }),
              button(busy ? '正在删除…' : '确认删除', deleteConfirmed, { className: 'tb-danger', disabled: busy }))))))
    }

    return {
      inject: ['slots', 'layout'],
      apply(ctx) {
        const slots = ctx.get('slots')
        ctx.effect(() => {
          const sheet = document.createElement('link')
          sheet.rel = 'stylesheet'
          sheet.href = api + '/client.css'
          document.head.append(sheet)
          return () => sheet.remove()
        }, '资讯页样式')
        slots.inject('sidebar.panellist', () => slots.register(
          { name: 'sidebar.panellist', id: panel, label: displayName, order: 6 }, () => h(Entry)))
        slots.inject('main', () => slots.register({ name: 'main', key: panel }, () => h(Page)))
      },
    }
  },
})

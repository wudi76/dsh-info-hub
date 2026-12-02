import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

export function contentKeys({ origin, id, url, entryId, source }) {
  const keys = []
  let bv = origin === 'bili' ? id : undefined
  try {
    const address = new URL(url)
    if (address.hostname === 'bilibili.com' || address.hostname.endsWith('.bilibili.com')) {
      bv ||= /^\/video\/(BV[\dA-Za-z]{10})(?:\/|$)/.exec(address.pathname)?.[1]
    }
    if (address.protocol === 'https:' || address.protocol === 'http:') {
      address.hash = ''
      for (const name of [...address.searchParams.keys()]) {
        if (/^utm_/i.test(name)) address.searchParams.delete(name)
      }
      // 用同一种编码表示查询参数，保留参数的值及原有顺序。
      address.search = address.searchParams.toString()
      keys.push('url:' + address.href)
    }
  } catch { /* 保留其他可验证的来源标识。 */ }
  if (/^BV[\dA-Za-z]{10}$/.test(bv)) keys.push('bili:' + bv)
  if (entryId && source?.key) keys.push('feed:' + JSON.stringify([source.key, entryId]))
  return keys
}

export function openStore(file) {
  const db = new DatabaseSync(file)
  db.exec('PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 3000; PRAGMA journal_mode = WAL;')
  try {
    db.exec('BEGIN IMMEDIATE')
    const version = db.prepare('PRAGMA user_version').get().user_version
    if (version > 7) throw new Error('资讯数据库版本高于当前插件支持的版本')
    if (version === 0) db.exec(`
    CREATE TABLE IF NOT EXISTS topics (
      id TEXT PRIMARY KEY, config TEXT NOT NULL, next_run INTEGER NOT NULL
    );
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT, origin TEXT NOT NULL, source_id TEXT NOT NULL,
      title TEXT NOT NULL, url TEXT NOT NULL, published INTEGER, collected INTEGER NOT NULL,
      summary TEXT NOT NULL, favorite INTEGER NOT NULL DEFAULT 0, unread INTEGER NOT NULL DEFAULT 0,
      UNIQUE (origin, source_id)
    );
    CREATE TABLE IF NOT EXISTS recommendations (
      article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      reason TEXT NOT NULL, PRIMARY KEY (article_id, topic_id)
    );
    CREATE INDEX IF NOT EXISTS recommendations_topic ON recommendations(topic_id, article_id);
    CREATE INDEX IF NOT EXISTS articles_collected ON articles(collected DESC, id DESC);
    CREATE TABLE IF NOT EXISTS progress (
      topic_id TEXT NOT NULL REFERENCES topics(id) ON DELETE CASCADE,
      source TEXT NOT NULL, last_run INTEGER NOT NULL, PRIMARY KEY (topic_id, source)
    );
    CREATE TABLE IF NOT EXISTS runs (
      id INTEGER PRIMARY KEY AUTOINCREMENT, started INTEGER NOT NULL, topic_id TEXT NOT NULL, info TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS preferences (key TEXT PRIMARY KEY, value TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS feed_entries (
      feed TEXT NOT NULL, entry_id TEXT NOT NULL,
      article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
      PRIMARY KEY (feed, entry_id)
    );
    CREATE INDEX IF NOT EXISTS feed_entries_article ON feed_entries(article_id);
    `)
    if (version < 2) db.exec(`
      ALTER TABLE recommendations ADD COLUMN recommended_at INTEGER;
      ALTER TABLE recommendations ADD COLUMN run_id INTEGER;
      ALTER TABLE recommendations ADD COLUMN rank INTEGER;
    `)
    if (version < 3) db.exec(`
      WITH previous_limits AS (
        SELECT id, json_extract(config, '$.limit') AS stored_limit,
          CASE json_extract(config, '$.analysisLimit')
            WHEN 30 THEN 60 ELSE json_extract(config, '$.analysisLimit')
          END AS screen_limit
        FROM topics WHERE json_type(config, '$.analysisLimit') = 'integer'
      )
      UPDATE topics SET config = json_remove(json_set(config,
        '$.screenLimit', screen_limit,
        '$.reviewLimit', MIN(screen_limit, MAX(12, stored_limit))
      ), '$.analysisLimit')
      FROM previous_limits WHERE topics.id = previous_limits.id;
      PRAGMA user_version = 3;
    `)
    if (version < 4) {
      db.exec('CREATE TABLE rss_subscriptions (id TEXT PRIMARY KEY, name TEXT NOT NULL, url TEXT NOT NULL UNIQUE)')
      const existing = new Map()
      const insert = db.prepare('INSERT INTO rss_subscriptions VALUES (?, ?, ?)')
      const update = db.prepare('UPDATE topics SET config = ? WHERE id = ?')
      for (const { id, config } of db.prepare('SELECT id, config FROM topics ORDER BY rowid').all()) {
        const { feeds = [], ...topic } = JSON.parse(config)
        const rssIds = feeds.map((url) => {
          if (!existing.has(url)) {
            const subscriptionId = randomUUID()
            const address = new URL(url)
            const name = (address.host + (address.pathname === '/' ? '' : address.pathname)).slice(0, 100)
            insert.run(subscriptionId, name, url)
            existing.set(url, subscriptionId)
          }
          return existing.get(url)
        })
        update.run(JSON.stringify({ ...topic, rss: rssIds.length > 0, rssIds }), id)
      }
      db.exec('PRAGMA user_version = 4')
    }
    if (version < 5) {
      const update = db.prepare('UPDATE topics SET config = ? WHERE id = ?')
      for (const { id, config } of db.prepare('SELECT id, config FROM topics').all()) {
        const { criteria = '', keywords = [], ...topic } = JSON.parse(config)
        const leads = keywords.length ? '可参考的搜索线索：' + keywords.join('、') : ''
        const prompt = [topic.prompt ?? criteria, leads].filter(Boolean).join('\n\n')
        update.run(JSON.stringify({ ...topic, prompt }), id)
      }
      db.exec('PRAGMA user_version = 5')
    }
    if (version < 6) {
      db.exec(`
        CREATE TABLE article_keys (
          key TEXT NOT NULL, article_id INTEGER NOT NULL REFERENCES articles(id) ON DELETE CASCADE,
          PRIMARY KEY (key, article_id)
        );
        CREATE INDEX article_keys_article ON article_keys(article_id);
      `)
      const insert = db.prepare('INSERT OR IGNORE INTO article_keys VALUES (?, ?)')
      for (const { id, origin, source_id, url } of db.prepare('SELECT id, origin, source_id, url FROM articles').iterate()) {
        for (const key of contentKeys({ origin, id: source_id, url })) insert.run(key, id)
      }
      for (const { feed, entry_id, article_id } of db.prepare('SELECT * FROM feed_entries').iterate()) {
        for (const key of contentKeys({ entryId: entry_id, source: { key: feed } })) insert.run(key, article_id)
      }
      db.exec('PRAGMA user_version = 6')
    }
    if (version < 7) db.exec(`
      CREATE TABLE article_feedback (
        id INTEGER PRIMARY KEY AUTOINCREMENT, article_id INTEGER NOT NULL,
        created INTEGER NOT NULL, value INTEGER NOT NULL, reason TEXT NOT NULL,
        favorite INTEGER NOT NULL, context TEXT NOT NULL
      );
      CREATE INDEX article_feedback_article ON article_feedback(article_id, id DESC);
      CREATE TABLE memory_experiences (run_id INTEGER PRIMARY KEY, entries TEXT NOT NULL);
      CREATE TABLE memory_runs (
        id INTEGER PRIMARY KEY, started INTEGER NOT NULL, trigger TEXT NOT NULL,
        summary TEXT NOT NULL, ok INTEGER NOT NULL
      );
      INSERT INTO article_feedback(article_id, created, value, reason, favorite, context)
        SELECT a.id, a.collected, 0, '', 1, json_object('title', a.title, 'url', a.url, 'topics',
          (SELECT json_group_array(json_object('name', json_extract(t.config, '$.name'), 'reason', r.reason))
           FROM recommendations r JOIN topics t ON t.id = r.topic_id WHERE r.article_id = a.id))
        FROM articles a WHERE a.favorite = 1;
      PRAGMA user_version = 7;
    `)
    db.exec('COMMIT')
  } catch (error) {
    db.close()
    throw error
  }

  const query = (sql, ...params) => db.prepare(sql).all(...params)
  const get = (sql, ...params) => db.prepare(sql).get(...params)
  const run = (sql, ...params) => db.prepare(sql).run(...params)
  const matchingArticles = db.prepare(`
    SELECT DISTINCT article_id FROM article_keys WHERE key IN (SELECT value FROM json_each(?)) ORDER BY article_id
  `)
  const articleKeys = db.prepare('SELECT key FROM article_keys WHERE article_id = ?')
  const articleTopics = db.prepare(`
    SELECT t.id, json_extract(t.config, '$.name') AS name FROM recommendations r
    JOIN topics t ON t.id = r.topic_id WHERE r.article_id = ? ORDER BY t.id
  `)
  function transaction(task) {
    db.exec('BEGIN IMMEDIATE')
    try {
      const value = task()
      db.exec('COMMIT')
      return value
    } catch (error) {
      db.exec('ROLLBACK')
      throw error
    }
  }

  function setting(key) {
    return get('SELECT value FROM preferences WHERE key = ?', key)?.value || ''
  }

  function set(key, value) {
    run(`INSERT INTO preferences VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value`, key, value)
  }

  function recordFeedback(id, change) {
    return transaction(() => {
      const article = get('SELECT title, url, favorite FROM articles WHERE id = ?', id)
      if (!article) return
      const previous = get('SELECT value, reason FROM article_feedback WHERE article_id = ? ORDER BY id DESC LIMIT 1', id)
      const value = change.value ?? previous?.value ?? 0
      const reason = value === 0 ? '' : change.reason ?? (value === previous?.value ? previous.reason : '')
      const favorite = change.favorite ?? article.favorite
      if (value === (previous?.value ?? 0) && reason === (previous?.reason ?? '') && favorite === article.favorite) {
        return { value, reason, favorite }
      }
      const topics = query(`SELECT json_extract(t.config, '$.name') AS name, r.reason
        FROM recommendations r JOIN topics t ON t.id = r.topic_id WHERE r.article_id = ? ORDER BY t.rowid`, id)
      run(`INSERT INTO article_feedback(article_id, created, value, reason, favorite, context) VALUES (?, ?, ?, ?, ?, ?)`,
        id, Date.now(), value, reason, favorite, JSON.stringify({ title: article.title, url: article.url, topics }))
      if (favorite !== article.favorite) run('UPDATE articles SET favorite = ? WHERE id = ?', favorite, id)
      return { value, reason, favorite }
    })
  }

  return {
    rssSubscriptions: () => query('SELECT id, name, url FROM rss_subscriptions ORDER BY rowid'),
    saveRssSubscription({ id, name, url }) {
      run(`INSERT INTO rss_subscriptions VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE
        SET name = excluded.name, url = excluded.url`, id, name, url)
    },
    deleteRssSubscription(id) {
      transaction(() => {
        for (const { id: topicId, config } of query('SELECT id, config FROM topics')) {
          const topic = JSON.parse(config)
          if (!topic.rssIds.includes(id)) continue
          topic.rssIds = topic.rssIds.filter((rssId) => rssId !== id)
          if (!topic.rssIds.length) topic.rss = false
          if (!topic.rss && !topic.bili && !topic.web && !topic.zhihu) topic.enabled = false
          run('UPDATE topics SET config = ? WHERE id = ?', JSON.stringify(topic), topicId)
        }
        run('DELETE FROM rss_subscriptions WHERE id = ?', id)
      })
    },
    topics: () => query('SELECT * FROM topics ORDER BY rowid').map(({ id, config, next_run }) =>
      ({ ...JSON.parse(config), id, nextRun: next_run })),
    saveTopic(topic, nextRun) {
      run(`INSERT INTO topics VALUES (?, ?, ?) ON CONFLICT(id) DO UPDATE
        SET config = excluded.config, next_run = excluded.next_run`, topic.id, JSON.stringify(topic), nextRun)
    },
    deleteTopic(id) { run('DELETE FROM topics WHERE id = ?', id) },
    deleteTopics(ids) { transaction(() => { for (const id of ids) run('DELETE FROM topics WHERE id = ?', id) }) },
    lastRun(id, source) {
      return get('SELECT last_run FROM progress WHERE topic_id = ? AND source = ?', id, source)?.last_run
    },
    matchArticles(keys) {
      return matchingArticles.all(JSON.stringify(keys)).map(({ article_id: id }) => ({
        id, keys: articleKeys.all(id).map(({ key }) => key), topics: articleTopics.all(id),
      }))
    },
    saveRun(topic, start, info, results, sources, automated, nextRun, { resolveContent, checkDeadline, experiences = [] } = {}) {
      return transaction(() => {
        checkDeadline?.()
        const matches = results.map((item) => resolveContent(item))
        const selected = new Set(results.map(({ candidateId }) => candidateId))
        const conflicts = results.flatMap(({ candidateId }, index) => {
          const { sameCandidates, articles } = matches[index]
          const duplicates = sameCandidates.filter((id) => id !== candidateId && selected.has(id))
          const history = articles.filter(({ topics }) => topics.some(({ id }) => id === topic.id))
          return duplicates.length || history.length
            ? [{ id: candidateId, duplicates, history: history.map(({ id, topics }) => ({ articleId: id, topics })) }]
            : []
        })
        if (conflicts.length) return { conflicts }
        const { lastInsertRowid: runId } = run('INSERT INTO runs(started, topic_id, info) VALUES (?, ?, ?)',
          start, topic.id, JSON.stringify(info))
        const collected = Date.now()
        for (const [index, item] of results.entries()) {
          const { articles, keys } = matches[index]
          let articleId = articles[0]?.id
          if (articleId === undefined) {
            const added = run(`INSERT INTO articles(origin, source_id, title, url, published, collected, summary, unread)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
            item.origin, item.id, item.title, item.url, item.published, collected, '', Number(automated))
            articleId = added.lastInsertRowid
          }
          for (const key of keys) run('INSERT OR IGNORE INTO article_keys VALUES (?, ?)', key, articleId)
          if (item.entryId) run('INSERT OR IGNORE INTO feed_entries VALUES (?, ?, ?)', item.source.key, item.entryId, articleId)
          run(`INSERT INTO recommendations(article_id, topic_id, reason, recommended_at, run_id, rank)
            VALUES (?, ?, ?, ?, ?, ?)`, articleId, topic.id, item.reason, collected, runId, index + 1)
        }
        for (const source of sources) {
          run(`INSERT INTO progress VALUES (?, ?, ?) ON CONFLICT(topic_id, source)
            DO UPDATE SET last_run = excluded.last_run`, topic.id, source, start)
        }
        if (nextRun) run('UPDATE topics SET next_run = ? WHERE id = ? AND next_run = ?',
          nextRun, topic.id, topic.nextRun)
        if (experiences.length) run('INSERT INTO memory_experiences VALUES (?, ?)', runId, JSON.stringify(experiences))
        run('DELETE FROM runs WHERE started < ?', Date.now() - 30 * 86400000)
        checkDeadline?.()
        return { runId }
      })
    },
    pruneRuns() { run('DELETE FROM runs WHERE started < ?', Date.now() - 30 * 86400000) },
    deleteRuns(ids) { transaction(() => { for (const id of ids) run('DELETE FROM runs WHERE id = ?', id) }) },
    recentRuns(before = Number.MAX_SAFE_INTEGER) {
      return query('SELECT * FROM runs WHERE started >= ? AND id < ? ORDER BY id DESC LIMIT 40', Date.now() - 30 * 86400000, before)
        .map(({ id, started, info, topic_id }) => ({ ...JSON.parse(info), id, started, topicId: topic_id }))
    },
    list({ topic, origin, favorite, feedback, before }) {
      const params = []
      if (topic) params.push(topic)
      const filters = []
      if (favorite) filters.push('a.favorite = 1')
      if (origin) {
        filters.push('a.origin = ?')
        params.push(origin)
      }
      if (feedback !== undefined) {
        filters.push('(SELECT value FROM article_feedback WHERE article_id = a.id ORDER BY id DESC LIMIT 1) = ?')
        params.push(feedback)
      }
      if (before) params.push(before[0], before[1], -before[2], before[3])
      return query(`WITH listed AS (
        SELECT a.id, a.origin, a.source_id, a.title, a.url, a.published, a.favorite, a.unread,
          ${topic ? 'COALESCE(r.recommended_at, a.collected)' : 'a.collected'} AS collected,
          COALESCE(r.run_id, 0) AS runId, COALESCE(r.rank, 0) AS rank,
          COALESCE(batch.started, r.recommended_at, a.collected) AS runStarted,
          json_extract(batch.info, '$.trigger') AS runTrigger,
          COALESCE(json_extract(batch.info, '$.topic'), json_extract(t.config, '$.name')) AS runTopic
        FROM articles a
        ${topic ? 'JOIN recommendations r ON r.article_id = a.id AND r.topic_id = ?'
          : `LEFT JOIN recommendations r ON r.rowid = (
            SELECT MIN(first.rowid) FROM recommendations first WHERE first.article_id = a.id
              AND COALESCE(first.recommended_at, a.collected) = a.collected
          )`}
        LEFT JOIN runs batch ON batch.id = r.run_id
        LEFT JOIN topics t ON t.id = r.topic_id
        ${filters.length ? 'WHERE ' + filters.join(' AND ') : ''}
      )
      SELECT * FROM listed
      ${before ? 'WHERE (collected, runId, -rank, id) < (?, ?, ?, ?)' : ''}
      ORDER BY collected DESC, runId DESC, rank ASC, id DESC LIMIT 40`, ...params)
        .map((article) => ({
          ...article, feedback: get('SELECT value, reason FROM article_feedback WHERE article_id = ? ORDER BY id DESC LIMIT 1', article.id),
          recommendations: query(`SELECT r.topic_id AS id, json_extract(t.config, '$.name') AS name, r.reason
            FROM recommendations r JOIN topics t ON r.topic_id = t.id WHERE r.article_id = ? ORDER BY t.rowid`, article.id),
        }))
    },
    favorite(id, value) { return recordFeedback(id, { favorite: Number(value) }) },
    feedback(id, value, reason) { return recordFeedback(id, { value, reason }) },
    memoryFeedback(after) {
      return query(`WITH changed AS (
        SELECT article_id, MAX(id) AS id FROM article_feedback WHERE id > ? GROUP BY article_id
      )
      SELECT current.*, previous.value AS previous_value, previous.reason AS previous_reason,
        previous.favorite AS previous_favorite
      FROM changed JOIN article_feedback current ON current.id = changed.id
      LEFT JOIN article_feedback previous ON previous.id = (
        SELECT id FROM article_feedback WHERE article_id = current.article_id AND id <= ? ORDER BY id DESC LIMIT 1
      ) ORDER BY current.id`, after, after)
    },
    pendingExperiences: () => query('SELECT run_id, entries FROM memory_experiences ORDER BY run_id'),
    latestMemoryRun: () => get('SELECT MAX(id) AS id FROM memory_runs').id,
    recentMemoryRuns: () => query('SELECT id, started, trigger, summary, ok FROM memory_runs ORDER BY id DESC'),
    finishMemoryWrite(write) {
      transaction(() => {
        if (write.experiencesThrough !== undefined) {
          run('DELETE FROM memory_experiences WHERE run_id <= ?', write.experiencesThrough)
          set('memoryExperienceThrough', String(write.experiencesThrough))
        }
        if (write.result) {
          const { started, trigger, summary, feedbackThrough, experienceThrough, scheduledFor } = write.result
          run('INSERT INTO memory_runs(started, trigger, summary, ok) VALUES (?, ?, ?, 1)', started, trigger, summary)
          set('memoryFeedbackThrough', String(feedbackThrough))
          set('memoryTidiedExperienceThrough', String(experienceThrough))
          if (scheduledFor !== undefined) set('memoryScheduledFor', String(scheduledFor))
        }
        run("DELETE FROM preferences WHERE key = 'memoryWrite'")
      })
    },
    failMemoryRun(started, trigger, summary, scheduledFor) {
      transaction(() => {
        run('INSERT INTO memory_runs(started, trigger, summary, ok) VALUES (?, ?, ?, 0)', started, trigger, summary)
        if (scheduledFor !== undefined) set('memoryScheduledFor', String(scheduledFor))
      })
    },
    deleteArticles(ids) { transaction(() => { for (const id of ids) run('DELETE FROM articles WHERE id = ?', id) }) },
    unread: () => Boolean(get('SELECT 1 FROM articles WHERE unread = 1 LIMIT 1')),
    newestId: () => get('SELECT MAX(id) AS id FROM articles').id || 0,
    clearUnread(through) { run('UPDATE articles SET unread = 0 WHERE unread = 1 AND id <= ?', through) },
    setting,
    saveSchedule(enabled, time, nextRun) {
      transaction(() => {
        if (!setting('scheduleTime')) run("UPDATE topics SET config = json_remove(config, '$.interval')")
        set('scheduleEnabled', enabled ? '1' : '0')
        set('scheduleTime', time)
        if (nextRun !== undefined) run('UPDATE topics SET next_run = ?', nextRun)
      })
    },
    set,
    close() { db.close() },
  }
}

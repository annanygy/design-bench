// D1 owns the cutoff clock. Check it in each write, not just when rendering the form.
const NOW = "CAST(round((julianday('now') - 2440587.5) * 86400000) AS INTEGER)";
// Keep the stored phase open while paused so cutoff and exhibit access are unchanged.
export const effectivePhase = `CASE WHEN phase='open' AND deadline<=${NOW} THEN 'closed'
    WHEN phase='open' AND paused=1 THEN 'paused' ELSE phase END`;
const OPEN = `(${effectivePhase})='open'`;
const PHASE = `SELECT ${effectivePhase} AS phase FROM events WHERE id=?`;
const THRESHOLD = 5;

function fail(status, message) {
  throw Object.assign(new Error(message), {status});
}

export function requireOpen(phase) {
  if (phase === 'paused') fail(409, '投票已暂停，本次未提交。请稍后刷新重试');
  if (phase !== 'open') fail(409, '本轮已封票，无法修改评分');
}

function fields(value, names) {
  if (!value || typeof value !== 'object' || Array.isArray(value) ||
      Object.keys(value).length !== names.length || !names.every(k => Object.hasOwn(value, k))) {
    fail(400, '提交字段不完整或含未知字段');
  }
}

function checkRating(body, entries) {
  fields(body, ['id', 'mode', 'score', 'parts', 'memo', 'device']);
  const {id, mode, score, parts, memo, device} = body;
  if (!entries.some(e => e.id === id)) fail(400, '未知作品');
  if (!Number.isInteger(score) || score < 0 || score > 20) fail(400, '总分须为 0 到 20 的整数');
  if (mode === 'split') {
    if (!Array.isArray(parts) || parts.length !== 4 ||
        !parts.every(x => Number.isInteger(x) && x >= 0 && x <= 5) ||
        parts.reduce((a, b) => a + b, 0) !== score) {
      fail(400, '四项须为 0 到 5 的整数，总分须与分项合计一致');
    }
  } else if (mode !== 'direct' || parts !== null) fail(400, '打分方式与分项不符');
  if (!['desktop', 'mobile'].includes(device)) fail(400, '无效的预览设备');
  if (typeof memo !== 'string' || [...memo].length > 500 || /[\0\uD800-\uDFFF]/u.test(memo)) {
    fail(400, '评语须为不超过 500 字的文本');
  }
}

// Derive a reproducible deck from a server-issued identity and the frozen roster.
// Browsing is read-only. Independent digest blocks keep draft IDs separate from the shuffle.
async function deck(eventId, viewer, entries) {
  const encoder = new TextEncoder();
  const digest = async domain => new Uint8Array(await crypto.subtle.digest(
    'SHA-256', encoder.encode(JSON.stringify([domain, eventId, viewer]))));
  const pairs = entries.flatMap((e, i) => entries.slice(i+1).map(f => [e.id, f.id]));
  // One 16-bit draw per item and one bit per pair for which side appears first.
  const blocks = Math.ceil((entries.length + pairs.length) / 16);
  const [draft, ...random] = await Promise.all([digest('draft'),
    ...Array.from({length:blocks}, (_, i) => digest(i))]);
  const draftKey = [...draft.slice(0,12)].map(x => x.toString(16).padStart(2,'0')).join('');
  const bytes = random.flatMap(b => [...b]);
  let cursor = 0;
  for (const list of [entries, pairs]) {
    for (let i=list.length-1; i>=0; i--) {
      const draw = bytes[cursor++] * 256 + bytes[cursor++];
      const j = Math.floor((draw >>> 1) * (i+1) / 32768);
      [list[i], list[j]] = [list[j], list[i]];
      if (list === pairs && (draw & 1)) list[i].reverse();
    }
  }
  return {draftKey, pairs};
}

function ballot(db, id, viewer, action, body, entries, pair) {
  if (action === 'rating') {
    checkRating(body, entries);
    const {id:entry, mode, score, parts, memo, device} = body;
    return db.prepare(`
      INSERT INTO ratings (event_id,viewer,entry_id,mode,score,parts,memo,device,created,updated)
      SELECT event_id, ?, entries.id, ?, ?, ?, ?, ?, ${NOW}, ${NOW}
      FROM entries JOIN events ON events.id=entries.event_id
      WHERE event_id=? AND entries.id=? AND status='approved' AND ${OPEN}
      ON CONFLICT(event_id,viewer,entry_id) DO UPDATE SET
        mode=excluded.mode, score=excluded.score, parts=excluded.parts,
        memo=excluded.memo, device=excluded.device, updated=excluded.updated
      WHERE (mode,score,parts,memo,device) IS NOT
            (excluded.mode,excluded.score,excluded.parts,excluded.memo,excluded.device)`)
      .bind(viewer, mode, score, parts && JSON.stringify(parts), memo, device, id, entry);
  }
  if (action !== 'quick') fail(400, '未知投票方式');
  fields(body, ['pair', 'choice']);
  const {choice} = body;
  if (!['left','right','both','tie','skip'].includes(choice)) fail(400, '无效的快评选项');
  if (!pair || !Array.isArray(body.pair) || body.pair.length !== 2 ||
      !pair.every((key, i) => key === body.pair[i])) fail(409, '配对已更新，请刷新后继续');
  const [a,b] = [...pair].sort();
  const outcome = choice === 'left' ? pair[0] : choice === 'right' ? pair[1] : choice;
  return db.prepare(`
    INSERT INTO matches (event_id,viewer,a,b,outcome,created)
    SELECT id, ?, ?, ?, ?, ${NOW} FROM events WHERE id=? AND ${OPEN}
      AND (SELECT count(*) FROM entries WHERE event_id=events.id
           AND status='approved' AND id IN (?,?))=2
    ON CONFLICT(event_id,viewer,a,b) DO NOTHING`).bind(viewer, a, b, outcome, id, a, b);
}

export async function voteState(db, event, viewer, action='state', body=null) {
  if (typeof viewer !== 'string' || !/^[0-9a-f]{64}$/.test(viewer)) fail(401, '匿名会话已失效，请刷新');
  const {id} = event;
  const queries = [
    db.prepare(PHASE).bind(id),
    db.prepare('SELECT entry_id,mode,score,parts,memo,device FROM ratings WHERE event_id=? AND viewer=?')
      .bind(id, viewer),
    db.prepare('SELECT a,b,outcome FROM matches WHERE event_id=? AND viewer=? ORDER BY rowid')
      .bind(id, viewer)
  ];
  let [status, deep, history, roster] = await db.batch([...queries,
    db.prepare(`SELECT id,chapters,layouts,ext FROM entries
                WHERE event_id=? AND status='approved' ORDER BY id`).bind(id)]);
  let phase = status.results[0]?.phase;
  if (!phase || phase === 'draft') fail(404, '评测尚未开放');
  if (roster.results.length < 2 || roster.results.length > 20) fail(409, '评测作品数量异常');
  const entries = roster.results.map(({id, chapters, layouts, ext}) =>
    ({id, chapters:JSON.parse(chapters), layouts:JSON.parse(layouts), ext}));
  const {draftKey, pairs} = await deck(id, viewer, entries);
  // The roster cannot change after opening and every submission consumes exactly one pair.
  if (action !== 'state') {
    requireOpen(phase);
    const vote = ballot(db, id, viewer, action, body, entries, pairs[history.results.length]);
    const [,write,latest,ratings,matches] = await db.batch([
      db.prepare(`INSERT INTO voters(event_id,viewer) SELECT id,? FROM events
                  WHERE id=? AND ${OPEN} ON CONFLICT(event_id,viewer) DO NOTHING`).bind(viewer, id),
      vote, ...queries
    ]);
    phase = latest.results[0]?.phase;
    if (!write.meta.changes) {
      requireOpen(phase);
      if (action==='quick') fail(409, '配对已更新，请刷新后继续');
      // Only acknowledge an unchanged retry when this same batch confirms its contents.
      const saved=ratings.results.find(r=>r.entry_id===body.id);
      if (!saved || saved.mode!==body.mode || saved.score!==body.score ||
          saved.parts!==(body.parts && JSON.stringify(body.parts)) ||
          saved.memo!==body.memo || saved.device!==body.device) {
        fail(409, '评分未保存，请刷新后重试');
      }
    }
    deep = ratings;
    history = matches;
  }
  const quickHistory = history.results;
  const skipped = quickHistory.filter(m => m.outcome === 'skip').length;
  const ratings = Object.fromEntries(deep.results.map(({entry_id, parts, ...row}) =>
    [entry_id, {...row, parts:parts && JSON.parse(parts)}]));
  const revealed = phase === 'revealed';
  return {
    phase, threshold:THRESHOLD, draftKey, entries, ratings,
    pair:phase === 'open' ? pairs[quickHistory.length] ?? null : null,
    quickCount:quickHistory.length-skipped, skipped, quickHistory,
    results:revealed ? published((await statistics(db, event)).results) : null,
    quickAgreement:revealed ? await agreement(db, id, viewer) : null
  };
}

function agreement(db, id, viewer) {
  return db.prepare(`
    WITH comparisons AS (
      SELECT own.a, own.b, sum(other.outcome=own.outcome) AS same, count(*) AS votes
      FROM matches own JOIN matches other
        ON own.event_id=other.event_id AND own.a=other.a AND own.b=other.b
      JOIN voters v ON other.event_id=v.event_id AND other.viewer=v.viewer
      WHERE own.event_id=? AND own.viewer=? AND other.viewer<>own.viewer AND v.excluded=0
        AND own.outcome IN (own.a, own.b) AND other.outcome IN (own.a,own.b)
      GROUP BY own.a, own.b
    )
    SELECT count(*) AS compared, count(*) FILTER (WHERE same*2>votes) AS agreed
    FROM comparisons WHERE votes>=? AND same*2<>votes`).bind(id, viewer, THRESHOLD).first();
}

export async function statistics(db, event) {
  const {id} = event;
  const [status, roster, scores, preferences, deep, quick] = await db.batch([
    db.prepare(PHASE).bind(id),
    db.prepare(`SELECT id,name,parts,memo,baseline FROM entries
                WHERE event_id=? AND status='approved' ORDER BY id`).bind(id),
    db.prepare(`SELECT entry_id, count(*) AS n, avg(score) AS mean, min(score) AS low, max(score) AS high
                FROM ratings JOIN voters USING(event_id,viewer)
                WHERE event_id=? AND excluded=0 GROUP BY entry_id`).bind(id),
    db.prepare(`
      WITH valid AS (
        SELECT a,b,viewer,outcome FROM matches JOIN voters USING(event_id,viewer)
        WHERE event_id=? AND excluded=0 AND outcome<>'skip'
      ), ballots AS (
        SELECT a AS entry_id,viewer,outcome FROM valid
        UNION ALL SELECT b,viewer,outcome FROM valid
      )
      SELECT entry_id, count(DISTINCT viewer) AS voters, sum(outcome=entry_id) AS wins,
             sum(outcome IN ('both','tie')) AS ties, sum(outcome='both') AS both, count(*) AS n
      FROM ballots GROUP BY entry_id`).bind(id),
    db.prepare(`SELECT count(*) AS deepCount, count(DISTINCT viewer) AS deepVoters
                FROM ratings JOIN voters USING(event_id,viewer) WHERE event_id=? AND excluded=0`).bind(id),
    db.prepare(`SELECT count(*) FILTER (WHERE outcome<>'skip') AS quickCount,
                       count(DISTINCT viewer) FILTER (WHERE outcome<>'skip') AS quickVoters,
                       count(*) FILTER (WHERE outcome='skip') AS skipped
                FROM matches JOIN voters USING(event_id,viewer) WHERE event_id=? AND excluded=0`).bind(id)
  ]);
  const phase = status.results[0]?.phase;
  if (!phase) fail(404, '找不到评测');
  const results = Object.fromEntries(roster.results.map(e => {
    const score = scores.results.find(r => r.entry_id === e.id);
    const pref = preferences.results.find(r => r.entry_id === e.id);
    const parts = JSON.parse(e.parts);
    return [e.id, {
      name:e.name, parts, score:parts.reduce((a,b) => a+b, 0), memo:e.memo, baseline:!!e.baseline,
      count:score?.n ?? 0, mean:score?.mean ?? null, low:score?.low ?? null, high:score?.high ?? null,
      quickVoters:pref?.voters ?? 0, wins:pref?.wins ?? 0, ties:pref?.ties ?? 0, both:pref?.both ?? 0,
      losses:pref ? pref.n-pref.wins-pref.ties : 0
    }];
  }));
  return {phase, threshold:THRESHOLD, ...deep.results[0], ...quick.results[0], results};
}

function published(results) {
  for (const row of Object.values(results)) {
    if (row.count < THRESHOLD) Object.assign(row, {low:null, high:null, mean:null});
    if (row.quickVoters < THRESHOLD) Object.assign(row, {wins:null, ties:null, both:null, losses:null});
  }
  return results;
}

export async function exportData(db, event) {
  const {phase, threshold, deepCount, deepVoters, quickCount, quickVoters, skipped, results} =
    await statistics(db, event);
  // Explicit allowlist. No private evaluation notes or per-viewer records.
  const summary = Object.fromEntries(Object.entries(published(results)).map(([id,r]) => [id,{
    count:r.count, mean:r.mean, low:r.low, high:r.high, quickVoters:r.quickVoters,
    wins:r.wins, losses:r.losses, ties:r.ties, both:r.both,
    ...(phase === 'revealed' ? {name:r.name, baseline:r.baseline, parts:r.parts, score:r.score} : {})
  }]));
  return {eventId:event.id, phase, threshold, deepCount, deepVoters, quickCount, quickVoters, skipped,
    results:summary};
}

export async function anomalies(db, event) {
  // Flag bursts anywhere in the history. Edits keep the original submission timestamp.
  const {results} = await db.prepare(`
    WITH q AS (
      SELECT viewer, created - lag(created,4) OVER (PARTITION BY viewer ORDER BY created) AS elapsed
      FROM matches WHERE event_id=? AND outcome<>'skip'
    ), d AS (
      SELECT viewer, score, created - lag(created,4) OVER (PARTITION BY viewer ORDER BY created) AS elapsed
      FROM ratings WHERE event_id=?
    ), quick AS (
      SELECT viewer, count(*) AS quickCount, min(elapsed)<=10000 AS fastQuick FROM q GROUP BY viewer
    ), deep AS (
      SELECT viewer, count(*) AS deepCount, min(elapsed)<=20000 AS fastDeep,
             count(*)>=5 AND min(score)=max(score) AS uniform FROM d GROUP BY viewer
    )
    SELECT review_id AS id, excluded, coalesce(quickCount,0) AS quickCount,
           coalesce(deepCount,0) AS deepCount, fastQuick, fastDeep, uniform
    FROM voters LEFT JOIN quick USING(viewer) LEFT JOIN deep USING(viewer)
    WHERE event_id=? AND (fastQuick OR fastDeep OR uniform OR excluded=1)
    ORDER BY excluded ASC, review_id`).bind(event.id, event.id, event.id).all();
  return results.map(({id, excluded, quickCount, deepCount, fastQuick, fastDeep, uniform}) => {
    const reasons = [];
    if (fastQuick) reasons.push('10 秒内至少 5 组有效快评');
    if (fastDeep) reasons.push('20 秒内至少 5 份深评');
    if (uniform) reasons.push('至少 5 份深评全部同分');
    return {id, reason:reasons.join('、') || '已人工排除', priority:reasons.length>=2,
      quickCount, deepCount, excluded:!!excluded};
  }).sort((a,b)=>a.excluded-b.excluded || b.priority-a.priority);
}

export async function moderate(db, event, id, excluded) {
  if (typeof id !== 'string' || !/^[0-9a-f]{24}$/.test(id) || typeof excluded !== 'boolean') {
    fail(400, '复核编号或状态无效');
  }
  const updated = await db.prepare(`
    UPDATE voters SET excluded=? WHERE event_id=? AND review_id=?
    AND EXISTS (SELECT 1 FROM events WHERE id=voters.event_id AND phase IN ('open','closed'))`)
    .bind(Number(excluded), event.id, id).run();
  if (!updated.meta.changes) fail(409, '复核记录不存在或本期已锁定');
  return {id, excluded};
}

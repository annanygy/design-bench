import {check, body, login, owner, json, random} from './security.js';
import {statistics, anomalies, moderate, exportData, effectivePhase as effective} from './voting.js';
import {upload, previewUrl} from './exhibits.js';

const NOW = "CAST(round((julianday('now') - 2440587.5)*86400000) AS INTEGER)";
const columns = `id,title,deadline,created,${effective} AS phase`;

export async function events(db, {all=false, only}={}) {
  const query = db.prepare(`SELECT ${columns} FROM events
    WHERE ${all?'1':"phase<>'draft'"} ${only?'AND id=?':''}
    ORDER BY ((${effective}) IN ('open','paused')) DESC,created DESC`);
  const {results} = await (only ? query.bind(only) : query).all();
  return results;
}

function fields(input) {
  const {title, deadline=null} = input;
  check(typeof title==='string' && title.trim().length>0 && title.length<=80,400,'活动名须为 1 到 80 个字符');
  check(deadline===null || (Number.isSafeInteger(deadline) && deadline>Date.now()
    && deadline<=Date.UTC(2100,0,1)),400,'请选择有效的未来截止时间');
  return [title.trim(),deadline];
}

async function transition(db,id,phase) {
  const guards = {
    open: `phase='draft' AND (deadline IS NULL OR deadline>${NOW})
      AND (SELECT count(*) FROM entries WHERE event_id=events.id AND status='approved') BETWEEN 2 AND 20
      AND NOT EXISTS (SELECT 1 FROM entries WHERE event_id=events.id AND status='pending')
      AND (SELECT count(*) FROM entries WHERE event_id=events.id AND baseline=1 AND status='approved')<=1`,
    closed: "phase='open'",
    revealed: `(${effective})='closed'`
  };
  check(typeof phase==='string' && Object.hasOwn(guards, phase),400,'无效阶段');
  const result = await db.prepare(`UPDATE events SET phase=?,paused=0 WHERE id=? AND ${guards[phase]}`)
    .bind(phase,id).run();
  check(result.meta.changes===1,409,phase==='open'
    ? '请确认活动仍为草稿、截止未到，已审核全部作品且至少通过两份，基线至多一份'
    : '阶段已变化，请刷新后重试。只有封票后才可揭晓');
}

async function report(db,event,format) {
  const data = await exportData(db,event);
  check(['csv','json'].includes(format),400,'不支持该导出格式');
  const csv = format==='csv';
  const rows = [['活动编号','阶段','匿名稿件编号','设计方法','AI 初评','深评人数','均分','最低','最高','快评人数','胜','平','负','都喜欢']];
  for (const [id,r] of Object.entries(data.results)) {
    rows.push([event.id,data.phase,id,r.name,r.score,r.count,r.mean,r.low,r.high,r.quickVoters,r.wins,r.ties,r.losses,r.both]);
  }
  const quote = v => {
    const value = String(v ?? '');
    return '"' + (/^\s*[=+@-]/.test(value)?"'":'') + value.replaceAll('"','""') + '"';
  };
  return new Response(csv ? '\ufeff'+rows.map(row=>row.map(quote).join(',')).join('\r\n') :
    JSON.stringify({...data,title:event.title,deadline:event.deadline},null,2), {headers:{
      'Content-Type':(csv?'text/csv':'application/json')+'; charset=utf-8',
      'Content-Disposition':`attachment; filename="DesignBench-${event.id}.${format}"`
    }});
}

export async function admin(ctx,url) {
  const {request,env} = ctx, db=env.DB;
  const post = request.method==='POST';
  const path = url.pathname.slice('/api/admin'.length);
  if (post && path==='/login') return login(ctx);
  const logout = post && path==='/logout';
  await owner(ctx,logout);
  if (logout) return json({ok:true});
  if (path==='/events') {
    if (!post) return json({events:await events(db,{all:true}),displayOrigin:env.DISPLAY_ORIGIN});
    const id = random(10);
    await db.prepare('INSERT INTO events (id,title,deadline,created) VALUES (?,?,?,?)')
      .bind(id,...fields(await body(request)),Date.now()).run();
    return json({id},201);
  }
  const match = /^\/events\/([0-9a-f]{20})(?:\/(entries|review|phase|pause|moderate|export))?$/.exec(path);
  check(match,404,'未找到接口');
  const [,id,command] = match;
  const event = await db.prepare(`SELECT ${columns} FROM events WHERE id=?`).bind(id).first();
  check(event,404,'活动不存在');
  if (!post) {
    if (command==='export') return report(db,event,url.searchParams.get('format') || 'json');
    check(!command,405,'该操作需要提交请求');
    const [{results},stats,flags] = await Promise.all([
      db.prepare(`SELECT id,name,status,parts,memo,baseline,created FROM entries
        WHERE event_id=? ORDER BY created,id`).bind(id).all(),
      statistics(db,event),anomalies(db,event)
    ]);
    const entries = await Promise.all(results.map(async row=>({
      ...row, parts:JSON.parse(row.parts), baseline:!!row.baseline, previewUrl:await previewUrl(env,row.id)
    })));
    return json({event:{...event,phase:stats.phase},entries,stats,anomalies:flags});
  }
  if (command==='entries') {
    check(event.phase==='draft',409,'开放投票后不可再上传');
    check(/^multipart\/form-data;/.test(request.headers.get('Content-Type')||''),415,'请上传展示包');
    const size = Number(request.headers.get('Content-Length'));
    check(size>0 && size<=25*1024*1024,413,'未提供正确长度，或文件超过 24 MiB');
    let form;
    try { form=await request.formData(); } catch { check(false,400,'上传格式错误'); }
    return json({ok:true,...await upload(env,event,form)},201);
  }
  const data = await body(request);
  if (command==='phase') await transition(db,id,data.phase);
  else if (command==='pause') {
    check(typeof data.paused==='boolean',400,'请选择暂停或恢复投票');
    const result = await db.prepare(`UPDATE events SET paused=? WHERE id=? AND (${effective})=?`)
      .bind(Number(data.paused), id, data.paused?'open':'paused').run();
    check(result.meta.changes===1,409,'投票状态已变化，请刷新。截止或封票后不能恢复投票');
  }
  else if (command==='moderate') await moderate(db,event,data.id,data.excluded);
  else if (command==='review') {
    check(typeof data.id==='string' && ['approved','rejected'].includes(data.status),400,'审核意见无效');
    const result=await db.prepare(`UPDATE entries SET status=? WHERE event_id=? AND id=?
      AND EXISTS (SELECT 1 FROM events WHERE id=? AND phase='draft')
      AND (?='rejected' OR baseline=0 OR NOT EXISTS (
        SELECT 1 FROM entries WHERE event_id=? AND id<>? AND status='approved' AND baseline=1))`)
      .bind(data.status,id,data.id,id,data.status,id,data.id).run();
    check(result.meta.changes===1,409,'请在草稿阶段审核对应作品，同一活动只能通过一份基线');
  } else if (!command) {
    const result=await db.prepare(`UPDATE events SET title=?,deadline=?
      WHERE id=? AND (${effective}) IN ('draft','open','paused')`).bind(...fields(data),id).run();
    check(result.meta.changes===1,409,'截止或封票后无法修改');
  } else check(false,405,'不支持此操作');
  return json({ok:true});
}

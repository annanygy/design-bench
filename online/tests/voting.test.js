import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { anomalies, exportData, moderate, statistics, voteState } from '../voting.js';
import worker from '../worker.js';
import { hash, random } from '../security.js';

const migrations = new URL('../migrations/', import.meta.url);
const schema = readdirSync(migrations).filter(name=>name.endsWith('.sql')).sort()
  .map(name=>readFileSync(new URL(name,migrations),'utf8')).join('\n');
const client = n => n.toString(16).padStart(64,'0');
const event = {id:'a'.repeat(20)};
const second = {id:'b'.repeat(20)};
const entry = i => (i+1).toString(16).padStart(12,'0');
const rating = i => ({id:entry(i), mode:'direct', score:0, parts:null,
  device:'desktop', memo:'private comment'});

// The production SQL runs unchanged. Each test gets a new in-memory database.
function setup(t) {
  const sql = new DatabaseSync(':memory:');
  t.after(() => sql.close());
  sql.exec(schema);
  for (const [round,start] of [[event,0],[second,8]]) {
    sql.prepare('INSERT INTO events (id,title,phase,created) VALUES (?, ?, ?, ?)').run(round.id,'H1','open',1);
    for (let i=start; i<start+7; i++) {
      sql.prepare('INSERT INTO entries VALUES (?,?,?,?,?,?,?,?,?,?,?)').run(
        entry(i),round.id,'secret method',i<start+6?'approved':'pending',
        '["shop"]','[{"height":100}]','jpg','[4,3,2,1]','AI commentary',Number(i===start),1);
    }
  }
  const db = {
    prepare(text) {
      const stmt = sql.prepare(text);
      return {all() {return this.bind().all();}, bind(...args) {
        return {
          first:() => {
            const row=stmt.get(...args);
            return row ? {...row} : null;
          },
          all:() => ({results:stmt.all(...args).map(row => ({...row}))}),
          run:() => ({meta:stmt.run(...args),results:[]}),
          execute() { return stmt.columns().length ? this.all() : this.run(); }
        };
      }};
    },
    async batch(stmts) {
      sql.exec('BEGIN');
      try {
        const rows=stmts.map(stmt => stmt.execute());
        sql.exec('COMMIT');
        return rows;
      } catch (error) {
        sql.exec('ROLLBACK');
        throw error;
      }
    }
  };
  return {db,sql};
}

test('a shared event link grants only that round, without granting an invitation or bypassing voting checks', async t=>{
  const {db,sql}=setup(t);
  const rate={limit:async()=>({success:true})};
  const env={DB:db,ACCESS_MODE:'invite',LINK_EVENT_ID:event.id,
    VOTE_ORIGIN:'https://vote.example.org',DISPLAY_ORIGIN:'https://show.example.org',
    OWNER_KEY_HASH:random(32),INVITE_KEY_HASH:random(32),SIGNING_KEY:random(32),
    BROWSE_RATE:rate,VOTE_RATE:rate,SESSION_RATE:rate,VERIFIED_RATE:rate,EDIT_RATE:rate,
    TURNSTILE_SITE_KEY:'widget',TURNSTILE_SECRET:random(32),
    ASSETS:{fetch:req=>new Response(new URL(req.url).pathname)}};
  const query='?event='+event.id, other='?event='+second.id;
  let cookie='';
  const call=(path,method='GET')=>worker.fetch(new Request(env.VOTE_ORIGIN+path,{method,
    headers:{Origin:env.VOTE_ORIGIN,'X-DesignBench':'1','CF-Connecting-IP':'192.0.2.1',cookie}}),env);
  const phase=sql.prepare('UPDATE events SET phase=? WHERE id=?');
  phase.run('draft',event.id);
  assert.equal((await call('/api/state'+query)).status,404);
  assert.deepEqual(await (await call('/api/state')).json(),{events:[],online:true});
  assert.equal((await call('/kit.zip')).status,200);
  assert.equal((await call('/brief.md')).status,200);
  phase.run('open',event.id);
  const response=await call('/api/state');
  assert.equal(response.status,200);
  assert.doesNotMatch(response.headers.get('set-cookie'),/bench_invite/);
  cookie=response.headers.get('set-cookie').split(';')[0];
  const state=await response.json();
  assert.deepEqual(state.events.map(e=>e.id),[event.id]);
  assert.ok(state.entries.every(e=>e.base.startsWith(env.DISPLAY_ORIGIN+'/review/')));
  assert.equal(state.results,null);
  for(const path of ['/api/state'+other,'/api/state'+query+'&event='+second.id,'/api/admin/events'+query])
    assert.equal((await call(path)).status,401);
  assert.equal((await call('/api/state'+query)).status,200);
  assert.equal((await call('/private.json')).status,404);
  assert.equal((await call('/api/quick','POST')).status,401);
  for(const path of ['/api/quick','/api/rating']) {
    assert.equal((await call(path+other,'POST')).status,401);
    const challenge=await call(path+query,'POST');
    assert.equal(challenge.status,403);
    assert.equal((await challenge.json()).siteKey,'widget');
  }
  phase.run('closed',event.id);
  assert.equal((await call('/api/quick'+query,'POST')).status,409);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM voters').get().n,0);
  delete env.LINK_EVENT_ID;
  assert.equal((await call('/api/state')).status,401);
  assert.equal((await call('/kit.zip')).status,403);
  assert.equal((await call('/api/state'+query)).status,401);
});

test('read-only anonymous deck, event scoping, skip and concurrent double click', async t => {
  const {db,sql}=setup(t);
  const read=() => voteState(db,event,client(1));
  const state=await read();
  assert.deepEqual(await read(),state);
  assert.equal(state.entries.length,6);
  assert.deepEqual(state.entries[0].layouts,[{height:100}]);
  assert.equal(state.entries[0].ext,'jpg');
  assert.ok(!JSON.stringify(state).includes('secret method'));
  assert.ok(!JSON.stringify(state).includes(client(1)));
  assert.notEqual((await voteState(db,second,client(1))).draftKey,state.draftKey);
  assert.equal(sql.prepare('SELECT count(*) AS n FROM voters').get().n,0);
  const submit=() => voteState(db,event,client(1),'quick',{pair:state.pair,choice:'left'});
  const simultaneous=await Promise.allSettled([submit(),submit()]);
  assert.equal(simultaneous.filter(r => r.status === 'fulfilled').length,1);
  assert.equal(simultaneous.find(r => r.status === 'rejected').reason.status,409);
  await assert.rejects(submit,{status:409});
  const current=await read();
  assert.equal(current.quickHistory[0].outcome,state.pair[0]);
  assert.equal((await voteState(db,event,client(2))).quickHistory.length,0);
  const pairs=new Set([state.pair.sort().join()]);
  let next=current;
  for (let i=0; i<14; i++) {
    const choice=['both','tie','right','skip'][i%4];
    pairs.add([...next.pair].sort().join());
    next=await voteState(db,event,client(1),'quick',{pair:next.pair,choice});
  }
  assert.equal(pairs.size,15);
  assert.equal(next.pair,null);
  assert.equal(next.skipped,3);
  assert.equal(next.quickCount,12);
  assert.equal(next.quickAgreement,null);
  assert.deepEqual(next.ratings,{});
  assert.equal((await statistics(db,second)).quickCount,0);
});

test('strict validation, independent upserts, hidden methods and database deadline', async t => {
  const {db,sql}=setup(t);
  const save=body => voteState(db,event,client(1),'rating',body);
  for (const bad of [{score:21},{score:false},{id:entry(6)},{id:entry(8)},{mode:'split'},
      {mode:'split',parts:[1,2,3,4]},{memo:'x'.repeat(501)},{device:'tablet'},{extra:0}]) {
    await assert.rejects(save({...rating(0), ...bad}),{status:400});
  }
  assert.equal((await save(rating(0))).ratings[entry(0)].score,0);
  const split={...rating(0), score:10, mode:'split', parts:[2,2,3,3]};
  const state=await save(split);
  assert.equal(state.ratings[entry(0)].score,10);
  assert.equal(state.results,null);
  const totals=await statistics(db,event);
  assert.equal(totals.deepCount,1);
  assert.equal(totals.results[entry(0)].mean,10);
  const report=await exportData(db,event);
  assert.equal(report.results[entry(0)].mean,null);
  assert.ok(!JSON.stringify(report).match(/method|comment|viewer/));
  // Change the deadline between the read and the write, simulating a concurrent close.
  const batch=db.batch;
  db.batch=stmts => {
    if (stmts.length===5) sql.prepare('UPDATE events SET deadline=1 WHERE id=?').run(event.id);
    return batch(stmts);
  };
  await assert.rejects(save(rating(0)),{status:409});
  assert.equal((await voteState(db,event,client(1))).phase,'closed');
  await assert.rejects(voteState(db,event,client(1),'quick',{pair:state.pair,choice:'skip'}),{status:409});
  assert.equal((await statistics(db,event)).results[entry(0)].mean,10);
});

test('identical deep retries acknowledge without writes, but every changed field persists', async t=>{
  const {db,sql}=setup(t);
  const save=body=>voteState(db,event,client(1),'rating',body);
  const writes=()=>sql.prepare('SELECT total_changes() AS n').get().n;
  let body=rating(0);
  for (const edit of [{},{score:10},{mode:'split',parts:[2,2,3,3]},{parts:[2,3,2,3]},
                      {device:'mobile'},{memo:'updated'},{mode:'direct',parts:null}]) {
    body={...body,...edit};
    const before=writes();
    const state=await save(body);
    assert.ok(writes()>before);
    assert.deepEqual({id:body.id,...state.ratings[body.id]},body);
    const after=writes();
    assert.deepEqual(await save(body),state);
    assert.equal(writes(),after);
  }
  assert.equal((await statistics(db,event)).deepCount,1);
  // A no-op caused by a blocked write must not be reported as a successful retry.
  sql.exec('CREATE TRIGGER ignore_edit BEFORE UPDATE ON ratings BEGIN SELECT RAISE(IGNORE); END');
  await assert.rejects(save({...body,memo:'not written'}),{status:409});
});

test('only an owner may pause or resume an open round, with the original deadline and votes intact', async t=>{
  const {db,sql}=setup(t);
  const key=random(32);
  const env={DB:db,ACCESS_MODE:'public',VOTE_ORIGIN:'http://127.0.0.1:8787',
    DISPLAY_ORIGIN:'http://localhost:8787',SIGNING_KEY:random(32),OWNER_KEY_HASH:await hash(key),
    LOGIN_RATE:{limit:async()=>({success:true})}};
  let cookie='';
  const post=(path,data)=>worker.fetch(new Request(env.VOTE_ORIGIN+'/api/admin/'+path,{
    method:'POST',body:JSON.stringify(data),headers:{cookie,Origin:env.VOTE_ORIGIN,
      'Content-Type':'application/json','X-DesignBench':'1'}}),env);
  const path='events/'+event.id;
  const pause=paused=>post(path+'/pause',{paused});
  assert.equal((await pause(true)).status,401);
  const login=await post('login',{key});
  assert.equal(login.status,200);
  cookie=login.headers.get('set-cookie').split(';')[0];
  assert.equal((await pause('false')).status,400);
  const read=()=>voteState(db,event,client(1));
  const vote=(pair)=>voteState(db,event,client(1),'quick',{pair,choice:'right'});
  await vote((await read()).pair);
  const previous=await voteState(db,event,client(1),'rating',rating(0));
  assert.equal((await pause(true)).status,200);
  const paused=await read();
  assert.deepEqual(paused,{...previous,phase:'paused',pair:null});
  assert.equal((await exportData(db,event)).phase,'paused');
  await assert.rejects(vote(previous.pair),/暂停/);
  await assert.rejects(voteState(db,event,client(1),'rating',rating(0)),/暂停/);
  assert.equal((await voteState(db,second,client(1),'rating',rating(8))).phase,'open');
  assert.equal((await post(path+'/phase',{phase:'revealed'})).status,409);
  assert.equal((await pause(false)).status,200);
  assert.deepEqual(await read(),previous);
  await vote(previous.pair);
  assert.equal((await pause(true)).status,200);
  sql.prepare('UPDATE events SET deadline=1 WHERE id=?').run(event.id);
  assert.equal((await read()).phase,'closed');
  assert.equal((await pause(false)).status,409);
  assert.equal((await post(path,{title:'Extend',deadline:null})).status,409);
  assert.equal((await post(path+'/phase',{phase:'revealed'})).status,200);
  assert.equal((await pause(false)).status,409);
});

test('pause between read and write blocks both ballots and does not create a voter', async t=>{
  const {db,sql}=setup(t);
  const read=()=>voteState(db,event,client(1));
  const state=await read();
  const batch=db.batch;
  db.batch=stmts=>{
    if (stmts.length===5) sql.prepare('UPDATE events SET paused=1 WHERE id=?').run(event.id);
    return batch(stmts);
  };
  for (const [mode,data] of [['quick',{pair:state.pair,choice:'both'}],['rating',rating(0)]]) {
    sql.prepare('UPDATE events SET paused=0 WHERE id=?').run(event.id);
    await assert.rejects(voteState(db,event,client(1),mode,data),/暂停/);
    assert.equal(sql.prepare('SELECT count(*) AS n FROM voters').get().n,0);
    assert.deepEqual(await read(),{...state,phase:'paused',pair:null});
  }
});

test('multi-signal anomalies are reviewed first without automatically dropping any ballots', async t=>{
  const {db}=setup(t);
  for (let i=0;i<5;i++) {
    await voteState(db,event,client(2),'rating',{...rating(i),score:i});
    await voteState(db,event,client(1),'rating',rating(i));
  }
  const [both,one]=await anomalies(db,event);
  assert.equal(both.priority,true);
  assert.match(both.reason,/20 秒.*同分/);
  assert.equal(one.priority,false);
  assert.doesNotMatch(one.reason,/同分/);
  assert.equal((await statistics(db,event)).deepCount,10);
  await moderate(db,event,both.id,true);
  assert.equal((await anomalies(db,event))[0].id,one.id);
  assert.equal((await statistics(db,event)).deepCount,5);
  await moderate(db,event,both.id,false);
  assert.equal((await statistics(db,event)).deepCount,10);
});

test('manual exclusion and restoration, cross-event isolation, reveal and masked export', async t => {
  const {db,sql}=setup(t);
  for (let i=0;i<5;i++) await voteState(db,event,client(1),'rating',rating(i));
  await voteState(db,second,client(1),'rating',rating(8));
  const [row]=await anomalies(db,event);
  assert.match(row.reason,/同分/);
  assert.ok(!JSON.stringify(row).includes(client(1)));
  await assert.rejects(moderate(db,second,row.id,true),{status:409});
  await moderate(db,event,row.id,true);
  assert.equal((await anomalies(db,event))[0].excluded,true);
  assert.equal((await statistics(db,event)).deepCount,0);
  assert.equal((await statistics(db,second)).deepCount,1);
  sql.prepare("UPDATE events SET phase='closed' WHERE id=?").run(event.id);
  await moderate(db,event,row.id,false);
  assert.equal((await statistics(db,event)).deepCount,5);
  sql.prepare("UPDATE events SET phase='revealed' WHERE id=?").run(event.id);
  await assert.rejects(moderate(db,event,row.id,true),{status:409});
  const report=await exportData(db,event);
  assert.equal(report.results[entry(0)].name,'secret method');
  assert.ok(!JSON.stringify(report).match(/comment|viewer|review_id|memo/));
  const revealed=await voteState(db,event,client(1));
  assert.equal(revealed.results[entry(0)].mean,null);
  assert.equal(revealed.ratings[entry(0)].memo,'private comment');
});

test('peer agreement excludes self, ties, skips, small groups and excluded ballots', async t => {
  const {db,sql}=setup(t);
  const insert=sql.prepare('INSERT INTO matches VALUES (?,?,?,?,?,?)');
  for (let i=0;i<8;i++) {
    sql.prepare('INSERT INTO voters(event_id,viewer) VALUES (?,?)').run(event.id,client(i));
    for (const [j,result] of [[1,entry(0)],[2,i?entry(2):entry(0)],[3,i<4?entry(0):entry(3)],
                             [4,i<5?entry(0):'both'],[5,i===7?entry(0):i?'skip':'tie']]) {
      insert.run(event.id,client(i),entry(0),entry(j),result,j);
    }
    if (i<5) await voteState(db,event,client(i),'rating',rating(1));
  }
  const {review_id}=sql.prepare('SELECT review_id FROM voters WHERE event_id=? AND viewer=?')
    .get(event.id,client(7));
  const suspect=(await anomalies(db,event)).find(row => row.id===review_id);
  assert.match(suspect.reason,/快评/);
  await moderate(db,event,suspect.id,true);
  assert.equal((await statistics(db,event)).quickVoters,7);
  sql.prepare("UPDATE events SET phase='revealed' WHERE id=?").run(event.id);
  const state=await voteState(db,event,client(0));
  assert.deepEqual(state.quickAgreement,{compared:2,agreed:1});
  assert.equal(state.results[entry(0)].quickVoters,7);
  assert.equal(state.results[entry(1)].mean,0);
  assert.equal(state.results[entry(5)].quickVoters,1);
  assert.equal(state.results[entry(5)].wins,null);
  assert.equal(state.results[entry(4)].both,2);
});

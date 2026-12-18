"""One local SQLite database per round. No browser access to the source manifest."""

from contextlib import closing, contextmanager
import hashlib
import itertools
import json
from pathlib import Path
import re
import secrets
import sqlite3

THRESHOLD = 5
RANDOM = secrets.SystemRandom()

SCHEMA = """
CREATE TABLE IF NOT EXISTS round (
    single INTEGER PRIMARY KEY CHECK(single = 1),
    manifest TEXT NOT NULL,
    phase TEXT NOT NULL CHECK(phase IN ('open', 'closed', 'revealed'))
);
CREATE TABLE IF NOT EXISTS viewers (
    viewer TEXT PRIMARY KEY,
    ordering TEXT NOT NULL,
    queue TEXT NOT NULL
);
CREATE TABLE IF NOT EXISTS ratings (
    viewer TEXT NOT NULL REFERENCES viewers,
    entry TEXT NOT NULL,
    mode TEXT NOT NULL CHECK(mode IN ('split','direct')),
    score INTEGER NOT NULL CHECK(score BETWEEN 0 AND 20),
    parts TEXT,
    memo TEXT NOT NULL CHECK(length(memo) <= 500),
    device TEXT NOT NULL CHECK(device IN ('desktop','mobile')),
    PRIMARY KEY(viewer, entry)
);
CREATE TABLE IF NOT EXISTS matches (
    viewer TEXT NOT NULL REFERENCES viewers,
    a TEXT NOT NULL,
    b TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK(outcome IN ('both','tie','skip',a,b)),
    PRIMARY KEY(viewer, a, b),
    CHECK(a < b)
);
"""


class Problem(Exception):
    def __init__(self, status, message):
        self.status = status
        super().__init__(message)


def digest(text):
    return hashlib.sha256(text.encode()).hexdigest()


def validate_parts(parts, score):
    return (isinstance(parts, list) and len(parts) == 4
            and all(type(n) is int and 0 <= n <= 5 for n in parts)
            and sum(parts) == score)


def validate_rating(body, entries):
    if set(body) != {'id', 'mode', 'score', 'parts', 'memo', 'device'}:
        raise Problem(400, '评分字段不完整或含未知字段')
    if not isinstance(body['id'], str) or body['id'] not in entries:
        raise Problem(400, '未知作品')
    if type(body['score']) is not int or not 0 <= body['score'] <= 20:
        raise Problem(400, '总分须为 0 到 20 的整数')
    if body['mode'] == 'split':
        if not validate_parts(body['parts'], body['score']):
            raise Problem(400, '每项须为 0 到 5 的整数，总分须与分项合计一致')
    elif body['mode'] != 'direct' or body['parts'] is not None:
        raise Problem(400, '打分方式与分项不符')
    if body['device'] not in ('desktop', 'mobile'):
        raise Problem(400, '无效的预览设备')
    if not isinstance(body['memo'], str) or len(body['memo']) > 500 or '\0' in body['memo']:
        raise Problem(400, '评语须为不超过 500 字的文本')


def aggregate(db, entries):
    # Keep scores and pairwise preferences separate. A skipped pair is never a vote.
    scores = {row['entry']: row for row in db.execute("""
        SELECT entry, count(*) AS n, avg(score) AS mean, min(score) AS low, max(score) AS high
        FROM ratings GROUP BY entry
    """)}
    prefs = {row['entry']: row for row in db.execute("""
        WITH ballots AS (
            SELECT a AS entry, viewer, outcome FROM matches WHERE outcome <> 'skip'
            UNION ALL
            SELECT b AS entry, viewer, outcome FROM matches WHERE outcome <> 'skip'
        )
        SELECT entry, count(DISTINCT viewer) AS voters,
            sum(outcome = entry) AS wins, sum(outcome IN ('both', 'tie')) AS ties,
            sum(outcome = 'both') AS both, count(*) AS n
        FROM ballots GROUP BY entry
    """)}
    results = {}
    for key, entry in entries.items():
        deep, quick = scores.get(key), prefs.get(key)
        results[key] = {
            **{k: entry[k] for k in ('name', 'parts', 'score', 'memo', 'baseline')},
            'count': deep['n'] if deep else 0,
            **{k: deep[k] if deep else None for k in ('mean', 'low', 'high')},
            'quickVoters': quick['voters'] if quick else 0,
            'losses': quick['n'] - quick['wins'] - quick['ties'] if quick else 0,
            **{k: quick[k] if quick else 0 for k in ('wins', 'ties', 'both')},
        }
    return results


def published_results(db, entries):
    """Withhold small groups independently so a single review never becomes public."""
    results = aggregate(db, entries)
    for row in results.values():
        if row['count'] < THRESHOLD:
            row.update(mean=None, low=None, high=None)
        if row['quickVoters'] < THRESHOLD:
            row.update(wins=None, ties=None, both=None, losses=None)
    return results


def quick_agreement(db, viewer):
    """After reveal, compare decisive choices with a non-tied majority of other voters."""
    counts = db.execute("""
        WITH comparisons AS (
            SELECT own.a, own.b, sum(other.outcome = own.outcome) AS same, count(*) AS votes
            FROM matches own JOIN matches other ON own.a=other.a AND own.b=other.b
            WHERE own.viewer=? AND other.viewer<>own.viewer
              AND own.outcome IN (own.a, own.b) AND other.outcome IN (own.a, own.b)
            GROUP BY own.a, own.b
        )
        SELECT count(*) AS compared, count(*) FILTER (WHERE same*2>votes) AS agreed
        FROM comparisons WHERE votes>=? AND same*2<>votes
    """, (viewer, THRESHOLD)).fetchone()
    return dict(counts)


class Store:
    def __init__(self, db_path, manifest_path):
        self.path = Path(db_path)
        rows = json.loads(Path(manifest_path).read_text(encoding='utf-8'))
        self.entries = {entry['id']: entry for entry in rows}
        if len(rows) < 2 or len(self.entries) != len(rows) or any(
            not re.fullmatch('[a-f0-9]{12}', key)
            or not validate_parts(entry['parts'], entry['score'])
            or not isinstance(entry['chapters'], list) or not entry['chapters']
            for key, entry in self.entries.items()
        ):
            raise ValueError('请检查本轮私有作品清单')
        fingerprint = digest(json.dumps(self.entries, sort_keys=True))
        self.path.parent.mkdir(parents=True, exist_ok=True)
        if not self.path.exists():
            self.path.touch(mode=0o600)
        with self.transaction() as db:
            db.executescript(SCHEMA)
            db.execute("INSERT OR IGNORE INTO round VALUES (1, ?, 'open')", (fingerprint,))
            if db.execute("SELECT manifest FROM round").fetchone()[0] != fingerprint:
                raise ValueError('作品清单与评分库不匹配，请使用原清单或指定新库')

    @contextmanager
    def transaction(self, *, write=False):
        with closing(sqlite3.connect(self.path, timeout=5)) as db, db:
            db.row_factory = sqlite3.Row
            db.execute('PRAGMA foreign_keys = ON')
            db.execute('BEGIN IMMEDIATE' if write else 'BEGIN')
            yield db

    def _new_viewer(self, db):
        token = secrets.token_hex(32)
        ordering = list(self.entries)
        RANDOM.shuffle(ordering)
        queue = list(itertools.combinations(ordering, 2))
        RANDOM.shuffle(queue)
        # Randomize left and right independently of each viewer's deep review order.
        queue = [pair if RANDOM.getrandbits(1) else pair[::-1] for pair in queue]
        db.execute("INSERT INTO viewers VALUES (?, ?, ?)",
                   (digest(token), json.dumps(ordering), json.dumps(queue)))
        return token

    def issue_session(self, token):
        if token and re.fullmatch('[a-f0-9]{64}', token):
            with self.transaction() as db:
                if db.execute('SELECT 1 FROM viewers WHERE viewer=?', (digest(token),)).fetchone():
                    return token
        with self.transaction(write=True) as db:
            return self._new_viewer(db)

    def state(self, token, action=None, body=None):
        """Take one snapshot per response. Writes serialize with closing and revealing."""
        with self.transaction(write=bool(action)) as db:
            phase = db.execute('SELECT phase FROM round').fetchone()[0]
            viewer = digest(token or '')
            session = db.execute('SELECT * FROM viewers WHERE viewer=?', (viewer,)).fetchone()
            if not session:
                raise Problem(401, '匿名会话已失效，请刷新页面')
            queue = json.loads(session['queue'])
            if action and phase != 'open':
                raise Problem(409, '本轮已封票，无法修改评分')
            if action == 'rating':
                validate_rating(body, self.entries)
                db.execute("""
                    INSERT INTO ratings VALUES (?, ?, ?, ?, ?, ?, ?)
                    ON CONFLICT(viewer,entry) DO UPDATE SET
                        mode=excluded.mode, score=excluded.score, parts=excluded.parts,
                        memo=excluded.memo, device=excluded.device
                """, (viewer, body['id'], body['mode'], body['score'],
                      json.dumps(body['parts']) if body['parts'] is not None else None,
                      body['memo'], body['device']))
            elif action == 'quick':
                if set(body) != {'pair', 'choice'} or body['choice'] not in (
                    'left', 'right', 'both', 'tie', 'skip'
                ):
                    raise Problem(400, '无效的快评选项')
                if not queue or body['pair'] != queue[0]:
                    raise Problem(409, '配对已更新，请刷新后继续')
                left, right = queue.pop(0)
                outcome = {'left': left, 'right': right}.get(body['choice'], body['choice'])
                db.execute('INSERT INTO matches VALUES (?, ?, ?, ?)',
                           (viewer, *sorted((left, right)), outcome))
                db.execute('UPDATE viewers SET queue=? WHERE viewer=?', (json.dumps(queue), viewer))
            ratings = {}
            for row in db.execute('SELECT * FROM ratings WHERE viewer=?', (viewer,)):
                ratings[row['entry']] = {
                    **{k: row[k] for k in ('mode', 'score', 'memo', 'device')},
                    'parts': json.loads(row['parts']) if row['parts'] else None,
                }
            # The stored pair is canonical, not a record of screen positions.
            # Keep the insertion order of this viewer's existing append-only votes.
            history = [dict(row) for row in db.execute("""
                SELECT a, b, outcome FROM matches WHERE viewer=? ORDER BY rowid
            """, (viewer,))]
            skipped = sum(row['outcome'] == 'skip' for row in history)
            return {
                'phase': phase, 'threshold': THRESHOLD,
                'draftKey': digest('draft:' + viewer)[:24],
                'entries': [{'id': key, 'chapters': self.entries[key]['chapters']}
                            for key in json.loads(session['ordering'])],
                'ratings': ratings,
                'pair': queue[0] if queue and phase == 'open' else None,
                'quickCount': len(history) - skipped, 'skipped': skipped,
                'quickHistory': history,
                'quickAgreement': quick_agreement(db, viewer) if phase == 'revealed' else None,
                'results': published_results(db, self.entries) if phase == 'revealed' else None,
            }

    def manage(self, command):
        transitions = {'close': ('open', 'closed'), 'reveal': ('closed', 'revealed')}
        with self.transaction(write=command != 'stats') as db:
            phase = db.execute('SELECT phase FROM round').fetchone()[0]
            if command in transitions:
                required, target = transitions[command]
                if phase != required:
                    raise ValueError(f'当前状态为 {phase}，仅在 {required} 状态可执行 {command}')
                db.execute('UPDATE round SET phase=?', (target,))
                phase = target
            deep = db.execute('SELECT count(*), count(DISTINCT viewer) FROM ratings').fetchone()
            quick = db.execute("""
                SELECT count(*), count(DISTINCT viewer) FROM matches WHERE outcome <> 'skip'
            """).fetchone()
            return {
                'phase': phase, 'threshold': THRESHOLD,
                'deepCount': deep[0], 'deepVoters': deep[1],
                'quickCount': quick[0], 'quickVoters': quick[1],
                'results': aggregate(db, self.entries),
            }

CREATE TABLE events (
    id TEXT NOT NULL PRIMARY KEY,
    title TEXT NOT NULL,
    phase TEXT NOT NULL DEFAULT 'draft' CHECK (phase IN ('draft','open','closed','revealed')),
    deadline INTEGER,
    created INTEGER NOT NULL
);

CREATE TABLE entries (
    id TEXT NOT NULL PRIMARY KEY,
    event_id TEXT NOT NULL REFERENCES events(id),
    name TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'pending' CHECK (status IN ('pending','approved','rejected')),
    chapters TEXT NOT NULL,
    layouts TEXT NOT NULL,
    ext TEXT NOT NULL CHECK (ext IN ('jpg','svg')),
    parts TEXT NOT NULL,
    memo TEXT NOT NULL DEFAULT '',
    baseline INTEGER NOT NULL DEFAULT 0 CHECK (baseline IN (0,1)),
    created INTEGER NOT NULL,
    UNIQUE (event_id,id)
);

-- Only voting creates a row. Moderators receive a random, event-local review ID.
CREATE TABLE voters (
    event_id TEXT NOT NULL REFERENCES events(id),
    viewer TEXT NOT NULL,
    review_id TEXT NOT NULL DEFAULT (lower(hex(randomblob(12)))),
    excluded INTEGER NOT NULL DEFAULT 0 CHECK (excluded IN (0,1)),
    PRIMARY KEY (event_id,viewer),
    UNIQUE (event_id,review_id)
);

CREATE TABLE ratings (
    event_id TEXT NOT NULL,
    viewer TEXT NOT NULL,
    entry_id TEXT NOT NULL,
    mode TEXT NOT NULL CHECK (mode IN ('split','direct')),
    score INTEGER NOT NULL CHECK (score BETWEEN 0 AND 20),
    parts TEXT,
    memo TEXT NOT NULL CHECK (length(memo)<=500),
    device TEXT NOT NULL CHECK (device IN ('desktop','mobile')),
    created INTEGER NOT NULL,
    updated INTEGER NOT NULL,
    PRIMARY KEY (event_id,viewer,entry_id),
    FOREIGN KEY (event_id,viewer) REFERENCES voters(event_id,viewer),
    FOREIGN KEY (event_id,entry_id) REFERENCES entries(event_id,id)
);

-- One canonical pair per viewer, including skips. Conflicting requests cannot double count.
CREATE TABLE matches (
    event_id TEXT NOT NULL,
    viewer TEXT NOT NULL,
    a TEXT NOT NULL,
    b TEXT NOT NULL,
    outcome TEXT NOT NULL CHECK (outcome IN ('both','tie','skip',a,b)),
    created INTEGER NOT NULL,
    PRIMARY KEY (event_id,viewer,a,b),
    CHECK (a < b),
    FOREIGN KEY (event_id,viewer) REFERENCES voters(event_id,viewer),
    FOREIGN KEY (event_id,a) REFERENCES entries(event_id,id),
    FOREIGN KEY (event_id,b) REFERENCES entries(event_id,id)
);
CREATE INDEX matches_by_pair ON matches(event_id,a,b,viewer);
CREATE INDEX ratings_by_entry ON ratings(event_id,entry_id);

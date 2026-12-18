-- R2 objects stay private. Only member byte ranges are served by the display origin.
CREATE TABLE packages (
    entry_id TEXT PRIMARY KEY NOT NULL REFERENCES entries(id) ON DELETE CASCADE,
    object_key TEXT UNIQUE NOT NULL,
    files TEXT NOT NULL CHECK (json_valid(files))
);

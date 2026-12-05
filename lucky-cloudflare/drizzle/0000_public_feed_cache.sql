CREATE TABLE public_feed_cache (
  path TEXT PRIMARY KEY NOT NULL,
  payload TEXT NOT NULL,
  fetched_at INTEGER NOT NULL
);

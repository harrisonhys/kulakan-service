CREATE TABLE app_users (
  id TEXT PRIMARY KEY,
  auth_issuer TEXT NOT NULL,
  auth_user_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  UNIQUE(auth_issuer, auth_user_id)
);

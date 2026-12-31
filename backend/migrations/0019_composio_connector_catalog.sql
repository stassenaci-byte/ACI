-- Composio connector catalogue cache. This stores public integration metadata only;
-- it never creates connected accounts or stores provider credentials.
CREATE TABLE IF NOT EXISTS composio_toolkits (
  toolkit_slug TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  category TEXT,
  description TEXT,
  logo TEXT,
  auth_schemes_json TEXT NOT NULL DEFAULT '[]',
  metadata_json TEXT NOT NULL,
  synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_composio_toolkits_name ON composio_toolkits(name);
CREATE INDEX IF NOT EXISTS idx_composio_toolkits_category ON composio_toolkits(category);
CREATE TABLE IF NOT EXISTS composio_tools (
  tool_slug TEXT PRIMARY KEY NOT NULL,
  toolkit_slug TEXT NOT NULL,
  name TEXT NOT NULL,
  description TEXT,
  input_schema_json TEXT NOT NULL DEFAULT '{}',
  output_schema_json TEXT NOT NULL DEFAULT '{}',
  metadata_json TEXT NOT NULL,
  synced_at INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_composio_tools_toolkit ON composio_tools(toolkit_slug);

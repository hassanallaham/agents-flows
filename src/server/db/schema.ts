import type { Knex } from 'knex';

export async function initializeSchema(db: Knex): Promise<void> {
  // Ensure connection is initialized and pragmas active
  await db.raw('PRAGMA foreign_keys = ON;');

  await db.raw(`
    CREATE TABLE IF NOT EXISTS providers (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT NULL,
      base_url TEXT NOT NULL,
      api_key TEXT DEFAULT NULL,
      compatible_with TEXT NOT NULL CHECK (compatible_with IN ('openai', 'anthropic', 'google', 'ollama', 'fake')),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS models (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      provider INTEGER NOT NULL REFERENCES providers(id) ON UPDATE CASCADE ON DELETE CASCADE,
      type TEXT NOT NULL CHECK (type IN ('llm', 'embedder', 'reranker')),
      name TEXT NOT NULL,
      context_size INTEGER NOT NULL DEFAULT 8192 CHECK (context_size > 0),
      is_reasoner INTEGER NOT NULL DEFAULT 1 CHECK (is_reasoner IN (0, 1)),
      has_vision_capability INTEGER NOT NULL DEFAULT 0 CHECK (has_vision_capability IN (0, 1)),
      trained_tool_calling INTEGER NOT NULL DEFAULT 1 CHECK (trained_tool_calling IN (0, 1)),
      description TEXT DEFAULT NULL,
      UNIQUE (provider, name)
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_models_provider ON models(provider);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_models_name ON models(name);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agents (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      system_prompt TEXT NOT NULL DEFAULT '',
      model INTEGER DEFAULT NULL REFERENCES models(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      temperature REAL NOT NULL DEFAULT 0.5,
      max_tokens INTEGER DEFAULT NULL,
      top_p REAL DEFAULT NULL,
      top_k INTEGER DEFAULT NULL,
      min_p REAL DEFAULT NULL,
      repeat_penalty REAL DEFAULT NULL,
      presence_penalty REAL DEFAULT NULL,
      output_type TEXT NOT NULL DEFAULT 'text' CHECK (output_type IN ('text', 'json')),
      output_schema TEXT DEFAULT NULL,
      is_system INTEGER NOT NULL DEFAULT 0 CHECK (is_system IN (0, 1)),
      is_subagent INTEGER NOT NULL DEFAULT 0 CHECK (is_subagent IN (0, 1)),
      created_by_agent INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agents_model ON agents(model);`);

  // Triggers enforcing agents.model has type = 'llm' and protecting system agents from deletion
  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_agents_model_is_llm_insert
    BEFORE INSERT ON agents
    WHEN NEW.model IS NOT NULL
    BEGIN
      SELECT CASE
        WHEN (SELECT type FROM models WHERE id = NEW.model) != 'llm'
        THEN RAISE(ABORT, 'Agent model must have type = llm')
      END;
    END;
  `);

  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_agents_model_is_llm_update
    BEFORE UPDATE OF model ON agents
    WHEN NEW.model IS NOT NULL
    BEGIN
      SELECT CASE
        WHEN (SELECT type FROM models WHERE id = NEW.model) != 'llm'
        THEN RAISE(ABORT, 'Agent model must have type = llm')
      END;
    END;
  `);

  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_agents_prevent_system_delete
    BEFORE DELETE ON agents
    WHEN OLD.is_system = 1
    BEGIN
      SELECT RAISE(ABORT, 'System agents cannot be deleted');
    END;
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agent_contacts (
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      contact INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      PRIMARY KEY (agent, contact),
      CHECK (agent <> contact)
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agent_contacts_agent ON agent_contacts(agent);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agent_contacts_contact ON agent_contacts(contact);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agents_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      category TEXT DEFAULT NULL,
      tags TEXT NOT NULL DEFAULT '[]',
      memory TEXT NOT NULL,
      memory_hash TEXT NOT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE (agent, memory_hash)
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agents_memories_agent ON agents_memories(agent);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agents_memories_category ON agents_memories(category);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS teams (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT NULL,
      workflow_type TEXT NOT NULL DEFAULT 'orchestrator' CHECK (workflow_type IN ('orchestrator', 'sequential', 'router', 'custom_dag')),
      entry_agent INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      workflow_config TEXT DEFAULT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS teams_agents (
      team INTEGER NOT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE CASCADE,
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      position INTEGER NOT NULL DEFAULT 0,
      PRIMARY KEY (team, agent)
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_teams_agents_team ON teams_agents(team);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_teams_agents_agent ON teams_agents(agent);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS sessions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL,
      description TEXT DEFAULT NULL,
      team INTEGER NOT NULL REFERENCES teams(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_sessions_title ON sessions(title);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_sessions_team ON sessions(team);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS messages (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      session INTEGER NOT NULL REFERENCES sessions(id) ON UPDATE CASCADE ON DELETE CASCADE,
      invocation_id TEXT DEFAULT NULL,
      parent_message_id INTEGER DEFAULT NULL REFERENCES messages(id) ON UPDATE CASCADE ON DELETE SET NULL,
      agent_id INTEGER DEFAULT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE SET NULL,
      role TEXT NOT NULL CHECK (role IN ('user', 'assistant', 'tool')),
      name TEXT NOT NULL,
      called_by TEXT DEFAULT NULL,
      content TEXT DEFAULT NULL,
      reasoning TEXT DEFAULT NULL,
      tool_calls TEXT DEFAULT NULL,
      tool_call_id TEXT DEFAULT NULL,
      status TEXT NOT NULL DEFAULT 'completed' CHECK (status IN ('streaming', 'pending_approval', 'approved', 'rejected', 'completed', 'error')),
      approval_note TEXT DEFAULT NULL,
      prompt_tokens INTEGER DEFAULT NULL,
      completion_tokens INTEGER DEFAULT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_messages_session ON messages(session);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_messages_invocation ON messages(invocation_id);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_messages_agent_id ON messages(agent_id);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS tools (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL DEFAULT '',
      inputs_schema_json TEXT NOT NULL DEFAULT '{}',
      require_approval INTEGER NOT NULL DEFAULT 0 CHECK (require_approval IN (0, 1)),
      is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
      source_path TEXT NOT NULL
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agents_tools (
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      tool INTEGER NOT NULL REFERENCES tools(id) ON UPDATE CASCADE ON DELETE CASCADE,
      PRIMARY KEY (agent, tool)
    );
  `);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agents_tools_agent ON agents_tools(agent);`);
  await db.raw(`CREATE INDEX IF NOT EXISTS idx_agents_tools_tool ON agents_tools(tool);`);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS skills (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      slug TEXT NOT NULL UNIQUE,
      description TEXT NOT NULL,
      instructions TEXT NOT NULL,
      folder_path TEXT DEFAULT NULL,
      source_url TEXT DEFAULT NULL,
      has_scripts INTEGER NOT NULL DEFAULT 0 CHECK (has_scripts IN (0, 1)),
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agents_skills (
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      skill INTEGER NOT NULL REFERENCES skills(id) ON UPDATE CASCADE ON DELETE CASCADE,
      PRIMARY KEY (agent, skill)
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS mcps (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT NULL,
      transport TEXT NOT NULL CHECK (transport IN ('stdio', 'streamable_http', 'sse')),
      command TEXT DEFAULT NULL,
      args TEXT NOT NULL DEFAULT '[]',
      env TEXT NOT NULL DEFAULT '{}',
      url TEXT DEFAULT NULL,
      headers TEXT NOT NULL DEFAULT '{}',
      is_enabled INTEGER NOT NULL DEFAULT 1 CHECK (is_enabled IN (0, 1)),
      require_approval INTEGER NOT NULL DEFAULT 0 CHECK (require_approval IN (0, 1)),
      cached_tools TEXT NOT NULL DEFAULT '[]',
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS agents_mcps (
      agent INTEGER NOT NULL REFERENCES agents(id) ON UPDATE CASCADE ON DELETE CASCADE,
      mcp INTEGER NOT NULL REFERENCES mcps(id) ON UPDATE CASCADE ON DELETE CASCADE,
      allowed_tools TEXT DEFAULT NULL,
      PRIMARY KEY (agent, mcp)
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS categories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL,
      description TEXT DEFAULT NULL,
      parent INTEGER DEFAULT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      CHECK (parent <> id)
    );
  `);
  await db.raw(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_categories_parent_name
    ON categories(IFNULL(parent, -1), LOWER(name));
  `);

  // Prevent cycles on category parent update
  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_categories_no_cycle_update
    BEFORE UPDATE OF parent ON categories
    WHEN NEW.parent IS NOT NULL
    BEGIN
      WITH RECURSIVE ancestors(id) AS (
        SELECT NEW.parent
        UNION ALL
        SELECT c.parent FROM categories c JOIN ancestors a ON c.id = a.id WHERE c.parent IS NOT NULL
      )
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM ancestors WHERE id = OLD.id)
        THEN RAISE(ABORT, 'Category cycle detected')
      END;
    END;
  `);

  // Prevent repeated category name in ancestor branch on insert
  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_categories_branch_unique_insert
    BEFORE INSERT ON categories
    WHEN NEW.parent IS NOT NULL
    BEGIN
      WITH RECURSIVE ancestors(id, name, parent) AS (
        SELECT id, name, parent FROM categories WHERE id = NEW.parent
        UNION ALL
        SELECT c.id, c.name, c.parent FROM categories c JOIN ancestors a ON c.id = a.parent
      )
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM ancestors WHERE LOWER(name) = LOWER(NEW.name))
        THEN RAISE(ABORT, 'Category name cannot be repeated in its own branch')
      END;
    END;
  `);

  // Prevent repeated category name in ancestor or descendant branch on update
  await db.raw(`
    CREATE TRIGGER IF NOT EXISTS trg_categories_branch_unique_update
    BEFORE UPDATE OF name, parent ON categories
    BEGIN
      WITH RECURSIVE
        ancestors(id, name, parent) AS (
          SELECT id, name, parent FROM categories WHERE id = NEW.parent
          UNION ALL
          SELECT c.id, c.name, c.parent FROM categories c JOIN ancestors a ON c.id = a.parent
        ),
        descendants(id, name) AS (
          SELECT id, name FROM categories WHERE parent = OLD.id
          UNION ALL
          SELECT c.id, c.name FROM categories c JOIN descendants d ON c.parent = d.id
        )
      SELECT CASE
        WHEN EXISTS (SELECT 1 FROM ancestors WHERE id != OLD.id AND LOWER(name) = LOWER(NEW.name))
          OR EXISTS (SELECT 1 FROM descendants WHERE LOWER(name) = LOWER(NEW.name))
        THEN RAISE(ABORT, 'Category name cannot be repeated in its own branch')
      END;
    END;
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS tags (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      name TEXT NOT NULL UNIQUE,
      description TEXT DEFAULT NULL
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS articles (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      title TEXT NOT NULL UNIQUE,
      content TEXT DEFAULT NULL,
      category INTEGER DEFAULT NULL REFERENCES categories(id) ON UPDATE CASCADE ON DELETE RESTRICT,
      source_type TEXT NOT NULL DEFAULT 'manual' CHECK (source_type IN ('manual', 'markdown', 'pdf', 'html')),
      source_uri TEXT DEFAULT NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS articles_tags (
      article INTEGER NOT NULL REFERENCES articles(id) ON UPDATE CASCADE ON DELETE CASCADE,
      tag INTEGER NOT NULL REFERENCES tags(id) ON UPDATE CASCADE ON DELETE CASCADE,
      PRIMARY KEY (article, tag)
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS media_uploads (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      filename TEXT NOT NULL,
      mime_type TEXT NOT NULL,
      storage_path TEXT NOT NULL,
      size_bytes INTEGER NOT NULL,
      article_id INTEGER DEFAULT NULL REFERENCES articles(id) ON UPDATE CASCADE ON DELETE SET NULL,
      created_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);

  await db.raw(`
    CREATE TABLE IF NOT EXISTS settings (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL,
      updated_at DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP
    );
  `);
}

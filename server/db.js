// Camada de persistência com suporte nativo ao Neon Postgres (@neondatabase/serverless)
// e fallback local em arquivo JSON quando DATABASE_URL não estiver definido.
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { neon } from '@neondatabase/serverless';
import { notifyUserTelegram } from './telegram.js';

export const uid = () => crypto.randomUUID();
export const now = () => new Date().toISOString();

// ---------------------------------------------------------------------------
// Cliente Neon Postgres (lazy initialization)
// ---------------------------------------------------------------------------
let _sql = null;
let _schemaReady = null;

export function isPostgresConfigured() {
  return Boolean(process.env.DATABASE_URL || process.env.POSTGRES_URL);
}

function getSql() {
  if (!_sql) {
    const url = process.env.DATABASE_URL || process.env.POSTGRES_URL;
    if (!url) throw new Error('DATABASE_URL não configurada.');
    _sql = neon(url);
  }
  return _sql;
}

export async function ensureSchema() {
  if (!isPostgresConfigured()) return false;
  if (_schemaReady) return _schemaReady;
  _schemaReady = (async () => {
    const sql = getSql();
    await sql`
      CREATE TABLE IF NOT EXISTS users (
        id TEXT PRIMARY KEY,
        nome TEXT NOT NULL,
        sobrenome TEXT DEFAULT '',
        email TEXT UNIQUE NOT NULL,
        telefone TEXT DEFAULT '',
        password_hash TEXT NOT NULL,
        settings JSONB NOT NULL DEFAULT '{}'::jsonb,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`ALTER TABLE users ADD COLUMN IF NOT EXISTS telefone TEXT DEFAULT ''`;
    await sql`
      CREATE TABLE IF NOT EXISTS concursos (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_concursos_user_created ON concursos(user_id, created_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS notificacoes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        concurso_id TEXT,
        lida BOOLEAN NOT NULL DEFAULT FALSE,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_notificacoes_user_created ON notificacoes(user_id, created_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_flashcards (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        concurso_id TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_flashcards_user_concurso ON live_flashcards(user_id, concurso_id, created_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_avaliacoes (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        concurso_id TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_avaliacoes_user_concurso ON live_avaliacoes(user_id, concurso_id, updated_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_sessions (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        concurso_id TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_sessions_user_concurso ON live_sessions(user_id, concurso_id, created_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_materiais (
        id TEXT PRIMARY KEY,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        concurso_id TEXT,
        data JSONB NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
      )
    `;
    await sql`CREATE INDEX IF NOT EXISTS idx_live_materiais_user_concurso ON live_materiais(user_id, concurso_id, updated_at DESC)`;
    await sql`
      CREATE TABLE IF NOT EXISTS live_upload_chunks (
        upload_id TEXT NOT NULL,
        chunk_index INTEGER NOT NULL,
        user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
        meta JSONB NOT NULL DEFAULT '{}'::jsonb,
        payload_b64 TEXT NOT NULL,
        created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
        PRIMARY KEY (upload_id, chunk_index)
      )
    `;
    return true;
  })().catch((err) => {
    _schemaReady = null;
    throw err;
  });
  return _schemaReady;
}

// ---------------------------------------------------------------------------
// Fallback local em JSON (usado somente quando DATABASE_URL não está definida)
// ---------------------------------------------------------------------------
const DEFAULT_DATA_DIR = process.env.VERCEL ? '/tmp/jornada-data' : path.resolve(process.cwd(), 'data');
const DATA_DIR = process.env.DATA_DIR || DEFAULT_DATA_DIR;
const DB_FILE = path.join(DATA_DIR, 'db.json');
const EMPTY_LOCAL = {
  users: [],
  concursos: [],
  notificacoes: [],
  liveFlashcards: [],
  liveAvaliacoes: [],
  liveSessions: [],
  liveMateriais: [],
  settings: {},
};

let localState = null;
let writeChain = Promise.resolve();
const localChunkStore = new Map();

function loadLocal() {
  if (localState) return localState;
  fs.mkdirSync(DATA_DIR, { recursive: true });
  if (fs.existsSync(DB_FILE)) {
    try {
      localState = { ...structuredClone(EMPTY_LOCAL), ...JSON.parse(fs.readFileSync(DB_FILE, 'utf8')) };
      if (!Array.isArray(localState.users)) localState.users = [];
      if (!Array.isArray(localState.liveFlashcards)) localState.liveFlashcards = [];
      if (!Array.isArray(localState.liveAvaliacoes)) localState.liveAvaliacoes = [];
      if (!Array.isArray(localState.liveSessions)) localState.liveSessions = [];
      if (!Array.isArray(localState.liveMateriais)) localState.liveMateriais = [];
    } catch {
      localState = structuredClone(EMPTY_LOCAL);
    }
  } else {
    localState = structuredClone(EMPTY_LOCAL);
  }
  return localState;
}

function persistLocal() {
  const snapshot = JSON.stringify(localState, null, 2);
  writeChain = writeChain.then(async () => {
    const tmp = `${DB_FILE}.tmp`;
    await fs.promises.writeFile(tmp, snapshot, 'utf8');
    await fs.promises.rename(tmp, DB_FILE);
  }).catch((err) => console.error('[db] Falha ao salvar localmente:', err));
  return writeChain;
}

function formatUserRow(row) {
  if (!row) return null;
  return {
    id: row.id,
    nome: row.nome,
    sobrenome: row.sobrenome || '',
    email: row.email,
    telefone: row.telefone || '',
    passwordHash: row.password_hash ?? row.passwordHash,
    settings: row.settings || {},
    createdAt: row.created_at ? new Date(row.created_at).toISOString() : row.createdAt,
  };
}

// ---------------------------------------------------------------------------
// API unificada do banco (todas as operações de concurso/notificação são isoladas por userId)
// ---------------------------------------------------------------------------
export const db = {
  // ---------- Usuários ----------
  async createUser({ nome, sobrenome = '', email, telefone = '', passwordHash }) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    const cleanPhone = String(telefone || '').trim();
    const id = uid();
    const createdAt = now();

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        INSERT INTO users (id, nome, sobrenome, email, telefone, password_hash, settings, created_at, updated_at)
        VALUES (${id}, ${nome.trim()}, ${sobrenome.trim()}, ${cleanEmail}, ${cleanPhone}, ${passwordHash}, '{}'::jsonb, ${createdAt}, ${createdAt})
        RETURNING *
      `;
      return formatUserRow(rows[0]);
    }

    const s = loadLocal();
    if (s.users.some((u) => u.email === cleanEmail)) {
      const err = new Error('Já existe uma conta cadastrada com este e-mail.');
      err.status = 409;
      throw err;
    }
    const user = {
      id,
      nome: nome.trim(),
      sobrenome: sobrenome.trim(),
      email: cleanEmail,
      telefone: cleanPhone,
      passwordHash,
      settings: {},
      createdAt,
    };
    s.users.push(user);
    await persistLocal();
    return user;
  },

  async updateUser(id, { nome, sobrenome, email, telefone, passwordHash }) {
    const current = await this.getUserById(id);
    if (!current) return null;

    const nextNome = nome !== undefined ? String(nome).trim() : current.nome;
    const nextSobrenome = sobrenome !== undefined ? String(sobrenome).trim() : (current.sobrenome || '');
    const nextEmail = email !== undefined ? String(email).trim().toLowerCase() : current.email;
    const nextTelefone = telefone !== undefined ? String(telefone).trim() : (current.telefone || '');
    const nextPasswordHash = passwordHash || current.passwordHash;
    const ts = now();

    if (nextEmail !== current.email) {
      const other = await this.getUserByEmail(nextEmail);
      if (other && other.id !== id) {
        const err = new Error('Este e-mail já está em uso por outra conta.');
        err.status = 409;
        throw err;
      }
    }

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        UPDATE users
        SET nome = ${nextNome},
            sobrenome = ${nextSobrenome},
            email = ${nextEmail},
            telefone = ${nextTelefone},
            password_hash = ${nextPasswordHash},
            updated_at = ${ts}
        WHERE id = ${id}
        RETURNING *
      `;
      return formatUserRow(rows[0]);
    }

    const s = loadLocal();
    const idx = s.users.findIndex((u) => u.id === id);
    if (idx === -1) return null;
    s.users[idx] = {
      ...s.users[idx],
      nome: nextNome,
      sobrenome: nextSobrenome,
      email: nextEmail,
      telefone: nextTelefone,
      passwordHash: nextPasswordHash,
      updatedAt: ts,
    };
    await persistLocal();
    return s.users[idx];
  },

  async getUserByEmail(email) {
    const cleanEmail = String(email || '').trim().toLowerCase();
    if (!cleanEmail) return null;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT * FROM users WHERE email = ${cleanEmail} LIMIT 1`;
      return formatUserRow(rows[0]);
    }
    return loadLocal().users.find((u) => u.email === cleanEmail) || null;
  },

  async getUserById(id) {
    if (!id) return null;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT * FROM users WHERE id = ${id} LIMIT 1`;
      return formatUserRow(rows[0]);
    }
    return loadLocal().users.find((u) => u.id === id) || null;
  },

  // ---------- Concursos (isolados por userId) ----------
  async listConcursos(userId) {
    if (!userId) return [];
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        SELECT data FROM concursos
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
      `;
      return rows.map((r) => ({ ...r.data, userId }));
    }
    return loadLocal().concursos.filter((c) => c.userId === userId);
  },

  async listAllConcursosForMonitor() {
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT user_id, data FROM concursos ORDER BY created_at DESC`;
      return rows.map((r) => ({ ...r.data, userId: r.user_id }));
    }
    return loadLocal().concursos;
  },

  async getConcurso(userId, id) {
    if (!id) return null;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = userId
        ? await sql`SELECT user_id, data FROM concursos WHERE id = ${id} AND user_id = ${userId} LIMIT 1`
        : await sql`SELECT user_id, data FROM concursos WHERE id = ${id} LIMIT 1`;
      if (!rows[0]) return null;
      return { ...rows[0].data, userId: rows[0].user_id };
    }
    const c = loadLocal().concursos.find((x) => x.id === id && (!userId || x.userId === userId));
    return c || null;
  },

  async createConcurso(userId, data) {
    const id = uid();
    const ts = now();
    const c = {
      ...data,
      id,
      userId,
      provas: (data.provas || []).map((p) => ({ ...p, id: p.id || uid() })),
      createdAt: ts,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        INSERT INTO concursos (id, user_id, data, created_at, updated_at)
        VALUES (${id}, ${userId}, ${JSON.stringify(c)}::jsonb, ${ts}, ${ts})
      `;
      return c;
    }

    loadLocal().concursos.unshift(c);
    await persistLocal();
    return c;
  },

  async updateConcurso(userId, id, patch) {
    const current = await this.getConcurso(userId, id);
    if (!current) return null;
    const ownerId = userId || current.userId;
    const ts = now();
    const merged = { ...current, ...patch, id, userId: ownerId, updatedAt: ts };
    if (merged.provas) merged.provas = merged.provas.map((p) => ({ ...p, id: p.id || uid() }));

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        UPDATE concursos
        SET data = ${JSON.stringify(merged)}::jsonb, updated_at = ${ts}
        WHERE id = ${id} AND user_id = ${ownerId}
      `;
      return merged;
    }

    const list = loadLocal().concursos;
    const idx = list.findIndex((c) => c.id === id && c.userId === ownerId);
    if (idx === -1) return null;
    list[idx] = merged;
    await persistLocal();
    return merged;
  },

  async deleteConcurso(userId, id) {
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`DELETE FROM notificacoes WHERE concurso_id = ${id} AND user_id = ${userId}`;
      await sql`DELETE FROM live_flashcards WHERE concurso_id = ${id} AND user_id = ${userId}`;
      await sql`DELETE FROM live_avaliacoes WHERE concurso_id = ${id} AND user_id = ${userId}`;
      await sql`DELETE FROM live_sessions WHERE concurso_id = ${id} AND user_id = ${userId}`;
      await sql`DELETE FROM live_materiais WHERE concurso_id = ${id} AND user_id = ${userId}`;
      const rows = await sql`DELETE FROM concursos WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
      return rows.length > 0;
    }

    const s = loadLocal();
    const before = s.concursos.length;
    s.concursos = s.concursos.filter((c) => !(c.id === id && c.userId === userId));
    s.notificacoes = s.notificacoes.filter((n) => !(n.concursoId === id && n.userId === userId));
    s.liveFlashcards = s.liveFlashcards.filter((f) => !(f.concursoId === id && f.userId === userId));
    s.liveAvaliacoes = s.liveAvaliacoes.filter((a) => !(a.concursoId === id && a.userId === userId));
    s.liveSessions = s.liveSessions.filter((ls) => !(ls.concursoId === id && ls.userId === userId));
    s.liveMateriais = s.liveMateriais.filter((m) => !(m.concursoId === id && m.userId === userId));
    await persistLocal();
    return s.concursos.length < before;
  },

  // ---------- Notificações (isoladas por userId) ----------
  async listNotificacoes(userId) {
    if (!userId) return [];
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        SELECT data, lida FROM notificacoes
        WHERE user_id = ${userId}
        ORDER BY created_at DESC
        LIMIT 100
      `;
      return rows.map((r) => ({ ...r.data, lida: r.lida }));
    }
    return loadLocal().notificacoes.filter((n) => n.userId === userId).slice(0, 100);
  },

  async addNotificacao(userId, n) {
    if (!userId) return null;
    const id = uid();
    const createdAt = now();
    const item = { id, userId, lida: false, createdAt, ...n };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        INSERT INTO notificacoes (id, user_id, concurso_id, lida, data, created_at)
        VALUES (${id}, ${userId}, ${item.concursoId || null}, ${Boolean(item.lida)}, ${JSON.stringify(item)}::jsonb, ${createdAt})
      `;
      await notifyUserTelegram(this, userId, item);
      return item;
    }

    const s = loadLocal();
    s.notificacoes.unshift(item);
    s.notificacoes = s.notificacoes.slice(0, 500);
    await persistLocal();
    await notifyUserTelegram(this, userId, item);
    return item;
  },

  async markNotificacoes(userId, ids, lida = true) {
    if (!userId) return;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      if (Array.isArray(ids) && ids.length) {
        await sql`
          UPDATE notificacoes
          SET lida = ${lida}, data = jsonb_set(data, '{lida}', ${lida ? 'true' : 'false'}::jsonb)
          WHERE user_id = ${userId} AND id = ANY(${ids})
        `;
      } else {
        await sql`
          UPDATE notificacoes
          SET lida = ${lida}, data = jsonb_set(data, '{lida}', ${lida ? 'true' : 'false'}::jsonb)
          WHERE user_id = ${userId}
        `;
      }
      return;
    }

    const set = ids ? new Set(ids) : null;
    for (const n of loadLocal().notificacoes) {
      if (n.userId === userId && (!set || set.has(n.id))) n.lida = lida;
    }
    await persistLocal();
  },

  async deleteNotificacao(userId, id) {
    if (!userId) return;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`DELETE FROM notificacoes WHERE id = ${id} AND user_id = ${userId}`;
      return;
    }
    const s = loadLocal();
    s.notificacoes = s.notificacoes.filter((n) => !(n.id === id && n.userId === userId));
    await persistLocal();
  },

  // ---------- Configurações (por usuário) ----------
  async getSettings(userId) {
    if (!userId) return isPostgresConfigured() ? {} : (loadLocal().settings || {});
    const user = await this.getUserById(userId);
    return user?.settings || {};
  },

  async updateSettings(userId, patch) {
    if (!userId) {
      if (isPostgresConfigured()) return patch;
      const s = loadLocal();
      s.settings = { ...s.settings, ...patch };
      await persistLocal();
      return s.settings;
    }

    const current = await this.getSettings(userId);
    const merged = { ...current, ...patch };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        UPDATE users
        SET settings = ${JSON.stringify(merged)}::jsonb, updated_at = ${now()}
        WHERE id = ${userId}
      `;
      return merged;
    }

    const s = loadLocal();
    const u = s.users.find((x) => x.id === userId);
    if (u) {
      u.settings = merged;
      await persistLocal();
    }
    return merged;
  },

  // ---------- Aprendizado Supervisionado (Flashcards, Avaliações e Sessões Live) ----------
  async listFlashcards(userId, concursoId = null) {
    if (!userId) return [];
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = concursoId
        ? await sql`
            SELECT data FROM live_flashcards
            WHERE user_id = ${userId} AND concurso_id = ${concursoId}
            ORDER BY created_at DESC
            LIMIT 300
          `
        : await sql`
            SELECT data FROM live_flashcards
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
            LIMIT 300
          `;
      return rows.map((r) => r.data);
    }
    return loadLocal().liveFlashcards
      .filter((f) => f.userId === userId && (!concursoId || f.concursoId === concursoId))
      .slice(0, 300);
  },

  async createFlashcard(userId, data) {
    const id = uid();
    const ts = now();
    const card = {
      id,
      userId,
      concursoId: data.concursoId || null,
      sessionId: data.sessionId || null,
      frente: String(data.frente || '').trim(),
      verso: String(data.verso || '').trim(),
      disciplina: String(data.disciplina || '').trim(),
      tagAssunto: String(data.tagAssunto || '').trim(),
      banca: String(data.banca || '').trim(),
      armadilhaBanca: String(data.armadilhaBanca || '').trim(),
      origem: data.origem || 'live_ia',
      revisoes: Number(data.revisoes) || 0,
      ultimaRevisaoEm: null,
      createdAt: ts,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        INSERT INTO live_flashcards (id, user_id, concurso_id, data, created_at, updated_at)
        VALUES (${id}, ${userId}, ${card.concursoId}, ${JSON.stringify(card)}::jsonb, ${ts}, ${ts})
      `;
      return card;
    }

    const s = loadLocal();
    s.liveFlashcards.unshift(card);
    await persistLocal();
    return card;
  },

  async updateFlashcard(userId, id, patch) {
    if (!userId || !id) return null;
    const ts = now();

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT data FROM live_flashcards WHERE id = ${id} AND user_id = ${userId} LIMIT 1`;
      if (!rows[0]) return null;
      const merged = { ...rows[0].data, ...patch, id, userId, updatedAt: ts };
      await sql`
        UPDATE live_flashcards
        SET data = ${JSON.stringify(merged)}::jsonb, updated_at = ${ts}
        WHERE id = ${id} AND user_id = ${userId}
      `;
      return merged;
    }

    const s = loadLocal();
    const idx = s.liveFlashcards.findIndex((f) => f.id === id && f.userId === userId);
    if (idx === -1) return null;
    s.liveFlashcards[idx] = { ...s.liveFlashcards[idx], ...patch, id, userId, updatedAt: ts };
    await persistLocal();
    return s.liveFlashcards[idx];
  },

  async deleteFlashcard(userId, id) {
    if (!userId || !id) return false;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`DELETE FROM live_flashcards WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
      return rows.length > 0;
    }
    const s = loadLocal();
    const before = s.liveFlashcards.length;
    s.liveFlashcards = s.liveFlashcards.filter((f) => !(f.id === id && f.userId === userId));
    await persistLocal();
    return s.liveFlashcards.length < before;
  },

  async listAvaliacoes(userId, concursoId = null) {
    if (!userId) return [];
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = concursoId
        ? await sql`
            SELECT data FROM live_avaliacoes
            WHERE user_id = ${userId} AND concurso_id = ${concursoId}
            ORDER BY updated_at DESC
            LIMIT 300
          `
        : await sql`
            SELECT data FROM live_avaliacoes
            WHERE user_id = ${userId}
            ORDER BY updated_at DESC
            LIMIT 300
          `;
      return rows.map((r) => r.data);
    }
    return loadLocal().liveAvaliacoes
      .filter((a) => a.userId === userId && (!concursoId || a.concursoId === concursoId))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, 300);
  },

  async upsertAvaliacaoTopico(userId, data) {
    const normKey = (v) => String(v || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim();
    const discKey = normKey(data.disciplina);
    const topKey = normKey(data.topico);
    const existingList = await this.listAvaliacoes(userId, data.concursoId || null);
    const existing = existingList.find((a) => normKey(a.disciplina) === discKey && normKey(a.topico) === topKey);

    const ts = now();
    const dominio = Math.max(0, Math.min(100, Math.round(Number(data.nivelDominio) || 0)));
    const diasRevisao = dominio < 50 ? 1 : dominio < 75 ? 3 : dominio < 90 ? 7 : 15;
    const proximaRevisaoEm = new Date(Date.now() + diasRevisao * 86_400_000).toISOString();

    const record = {
      id: existing?.id || uid(),
      userId,
      concursoId: data.concursoId || null,
      sessionId: data.sessionId || null,
      banca: String(data.banca || existing?.banca || '').trim(),
      disciplina: String(data.disciplina || existing?.disciplina || 'Geral').trim(),
      topico: String(data.topico || existing?.topico || 'Tópico geral').trim(),
      nivelDominio: dominio,
      acertos: (Number(existing?.acertos) || 0) + (Number(data.acertos) || 0),
      erros: (Number(existing?.erros) || 0) + (Number(data.erros) || 0),
      avaliacoesCount: (Number(existing?.avaliacoesCount) || 0) + 1,
      observacao: String(data.observacao || existing?.observacao || '').trim(),
      proximaRevisaoEm,
      createdAt: existing?.createdAt || ts,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      if (existing) {
        await sql`
          UPDATE live_avaliacoes
          SET data = ${JSON.stringify(record)}::jsonb, updated_at = ${ts}
          WHERE id = ${record.id} AND user_id = ${userId}
        `;
      } else {
        await sql`
          INSERT INTO live_avaliacoes (id, user_id, concurso_id, data, created_at, updated_at)
          VALUES (${record.id}, ${userId}, ${record.concursoId}, ${JSON.stringify(record)}::jsonb, ${ts}, ${ts})
        `;
      }
      return record;
    }

    const s = loadLocal();
    const idx = s.liveAvaliacoes.findIndex((a) => a.id === record.id && a.userId === userId);
    if (idx >= 0) s.liveAvaliacoes[idx] = record;
    else s.liveAvaliacoes.unshift(record);
    await persistLocal();
    return record;
  },

  async listLiveSessions(userId, concursoId = null, limit = 30) {
    if (!userId) return [];
    const max = Math.max(1, Math.min(100, Number(limit) || 30));
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = concursoId
        ? await sql`
            SELECT data FROM live_sessions
            WHERE user_id = ${userId} AND concurso_id = ${concursoId}
            ORDER BY created_at DESC
            LIMIT ${max}
          `
        : await sql`
            SELECT data FROM live_sessions
            WHERE user_id = ${userId}
            ORDER BY created_at DESC
            LIMIT ${max}
          `;
      return rows.map((r) => r.data);
    }
    return loadLocal().liveSessions
      .filter((ls) => ls.userId === userId && (!concursoId || ls.concursoId === concursoId))
      .slice(0, max);
  },

  async getLiveSession(userId, id) {
    if (!userId || !id) return null;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT data FROM live_sessions WHERE id = ${id} AND user_id = ${userId} LIMIT 1`;
      return rows[0]?.data || null;
    }
    return loadLocal().liveSessions.find((ls) => ls.id === id && ls.userId === userId) || null;
  },

  async createLiveSession(userId, data) {
    const id = uid();
    const ts = now();
    const session = {
      id,
      userId,
      concursoId: data.concursoId || null,
      materialId: data.materialId || null,
      status: 'active',
      modo: data.modo || 'arguicao_feynman',
      banca: data.banca || '',
      cargo: data.cargo || '',
      disciplina: data.disciplina || '',
      topico: data.topico || '',
      model: data.model || 'gemini-3.8-live',
      voice: data.voice || 'Aoede',
      duracaoSegundos: 0,
      usage: {
        promptTokens: 0,
        responseTokens: 0,
        totalTokens: 0,
        audioInputSeconds: 0,
        audioOutputSeconds: 0,
        framesEnviados: 0,
      },
      toolCallsCount: 0,
      flashcardsCriados: 0,
      avaliacoesRegistradas: 0,
      resumo: null,
      transcricao: [],
      createdAt: ts,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        INSERT INTO live_sessions (id, user_id, concurso_id, data, created_at, updated_at)
        VALUES (${id}, ${userId}, ${session.concursoId}, ${JSON.stringify(session)}::jsonb, ${ts}, ${ts})
      `;
      return session;
    }

    const s = loadLocal();
    s.liveSessions.unshift(session);
    s.liveSessions = s.liveSessions.slice(0, 300);
    await persistLocal();
    return session;
  },

  async updateLiveSession(userId, id, patch) {
    const current = await this.getLiveSession(userId, id);
    if (!current) return null;
    const ts = now();
    const merged = {
      ...current,
      ...patch,
      usage: patch.usage ? { ...(current.usage || {}), ...patch.usage } : (current.usage || {}),
      id,
      userId,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        UPDATE live_sessions
        SET data = ${JSON.stringify(merged)}::jsonb, updated_at = ${ts}
        WHERE id = ${id} AND user_id = ${userId}
      `;
      return merged;
    }

    const s = loadLocal();
    const idx = s.liveSessions.findIndex((ls) => ls.id === id && ls.userId === userId);
    if (idx === -1) return null;
    s.liveSessions[idx] = merged;
    await persistLocal();
    return merged;
  },

  async getLiveUsageStats(userId, concursoId = null) {
    const sessions = await this.listLiveSessions(userId, concursoId, 100);
    const todayPrefix = new Date().toISOString().slice(0, 10);
    let totalSegundos = 0;
    let totalTokens = 0;
    let promptTokens = 0;
    let responseTokens = 0;
    let framesEnviados = 0;
    let sessoesHoje = 0;
    let segundosHoje = 0;

    for (const s of sessions) {
      const dur = Number(s.duracaoSegundos) || 0;
      const u = s.usage || {};
      totalSegundos += dur;
      totalTokens += Number(u.totalTokens) || 0;
      promptTokens += Number(u.promptTokens) || 0;
      responseTokens += Number(u.responseTokens) || 0;
      framesEnviados += Number(u.framesEnviados) || 0;
      if (String(s.createdAt || '').startsWith(todayPrefix)) {
        sessoesHoje += 1;
        segundosHoje += dur;
      }
    }

    return {
      totalSessoes: sessions.length,
      totalSegundos,
      totalTokens,
      promptTokens,
      responseTokens,
      framesEnviados,
      sessoesHoje,
      segundosHoje,
    };
  },

  // ---------- Professor Especialista: Materiais Didáticos & Cadernos Analisados ----------
  async listMateriais(userId, concursoId = null) {
    if (!userId) return [];
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = concursoId
        ? await sql`
            SELECT data FROM live_materiais
            WHERE user_id = ${userId} AND concurso_id = ${concursoId}
            ORDER BY updated_at DESC
            LIMIT 50
          `
        : await sql`
            SELECT data FROM live_materiais
            WHERE user_id = ${userId}
            ORDER BY updated_at DESC
            LIMIT 50
          `;
      return rows.map((r) => r.data);
    }
    return loadLocal().liveMateriais
      .filter((m) => m.userId === userId && (!concursoId || m.concursoId === concursoId))
      .sort((a, b) => String(b.updatedAt || '').localeCompare(String(a.updatedAt || '')))
      .slice(0, 50);
  },

  async getMaterial(userId, id) {
    if (!userId || !id) return null;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`SELECT data FROM live_materiais WHERE id = ${id} AND user_id = ${userId} LIMIT 1`;
      return rows[0]?.data || null;
    }
    return loadLocal().liveMateriais.find((m) => m.id === id && m.userId === userId) || null;
  },

  async createMaterial(userId, data) {
    const id = data.id || uid();
    const ts = now();
    const record = {
      ...data,
      id,
      userId,
      concursoId: data.concursoId || null,
      createdAt: ts,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        INSERT INTO live_materiais (id, user_id, concurso_id, data, created_at, updated_at)
        VALUES (${id}, ${userId}, ${record.concursoId}, ${JSON.stringify(record)}::jsonb, ${ts}, ${ts})
      `;
      return record;
    }

    const s = loadLocal();
    s.liveMateriais.unshift(record);
    s.liveMateriais = s.liveMateriais.slice(0, 100);
    await persistLocal();
    return record;
  },

  async updateMaterial(userId, id, patch) {
    const current = await this.getMaterial(userId, id);
    if (!current) return null;
    const ts = now();
    const merged = {
      ...current,
      ...patch,
      id,
      userId,
      updatedAt: ts,
    };

    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`
        UPDATE live_materiais
        SET data = ${JSON.stringify(merged)}::jsonb, updated_at = ${ts}
        WHERE id = ${id} AND user_id = ${userId}
      `;
      return merged;
    }

    const s = loadLocal();
    const idx = s.liveMateriais.findIndex((m) => m.id === id && m.userId === userId);
    if (idx === -1) return null;
    s.liveMateriais[idx] = merged;
    await persistLocal();
    return merged;
  },

  async deleteMaterial(userId, id) {
    if (!userId || !id) return false;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`DELETE FROM live_materiais WHERE id = ${id} AND user_id = ${userId} RETURNING id`;
      return rows.length > 0;
    }
    const s = loadLocal();
    const before = s.liveMateriais.length;
    s.liveMateriais = s.liveMateriais.filter((m) => !(m.id === id && m.userId === userId));
    await persistLocal();
    return s.liveMateriais.length < before;
  },

  // ---------- Staging temporário de chunks de arquivos (compatível com Vercel Serverless) ----------
  async saveUploadChunk(userId, uploadId, chunkIndex, buffer, meta = {}) {
    const b64 = Buffer.isBuffer(buffer) ? buffer.toString('base64') : String(buffer || '');
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      await sql`DELETE FROM live_upload_chunks WHERE created_at < NOW() - INTERVAL '45 minutes'`.catch(() => {});
      await sql`
        INSERT INTO live_upload_chunks (upload_id, chunk_index, user_id, meta, payload_b64, created_at)
        VALUES (${uploadId}, ${chunkIndex}, ${userId}, ${JSON.stringify(meta)}::jsonb, ${b64}, NOW())
        ON CONFLICT (upload_id, chunk_index)
        DO UPDATE SET payload_b64 = EXCLUDED.payload_b64, meta = EXCLUDED.meta, created_at = NOW()
      `;
      return;
    }
    const nowMs = Date.now();
    for (const [k, v] of localChunkStore.entries()) {
      if (nowMs - v.ts > 45 * 60_000) localChunkStore.delete(k);
    }
    localChunkStore.set(`${userId}:${uploadId}:${chunkIndex}`, { b64, meta, ts: nowMs });
  },

  async consumeUploadChunks(userId, uploadId, totalChunks) {
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        SELECT chunk_index, payload_b64, meta
        FROM live_upload_chunks
        WHERE upload_id = ${uploadId} AND user_id = ${userId} AND chunk_index >= 0
        ORDER BY chunk_index ASC
      `;
      await sql`DELETE FROM live_upload_chunks WHERE upload_id = ${uploadId} AND user_id = ${userId} AND chunk_index >= 0`;
      if (rows.length < totalChunks) {
        throw Object.assign(new Error('Falha ao remontar partes do arquivo enviado. Tente reenviar o arquivo.'), { status: 400 });
      }
      const buffers = rows.map((r) => Buffer.from(r.payload_b64, 'base64'));
      return { buffer: Buffer.concat(buffers), meta: rows[0]?.meta || {} };
    }

    const buffers = [];
    let firstMeta = {};
    for (let i = 0; i < totalChunks; i++) {
      const key = `${userId}:${uploadId}:${i}`;
      const entry = localChunkStore.get(key);
      localChunkStore.delete(key);
      if (!entry) {
        throw Object.assign(new Error('Parte do arquivo expirada ou ausente. Tente reenviar o arquivo.'), { status: 400 });
      }
      if (i === 0) firstMeta = entry.meta || {};
      buffers.push(Buffer.from(entry.b64, 'base64'));
    }
    return { buffer: Buffer.concat(buffers), meta: firstMeta };
  },

  async saveStagedPayload(userId, stageId, payloadObj) {
    const b64 = Buffer.from(JSON.stringify(payloadObj), 'utf8').toString('base64');
    await this.saveUploadChunk(userId, `stage:${stageId}`, -1, b64, { staged: true });
  },

  async getStagedPayload(userId, stageId, { consume = false } = {}) {
    const uploadId = `stage:${stageId}`;
    if (isPostgresConfigured()) {
      await ensureSchema();
      const sql = getSql();
      const rows = await sql`
        SELECT payload_b64 FROM live_upload_chunks
        WHERE upload_id = ${uploadId} AND user_id = ${userId} AND chunk_index = -1
        LIMIT 1
      `;
      if (consume) {
        await sql`DELETE FROM live_upload_chunks WHERE upload_id = ${uploadId} AND user_id = ${userId}`.catch(() => {});
      }
      if (!rows[0]) return null;
      return JSON.parse(Buffer.from(rows[0].payload_b64, 'base64').toString('utf8'));
    }
    const key = `${userId}:${uploadId}:-1`;
    const entry = localChunkStore.get(key);
    if (consume) localChunkStore.delete(key);
    if (!entry) return null;
    return JSON.parse(Buffer.from(entry.b64, 'base64').toString('utf8'));
  },
};

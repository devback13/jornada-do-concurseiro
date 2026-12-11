import 'dotenv/config';
import path from 'node:path';
import fs from 'node:fs';
import express from 'express';
import { db, isPostgresConfigured, ensureSchema } from './db.js';
import {
  validatePasswordStrength,
  hashPassword,
  verifyPassword,
  signSessionToken,
  verifySessionToken,
  extractTokenFromReq,
  setSessionCookie,
  clearSessionCookie,
} from './auth.js';
import {
  extractEdital,
  getEditalJobStatus,
  extractConteudo,
  getConteudoJobStatus,
  extractGabarito,
  getGabaritoJobStatus,
  getAllProvidersConfig,
  testAi,
  PROVIDERS,
  PROVIDER_IDS,
  DEFAULT_MODEL,
} from './ai.js';
import { checkConcurso, runAll, startScheduler, isRunning, DEFAULT_HORARIOS } from './monitor.js';
import { normalizePhone, getTelegramStatus, syncTelegramChat, sendTelegramTest } from './telegram.js';
import {
  getPublicGeminiLiveSettings,
  testGeminiLive,
  createTutorSession,
  buildUpdatedLiveContext,
  executeLiveTool,
  finalizeTutorSession,
} from './liveTutor.js';
import {
  handleMaterialChunkUpload,
  startMaterialAnalysis,
  pollMaterialAnalysis,
  generateMoreQuestionsFromMaterial,
  generateVisualResourceForMaterial,
  synthesizeFromMaterial,
} from './professorMaterial.js';
import { resolveBancaId } from '../src/lib/bancas.js';

const app = express();
const PORT = Number(process.env.PORT || 5174);
app.use(express.json({ limit: '60mb' }));

// Remove dados internos volumosos do monitor antes de enviar ao cliente.
function publicConcurso(c, { full = false } = {}) {
  if (!c) return c;
  const { linhas, links, historico, ...mon } = c.monitor || {};
  return {
    ...c,
    monitor: c.monitor ? { ...mon, totalLinks: links?.length || 0, historico: full ? historico || [] : (historico || []).slice(0, 1) } : undefined,
  };
}

function publicUser(u) {
  if (!u) return null;
  return {
    id: u.id,
    nome: u.nome,
    sobrenome: u.sobrenome || '',
    email: u.email,
    telefone: u.telefone || '',
    createdAt: u.createdAt,
  };
}

const wrap = (fn) => (req, res, next) => Promise.resolve(fn(req, res, next)).catch(next);

// Middleware de autenticação para rotas privadas
const requireAuth = wrap(async (req, res, next) => {
  const token = extractTokenFromReq(req);
  const payload = verifySessionToken(token);
  if (!payload) {
    return res.status(401).json({ error: 'Sessão expirada ou não autenticada. Faça login para continuar.' });
  }
  const user = await db.getUserById(payload.sub);
  if (!user) {
    clearSessionCookie(res);
    return res.status(401).json({ error: 'Usuário não encontrado. Faça login novamente.' });
  }
  req.user = user;
  next();
});

// ----------------------------- Autenticação -----------------------------
app.post('/api/auth/register', wrap(async (req, res) => {
  const nome = String(req.body?.nome || '').trim();
  const sobrenome = String(req.body?.sobrenome || '').trim();
  const email = String(req.body?.email || '').trim().toLowerCase();
  const telefone = normalizePhone(req.body?.telefone || '');
  const password = String(req.body?.password || '');

  if (!nome) throw Object.assign(new Error('Informe o seu nome.'), { status: 400 });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error('Informe um endereço de e-mail válido.'), { status: 400 });
  }

  const strength = validatePasswordStrength(password);
  if (!strength.valid) {
    throw Object.assign(new Error(strength.message), { status: 400 });
  }

  const existing = await db.getUserByEmail(email);
  if (existing) {
    throw Object.assign(new Error('Já existe uma conta cadastrada com este e-mail.'), { status: 409 });
  }

  const passwordHash = await hashPassword(password);
  const user = await db.createUser({ nome, sobrenome, email, telefone, passwordHash });
  const token = signSessionToken(user);
  setSessionCookie(res, token);
  res.status(201).json({ user: publicUser(user), token });
}));

app.put('/api/auth/profile', requireAuth, wrap(async (req, res) => {
  const nome = req.body?.nome !== undefined ? String(req.body.nome).trim() : req.user.nome;
  const sobrenome = req.body?.sobrenome !== undefined ? String(req.body.sobrenome).trim() : (req.user.sobrenome || '');
  const email = req.body?.email !== undefined ? String(req.body.email).trim().toLowerCase() : req.user.email;
  const telefone = req.body?.telefone !== undefined ? normalizePhone(req.body.telefone) : (req.user.telefone || '');
  const newPassword = String(req.body?.newPassword || '');
  const currentPassword = String(req.body?.currentPassword || '');

  if (!nome) throw Object.assign(new Error('Informe o seu nome.'), { status: 400 });
  if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw Object.assign(new Error('Informe um endereço de e-mail válido.'), { status: 400 });
  }

  let passwordHash;
  if (newPassword) {
    if (!currentPassword || !(await verifyPassword(currentPassword, req.user.passwordHash))) {
      throw Object.assign(new Error('A senha atual informada está incorreta.'), { status: 400 });
    }
    const strength = validatePasswordStrength(newPassword);
    if (!strength.valid) {
      throw Object.assign(new Error(strength.message), { status: 400 });
    }
    passwordHash = await hashPassword(newPassword);
  }

  const updated = await db.updateUser(req.user.id, { nome, sobrenome, email, telefone, passwordHash });
  const token = signSessionToken(updated);
  setSessionCookie(res, token);
  res.json({ user: publicUser(updated), token });
}));

app.post('/api/auth/login', wrap(async (req, res) => {
  const email = String(req.body?.email || '').trim().toLowerCase();
  const password = String(req.body?.password || '');

  if (!email || !password) {
    throw Object.assign(new Error('Informe seu e-mail e senha.'), { status: 400 });
  }

  const user = await db.getUserByEmail(email);
  if (!user || !(await verifyPassword(password, user.passwordHash))) {
    throw Object.assign(new Error('E-mail ou senha inválidos.'), { status: 401 });
  }

  const token = signSessionToken(user);
  setSessionCookie(res, token);
  res.json({ user: publicUser(user), token });
}));

app.post('/api/auth/logout', (req, res) => {
  clearSessionCookie(res);
  res.status(204).end();
});

app.get('/api/auth/me', wrap(async (req, res) => {
  const token = extractTokenFromReq(req);
  const payload = verifySessionToken(token);
  if (!payload) return res.json({ user: null });
  const user = await db.getUserById(payload.sub);
  if (!user) {
    clearSessionCookie(res);
    return res.json({ user: null });
  }
  res.json({ user: publicUser(user) });
}));

// Suporte a Vercel Cron Jobs (GET /api/monitor/executar) — executa sobre todos os usuários
app.get('/api/monitor/executar', wrap(async (req, res) => {
  if (isRunning()) return res.status(409).json({ error: 'Uma verificação já está em andamento.' });
  res.json(await runAll('cron', null));
}));

// Campos que o cliente pode gravar em um concurso.
const ALLOWED = [
  'orgao', 'sigla', 'banca', 'url', 'editalUrl', 'numeroEdital', 'cidades', 'uf', 'inscricaoInicio', 'inscricaoFim',
  'taxaInscricao', 'dataProva', 'turnoProva', 'horarioProva', 'cargos', 'beneficios', 'estruturaProva', 'cronograma',
  'provas', 'conteudoProgramatico', 'observacoes', 'resumo', 'origem', 'favorito', 'inscrito', 'arquivado', 'cargoInteresse', 'cor', 'anotacoes',
];
const pick = (body) => Object.fromEntries(Object.entries(body || {}).filter(([k]) => ALLOWED.includes(k)));

function validate(data, partial = false) {
  if (!partial && !String(data.orgao || '').trim()) throw Object.assign(new Error('Informe o nome do órgão.'), { status: 400 });
  if (data.url) {
    try { new URL(data.url); } catch { throw Object.assign(new Error('URL do concurso inválida.'), { status: 400 }); }
  }
}

// ----------------------------- Concursos (isolados por usuário) -----------------------------
app.get('/api/concursos', requireAuth, wrap(async (req, res) => {
  const list = await db.listConcursos(req.user.id);
  res.json(list.map((c) => publicConcurso(c)));
}));

app.get('/api/concursos/:id', requireAuth, wrap(async (req, res) => {
  const c = await db.getConcurso(req.user.id, req.params.id);
  if (!c) return res.status(404).json({ error: 'Concurso não encontrado.' });
  res.json(publicConcurso(c, { full: true }));
}));

app.post('/api/concursos', requireAuth, wrap(async (req, res) => {
  const data = pick(req.body);
  validate(data);
  const c = await db.createConcurso(req.user.id, { origem: 'manual', ...data, monitor: data.url ? { ativo: true } : undefined });
  res.status(201).json(publicConcurso(c, { full: true }));
  if (c.url) checkConcurso(req.user.id, c.id, { skipAi: true }).catch(() => {});
}));

app.put('/api/concursos/:id', requireAuth, wrap(async (req, res) => {
  const current = await db.getConcurso(req.user.id, req.params.id);
  if (!current) return res.status(404).json({ error: 'Concurso não encontrado.' });
  const data = pick(req.body);
  validate({ ...current, ...data }, true);
  const urlChanged = 'url' in data && data.url !== current.url;
  if (urlChanged) data.monitor = data.url ? { ativo: true } : undefined;
  const c = await db.updateConcurso(req.user.id, req.params.id, data);
  res.json(publicConcurso(c, { full: true }));
  if (urlChanged && c.url) checkConcurso(req.user.id, c.id, { skipAi: true }).catch(() => {});
}));

app.delete('/api/concursos/:id', requireAuth, wrap(async (req, res) => {
  const ok = await db.deleteConcurso(req.user.id, req.params.id);
  res.status(ok ? 204 : 404).end();
}));

// ----------------------------- Monitoramento (em lote único) -----------------------------
app.post('/api/concursos/:id/verificar', requireAuth, wrap(async (req, res) => {
  if (req.body?.apenasEste === true) {
    const r = await checkConcurso(req.user.id, req.params.id, { manual: true });
    const updated = await db.getConcurso(req.user.id, req.params.id);
    return res.json({ ...r, verificados: 1, alterados: r.alterado ? 1 : 0, requisicoesIa: r.alterado ? 1 : 0, concurso: publicConcurso(updated, { full: true }) });
  }
  if (isRunning()) return res.status(409).json({ error: 'Uma verificação já está em andamento.' });
  const batch = await runAll('manual', req.user.id, { includeConcursoId: req.params.id });
  const updated = await db.getConcurso(req.user.id, req.params.id);
  const itemRes = batch.resultados?.[req.params.id] || { alterado: false };
  if (itemRes.erro && batch.verificados === 0) {
    throw Object.assign(new Error(`Falha ao acessar a página: ${itemRes.erro}`), { status: 502 });
  }
  res.json({
    ...batch,
    alterado: Boolean(itemRes.alterado),
    erro: itemRes.erro || null,
    concurso: updated ? publicConcurso(updated, { full: true }) : null,
  });
}));

app.put('/api/concursos/:id/monitor', requireAuth, wrap(async (req, res) => {
  const c = await db.getConcurso(req.user.id, req.params.id);
  if (!c) return res.status(404).json({ error: 'Concurso não encontrado.' });
  const monitor = { ...(c.monitor || {}) };
  if (typeof req.body.ativo === 'boolean') monitor.ativo = req.body.ativo;
  if (req.body.marcarVisto) monitor.alteracoesNaoVistas = 0;
  const updated = await db.updateConcurso(req.user.id, c.id, { monitor });
  res.json(publicConcurso(updated, { full: true }));
}));

app.post('/api/monitor/executar', requireAuth, wrap(async (req, res) => {
  if (isRunning()) return res.status(409).json({ error: 'Uma verificação já está em andamento.' });
  const concursoId = req.body?.concursoId || null;
  const batch = await runAll('manual', req.user.id, { includeConcursoId: concursoId });
  if (concursoId) {
    const updated = await db.getConcurso(req.user.id, concursoId);
    const itemRes = batch.resultados?.[concursoId] || { alterado: false };
    return res.json({
      ...batch,
      alterado: Boolean(itemRes.alterado),
      erro: itemRes.erro || null,
      concurso: updated ? publicConcurso(updated, { full: true }) : null,
    });
  }
  res.json(batch);
}));

// ----------------------------- Notificações -----------------------------
app.get('/api/notificacoes', requireAuth, wrap(async (req, res) => {
  const list = await db.listNotificacoes(req.user.id);
  res.json({ naoLidas: list.filter((n) => !n.lida).length, itens: list.slice(0, 100) });
}));
app.post('/api/notificacoes/lidas', requireAuth, wrap(async (req, res) => {
  await db.markNotificacoes(req.user.id, req.body?.ids || null, true);
  res.status(204).end();
}));
app.delete('/api/notificacoes/:id', requireAuth, wrap(async (req, res) => {
  await db.deleteNotificacao(req.user.id, req.params.id);
  res.status(204).end();
}));

// ----------------------------- IA -----------------------------
app.post('/api/ia/extrair', requireAuth, wrap(async (req, res) => {
  const { fileBase64, mimeType, text, url } = req.body || {};
  const result = await extractEdital({ fileBase64, mimeType, text, url: url?.trim() || undefined }, req.user.id);
  res.status(result.status === 'completed' ? 200 : 202).json(result);
}));

app.post(
  '/api/ia/extrair-arquivo',
  requireAuth,
  express.raw({ type: ['application/pdf', 'text/plain', 'text/html', 'application/octet-stream'], limit: '45mb' }),
  wrap(async (req, res) => {
    const fileBuffer = Buffer.isBuffer(req.body) && req.body.length ? req.body : null;
    const mimeType = req.headers['x-file-mime'] ? decodeURIComponent(String(req.headers['x-file-mime'])) : (req.headers['content-type'] || 'application/pdf').split(';')[0];
    const url = req.headers['x-concurso-url'] ? decodeURIComponent(String(req.headers['x-concurso-url'])).trim() : undefined;
    const result = await extractEdital({ fileBuffer, mimeType, url }, req.user.id);
    res.status(result.status === 'completed' ? 200 : 202).json(result);
  }),
);

app.post('/api/ia/status/:id', requireAuth, wrap(async (req, res) => {
  const { url = '', fontes = [] } = req.body || {};
  res.json(await getEditalJobStatus(req.params.id, { url, fontes, userId: req.user.id }));
}));

app.post('/api/ia/extrair-conteudo', requireAuth, wrap(async (req, res) => {
  const result = await extractConteudo(req.body || {}, req.user.id);
  res.status(result.status === 'completed' ? 200 : 202).json(result);
}));

app.post(
  '/api/ia/extrair-conteudo-arquivo',
  requireAuth,
  express.raw({ type: ['application/pdf', 'text/plain', 'text/html', 'application/octet-stream'], limit: '45mb' }),
  wrap(async (req, res) => {
    const fileBuffer = Buffer.isBuffer(req.body) && req.body.length ? req.body : null;
    const mimeType = req.headers['x-file-mime'] ? decodeURIComponent(String(req.headers['x-file-mime'])) : (req.headers['content-type'] || 'application/pdf').split(';')[0];
    let meta = {};
    if (req.headers['x-conteudo-meta']) {
      try {
        meta = JSON.parse(decodeURIComponent(String(req.headers['x-conteudo-meta'])));
      } catch {
        throw Object.assign(new Error('Metadados do conteúdo inválidos.'), { status: 400 });
      }
    }
    const result = await extractConteudo({
      fileBuffer,
      mimeType,
      url: meta.url?.trim() || undefined,
      orgao: meta.orgao || '',
      cargos: Array.isArray(meta.cargos) ? meta.cargos : [],
      disciplinasRef: Array.isArray(meta.disciplinasRef) ? meta.disciplinasRef : [],
    }, req.user.id);
    res.status(result.status === 'completed' ? 200 : 202).json(result);
  }),
);

app.post('/api/ia/conteudo-status/:id', requireAuth, wrap(async (req, res) => {
  const cargos = Array.isArray(req.body?.cargos) ? req.body.cargos : [];
  res.json(await getConteudoJobStatus(req.params.id, { cargos, userId: req.user.id }));
}));

app.post('/api/ia/extrair-gabarito', requireAuth, wrap(async (req, res) => {
  const result = await extractGabarito(req.body || {}, req.user.id);
  res.status(result.status === 'completed' ? 200 : 202).json(result);
}));

app.post('/api/ia/gabarito-status/:id', requireAuth, wrap(async (req, res) => {
  res.json(await getGabaritoJobStatus(req.params.id, req.body || {}, req.user.id));
}));

app.post('/api/ia/testar', requireAuth, wrap(async (req, res) => {
  const provider = typeof req.body?.provider === 'string' && PROVIDERS[req.body.provider] ? req.body.provider : null;
  res.json(await testAi(req.user.id, provider));
}));

// ----------------------------- Aprendizado Supervisionado (Gemini Live API) -----------------------------
app.get('/api/live-tutor/overview', requireAuth, wrap(async (req, res) => {
  const concursoId = req.query?.concursoId ? String(req.query.concursoId) : null;
  const [liveConfig, flashcards, avaliacoes, sessions, usage, materiais] = await Promise.all([
    getPublicGeminiLiveSettings(req.user.id),
    db.listFlashcards(req.user.id, concursoId),
    db.listAvaliacoes(req.user.id, concursoId),
    db.listLiveSessions(req.user.id, concursoId, 25),
    db.getLiveUsageStats(req.user.id, concursoId),
    db.listMateriais(req.user.id, concursoId),
  ]);
  res.json({ liveConfig, flashcards, avaliacoes, sessions, usage, materiais });
}));

app.post('/api/live-tutor/testar', requireAuth, wrap(async (req, res) => {
  res.json(await testGeminiLive(req.user.id));
}));

app.post('/api/live-tutor/session', requireAuth, wrap(async (req, res) => {
  res.json(await createTutorSession(req.user, req.body || {}));
}));

app.post('/api/live-tutor/context', requireAuth, wrap(async (req, res) => {
  res.json(await buildUpdatedLiveContext(req.user, req.body || {}));
}));

app.post('/api/live-tutor/tool', requireAuth, wrap(async (req, res) => {
  res.json(await executeLiveTool(req.user, req.body || {}));
}));

app.post('/api/live-tutor/session/:id/end', requireAuth, wrap(async (req, res) => {
  res.json(await finalizeTutorSession(req.user, req.params.id, req.body || {}));
}));

app.post('/api/live-tutor/flashcards', requireAuth, wrap(async (req, res) => {
  const frente = String(req.body?.frente || '').trim();
  const verso = String(req.body?.verso || '').trim();
  if (!frente || !verso) {
    throw Object.assign(new Error('Preencha a frente e o verso do flashcard.'), { status: 400 });
  }
  const card = await db.createFlashcard(req.user.id, {
    concursoId: req.body?.concursoId ? String(req.body.concursoId) : null,
    frente,
    verso,
    disciplina: String(req.body?.disciplina || 'Geral').trim(),
    tagAssunto: String(req.body?.tagAssunto || 'Revisão').trim(),
    banca: req.body?.banca ? resolveBancaId(req.body.banca) : '',
    armadilhaBanca: String(req.body?.armadilhaBanca || '').trim(),
    origem: 'manual',
  });
  res.status(201).json(card);
}));

app.put('/api/live-tutor/flashcards/:id', requireAuth, wrap(async (req, res) => {
  const patch = {};
  if (typeof req.body?.frente === 'string') patch.frente = req.body.frente.trim();
  if (typeof req.body?.verso === 'string') patch.verso = req.body.verso.trim();
  if (typeof req.body?.disciplina === 'string') patch.disciplina = req.body.disciplina.trim();
  if (typeof req.body?.tagAssunto === 'string') patch.tagAssunto = req.body.tagAssunto.trim();
  if (typeof req.body?.armadilhaBanca === 'string') patch.armadilhaBanca = req.body.armadilhaBanca.trim();
  if (req.body?.registrarRevisao) {
    const list = await db.listFlashcards(req.user.id, null);
    const cur = list.find((f) => f.id === req.params.id);
    patch.revisoes = (Number(cur?.revisoes) || 0) + 1;
    patch.ultimaRevisaoEm = new Date().toISOString();
  }
  const updated = await db.updateFlashcard(req.user.id, req.params.id, patch);
  if (!updated) return res.status(404).json({ error: 'Flashcard não encontrado.' });
  res.json(updated);
}));

app.delete('/api/live-tutor/flashcards/:id', requireAuth, wrap(async (req, res) => {
  const ok = await db.deleteFlashcard(req.user.id, req.params.id);
  res.status(ok ? 204 : 404).end();
}));

// ---------- Professor Especialista: Upload Multi-Arquivo, Análise Fiel, Visuais & Questões ----------
app.post(
  '/api/live-tutor/materiais/upload-chunk',
  requireAuth,
  express.raw({ type: () => true, limit: '4.3mb' }),
  wrap(async (req, res) => {
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    const uploadId = req.headers['x-upload-id'] ? decodeURIComponent(String(req.headers['x-upload-id'])) : '';
    const chunkIndex = Number(req.headers['x-chunk-index'] || 0);
    const totalChunks = Number(req.headers['x-total-chunks'] || 1);
    const fileName = req.headers['x-file-name'] ? decodeURIComponent(String(req.headers['x-file-name'])) : 'material.pdf';
    const mimeType = req.headers['x-file-mime']
      ? decodeURIComponent(String(req.headers['x-file-mime']))
      : String(req.headers['content-type'] || 'application/pdf').split(';')[0];

    const out = await handleMaterialChunkUpload(req.user.id, {
      uploadId,
      chunkIndex,
      totalChunks,
      fileName,
      mimeType,
      buffer,
    });
    res.json(out);
  }),
);

app.post('/api/live-tutor/materiais/analisar', requireAuth, wrap(async (req, res) => {
  const result = await startMaterialAnalysis(req.user, req.body || {});
  res.status(result.status === 'completed' ? 200 : 202).json(result);
}));

app.post('/api/live-tutor/materiais/analisar-status/:jobId', requireAuth, wrap(async (req, res) => {
  res.json(await pollMaterialAnalysis(req.user, req.params.jobId));
}));

app.post('/api/live-tutor/materiais/:id/questoes', requireAuth, wrap(async (req, res) => {
  res.json(await generateMoreQuestionsFromMaterial(req.user, req.params.id, req.body || {}));
}));

app.post('/api/live-tutor/materiais/:id/visual', requireAuth, wrap(async (req, res) => {
  res.json(await generateVisualResourceForMaterial(req.user, req.params.id, req.body || {}));
}));

app.post('/api/live-tutor/materiais/:id/sintese', requireAuth, wrap(async (req, res) => {
  res.json(await synthesizeFromMaterial(req.user, req.params.id, req.body || {}));
}));

app.post('/api/live-tutor/materiais/:id/avaliar', requireAuth, wrap(async (req, res) => {
  const mat = await db.getMaterial(req.user.id, req.params.id);
  if (!mat) return res.status(404).json({ error: 'Material não encontrado.' });
  const r = await executeLiveTool(req.user, {
    concursoId: mat.concursoId || req.body?.concursoId || null,
    toolName: 'registrar_avaliacao_topico',
    args: {
      disciplina: req.body?.disciplina || mat.disciplina,
      topico: req.body?.topico || mat.topico,
      nivelDominio: req.body?.nivelDominio,
      acertos: req.body?.acertos || 0,
      erros: req.body?.erros || 0,
      observacao: req.body?.observacao || '',
      marcarComoEstudado: req.body?.marcarComoEstudado,
    },
    context: { banca: mat.banca, materialId: mat.id },
  });
  res.json(r);
}));

app.delete('/api/live-tutor/materiais/:id', requireAuth, wrap(async (req, res) => {
  const ok = await db.deleteMaterial(req.user.id, req.params.id);
  res.status(ok ? 204 : 404).end();
}));

// ----------------------------- Configurações -----------------------------
function maskKey(k) {
  if (!k) return '';
  if (k.length <= 10) return '••••••';
  return `${k.slice(0, 5)}…${k.slice(-4)}`;
}

async function publicSettings(userId) {
  const s = await db.getSettings(userId);
  const { active, providers } = await getAllProvidersConfig(userId);
  const activeEntry = providers[active];

  const publicProviders = {};
  for (const id of PROVIDER_IDS) {
    const p = providers[id];
    publicProviders[id] = {
      id: p.id,
      label: p.label,
      shortLabel: p.shortLabel,
      disponivel: Boolean(p.apiKey),
      chaveOrigem: p.source,
      chaveMascarada: maskKey(p.apiKey),
      model: p.model,
      modeloPadrao: p.defaultModel,
      suggestedModels: p.suggestedModels,
      docsUrl: p.docsUrl,
      docsLabel: p.docsLabel,
    };
  }

  return {
    aiProvider: active,
    aiProviderLabel: activeEntry.label,
    aiProviderShortLabel: activeEntry.shortLabel,
    iaDisponivel: Boolean(activeEntry.apiKey),
    providers: publicProviders,
    geminiLive: await getPublicGeminiLiveSettings(userId),
    telegram: await getTelegramStatus(db, userId),
    // Campos legados mantidos por compatibilidade
    chaveOrigem: activeEntry.source,
    chaveMascarada: maskKey(activeEntry.apiKey),
    geminiModel: providers.gemini.model,
    modeloPadrao: DEFAULT_MODEL,
    monitorHorarios: s.monitorHorarios?.length ? s.monitorHorarios : DEFAULT_HORARIOS,
    ultimaRodadaMonitor: s.ultimaRodadaMonitor || null,
    monitorExecutando: isRunning(),
    bancoDados: isPostgresConfigured() ? 'Neon Postgres (Nuvem)' : 'Arquivo JSON Local',
  };
}

app.get('/api/config', requireAuth, wrap(async (req, res) => {
  res.json(await publicSettings(req.user.id));
}));

app.put('/api/config', requireAuth, wrap(async (req, res) => {
  const patch = {};
  const b = req.body || {};
  if (typeof b.aiProvider === 'string' && PROVIDERS[b.aiProvider]) {
    patch.aiProvider = b.aiProvider;
  }
  for (const id of PROVIDER_IDS) {
    const { settingsKey, settingsModel } = PROVIDERS[id];
    if (typeof b[settingsKey] === 'string') patch[settingsKey] = b[settingsKey].trim();
    if (typeof b[settingsModel] === 'string') patch[settingsModel] = b[settingsModel].trim();
  }
  if (typeof b.geminiLiveApiKey === 'string') patch.geminiLiveApiKey = b.geminiLiveApiKey.trim();
  if (typeof b.geminiLiveUseGeminiKey === 'boolean') patch.geminiLiveUseGeminiKey = b.geminiLiveUseGeminiKey;
  if (typeof b.geminiLiveModel === 'string') patch.geminiLiveModel = b.geminiLiveModel.trim();
  if (typeof b.geminiLiveVoice === 'string') patch.geminiLiveVoice = b.geminiLiveVoice.trim();
  if (b.geminiLiveMaxMinutes !== undefined) {
    const mins = Math.min(60, Math.max(5, Math.round(Number(b.geminiLiveMaxMinutes) || 20)));
    patch.geminiLiveMaxMinutes = mins;
  }
  if (b.geminiLiveIdleMinutes !== undefined) {
    const idle = Math.min(15, Math.max(1, Math.round(Number(b.geminiLiveIdleMinutes) || 3)));
    patch.geminiLiveIdleMinutes = idle;
  }
  if (typeof b.telegramBotToken === 'string') {
    patch.telegramBotToken = b.telegramBotToken.trim();
    if (!patch.telegramBotToken) {
      patch.telegramBotUsername = '';
      patch.telegramChatId = '';
      patch.telegramChatName = '';
    }
  }
  if (typeof b.telegramChatId === 'string') patch.telegramChatId = b.telegramChatId.trim();
  if (typeof b.telegramAtivo === 'boolean') patch.telegramAtivo = b.telegramAtivo;
  if (Array.isArray(b.monitorHorarios)) {
    const valid = [...new Set(b.monitorHorarios.filter((h) => /^([01]\d|2[0-3]):[0-5]\d$/.test(h)))].sort();
    if (!valid.length) throw Object.assign(new Error('Informe ao menos um horário válido (HH:MM).'), { status: 400 });
    patch.monitorHorarios = valid;
  }
  await db.updateSettings(req.user.id, patch);
  if (patch.telegramBotToken) {
    await syncTelegramChat(db, req.user.id).catch(() => {});
  }
  res.json(await publicSettings(req.user.id));
}));

// ----------------------------- Telegram -----------------------------
app.post('/api/telegram/vincular', requireAuth, wrap(async (req, res) => {
  const telegram = await syncTelegramChat(db, req.user.id);
  res.json({ telegram, settings: await publicSettings(req.user.id) });
}));

app.post('/api/telegram/testar', requireAuth, wrap(async (req, res) => {
  const r = await sendTelegramTest(db, req.user.id);
  res.json({ ...r, settings: await publicSettings(req.user.id) });
}));

// ----------------------------- Backup -----------------------------
app.get('/api/backup', requireAuth, wrap(async (req, res) => {
  const list = await db.listConcursos(req.user.id);
  res.setHeader('Content-Disposition', `attachment; filename="jornada-concurseiro-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ versao: 1, exportadoEm: new Date().toISOString(), concursos: list.map((c) => publicConcurso(c, { full: true })) });
}));

app.post('/api/backup', requireAuth, wrap(async (req, res) => {
  const list = Array.isArray(req.body?.concursos) ? req.body.concursos : null;
  if (!list) throw Object.assign(new Error('Arquivo de backup inválido.'), { status: 400 });
  let n = 0;
  for (const c of list) {
    if (!c?.orgao) continue;
    await db.createConcurso(req.user.id, { ...pick(c), monitor: c.url ? { ativo: true } : undefined });
    n++;
  }
  res.json({ importados: n });
}));

// ----------------------------- Front-end (produção) -----------------------------
const dist = path.resolve(process.cwd(), 'dist');
if (fs.existsSync(dist)) {
  app.use(express.static(dist));
  app.get(/^(?!\/api\/).*/, (req, res) => res.sendFile(path.join(dist, 'index.html')));
}

app.use('/api', (req, res) => res.status(404).json({ error: 'Rota não encontrada.' }));

// eslint-disable-next-line no-unused-vars
app.use((err, req, res, next) => {
  const isUpstreamAiAuth = (req.path.startsWith('/api/ia/') || req.path.startsWith('/api/live-tutor/'))
    && (err.status === 401 || /API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(err.message || ''));
  const status = isUpstreamAiAuth ? 400 : (err.status || (err.type === 'entity.too.large' ? 413 : 500));
  const causeMsg = err.cause?.cause?.message || err.cause?.message || '';
  if (status >= 500) console.error('[api]', err, causeMsg ? `(causa: ${causeMsg})` : '');
  const message = err.isFormattedGeminiError
    ? err.message
    : err.type === 'entity.too.large'
      ? 'Arquivo muito grande (máx. ~40 MB).'
      : /API key not valid|API_KEY_INVALID|PERMISSION_DENIED/i.test(err.message || '')
        ? 'Chave da API Gemini inválida ou sem permissão.'
        : isUpstreamAiAuth && !/inválida/i.test(err.message || '')
          ? 'Chave da API de IA inválida ou sem permissão.'
          : causeMsg && !err.message.includes(causeMsg)
            ? `${err.message} (${causeMsg})`
            : err.message || 'Erro interno.';
  res.status(status).json({ error: message });
});

// Em ambiente serverless (Vercel), exporta o app; localmente, inicia o servidor HTTP.
if (!process.env.VERCEL) {
  const server = app.listen(PORT, async () => {
    if (isPostgresConfigured()) {
      await ensureSchema().catch((e) => console.error('[db] Erro ao inicializar tabelas no Neon Postgres:', e.message));
    }
    console.log(`\n  🎯 Jornada do Concurseiro — API em http://localhost:${PORT}`);
    console.log(`  Banco de dados: ${isPostgresConfigured() ? 'Neon Postgres (conectado)' : 'Arquivo JSON local'}`);
    startScheduler();
  });
  server.requestTimeout = 15 * 60 * 1000;
  server.headersTimeout = 15 * 60 * 1000 + 5000;
  server.timeout = 15 * 60 * 1000;
}

export default app;

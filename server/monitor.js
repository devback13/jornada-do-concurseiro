// Monitoramento das páginas de inscrição (em lote único para preservar cota de IA) + lembretes de prazos.
import crypto from 'node:crypto';
import { db, now } from './db.js';
import { fetchPage, htmlToText, extractLinks } from './web.js';
import { summarizeChange, summarizeChangesBatch } from './ai.js';

export const DEFAULT_HORARIOS = ['08:00', '20:00'];
const MAX_LINES = 4000;
const MAX_HIST = 40;
const FETCH_CONCURRENCY = 4;
let running = false;

const VOLATILE_PARAMS = /^(utm_\w+|fbclid|gclid|_ga|_gl|phpsessid|jsessionid|aspsessionid\w*|cf_chl_\w+|_t|timestamp|nocache|rnd|cachebuster)$/i;

function normalizeLinkHref(rawHref) {
  try {
    const u = new URL(rawHref);
    u.pathname = u.pathname.replace(/;jsessionid=[^/?#]+/gi, '');
    for (const key of [...u.searchParams.keys()]) {
      if (VOLATILE_PARAMS.test(key)) u.searchParams.delete(key);
    }
    return u.href;
  } catch {
    return rawHref;
  }
}

// Remove trechos voláteis (relógios, contadores, tokens) que gerariam falsos positivos.
function normalizeLine(line) {
  return line
    .replace(/\b\d{1,2}:\d{2}(:\d{2})?\b/g, '')
    .replace(/\b(acessos?|visitas?|visualiza[çc][õo]es|online)\s*:?\s*\d+/gi, '')
    .replace(/\b(ray\s*id|cf-ray)\s*:?\s*[a-z0-9-]+/gi, '')
    .replace(/[a-f0-9]{24,}/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function snapshot(page) {
  if (page.isPdf) {
    const hash = crypto.createHash('sha256').update(page.buffer).digest('hex');
    return { hash, lines: [`[PDF] ${page.buffer.length} bytes`], links: [] };
  }
  const text = htmlToText(page.body);
  const lines = [...new Set(text.split('\n').map(normalizeLine).filter((l) => l.length > 2))].slice(0, MAX_LINES);
  const seenHrefs = new Set();
  const links = [];
  for (const l of extractLinks(page.body, page.finalUrl)) {
    if (/^(javascript|mailto):/i.test(l.href)) continue;
    const cleanHref = normalizeLinkHref(l.href);
    if (seenHrefs.has(cleanHref)) continue;
    seenHrefs.add(cleanHref);
    links.push({ href: cleanHref, text: l.text });
    if (links.length >= 800) break;
  }
  const hash = crypto.createHash('sha256').update(lines.join('\n')).update(links.map((l) => l.href).join('\n')).digest('hex');
  return { hash, lines, links };
}

const IMPORTANT = /edital|retifica|prorroga|resultado|gabarito|convoca|local de prova|cart[ãa]o|homologa|inscri|isen[çc][ãa]o|recurso|cronograma|suspens|cancel|adiad|nomea/i;

function computePageDiff(prev, snap) {
  if (!prev.hash) {
    return { status: 'initial', snap };
  }
  if (prev.hash === snap.hash) {
    return { status: 'unchanged', snap };
  }
  const oldLines = new Set(prev.linhas || []);
  const newLines = new Set(snap.lines);
  const oldLinks = new Set((prev.links || []).map((l) => normalizeLinkHref(l.href)));
  const adicionados = snap.lines.filter((l) => !oldLines.has(l));
  const removidos = (prev.linhas || []).filter((l) => !newLines.has(l));
  const novosLinks = snap.links.filter((l) => !oldLinks.has(normalizeLinkHref(l.href)));

  if (!adicionados.length && !removidos.length && !novosLinks.length) {
    return { status: 'unchanged', snap };
  }

  const relevantes = [...novosLinks.map((l) => l.text), ...adicionados].filter((t) => IMPORTANT.test(t));
  const partes = [];
  if (novosLinks.length) partes.push(`${novosLinks.length} novo(s) link(s)/documento(s)`);
  if (adicionados.length) partes.push(`${adicionados.length} trecho(s) adicionado(s)`);
  if (removidos.length) partes.push(`${removidos.length} trecho(s) removido(s)`);
  const destaque = relevantes[0] || novosLinks[0]?.text;
  const fallbackResumo = `Detectado(s): ${partes.join(', ')}.${destaque ? ` Destaque: “${destaque.slice(0, 160)}”.` : ''}`;

  return {
    status: 'changed',
    snap,
    adicionados,
    removidos,
    novosLinks,
    relevantes,
    partes,
    fallbackResumo,
  };
}

async function applyDiffAndPersist(c, ownerId, diff, aiSummary = '') {
  const prev = c.monitor || {};
  const ts = now();
  const mon = { ativo: prev.ativo !== false, ...prev, ultimaVerificacao: ts, erro: null, falhas: 0 };
  const historico = [...(prev.historico || [])];
  let resultado = { alterado: false };

  if (diff.status === 'initial') {
    historico.unshift({
      data: ts,
      tipo: 'inicial',
      resumo: `Monitoramento iniciado. ${diff.snap.links.length} links e ${diff.snap.lines.length} trechos registrados.`,
    });
  } else if (diff.status === 'changed') {
    const resumo = aiSummary || diff.fallbackResumo;
    const entry = {
      data: ts,
      tipo: 'alteracao',
      resumo,
      estatisticas: diff.partes.join(' · '),
      relevante: diff.relevantes.length > 0,
      novosLinks: diff.novosLinks.slice(0, 15),
      adicionados: diff.adicionados.slice(0, 20),
      removidos: diff.removidos.slice(0, 10),
    };
    historico.unshift(entry);
    mon.ultimaAlteracao = ts;
    mon.alteracoesNaoVistas = (prev.alteracoesNaoVistas || 0) + 1;
    await db.addNotificacao(ownerId, {
      concursoId: c.id,
      tipo: 'alteracao',
      prioridade: diff.relevantes.length ? 'alta' : 'normal',
      titulo: `Alteração na página: ${c.sigla || c.orgao}`,
      mensagem: resumo,
      detalhes: { novosLinks: entry.novosLinks.slice(0, 5), adicionados: entry.adicionados.slice(0, 5) },
    });
    resultado = { alterado: true, entry };
  }

  mon.hash = diff.snap.hash;
  mon.linhas = diff.snap.lines;
  mon.links = diff.snap.links;
  mon.historico = historico.slice(0, MAX_HIST);
  await db.updateConcurso(ownerId, c.id, { monitor: mon });
  return resultado;
}

async function applyFetchErrorAndPersist(c, ownerId, errMessage, { manual = false } = {}) {
  const prev = c.monitor || {};
  const ts = now();
  const mon = { ativo: prev.ativo !== false, ...prev, ultimaVerificacao: ts };
  const historico = [...(prev.historico || [])];

  mon.erro = errMessage;
  mon.falhas = (prev.falhas || 0) + 1;
  historico.unshift({ data: ts, tipo: 'erro', resumo: `Falha ao acessar a página: ${errMessage}` });
  if (mon.falhas === 2) {
    await db.addNotificacao(ownerId, {
      concursoId: c.id,
      tipo: 'erro',
      prioridade: 'normal',
      titulo: `Não foi possível verificar: ${c.sigla || c.orgao}`,
      mensagem: `A página do concurso falhou em 2 verificações seguidas (${errMessage}). Confira se a URL ainda é válida.`,
    });
  }
  mon.historico = historico.slice(0, MAX_HIST);
  await db.updateConcurso(ownerId, c.id, { monitor: mon });

  if (manual) {
    throw Object.assign(new Error(`Falha ao acessar a página: ${errMessage}`), { status: 502 });
  }
  return { alterado: false, erro: errMessage };
}

export async function checkConcurso(userId, id, { manual = false, skipAi = false } = {}) {
  const c = await db.getConcurso(userId, id);
  if (!c) throw Object.assign(new Error('Concurso não encontrado.'), { status: 404 });
  if (!c.url) throw Object.assign(new Error('Este concurso não possui URL para monitorar.'), { status: 400 });
  const ownerId = userId || c.userId;

  let snap;
  try {
    const page = await fetchPage(c.url);
    snap = snapshot(page);
  } catch (err) {
    return applyFetchErrorAndPersist(c, ownerId, err.message, { manual });
  }

  const diff = computePageDiff(c.monitor || {}, snap);
  let aiSummary = '';
  if (diff.status === 'changed' && !skipAi) {
    aiSummary = await summarizeChange({
      id: c.id,
      orgao: c.orgao,
      added: diff.adicionados.slice(0, 80),
      removed: diff.removidos.slice(0, 40),
      newLinks: diff.novosLinks.slice(0, 30),
      userId: ownerId,
    });
  }
  return applyDiffAndPersist(c, ownerId, diff, aiSummary);
}

// ---------------------------------------------------------------------------
// Lembretes de prazos (inscrições encerrando, prova chegando)
// ---------------------------------------------------------------------------
const dayDiff = (iso) => {
  if (!iso || !/^\d{4}-\d{2}-\d{2}/.test(iso)) return null;
  const today = new Date(); today.setHours(0, 0, 0, 0);
  const d = new Date(`${iso.slice(0, 10)}T00:00:00`);
  return Math.round((d - today) / 86400000);
};

export async function checkLembretes(userId = null) {
  const list = userId ? await db.listConcursos(userId) : await db.listAllConcursosForMonitor();
  for (const c of list) {
    if (c.arquivado || !c.userId) continue;
    const enviados = new Set(c.lembretesEnviados || []);
    const novos = [];
    const add = async (key, titulo, mensagem) => {
      if (enviados.has(key)) return;
      await db.addNotificacao(c.userId, { concursoId: c.id, tipo: 'lembrete', prioridade: 'alta', titulo, mensagem });
      novos.push(key);
    };
    const fim = dayDiff(c.inscricaoFim);
    if (fim !== null && fim >= 0 && fim <= 3 && c.inscrito !== true) {
      await add(`insc-${c.inscricaoFim}`, `Inscrições encerrando: ${c.sigla || c.orgao}`, fim === 0 ? 'As inscrições encerram hoje!' : `As inscrições encerram em ${fim} dia(s).`);
    }
    const prova = dayDiff(c.dataProva);
    if (prova !== null && prova >= 0 && prova <= 7) {
      await add(`prova-${c.dataProva}`, `Prova se aproximando: ${c.sigla || c.orgao}`, prova === 0 ? 'A prova é hoje. Boa prova!' : `Faltam ${prova} dia(s) para a prova${c.turnoProva && c.turnoProva !== 'Não informado' ? ` (turno: ${c.turnoProva})` : ''}.`);
    }
    if (novos.length) await db.updateConcurso(c.userId, c.id, { lembretesEnviados: [...enviados, ...novos] });
  }
}

/**
 * Monitora todos os concursos ativos em lote único:
 * 1) Faz download deduplicado das URLs das bancas (sem usar cota de IA).
 * 2) Identifica apenas os concursos que sofreram alteração de conteúdo.
 * 3) Dispara NO MÁXIMO 1 ÚNICA requisição à API de IA por usuário com todos os concursos alterados consolidados.
 */
export async function runAll(reason = 'agendado', userId = null, { includeConcursoId = null } = {}) {
  if (running) return { skipped: true };
  running = true;
  const started = Date.now();
  let verificados = 0;
  let alterados = 0;
  let erros = 0;
  let requisicoesIa = 0;
  let urlsUnicas = 0;
  const resultados = {};

  try {
    const list = userId ? await db.listConcursos(userId) : await db.listAllConcursosForMonitor();
    const touchedUsers = new Set();
    if (userId) touchedUsers.add(userId);

    const targets = list.filter(
      (c) => c.url && !c.arquivado && c.userId && (c.monitor?.ativo !== false || c.id === includeConcursoId),
    );

    // 1. Deduplica URLs para não baixar a mesma página duas vezes na mesma rodada
    const urlMap = new Map();
    for (const c of targets) {
      touchedUsers.add(c.userId);
      const urlKey = c.url.trim();
      if (!urlMap.has(urlKey)) urlMap.set(urlKey, null);
    }
    const distinctUrls = [...urlMap.keys()];
    urlsUnicas = distinctUrls.length;

    // Faz download das páginas em paralelo controlado (4 por vez)
    for (let i = 0; i < distinctUrls.length; i += FETCH_CONCURRENCY) {
      const slice = distinctUrls.slice(i, i + FETCH_CONCURRENCY);
      await Promise.all(
        slice.map(async (u) => {
          try {
            const page = await fetchPage(u);
            urlMap.set(u, { ok: true, snap: snapshot(page) });
          } catch (err) {
            urlMap.set(u, { ok: false, error: err.message || 'Erro ao acessar URL' });
          }
        }),
      );
    }

    // 2. Calcula o diff de cada concurso e agrupa todas as alterações por usuário
    const evaluated = [];
    const changesByUser = new Map();

    for (const c of targets) {
      const fetched = urlMap.get(c.url.trim());
      if (!fetched || !fetched.ok) {
        const errMsg = fetched?.error || 'Falha ao acessar a página';
        erros++;
        await applyFetchErrorAndPersist(c, c.userId, errMsg, { manual: false });
        resultados[c.id] = { alterado: false, erro: errMsg };
        continue;
      }

      verificados++;
      const diff = computePageDiff(c.monitor || {}, fetched.snap);
      evaluated.push({ c, diff });

      if (diff.status === 'changed') {
        if (!changesByUser.has(c.userId)) changesByUser.set(c.userId, []);
        changesByUser.get(c.userId).push({
          id: c.id,
          orgao: c.orgao,
          sigla: c.sigla,
          added: diff.adicionados.slice(0, 60),
          removed: diff.removidos.slice(0, 30),
          newLinks: diff.novosLinks.slice(0, 25),
        });
      }
    }

    // 3. Realiza NO MÁXIMO 1 ÚNICA requisição de IA por usuário para resumir todos os concursos alterados de uma só vez
    const summariesByConcursoId = {};
    for (const [uid, items] of changesByUser.entries()) {
      if (!items.length) continue;
      requisicoesIa++;
      const batchMap = await summarizeChangesBatch(items, uid);
      Object.assign(summariesByConcursoId, batchMap);
    }

    // 4. Persiste os históricos, snapshots e notificações de cada concurso
    for (const { c, diff } of evaluated) {
      const aiSummary = diff.status === 'changed' ? (summariesByConcursoId[c.id] || '') : '';
      const r = await applyDiffAndPersist(c, c.userId, diff, aiSummary);
      if (r.alterado) alterados++;
      resultados[c.id] = r;
    }

    await checkLembretes(userId);
    for (const uid of touchedUsers) {
      await db.updateSettings(uid, { ultimaRodadaMonitor: now() });
    }
  } finally {
    running = false;
  }

  console.log(
    `[monitor] Rodada em lote (${reason}) concluída em ${((Date.now() - started) / 1000).toFixed(1)}s — ${verificados} verificados (${urlsUnicas} URLs únicas), ${alterados} alterados, ${erros} erros, ${requisicoesIa} req(s) à IA.`,
  );
  return { verificados, alterados, erros, requisicoesIa, urlsUnicas, resultados };
}

export function startScheduler() {
  const slotsRun = new Set();
  const tick = () => {
    const horarios = DEFAULT_HORARIOS;
    const d = new Date();
    const hhmm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
    const key = `${d.toDateString()} ${hhmm}`;
    if (horarios.includes(hhmm) && !slotsRun.has(key)) {
      slotsRun.add(key);
      runAll(`agendado ${hhmm}`).catch((e) => console.error('[monitor]', e));
    }
  };
  setInterval(tick, 30 * 1000);

  setTimeout(() => {
    checkLembretes().catch(() => {});
  }, 10 * 1000);
}

export const isRunning = () => running;

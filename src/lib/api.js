// Cliente HTTP da API.
const TOKEN_KEY = 'jc_token';

export function getAuthToken() {
  try { return localStorage.getItem(TOKEN_KEY) || ''; } catch { return ''; }
}

export function setAuthToken(token) {
  try {
    if (token) localStorage.setItem(TOKEN_KEY, token);
    else localStorage.removeItem(TOKEN_KEY);
  } catch { /* ignore */ }
}

async function request(method, url, body) {
  const headers = {};
  if (body !== undefined) headers['Content-Type'] = 'application/json';
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, {
    method,
    credentials: 'include',
    headers,
    body: body !== undefined ? JSON.stringify(body) : undefined,
  });
  if (res.status === 204) return null;
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (res.status === 401 && !url.startsWith('/api/auth/')) {
    setAuthToken('');
    window.dispatchEvent(new Event('jc:unauthorized'));
  }
  if (res.status === 413) {
    throw new Error('O arquivo enviado excede o limite de 4,5 MB por envio direto. Dica: cole a URL pública do edital em PDF que o servidor baixa arquivos de até 40 MB automaticamente.');
  }
  if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
  return data;
}

async function requestBinary(url, file, extraHeaders = {}) {
  const headers = {
    'Content-Type': file.type || 'application/octet-stream',
    ...extraHeaders,
  };
  const token = getAuthToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const res = await fetch(url, { method: 'POST', credentials: 'include', headers, body: file });
  const text = await res.text();
  let data = null;
  try { data = text ? JSON.parse(text) : null; } catch { data = { error: text }; }
  if (res.status === 401) {
    setAuthToken('');
    window.dispatchEvent(new Event('jc:unauthorized'));
  }
  if (res.status === 413) {
    throw new Error('O arquivo enviado excede o limite de 4,5 MB da plataforma. Dica: cole a URL do PDF do edital no campo abaixo para analisarmos arquivos de até 40 MB.');
  }
  if (!res.ok) throw new Error(data?.error || `Erro ${res.status}`);
  return data;
}

async function pollUntilDone(checkFn, maxMs = 10 * 60 * 1000) {
  const started = Date.now();
  while (Date.now() - started < maxMs) {
    await new Promise((r) => setTimeout(r, 2500));
    const r = await checkFn();
    if (r?.status === 'completed') return r;
  }
  throw new Error('Tempo limite excedido aguardando a leitura pela IA. Tente novamente.');
}

export const api = {
  // Autenticação
  me: () => request('GET', '/api/auth/me'),
  login: async (payload) => {
    const r = await request('POST', '/api/auth/login', payload);
    if (r?.token) setAuthToken(r.token);
    return r;
  },
  register: async (payload) => {
    const r = await request('POST', '/api/auth/register', payload);
    if (r?.token) setAuthToken(r.token);
    return r;
  },
  updateProfile: async (payload) => {
    const r = await request('PUT', '/api/auth/profile', payload);
    if (r?.token) setAuthToken(r.token);
    return r;
  },
  logout: async () => {
    setAuthToken('');
    await request('POST', '/api/auth/logout');
  },

  // Concursos
  listConcursos: () => request('GET', '/api/concursos'),
  getConcurso: (id) => request('GET', `/api/concursos/${id}`),
  createConcurso: (data) => request('POST', '/api/concursos', data),
  updateConcurso: (id, data) => request('PUT', `/api/concursos/${id}`, data),
  deleteConcurso: (id) => request('DELETE', `/api/concursos/${id}`),
  verificar: (id) => request('POST', `/api/concursos/${id}/verificar`),
  setMonitor: (id, data) => request('PUT', `/api/concursos/${id}/monitor`, data),
  runMonitor: () => request('POST', '/api/monitor/executar'),
  notificacoes: () => request('GET', '/api/notificacoes'),
  marcarLidas: (ids) => request('POST', '/api/notificacoes/lidas', { ids }),
  excluirNotificacao: (id) => request('DELETE', `/api/notificacoes/${id}`),
  extrair: async (payload) => {
    const start = await request('POST', '/api/ia/extrair', payload);
    if (start?.status === 'completed' || start?.data) return start;
    const done = await pollUntilDone(() => request('POST', `/api/ia/status/${encodeURIComponent(start.jobId)}`, { url: start.url || payload.url || '', fontes: start.fontes || [] }));
    return start?.fileRef ? { ...done, fileRef: start.fileRef } : done;
  },
  extrairArquivo: async (file, url = '') => {
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain');
    const headers = { 'X-File-Mime': encodeURIComponent(mime) };
    if (url) headers['X-Concurso-Url'] = encodeURIComponent(url);
    const start = await requestBinary('/api/ia/extrair-arquivo', file, headers);
    if (start?.status === 'completed' || start?.data) return start;
    const done = await pollUntilDone(() => request('POST', `/api/ia/status/${encodeURIComponent(start.jobId)}`, { url: start.url || url || '', fontes: start.fontes || [] }));
    return start?.fileRef ? { ...done, fileRef: start.fileRef } : done;
  },
  extrairConteudo: async (payload) => {
    const start = await request('POST', '/api/ia/extrair-conteudo', payload);
    if (start?.status === 'completed' || start?.conteudoProgramatico) return start;
    return pollUntilDone(() => request('POST', `/api/ia/conteudo-status/${encodeURIComponent(start.jobId)}`, {
      cargos: start.cargosSolicitados || payload.cargos || [],
    }));
  },
  extrairConteudoArquivo: async (file, meta = {}) => {
    const mime = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain');
    const compactMeta = {
      url: meta.url || '',
      orgao: String(meta.orgao || '').slice(0, 120),
      cargos: (Array.isArray(meta.cargos) ? meta.cargos : []).map((c) => String(c || '').slice(0, 120)),
      disciplinasRef: (Array.isArray(meta.disciplinasRef) ? meta.disciplinasRef : []).map((d) => String(d || '').slice(0, 80)).slice(0, 35),
    };
    const headers = {
      'X-File-Mime': encodeURIComponent(mime),
      'X-Conteudo-Meta': encodeURIComponent(JSON.stringify(compactMeta)),
    };
    const start = await requestBinary('/api/ia/extrair-conteudo-arquivo', file, headers);
    if (start?.status === 'completed' || start?.conteudoProgramatico) return start;
    return pollUntilDone(() => request('POST', `/api/ia/conteudo-status/${encodeURIComponent(start.jobId)}`, {
      cargos: start.cargosSolicitados || compactMeta.cargos || [],
    }));
  },
  extrairGabarito: async (payload) => {
    const start = await request('POST', '/api/ia/extrair-gabarito', payload);
    if (start?.status === 'completed' || start?.respostas) return start;
    const { fileBase64, ...meta } = payload;
    return pollUntilDone(() => request('POST', `/api/ia/gabarito-status/${encodeURIComponent(start.jobId)}`, meta));
  },
  testarIa: (provider) => request('POST', '/api/ia/testar', provider ? { provider } : {}),
  getConfig: () => request('GET', '/api/config'),
  saveConfig: (data) => request('PUT', '/api/config', data),
  vincularTelegram: () => request('POST', '/api/telegram/vincular'),
  testarTelegram: () => request('POST', '/api/telegram/testar'),
  importBackup: (data) => request('POST', '/api/backup', data),

  // Aprendizado Supervisionado (Gemini Live API)
  liveOverview: (concursoId) => request('GET', `/api/live-tutor/overview${concursoId ? `?concursoId=${encodeURIComponent(concursoId)}` : ''}`),
  testarGeminiLive: () => request('POST', '/api/live-tutor/testar'),
  startLiveSession: (payload) => request('POST', '/api/live-tutor/session', payload),
  updateLiveContext: (payload) => request('POST', '/api/live-tutor/context', payload),
  execLiveTool: (payload) => request('POST', '/api/live-tutor/tool', payload),
  endLiveSession: (sessionId, payload) => request('POST', `/api/live-tutor/session/${encodeURIComponent(sessionId)}/end`, payload),
  createFlashcard: (payload) => request('POST', '/api/live-tutor/flashcards', payload),
  updateFlashcard: (id, payload) => request('PUT', `/api/live-tutor/flashcards/${encodeURIComponent(id)}`, payload),
  deleteFlashcard: (id) => request('DELETE', `/api/live-tutor/flashcards/${encodeURIComponent(id)}`),

  // Professor Especialista (Upload Multi-Arquivo em Chunks, Análise Fiel, Visuais & Questões)
  uploadMaterialFile: async (file, { onProgress } = {}) => {
    const CHUNK_SIZE = Math.floor(2.8 * 1024 * 1024); // ~2,8 MB por chunk (abaixo do teto de 4,5 MB da Vercel)
    const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE));
    const uploadId = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 9)}`;
    const mime =
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf')
        ? 'application/pdf'
        : file.name.toLowerCase().endsWith('.html')
          ? 'text/html'
          : 'text/plain');

    let lastResp = null;
    for (let idx = 0; idx < totalChunks; idx++) {
      const slice = file.slice(idx * CHUNK_SIZE, Math.min(file.size, (idx + 1) * CHUNK_SIZE));
      lastResp = await requestBinary('/api/live-tutor/materiais/upload-chunk', slice, {
        'X-Upload-Id': encodeURIComponent(uploadId),
        'X-Chunk-Index': String(idx),
        'X-Total-Chunks': String(totalChunks),
        'X-File-Name': encodeURIComponent(file.name),
        'X-File-Mime': encodeURIComponent(mime),
      });
      onProgress?.({ chunkIndex: idx + 1, totalChunks, fileName: file.name });
    }
    if (!lastResp?.stagedFile) {
      throw new Error(`Falha ao preparar o arquivo "${file.name}" para análise.`);
    }
    return lastResp.stagedFile;
  },
  analisarMateriaisProfessor: async (payload) => {
    const start = await request('POST', '/api/live-tutor/materiais/analisar', payload);
    if (start?.status === 'completed' || start?.material) return start;
    return pollUntilDone(() =>
      request('POST', `/api/live-tutor/materiais/analisar-status/${encodeURIComponent(start.jobId)}`, {}),
    );
  },
  gerarQuestoesMaterial: (materialId, payload) =>
    request('POST', `/api/live-tutor/materiais/${encodeURIComponent(materialId)}/questoes`, payload),
  gerarVisualMaterial: (materialId, payload) =>
    request('POST', `/api/live-tutor/materiais/${encodeURIComponent(materialId)}/visual`, payload),
  sintetizarDoMaterial: (materialId, payload) =>
    request('POST', `/api/live-tutor/materiais/${encodeURIComponent(materialId)}/sintese`, payload),
  avaliarDominioMaterial: (materialId, payload) =>
    request('POST', `/api/live-tutor/materiais/${encodeURIComponent(materialId)}/avaliar`, payload),
  deleteMaterial: (materialId) =>
    request('DELETE', `/api/live-tutor/materiais/${encodeURIComponent(materialId)}`),
};

export function fileToBase64(file) {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(',')[1] || '');
    reader.onerror = () => reject(new Error('Não foi possível ler o arquivo.'));
    reader.readAsDataURL(file);
  });
}

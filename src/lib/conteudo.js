// Utilitários de domínio, normalização, mesclagem e cálculo de progresso do Conteúdo Verticalizado.

export function uid(prefix = 'cv') {
  return `${prefix}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 7)}`;
}

export function normalizeTextKey(s = '') {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeTopicKey(texto = '') {
  const cleaned = String(texto || '')
    .trim()
    .replace(/^(\d+(?:\.\d+)*[\s.)\-–—:]+|[-•*▪▸]\s*)/, '')
    .replace(/[.;:,]+$/, '');
  return normalizeTextKey(cleaned);
}

export function normalizeConteudo(raw) {
  if (!raw || typeof raw !== 'object') {
    return { atualizadoEm: '', origem: '', observacao: '', cargos: [] };
  }
  const cargos = (Array.isArray(raw.cargos) ? raw.cargos : []).map((cg) => ({
    id: cg?.id || uid('cg'),
    cargo: String(cg?.cargo || cg?.nome || 'Conteúdo Geral').trim() || 'Conteúdo Geral',
    disciplinas: (Array.isArray(cg?.disciplinas) ? cg.disciplinas : []).map((d) => ({
      id: d?.id || uid('dc'),
      nome: String(d?.nome || '').trim() || 'Disciplina',
      topicos: (Array.isArray(d?.topicos) ? d.topicos : [])
        .map((t) => {
          if (typeof t === 'string') {
            const texto = t.trim();
            return texto ? { id: uid('tp'), texto, estudado: false } : null;
          }
          const texto = String(t?.texto || t?.titulo || t?.nome || '').trim();
          if (!texto) return null;
          return {
            id: t?.id || uid('tp'),
            texto,
            estudado: Boolean(t?.estudado),
          };
        })
        .filter(Boolean),
    })),
  }));

  return {
    atualizadoEm: raw.atualizadoEm || '',
    origem: raw.origem || '',
    observacao: String(raw.observacao || '').trim(),
    ...(raw.modelo ? { modelo: raw.modelo } : {}),
    ...(raw.provedor ? { provedor: raw.provedor } : {}),
    cargos,
  };
}

export function calcularProgressoDisciplina(disc) {
  const topicos = Array.isArray(disc?.topicos) ? disc.topicos : [];
  const total = topicos.length;
  const concluidos = topicos.filter((t) => Boolean(t?.estudado)).length;
  const pendentes = total - concluidos;
  const percentual = total > 0 ? concluidos / total : 0;
  return {
    total,
    concluidos,
    pendentes,
    percentual,
    completa: total > 0 && concluidos === total,
  };
}

export function calcularProgressoCargo(cargoGroup) {
  const disciplinas = Array.isArray(cargoGroup?.disciplinas) ? cargoGroup.disciplinas : [];
  let totalTopicos = 0;
  let concluidosTopicos = 0;
  let disciplinasConcluidas = 0;

  for (const d of disciplinas) {
    const p = calcularProgressoDisciplina(d);
    totalTopicos += p.total;
    concluidosTopicos += p.concluidos;
    if (p.completa) disciplinasConcluidas += 1;
  }

  return {
    totalTopicos,
    concluidosTopicos,
    pendentesTopicos: totalTopicos - concluidosTopicos,
    percentual: totalTopicos > 0 ? concluidosTopicos / totalTopicos : 0,
    totalDisciplinas: disciplinas.length,
    disciplinasConcluidas,
  };
}

export function calcularProgressoGeral(conteudoProgramatico) {
  const norm = normalizeConteudo(conteudoProgramatico);
  let totalTopicos = 0;
  let concluidosTopicos = 0;
  let totalDisciplinas = 0;
  let disciplinasConcluidas = 0;

  for (const cg of norm.cargos) {
    const p = calcularProgressoCargo(cg);
    totalTopicos += p.totalTopicos;
    concluidosTopicos += p.concluidosTopicos;
    totalDisciplinas += p.totalDisciplinas;
    disciplinasConcluidas += p.disciplinasConcluidas;
  }

  return {
    totalTopicos,
    concluidosTopicos,
    pendentesTopicos: totalTopicos - concluidosTopicos,
    percentual: totalTopicos > 0 ? concluidosTopicos / totalTopicos : 0,
    totalDisciplinas,
    disciplinasConcluidas,
  };
}

export function parseTopicosFromText(rawText, { autoSplit = true } = {}) {
  const lines = String(rawText || '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);

  if (!autoSplit) return lines;

  const out = [];
  for (const line of lines) {
    // Divide múltiplos itens numerados na mesma linha (ex.: "1. Crase. 2. Regência.")
    let parts = line.split(/\s+(?=\d+(?:\.\d+)*\s*[.)\-–]?\s+[A-ZÁÀÂÃÉÊÍÓÔÕÚÇ])/g);
    if (parts.length === 1 && line.includes(';')) {
      const semiParts = line.split(';').map((s) => s.trim()).filter(Boolean);
      if (semiParts.length > 1) parts = semiParts;
    }
    for (const p of parts) {
      const clean = p.replace(/^[-•*▪▸]\s*/, '').replace(/[;]+$/, '').trim();
      if (clean) out.push(clean);
    }
  }
  return out;
}

function collectStudiedKeys(cargoGroup) {
  const byDiscAndTopic = new Set();
  const byTopicOnly = new Set();

  for (const d of cargoGroup?.disciplinas || []) {
    const dk = normalizeTextKey(d.nome);
    for (const t of d.topicos || []) {
      if (!t?.estudado) continue;
      const tk = normalizeTopicKey(t.texto);
      if (!tk) continue;
      byDiscAndTopic.add(`${dk}::${tk}`);
      if (tk.length >= 12) byTopicOnly.add(tk);
    }
  }
  return { byDiscAndTopic, byTopicOnly };
}

export function mergeConteudoProgramatico(atualRaw, novoRaw, modo = 'manter_progresso') {
  const atual = normalizeConteudo(atualRaw);
  const novo = normalizeConteudo(novoRaw);

  if (!atual.cargos.length) {
    return novo;
  }

  const novoCargoKeys = new Set(novo.cargos.map((cg) => normalizeTextKey(cg.cargo)));
  const preservedOtherCargos = atual.cargos.filter((cg) => !novoCargoKeys.has(normalizeTextKey(cg.cargo)));

  if (modo === 'substituir') {
    const freshCargos = novo.cargos.map((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) => ({
        ...d,
        topicos: d.topicos.map((t) => ({ ...t, estudado: false })),
      })),
    }));
    return {
      ...novo,
      atualizadoEm: novo.atualizadoEm || new Date().toISOString(),
      cargos: [...freshCargos, ...preservedOtherCargos],
    };
  }

  if (modo === 'mesclar') {
    const atualByKey = new Map(atual.cargos.map((cg) => [normalizeTextKey(cg.cargo), cg]));
    const mergedCargos = [];

    for (const cgNovo of novo.cargos) {
      const cKey = normalizeTextKey(cgNovo.cargo);
      const cgAtual = atualByKey.get(cKey);
      if (!cgAtual) {
        mergedCargos.push(cgNovo);
        continue;
      }

      const disciplinas = cgAtual.disciplinas.map((d) => ({
        ...d,
        topicos: d.topicos.map((t) => ({ ...t })),
      }));
      const discByKey = new Map(disciplinas.map((d) => [normalizeTextKey(d.nome), d]));

      for (const dNova of cgNovo.disciplinas) {
        const dKey = normalizeTextKey(dNova.nome);
        const existingDisc = discByKey.get(dKey);
        if (!existingDisc) {
          const cloneDisc = {
            ...dNova,
            topicos: dNova.topicos.map((t) => ({ ...t })),
          };
          disciplinas.push(cloneDisc);
          discByKey.set(dKey, cloneDisc);
        } else {
          const existingTopics = new Set(existingDisc.topicos.map((t) => normalizeTopicKey(t.texto)));
          for (const tNovo of dNova.topicos) {
            const tk = normalizeTopicKey(tNovo.texto);
            if (!tk || existingTopics.has(tk)) continue;
            existingTopics.add(tk);
            existingDisc.topicos.push({ ...tNovo });
          }
        }
      }

      mergedCargos.push({ ...cgAtual, disciplinas });
    }

    return {
      ...novo,
      atualizadoEm: novo.atualizadoEm || new Date().toISOString(),
      observacao: novo.observacao || atual.observacao,
      cargos: [...mergedCargos, ...preservedOtherCargos],
    };
  }

  // Modo padrão: 'manter_progresso' — adota nova estrutura do edital mantendo marcações compatíveis
  const globalStudied = { byDiscAndTopic: new Set(), byTopicOnly: new Set() };
  const atualByKey = new Map();
  for (const cg of atual.cargos) {
    atualByKey.set(normalizeTextKey(cg.cargo), cg);
    const s = collectStudiedKeys(cg);
    s.byDiscAndTopic.forEach((k) => globalStudied.byDiscAndTopic.add(k));
    s.byTopicOnly.forEach((k) => globalStudied.byTopicOnly.add(k));
  }

  const updatedCargos = novo.cargos.map((cgNovo) => {
    const cgAtual = atualByKey.get(normalizeTextKey(cgNovo.cargo));
    const localStudied = cgAtual ? collectStudiedKeys(cgAtual) : globalStudied;

    return {
      ...cgNovo,
      disciplinas: cgNovo.disciplinas.map((d) => {
        const dk = normalizeTextKey(d.nome);
        return {
          ...d,
          topicos: d.topicos.map((t) => {
            const tk = normalizeTopicKey(t.texto);
            const matched =
              (tk && (localStudied.byDiscAndTopic.has(`${dk}::${tk}`) || globalStudied.byDiscAndTopic.has(`${dk}::${tk}`)))
              || (tk.length >= 12 && (localStudied.byTopicOnly.has(tk) || globalStudied.byTopicOnly.has(tk)));
            return { ...t, estudado: Boolean(matched) };
          }),
        };
      }),
    };
  });

  return {
    ...novo,
    atualizadoEm: novo.atualizadoEm || new Date().toISOString(),
    cargos: [...updatedCargos, ...preservedOtherCargos],
  };
}

export function filterProvasForCargos(provas = [], selectedCargos = [], allCargos = []) {
  if (!Array.isArray(provas) || !provas.length) return [];
  if (!Array.isArray(selectedCargos) || !selectedCargos.length) return provas;
  if (Array.isArray(allCargos) && allCargos.length && selectedCargos.length >= allCargos.length) return provas;

  const selNames = selectedCargos.map((c) => normalizeTextKey(typeof c === 'string' ? c : c?.nome)).filter(Boolean);
  const unselectedNames = (allCargos || [])
    .map((c) => normalizeTextKey(typeof c === 'string' ? c : c?.nome))
    .filter((n) => n && !selNames.includes(n));

  const filtered = provas.filter((p) => {
    const pc = normalizeTextKey(p?.cargo || '');
    if (!pc || /^(todos|comum|geral|conhecimentos\s+basicos|ambos)/i.test(pc)) return true;

    const matchesSelected = selNames.some((sn) => pc.includes(sn) || sn.includes(pc));
    if (matchesSelected) return true;

    const mentionsUnselected = unselectedNames.some((un) => pc.includes(un) || un.includes(pc));
    if (mentionsUnselected) return false;

    // Verifica compatibilidade de nível caso a prova mencione apenas nível (superior, médio, técnico)
    const levels = ['superior', 'medio', 'tecnico', 'fundamental', 'analista'];
    const selHasLevel = levels.some((lv) => selNames.some((sn) => sn.includes(lv)) && pc.includes(lv));
    if (selHasLevel) return true;

    return false;
  });

  return filtered.length ? filtered : provas;
}

export function criarConteudoInicial(concurso) {
  const cargosList = (concurso?.cargos || []).map((c) => c?.nome).filter(Boolean);
  const targetCargos = cargosList.length ? cargosList : [concurso?.cargoInteresse || 'Conteúdo Geral'];
  const provas = concurso?.provas || [];

  const cargos = targetCargos.map((cargoNome) => {
    const relProvas = filterProvasForCargos(provas, [cargoNome], targetCargos);
    const seenDiscs = new Set();
    const disciplinas = [];

    for (const p of relProvas) {
      for (const d of p?.disciplinas || []) {
        const nome = String(d?.nome || '').trim();
        const key = normalizeTextKey(nome);
        if (!nome || seenDiscs.has(key)) continue;
        seenDiscs.add(key);
        disciplinas.push({ id: uid('dc'), nome, topicos: [] });
      }
    }

    if (!disciplinas.length) {
      disciplinas.push({ id: uid('dc'), nome: 'Nova Disciplina', topicos: [] });
    }

    return {
      id: uid('cg'),
      cargo: cargoNome,
      disciplinas,
    };
  });

  return {
    atualizadoEm: new Date().toISOString(),
    origem: 'manual',
    observacao: '',
    cargos,
  };
}

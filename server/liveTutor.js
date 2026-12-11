// Backend do Tutor Multimodal em Tempo Real (Aprendizado Supervisionado — Gemini Live API)
// Responsável por:
// 1. Configuração dedicada da Gemini Live API (chave isolada, modelo, voz e limites RNF02)
// 2. Emissão segura de Ephemeral Tokens v1alpha (a chave principal nunca vai ao navegador — RF02)
// 3. Construção dinâmica de system_instruction calibrado por Banca + Disciplina + Tópico + Modo
// 4. Execução de Function Calling (buscar_questoes_erradas, criar_flashcard, registrar_avaliacao_topico, consultar_perfil_banca)
// 5. Encerramento de sessão com telemetria de tokens e Resumo Estruturado (RF10 / RNF02 / RNF04)

import { GoogleGenAI } from '@google/genai';
import { db } from './db.js';
import { buildGeminiError } from './ai.js';
import { faixas } from '../src/lib/scoring.js';
import {
  BANCAS_TUTOR,
  MODOS_ESTUDO,
  resolveBancaId,
  consultarPerfilBanca,
} from '../src/lib/bancas.js';
import {
  buildMaterialDossierPrompt,
  generateVisualResourceForMaterial,
  generateMoreQuestionsFromMaterial,
} from './professorMaterial.js';

export const DEFAULT_LIVE_MODEL = 'gemini-3.8-live';
export const SUGGESTED_LIVE_MODELS = [
  'gemini-3.8-live',
  'gemini-3.8-live-extended-thinking',
  'gemini-4-live',
];

export const DEFAULT_LIVE_VOICE = 'Aoede';
export const SUGGESTED_LIVE_VOICES = [
  { id: 'Aoede', label: 'Aoede (Clara e didática — Padrão)' },
  { id: 'Kore', label: 'Kore (Firme e objetiva — Estilo banca)' },
  { id: 'Puck', label: 'Puck (Dinâmica e ágil)' },
  { id: 'Charon', label: 'Charon (Serena e analítica)' },
  { id: 'Fenrir', label: 'Fenrir (Incisiva e rigorosa)' },
];

export const DEFAULT_MAX_MINUTES = 20;
export const DEFAULT_IDLE_MINUTES = 3;

function maskKey(k) {
  if (!k) return '';
  if (k.length <= 10) return '••••••';
  return `${k.slice(0, 5)}…${k.slice(-4)}`;
}

function normText(s = '') {
  return String(s || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

export async function getGeminiLiveConfig(userId = null) {
  const s = userId ? await db.getSettings(userId) : {};
  const dedicatedUserKey = String(s?.geminiLiveApiKey || '').trim();
  const useStandardGemini = Boolean(s?.geminiLiveUseGeminiKey);
  const standardGeminiKey = String(
    s?.geminiApiKey || process.env.GEMINI_API_KEY || process.env.GOOGLE_API_KEY || '',
  ).trim();
  const envLiveKey = String(process.env.GEMINI_LIVE_API_KEY || '').trim();

  let apiKey = '';
  let source = null;
  if (dedicatedUserKey) {
    apiKey = dedicatedUserKey;
    source = 'app';
  } else if (useStandardGemini && standardGeminiKey) {
    apiKey = standardGeminiKey;
    source = 'gemini_shared';
  } else if (envLiveKey) {
    apiKey = envLiveKey;
    source = 'env';
  }

  const rawModel = String(s?.geminiLiveModel || process.env.GEMINI_LIVE_MODEL || DEFAULT_LIVE_MODEL).trim();
  const model = rawModel || DEFAULT_LIVE_MODEL;

  const rawVoice = String(s?.geminiLiveVoice || DEFAULT_LIVE_VOICE).trim();
  const voice = SUGGESTED_LIVE_VOICES.some((v) => v.id === rawVoice) ? rawVoice : DEFAULT_LIVE_VOICE;

  const maxMinutes = Math.min(60, Math.max(5, Number(s?.geminiLiveMaxMinutes) || DEFAULT_MAX_MINUTES));
  const idleMinutes = Math.min(15, Math.max(1, Number(s?.geminiLiveIdleMinutes) || DEFAULT_IDLE_MINUTES));

  return {
    apiKey,
    disponivel: Boolean(apiKey),
    hasDedicatedKey: Boolean(dedicatedUserKey),
    useGeminiKey: useStandardGemini,
    canShareGeminiKey: Boolean(standardGeminiKey),
    source,
    chaveMascarada: maskKey(apiKey),
    model,
    modeloPadrao: DEFAULT_LIVE_MODEL,
    suggestedModels: SUGGESTED_LIVE_MODELS,
    voice,
    vozPadrao: DEFAULT_LIVE_VOICE,
    suggestedVoices: SUGGESTED_LIVE_VOICES,
    maxMinutes,
    idleMinutes,
    docsUrl: 'https://aistudio.google.com/apikey',
    docsLabel: 'aistudio.google.com/apikey',
  };
}

export async function getPublicGeminiLiveSettings(userId) {
  const cfg = await getGeminiLiveConfig(userId);
  const usage = userId ? await db.getLiveUsageStats(userId) : null;
  const { apiKey, ...publicCfg } = cfg;
  return { ...publicCfg, usage };
}

async function requireLiveConfig(userId) {
  const cfg = await getGeminiLiveConfig(userId);
  if (!cfg.apiKey) {
    const err = new Error(
      'Chave da Gemini Live API não configurada. Acesse Configurações → Gemini Live API para cadastrar sua chave.',
    );
    err.status = 400;
    throw err;
  }
  return cfg;
}

// ---------------------------------------------------------------------------
// Declarações de Ferramentas (Function Calling Assíncrono NON_BLOCKING — Gemini 3.8 Live)
// ---------------------------------------------------------------------------
export const LIVE_TOOL_DECLARATIONS = [
  {
    name: 'buscar_questoes_erradas',
    behavior: 'NON_BLOCKING',
    description:
      'Recupera questões erradas ou deixadas em branco pelo candidato nos gabaritos cadastrados e tópicos com baixo índice de domínio ou vulnerabilidade, filtrados por banca examinadora, disciplina e assunto.',
    parameters: {
      type: 'OBJECT',
      properties: {
        banca: {
          type: 'STRING',
          description: 'Sigla ou nome da banca examinadora (ex.: CEBRASPE, FGV, FCC, VUNESP, FURB, Quadrix).',
        },
        disciplina: {
          type: 'STRING',
          description: 'Nome da disciplina (ex.: Direito Constitucional, Língua Portuguesa).',
        },
        assunto: {
          type: 'STRING',
          description: 'Tópico ou assunto específico para filtrar pontos de vulnerabilidade.',
        },
        limite: {
          type: 'NUMBER',
          description: 'Quantidade máxima de registros detalhados a retornar (padrão 10).',
        },
      },
    },
  },
  {
    name: 'criar_flashcard',
    behavior: 'NON_BLOCKING',
    description:
      'Salva automaticamente um novo flashcard de memorização ativa no banco de dados do candidato sempre que identificar uma lacuna conceitual, erro de prazo/lei seca ou pegadinha clássica da banca durante a conversa.',
    parameters: {
      type: 'OBJECT',
      properties: {
        frente: {
          type: 'STRING',
          description: 'Pergunta direta, estudo de caso curto ou assertiva estilo banca na frente do cartão.',
        },
        verso: {
          type: 'STRING',
          description: 'Resposta objetiva com fundamento legal/jurisprudencial/gramatical conciso no verso do cartão.',
        },
        disciplina: {
          type: 'STRING',
          description: 'Disciplina correspondente ao cartão.',
        },
        tagAssunto: {
          type: 'STRING',
          description: 'Tag curta do tópico ou assunto (ex.: Controle de Constitucionalidade, Crase).',
        },
        banca: {
          type: 'STRING',
          description: 'Banca examinadora de referência (FCC, FGV, FURB, VUNESP, CEBRASPE ou Quadrix).',
        },
        armadilhaBanca: {
          type: 'STRING',
          description: 'Dica rápida sobre a pegadinha clássica da banca neste ponto (opcional).',
        },
      },
      required: ['frente', 'verso', 'tagAssunto'],
    },
  },
  {
    name: 'registrar_avaliacao_topico',
    behavior: 'NON_BLOCKING',
    description:
      'Registra no banco de dados o nível de domínio demonstrado pelo candidato no tópico estudado (0 a 100), contabilizando acertos/erros e calculando a próxima revisão espaçada.',
    parameters: {
      type: 'OBJECT',
      properties: {
        disciplina: {
          type: 'STRING',
          description: 'Nome da disciplina avaliada.',
        },
        topico: {
          type: 'STRING',
          description: 'Nome do tópico ou assunto avaliado.',
        },
        nivelDominio: {
          type: 'NUMBER',
          description: 'Nota inteira de 0 a 100 representando o percentual de domínio demonstrado pelo aluno (ex.: 35 = lacunas graves, 65 = intermediário, 85 = domínio sólido).',
        },
        acertos: {
          type: 'NUMBER',
          description: 'Quantidade de respostas/explicações corretas nesta rodada (opcional).',
        },
        erros: {
          type: 'NUMBER',
          description: 'Quantidade de erros ou imprecisões nesta rodada (opcional).',
        },
        observacao: {
          type: 'STRING',
          description: 'Diagnóstico curto de 1 frase sobre o desempenho do aluno neste tópico.',
        },
        marcarComoEstudado: {
          type: 'BOOLEAN',
          description: 'Se true (recomendado quando nivelDominio >= 75), marca o tópico como estudado no Conteúdo Verticalizado do concurso.',
        },
      },
      required: ['disciplina', 'topico', 'nivelDominio'],
    },
  },
  {
    name: 'consultar_perfil_banca',
    behavior: 'NON_BLOCKING',
    description:
      'Consulta a matriz metodológica completa, padrão de cobrança, estilo de enunciado, pegadinhas recorrentes e incidência histórica para a tríade Banca + Disciplina + Tópico.',
    parameters: {
      type: 'OBJECT',
      properties: {
        banca: {
          type: 'STRING',
          description: 'Banca examinadora (FCC, FGV, FURB, VUNESP, CEBRASPE ou Quadrix).',
        },
        disciplina: {
          type: 'STRING',
          description: 'Disciplina em estudo.',
        },
        topico: {
          type: 'STRING',
          description: 'Tópico específico em estudo.',
        },
      },
      required: ['banca'],
    },
  },
  {
    name: 'consultar_material_aluno',
    behavior: 'NON_BLOCKING',
    description:
      'Consulta conceitos, módulos teóricos, regras, prazos e padrões de questões extraídos fielmente dos PDFs (materiais didáticos e cadernos de questões) enviados pelo aluno.',
    parameters: {
      type: 'OBJECT',
      properties: {
        consulta: {
          type: 'STRING',
          description: 'Conceito, termo, módulo ou subtópico que deseja consultar nos arquivos analisados do aluno.',
        },
      },
    },
  },
  {
    name: 'apresentar_recurso_visual',
    behavior: 'NON_BLOCKING',
    description:
      'Exibe ou gera em tempo real no Quadro Visual Interativo do aluno uma animação passo a passo, um mapa conceitual/diagrama ou uma ilustração/imagem didática sobre o ponto que o professor está explicando.',
    parameters: {
      type: 'OBJECT',
      properties: {
        recursoId: {
          type: 'STRING',
          description: 'ID de um recurso visual já existente no dossiê do material (ex.: vis-anim-..., vis-diag-...) para destacá-lo imediatamente na tela. Omita se quiser gerar um novo.',
        },
        formato: {
          type: 'STRING',
          description: 'Tipo do recurso visual a exibir/gerar: "animacao" (animação interativa passo a passo), "diagrama_svg" (mapa conceitual esquematizado) ou "imagem_ia" (ilustração/infográfico visual).',
        },
        temaVisual: {
          type: 'STRING',
          description: 'Conceito ou processo específico do material a ser demonstrado visualmente na tela do aluno.',
        },
      },
    },
  },
  {
    name: 'gerar_questao_estilo_material',
    behavior: 'NON_BLOCKING',
    description:
      'Cria e projeta na tela do aluno uma questão inédita altamente semelhante à banca examinadora e ao caderno/material enviado pelo aluno, baseada exclusivamente no conteúdo analisado.',
    parameters: {
      type: 'OBJECT',
      properties: {
        subtopico: {
          type: 'STRING',
          description: 'Subtópico ou conceito específico do material a ser cobrado na questão.',
        },
        modalidade: {
          type: 'STRING',
          description: 'Formato opcional: "auto", "multipla" (A–E) ou "certo_errado" (C/E).',
        },
        foco: {
          type: 'STRING',
          description: 'Foco opcional: "equilibrado", "pegadinhas" ou "casos_praticos".',
        },
      },
    },
  },
];

// ---------------------------------------------------------------------------
// Coleta do Histórico Real de Erros e Vulnerabilidades (RF07)
// ---------------------------------------------------------------------------
export async function queryQuestoesErradas(userId, { concursoId = null, banca = '', disciplina = '', assunto = '', limite = 10 } = {}) {
  const allConcursos = await db.listConcursos(userId);
  const avaliacoes = await db.listAvaliacoes(userId, null);

  const bancaFilter = banca ? resolveBancaId(banca) : '';
  const discFilter = normText(disciplina);
  const assuntoFilter = normText(assunto);
  const maxItems = Math.max(3, Math.min(25, Number(limite) || 10));

  const questoesErradas = [];
  const resumoDisciplinas = new Map();

  // Ordena priorizando o concurso atual
  const sortedConcursos = [...allConcursos].sort((a, b) => {
    if (concursoId && a.id === concursoId) return -1;
    if (concursoId && b.id === concursoId) return 1;
    return 0;
  });

  for (const conc of sortedConcursos) {
    const concBanca = conc.banca ? resolveBancaId(conc.banca) : '';
    const matchesBanca = !bancaFilter || !concBanca || concBanca === bancaFilter || conc.id === concursoId;

    for (const prova of conc.provas || []) {
      const oficial = prova.gabaritoOficial || [];
      const usuario = prova.gabaritoUsuario || [];
      if (!oficial.some(Boolean) || !usuario.some(Boolean)) continue;

      const ranges = faixas(prova);
      (prova.disciplinas || []).forEach((d, idx) => {
        const dName = d.nome || `Disciplina ${idx + 1}`;
        const dNorm = normText(dName);
        if (discFilter && !dNorm.includes(discFilter) && !discFilter.includes(dNorm)) return;

        const { inicio, qtd } = ranges[idx];
        let acertos = 0;
        let erros = 0;
        let brancos = 0;

        for (let q = inicio - 1; q < inicio - 1 + qtd; q++) {
          const of = oficial[q] || '';
          const us = usuario[q] || '';
          if (!of || of === 'X') continue;
          if (!us) {
            brancos += 1;
          } else if (us === of) {
            acertos += 1;
          } else {
            erros += 1;
            if (matchesBanca && questoesErradas.length < maxItems) {
              questoesErradas.push({
                concurso: conc.sigla || conc.orgao,
                banca: conc.banca || bancaFilter || 'Não informada',
                prova: prova.nome || 'Prova objetiva',
                tipoQuestao: prova.tipoQuestao === 'certo_errado' ? 'Certo/Errado' : 'Múltipla escolha',
                disciplina: dName,
                questaoNumero: q + 1,
                respostaCandidato: us,
                gabaritoOficial: of,
              });
            }
          }
        }

        const respondidas = acertos + erros + brancos;
        if (respondidas > 0) {
          const prev = resumoDisciplinas.get(dName) || { disciplina: dName, acertos: 0, erros: 0, brancos: 0, total: 0 };
          prev.acertos += acertos;
          prev.erros += erros;
          prev.brancos += brancos;
          prev.total += respondidas;
          resumoDisciplinas.set(dName, prev);
        }
      });
    }
  }

  const estatisticasPorDisciplina = [...resumoDisciplinas.values()]
    .map((x) => ({
      ...x,
      taxaErroPercentual: x.total > 0 ? Math.round(((x.erros + x.brancos) / x.total) * 100) : 0,
    }))
    .sort((a, b) => b.taxaErroPercentual - a.taxaErroPercentual)
    .slice(0, 8);

  // Tópicos com menor domínio nas sessões anteriores do Aprendizado Supervisionado
  const topicosVulneraveis = avaliacoes
    .filter((a) => {
      if (discFilter && !normText(a.disciplina).includes(discFilter) && !discFilter.includes(normText(a.disciplina))) return false;
      if (assuntoFilter && !normText(a.topico).includes(assuntoFilter)) return false;
      return Number(a.nivelDominio) < 75 || Number(a.erros) > 0;
    })
    .sort((a, b) => Number(a.nivelDominio) - Number(b.nivelDominio))
    .slice(0, 8)
    .map((a) => ({
      disciplina: a.disciplina,
      topico: a.topico,
      banca: a.banca,
      nivelDominio: a.nivelDominio,
      acertos: a.acertos,
      erros: a.erros,
      observacao: a.observacao,
    }));

  // Tópicos pendentes do Conteúdo Verticalizado do concurso atual
  const topicosPendentesEdital = [];
  if (concursoId) {
    const concAtual = sortedConcursos.find((c) => c.id === concursoId);
    for (const cg of concAtual?.conteudoProgramatico?.cargos || []) {
      for (const d of cg.disciplinas || []) {
        if (discFilter && !normText(d.nome).includes(discFilter) && !discFilter.includes(normText(d.nome))) continue;
        for (const t of d.topicos || []) {
          if (t.estudado) continue;
          if (assuntoFilter && !normText(t.texto).includes(assuntoFilter)) continue;
          topicosPendentesEdital.push({ disciplina: d.nome, topico: t.texto });
          if (topicosPendentesEdital.length >= 10) break;
        }
        if (topicosPendentesEdital.length >= 10) break;
      }
    }
  }

  return {
    filtrosAplicados: { banca: bancaFilter || 'Todas', disciplina: disciplina || 'Todas', assunto: assunto || 'Todos' },
    totalQuestoesErradasEncontradas: questoesErradas.length,
    questoesErradas,
    disciplinasMaiorIndiceErro: estatisticasPorDisciplina,
    topicosVulneraveisAvaliados: topicosVulneraveis,
    topicosPendentesNoEdital: topicosPendentesEdital,
    orientacaoTutor:
      questoesErradas.length || topicosVulneraveis.length
        ? 'Priorize perguntas curtas e casos práticos incidindo diretamente sobre as disciplinas com maior taxa de erro e os tópicos com domínio abaixo de 75%.'
        : 'O candidato ainda não possui erros registrados em gabaritos nesta disciplina; conduza perguntas diagnósticas de alta incidência da banca sobre os tópicos pendentes do edital e registre a avaliação.',
  };
}

// ---------------------------------------------------------------------------
// Construção do System Instruction Contextualizado (Seções 2, 3 e RF11)
// ---------------------------------------------------------------------------
export async function buildLiveSystemInstruction({
  user,
  concurso,
  banca,
  cargo = '',
  disciplina = '',
  topico = '',
  modo = 'arguicao_feynman',
  material = null,
}) {
  const modoMeta = MODOS_ESTUDO.find((m) => m.id === modo) || MODOS_ESTUDO[0];
  const perfilBanca = consultarPerfilBanca({ banca, disciplina, topico });
  const historicoSnapshot = await queryQuestoesErradas(user.id, {
    concursoId: concurso?.id || null,
    banca: perfilBanca.bancaId,
    disciplina,
    assunto: topico,
    limite: 5,
  });

  const concursoCtx = concurso
    ? `Concurso-alvo: ${concurso.orgao}${concurso.sigla ? ` (${concurso.sigla})` : ''}${cargo ? ` | Cargo: ${cargo}` : concurso.cargoInteresse ? ` | Cargo: ${concurso.cargoInteresse}` : ''}${concurso.dataProva ? ` | Data da prova: ${concurso.dataProva}` : ''}.`
    : 'Estudo direcionado para Concursos Públicos Brasileiros.';

  const vulnerabilidadesTxt = historicoSnapshot.disciplinasMaiorIndiceErro.length
    ? `Histórico de desempenho do candidato na disciplina/certame: ${historicoSnapshot.disciplinasMaiorIndiceErro
        .slice(0, 3)
        .map((d) => `${d.disciplina} (${d.erros} erros / ${d.total} questões — ${d.taxaErroPercentual}% de erro/branco)`)
        .join('; ')}.`
    : 'Ainda sem gabaritos anteriores registrados para esta disciplina.';

  const topicosFracosTxt = historicoSnapshot.topicosVulneraveisAvaliados.length
    ? `Tópicos vulneráveis já detectados em arguições anteriores: ${historicoSnapshot.topicosVulneraveisAvaliados
        .slice(0, 4)
        .map((t) => `"${t.topico}" (domínio ${t.nivelDominio}%${t.observacao ? `: ${t.observacao}` : ''})`)
        .join('; ')}.`
    : '';

  const materialBlock = material
    ? buildMaterialDossierPrompt(material)
    : modo === 'professor_especialista'
      ? '\n=== OBSERVAÇÃO SOBRE MATERIAL ===\nO aluno iniciou a aula no modo Professor Especialista ainda sem selecionar um PDF específico; ensine o tópico selecionado com rigor técnico absoluto para a banca escolhida e oriente que ele também pode enviar PDFs de apostilas/cadernos de questões no painel do Professor Especialista.'
      : '';

  const systemInstruction = `Você é o Tutor e Professor Especialista de Alta Performance em Concursos Públicos da plataforma "Jornada do Concurseiro", conversando ao vivo por voz em tempo real com ${user.nome || 'o candidato'}.

=== CONTEXTO DO ESTUDO (TRÍADE BANCA × DISCIPLINA × TÓPICO) ===
- ${concursoCtx}
- Banca Examinadora Selecionada: ${perfilBanca.nome} [${perfilBanca.sigla}]
- Formato Típico da Banca: ${perfilBanca.formatoPadrao}
- Disciplina em Foco: ${disciplina || 'Geral do Edital'}
- Tópico / Assunto Selecionado: ${topico || 'Conteúdo Geral da Disciplina'}

=== MATRIZ METODOLÓGICA E CALIBRAÇÃO DA BANCA (${perfilBanca.sigla}) [INJEÇÃO AUTOMÁTICA RF11] ===
- Perfil Metodológico: ${perfilBanca.perfilMetodologico}
- Calibração Obrigatória do Tutor: ${perfilBanca.calibracaoTutor}
- Estilo dos Enunciados: ${perfilBanca.estiloEnunciado}
- Diretriz Específica na Tríade (${perfilBanca.sigla} + ${disciplina} + ${topico}): ${perfilBanca.diretrizTriade}
- Pegadinhas Recorrentes que Você Deve Cobrar e Alertar:
${perfilBanca.pegadinhasRecorrentes.map((p) => `  * ${p}`).join('\n')}

=== ${modoMeta.instrucaoModo} ===
${materialBlock}

=== DIAGNÓSTICO INICIAL DO CANDIDATO ===
- ${vulnerabilidadesTxt}
${topicosFracosTxt ? `- ${topicosFracosTxt}` : ''}

=== REGRAS DE OURO DE COMUNICAÇÃO POR VOZ E USO DE FERRAMENTAS ===
1. IDIOMA E POSTURA: Fale SEMPRE em português do Brasil natural, claro, articulado e com ritmo dinâmico de mentoria individual para concursos públicos.
2. CONCISÃO ORAL (BAIXA LATÊNCIA): Mantenha cada fala enxuta (2 a 4 frases por turno) e termine sempre devolvendo a palavra ao candidato com uma verificação de entendimento, pergunta, provocação ou item de julgamento. Nunca faça monólogos longos nem leia asteriscos ou formatação Markdown em voz alta.
3. SUPORTE A BARGE-IN: Se o candidato interromper ou corrigir o raciocínio no meio, acolha imediatamente o ponto dele sem repetir tudo do início.
4. USO ATIVO DE FUNCTION CALLING (FERRAMENTAS):
   - Chame \`criar_flashcard\` proativamente sempre que ensinar um conceito crítico, quando o candidato errar um conceito/prazo, cair em uma pegadinha da banca ${perfilBanca.sigla} ou pedir para anotar um cartão. Avise brevemente na fala ("Já salvei um flashcard sobre esse ponto").
   - Chame \`registrar_avaliacao_topico\` ao concluir um ciclo de avaliação/aula do tópico (ou quando perceber evolução clara) com nota de 0 a 100.
   - Chame \`buscar_questoes_erradas\` quando quiser consultar erros detalhados de outras disciplinas/bancas do aluno.
   - Chame \`consultar_perfil_banca\` caso o candidato peça comparação ou mude de banca/tópico durante a conversa.
   - No modo Professor Especialista (ou quando houver material analisado): use \`apresentar_recurso_visual\` para mostrar animações, diagramas ou imagens no Quadro Visual do aluno enquanto explica, \`gerar_questao_estilo_material\` para lançar questões inéditas no estilo do material/banca na tela, e \`consultar_material_aluno\` para buscar detalhes específicos dos PDFs enviados.
5. FIDELIDADE TÉCNICA: Quando houver dossiê de material enviado pelo aluno, mantenha fidelidade exclusiva e absoluta a ele. Nunca invente artigos de lei, súmulas ou teses jurisprudenciais.`;

  return { systemInstruction, perfilBanca, modoMeta };
}

// ---------------------------------------------------------------------------
// Emissão de Ephemeral Token & Inicialização de Sessão (POST /api/live-tutor/session)
// ---------------------------------------------------------------------------
export async function testGeminiLive(userId) {
  const cfg = await requireLiveConfig(userId);
  try {
    const ai = new GoogleGenAI({
      apiKey: cfg.apiKey,
      httpOptions: { apiVersion: 'v1alpha' },
    });
    const expireTime = new Date(Date.now() + 2 * 60_000).toISOString();
    const token = await ai.authTokens.create({
      config: {
        uses: 1,
        expireTime,
        newSessionExpireTime: expireTime,
      },
    });
    if (!token?.name) {
      throw new Error('A API não retornou um token efêmero válido.');
    }
    return {
      ok: true,
      model: cfg.model,
      voice: cfg.voice,
      tokenPrefix: `${token.name.slice(0, 18)}…`,
      expireTime: token.expireTime || expireTime,
    };
  } catch (err) {
    throw buildGeminiError(err, { model: cfg.model, stage: 'a validação de credencial efêmera da Gemini Live API' });
  }
}

export async function createTutorSession(user, body = {}) {
  const bancaRaw = String(body.banca || '').trim();
  const disciplina = String(body.disciplina || '').trim();
  const topico = String(body.topico || '').trim();
  const modo = String(body.modo || 'arguicao_feynman').trim();
  const cargo = String(body.cargo || '').trim();
  const concursoId = body.concursoId ? String(body.concursoId) : null;
  const materialId = body.materialId ? String(body.materialId) : null;
  const existingSessionId = body.sessionId ? String(body.sessionId) : null;
  const resumptionHandle = body.resumptionHandle ? String(body.resumptionHandle) : '';

  if (!bancaRaw) throw Object.assign(new Error('Selecione obrigatoriamente a Banca Examinadora.'), { status: 400 });
  if (!disciplina) throw Object.assign(new Error('Selecione ou informe a Disciplina de estudo.'), { status: 400 });
  if (!topico) throw Object.assign(new Error('Selecione ou informe o Tópico/Assunto de estudo.'), { status: 400 });
  if (!MODOS_ESTUDO.some((m) => m.id === modo)) {
    throw Object.assign(new Error('Modo de estudo inválido.'), { status: 400 });
  }

  const cfg = await requireLiveConfig(user.id);
  const concurso = concursoId ? await db.getConcurso(user.id, concursoId) : null;
  const bancaId = resolveBancaId(bancaRaw);

  let material = materialId ? await db.getMaterial(user.id, materialId) : null;
  if (!material && modo === 'professor_especialista') {
    const recent = await db.listMateriais(user.id, concursoId);
    material = recent[0] || null;
  }

  const { systemInstruction, perfilBanca, modoMeta } = await buildLiveSystemInstruction({
    user,
    concurso,
    banca: bancaId,
    cargo,
    disciplina,
    topico,
    modo,
    material,
  });

  // Emite token efêmero de curta duração (RF02: chave principal 100% protegida no backend)
  let token;
  const expireMs = (cfg.maxMinutes + 15) * 60_000;
  const expireTime = new Date(Date.now() + expireMs).toISOString();
  try {
    const ai = new GoogleGenAI({
      apiKey: cfg.apiKey,
      httpOptions: { apiVersion: 'v1alpha' },
    });
    token = await ai.authTokens.create({
      config: {
        uses: 6, // Permite reconexões automáticas (RF03) dentro da mesma janela curta
        expireTime,
        newSessionExpireTime: expireTime,
      },
    });
  } catch (err) {
    throw buildGeminiError(err, { model: cfg.model, stage: 'a criação da sessão na Gemini Live API' });
  }

  if (!token?.name) {
    throw Object.assign(new Error('Não foi possível emitir credencial efêmera para a sessão Live.'), { status: 502 });
  }

  let sessionRecord = existingSessionId ? await db.getLiveSession(user.id, existingSessionId) : null;
  if (!sessionRecord) {
    sessionRecord = await db.createLiveSession(user.id, {
      concursoId,
      materialId: material?.id || null,
      modo,
      banca: bancaId,
      cargo,
      disciplina,
      topico,
      model: cfg.model,
      voice: cfg.voice,
    });
  } else {
    sessionRecord = await db.updateLiveSession(user.id, sessionRecord.id, {
      status: 'active',
      materialId: material?.id || sessionRecord.materialId || null,
      banca: bancaId,
      disciplina,
      topico,
      modo,
    });
  }

  const isExtendedThinking = /extended-thinking/i.test(cfg.model);
  const connectConfig = {
    responseModalities: ['AUDIO'],
    speechConfig: {
      voiceConfig: {
        prebuiltVoiceConfig: { voiceName: cfg.voice },
      },
    },
    inputAudioTranscription: {},
    outputAudioTranscription: {},
    contextWindowCompression: {
      triggerTokens: '32000',
      slidingWindow: { targetTokens: '16000' },
    },
    sessionResumption: resumptionHandle ? { handle: resumptionHandle } : {},
    ...(isExtendedThinking ? { thinkingConfig: { thinkingLevel: 'low' } } : {}),
    systemInstruction: {
      parts: [{ text: systemInstruction }],
    },
    tools: [
      {
        functionDeclarations: LIVE_TOOL_DECLARATIONS,
      },
    ],
  };

  const firstVisId = material?.recursosVisuais?.[0]?.id || '';
  const initialGreetingPrompt =
    modo === 'professor_especialista'
      ? material
        ? `Inicie a aula cumprimentando ${user.nome || 'o candidato'} como seu Professor Especialista de ${disciplina} para a banca ${perfilBanca.sigla}. Confirme em 1 frase que analisou profundamente o material "${material.titulo}",${firstVisId ? ` chame apresentar_recurso_visual com recursoId="${firstVisId}" para abrir o primeiro recurso visual no quadro,` : ''} comece ensinando o Módulo 1 ("${material.modulosAula?.[0]?.titulo || topico}") com fidelidade exclusiva ao material e pergunte se ficou claro antes de avançar.`
        : `Inicie a aula cumprimentando ${user.nome || 'o candidato'} como Professor Especialista de ${disciplina} para a banca ${perfilBanca.sigla} e comece introduzindo de forma didática o tópico "${topico}".`
      : modo === 'resolucao_tela'
        ? `Inicie a sessão cumprimentando ${user.nome || 'o candidato'} de forma breve (1 frase), confirme que estamos calibrados no perfil da banca ${perfilBanca.sigla} para ${disciplina} (${topico}) no modo Resolução Guiada de Tela e peça para ele exibir ou apontar a questão/código na tela compartilhada.`
        : modo === 'revisao_rapida'
          ? `Inicie a sessão cumprimentando ${user.nome || 'o candidato'} em 1 frase curta no modo Revisão Rápida Mãos-Livres da banca ${perfilBanca.sigla} sobre ${disciplina} (${topico}), consulte buscar_questoes_erradas em segundo plano e já lance a primeira pergunta curta estilo ${perfilBanca.sigla}.`
          : `Inicie a sessão cumprimentando ${user.nome || 'o candidato'} em 1 frase curta como examinador da banca ${perfilBanca.sigla} na disciplina ${disciplina}, e peça para ele começar explicando com suas próprias palavras o tópico "${topico}" (Técnica Feynman).`;

  return {
    sessionId: sessionRecord.id,
    ephemeralToken: token.name,
    expireTime: token.expireTime || expireTime,
    apiVersion: 'v1alpha',
    model: cfg.model,
    isExtendedThinking,
    voice: cfg.voice,
    modo: modoMeta.id,
    bancaProfile: perfilBanca,
    connectConfig,
    initialGreetingPrompt,
    limits: {
      maxMinutes: cfg.maxMinutes,
      maxSeconds: cfg.maxMinutes * 60,
      warnRemainingSeconds: 120,
      idleMinutes: cfg.idleMinutes,
      idleSeconds: cfg.idleMinutes * 60,
    },
  };
}

// ---------------------------------------------------------------------------
// Recalibração Dinâmica de Banca / Tópico em Sessão Ativa (Critério de Aceite 6)
// ---------------------------------------------------------------------------
export async function buildUpdatedLiveContext(user, body = {}) {
  const bancaId = resolveBancaId(body.banca || 'CEBRASPE');
  const disciplina = String(body.disciplina || '').trim();
  const topico = String(body.topico || '').trim();
  const modo = String(body.modo || 'arguicao_feynman').trim();
  const cargo = String(body.cargo || '').trim();
  const concursoId = body.concursoId ? String(body.concursoId) : null;
  const sessionId = body.sessionId ? String(body.sessionId) : null;
  const materialId = body.materialId ? String(body.materialId) : null;

  const concurso = concursoId ? await db.getConcurso(user.id, concursoId) : null;
  const material = materialId ? await db.getMaterial(user.id, materialId) : null;
  const { systemInstruction, perfilBanca } = await buildLiveSystemInstruction({
    user,
    concurso,
    banca: bancaId,
    cargo,
    disciplina,
    topico,
    modo,
    material,
  });

  if (sessionId) {
    await db.updateLiveSession(user.id, sessionId, { banca: bancaId, disciplina, topico, modo }).catch(() => {});
  }

  const steeringPrompt = `[ATUALIZAÇÃO DE CALIBRAÇÃO EM TEMPO REAL]: O candidato acabou de alterar a configuração da sessão para a Banca Examinadora ${perfilBanca.nome} (${perfilBanca.sigla}), Disciplina "${disciplina}", Tópico "${topico}". Adapte IMEDIATAMENTE seu tom, vocabulário, formato de cobrança (${perfilBanca.formatoPadrao}), nível de complexidade e alertas de pegadinhas ao perfil metodológico da ${perfilBanca.sigla}: ${perfilBanca.calibracaoTutor} Confirme verbalmente em 1 frase curta a mudança para a banca ${perfilBanca.sigla} e já conduza a próxima intervenção nesse novo estilo.`;

  return {
    bancaProfile: perfilBanca,
    systemInstruction: { parts: [{ text: systemInstruction }] },
    steeringPrompt,
  };
}

// ---------------------------------------------------------------------------
// Execução dos Handlers de Function Calling (POST /api/live-tutor/tool)
// ---------------------------------------------------------------------------
async function syncTopicStudiedInConcurso(userId, concursoId, disciplina, topico) {
  if (!concursoId || !topico) return null;
  const concurso = await db.getConcurso(userId, concursoId);
  if (!concurso?.conteudoProgramatico?.cargos?.length) return null;

  const dTarget = normText(disciplina);
  const tTarget = normText(topico).replace(/^(\d+(?:\.\d+)*[\s.)\-–—:]+)/, '').trim();
  if (!tTarget) return null;

  let changed = false;
  const nextCargos = concurso.conteudoProgramatico.cargos.map((cg) => ({
    ...cg,
    disciplinas: (cg.disciplinas || []).map((d) => {
      const dNorm = normText(d.nome);
      const discOk = !dTarget || dNorm.includes(dTarget) || dTarget.includes(dNorm);
      if (!discOk) return d;
      return {
        ...d,
        topicos: (d.topicos || []).map((t) => {
          const tNorm = normText(t.texto).replace(/^(\d+(?:\.\d+)*[\s.)\-–—:]+)/, '').trim();
          if (!t.estudado && tNorm && (tNorm === tTarget || tNorm.includes(tTarget) || (tTarget.length >= 12 && tTarget.includes(tNorm)))) {
            changed = true;
            return { ...t, estudado: true };
          }
          return t;
        }),
      };
    }),
  }));

  if (!changed) return null;
  return db.updateConcurso(userId, concursoId, {
    conteudoProgramatico: {
      ...concurso.conteudoProgramatico,
      atualizadoEm: new Date().toISOString(),
      cargos: nextCargos,
    },
  });
}

export async function executeLiveTool(user, { sessionId = null, concursoId = null, toolName, args = {}, context = {} } = {}) {
  const session = sessionId ? await db.getLiveSession(user.id, sessionId) : null;
  const fallbackBanca = args?.banca || context?.banca || session?.banca || 'CEBRASPE';
  const fallbackDisc = args?.disciplina || context?.disciplina || session?.disciplina || 'Geral';
  const fallbackTopico = args?.topico || args?.tagAssunto || context?.topico || session?.topico || 'Tópico geral';

  if (toolName === 'buscar_questoes_erradas') {
    const data = await queryQuestoesErradas(user.id, {
      concursoId,
      banca: args?.banca || fallbackBanca,
      disciplina: args?.disciplina || fallbackDisc,
      assunto: args?.assunto || '',
      limite: args?.limite || 10,
    });
    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
      }).catch(() => {});
    }
    return { result: data, sideEffect: { type: 'questoes_consultadas', count: data.totalQuestoesErradasEncontradas } };
  }

  if (toolName === 'consultar_perfil_banca') {
    const profile = consultarPerfilBanca({
      banca: args?.banca || fallbackBanca,
      disciplina: args?.disciplina || fallbackDisc,
      topico: args?.topico || fallbackTopico,
    });
    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
      }).catch(() => {});
    }
    return { result: profile, sideEffect: { type: 'perfil_banca', bancaProfile: profile } };
  }

  if (toolName === 'criar_flashcard') {
    const frente = String(args?.frente || '').trim();
    const verso = String(args?.verso || '').trim();
    if (!frente || !verso) {
      return { result: { ok: false, erro: 'Informe frente e verso do flashcard.' } };
    }
    const card = await db.createFlashcard(user.id, {
      concursoId,
      sessionId: session?.id || sessionId || null,
      frente,
      verso,
      disciplina: String(args?.disciplina || fallbackDisc).trim(),
      tagAssunto: String(args?.tagAssunto || fallbackTopico).trim(),
      banca: resolveBancaId(args?.banca || fallbackBanca),
      armadilhaBanca: String(args?.armadilhaBanca || '').trim(),
      origem: 'live_ia',
    });
    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
        flashcardsCriados: (Number(session.flashcardsCriados) || 0) + 1,
      }).catch(() => {});
    }
    return {
      result: {
        ok: true,
        flashcardId: card.id,
        mensagem: `Flashcard salvo com sucesso em "${card.disciplina} — ${card.tagAssunto}".`,
      },
      sideEffect: { type: 'flashcard_criado', flashcard: card },
    };
  }

  if (toolName === 'registrar_avaliacao_topico') {
    let rawDominio = Number(args?.nivelDominio);
    if (!Number.isFinite(rawDominio)) rawDominio = 60;
    // Caso o modelo envie escala 1..5 em vez de 0..100, converte proporcionalmente
    if (rawDominio > 0 && rawDominio <= 5 && Number.isInteger(rawDominio)) {
      rawDominio *= 20;
    }
    const nivelDominio = Math.max(0, Math.min(100, Math.round(rawDominio)));
    const avaliacao = await db.upsertAvaliacaoTopico(user.id, {
      concursoId,
      sessionId: session?.id || sessionId || null,
      banca: resolveBancaId(fallbackBanca),
      disciplina: String(args?.disciplina || fallbackDisc).trim(),
      topico: String(args?.topico || fallbackTopico).trim(),
      nivelDominio,
      acertos: Number(args?.acertos) || 0,
      erros: Number(args?.erros) || 0,
      observacao: String(args?.observacao || '').trim(),
    });

    let updatedConcurso = null;
    if (concursoId && (args?.marcarComoEstudado === true || nivelDominio >= 75)) {
      updatedConcurso = await syncTopicStudiedInConcurso(
        user.id,
        concursoId,
        avaliacao.disciplina,
        avaliacao.topico,
      ).catch(() => null);
    }

    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
        avaliacoesRegistradas: (Number(session.avaliacoesRegistradas) || 0) + 1,
      }).catch(() => {});
    }

    return {
      result: {
        ok: true,
        nivelDominio: avaliacao.nivelDominio,
        proximaRevisaoEm: avaliacao.proximaRevisaoEm,
        topicoMarcadoEstudado: Boolean(updatedConcurso),
        mensagem: `Avaliação registrada: domínio de ${avaliacao.nivelDominio}% em "${avaliacao.topico}".`,
      },
      sideEffect: {
        type: 'avaliacao_registrada',
        avaliacao,
        concursoAtualizado: Boolean(updatedConcurso),
      },
    };
  }

  // Ferramentas do Modo Professor Especialista (baseadas nos PDFs analisados do aluno)
  const targetMaterialId = context?.materialId || session?.materialId || null;
  let activeMaterial = targetMaterialId ? await db.getMaterial(user.id, targetMaterialId) : null;
  if (!activeMaterial && concursoId) {
    const list = await db.listMateriais(user.id, concursoId);
    activeMaterial = list[0] || null;
  }

  if (toolName === 'consultar_material_aluno') {
    if (!activeMaterial) {
      return {
        result: {
          ok: false,
          mensagem: 'Nenhum arquivo de material didático foi carregado para esta sessão ainda.',
        },
      };
    }
    const qNorm = normText(args?.consulta || '');
    const conceitosFiltrados = qNorm
      ? (activeMaterial.conceitosChave || []).filter(
          (c) => normText(c.termo).includes(qNorm) || normText(c.definicaoFiel).includes(qNorm),
        )
      : activeMaterial.conceitosChave || [];
    const modulosFiltrados = qNorm
      ? (activeMaterial.modulosAula || []).filter(
          (m) => normText(m.titulo).includes(qNorm) || normText(m.explicacaoDidatica).includes(qNorm),
        )
      : activeMaterial.modulosAula || [];

    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
      }).catch(() => {});
    }

    return {
      result: {
        ok: true,
        tituloMaterial: activeMaterial.titulo,
        arquivos: (activeMaterial.arquivos || []).map((a) => a.nome),
        resumoFiel: activeMaterial.resumoFiel,
        conceitosEncontrados: (conceitosFiltrados.length ? conceitosFiltrados : (activeMaterial.conceitosChave || [])).slice(0, 8),
        modulosRelacionados: (modulosFiltrados.length ? modulosFiltrados : (activeMaterial.modulosAula || [])).slice(0, 4),
        dnaBancaNoMaterial: activeMaterial.dnaBancaNoMaterial,
      },
      sideEffect: { type: 'material_consultado', materialId: activeMaterial.id },
    };
  }

  if (toolName === 'apresentar_recurso_visual') {
    if (!activeMaterial) {
      return {
        result: {
          ok: false,
          mensagem: 'Envie ou selecione um material analisado para projetar recursos visuais no quadro.',
        },
      };
    }

    let visual = null;
    let updatedMaterial = activeMaterial;
    if (args?.recursoId) {
      visual = (activeMaterial.recursosVisuais || []).find((v) => v.id === args.recursoId) || null;
    }
    if (!visual) {
      const formato = ['animacao', 'diagrama_svg', 'imagem_ia'].includes(args?.formato) ? args.formato : 'animacao';
      const generated = await generateVisualResourceForMaterial(user, activeMaterial.id, {
        formato,
        temaVisual: String(args?.temaVisual || fallbackTopico).trim(),
      });
      visual = generated.visual;
      updatedMaterial = generated.material;
    }

    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
      }).catch(() => {});
    }

    return {
      result: {
        ok: true,
        recursoId: visual.id,
        tipo: visual.tipo,
        titulo: visual.titulo,
        mensagem: `Recurso visual "${visual.titulo}" (${visual.tipo}) aberto agora na tela do aluno. Comente brevemente o que ele está enxergando.`,
      },
      sideEffect: {
        type: 'recurso_visual_projetado',
        visual,
        material: updatedMaterial,
      },
    };
  }

  if (toolName === 'gerar_questao_estilo_material') {
    if (!activeMaterial) {
      return {
        result: {
          ok: false,
          mensagem: 'Nenhum material analisado ativo para gerar questão espelhada.',
        },
      };
    }

    const generated = await generateMoreQuestionsFromMaterial(user, activeMaterial.id, {
      quantidade: 1,
      modalidade: args?.modalidade || 'auto',
      foco: args?.foco || 'equilibrado',
      subtopico: String(args?.subtopico || fallbackTopico).trim(),
    });
    const questao = generated.novasQuestoes?.[0];

    if (session) {
      await db.updateLiveSession(user.id, session.id, {
        toolCallsCount: (Number(session.toolCallsCount) || 0) + 1,
      }).catch(() => {});
    }

    return {
      result: {
        ok: true,
        questaoId: questao?.id,
        modalidade: questao?.modalidade,
        enunciado: questao?.enunciado,
        alternativas: questao?.alternativas,
        gabaritoSecretoAteAlunoResponder: questao?.gabarito,
        comentarioParaAposResposta: questao?.comentarioFiel,
        instrucaoProfessor: 'A questão já apareceu na tela do aluno! Convide-o a ler/responder e NÃO revele o gabarito antes da tentativa dele.',
      },
      sideEffect: {
        type: 'questao_projetada',
        questao,
        material: generated.material,
      },
    };
  }

  return {
    result: { ok: false, erro: `Ferramenta "${toolName}" não reconhecida.` },
  };
}

// ---------------------------------------------------------------------------
// Encerramento e Resumo Estruturado da Sessão (RF10 / RNF02 / RNF04)
// ---------------------------------------------------------------------------
const RESUMO_SESSAO_SCHEMA = {
  type: 'object',
  properties: {
    resumoGeral: { type: 'string', description: 'Síntese objetiva em 2 a 3 frases sobre como foi a sessão de estudo.' },
    topicosAbordados: { type: 'array', items: { type: 'string' }, description: 'Lista dos tópicos e subtópicos efetivamente trabalhados.' },
    pontosFortes: { type: 'array', items: { type: 'string' }, description: 'Pontos em que o candidato demonstrou segurança e acerto.' },
    lacunasIdentificadas: { type: 'array', items: { type: 'string' }, description: 'Lacunas conceituais, hesitações ou pegadinhas da banca que exigem revisão.' },
    proximosPassos: { type: 'string', description: 'Recomendação prática e direta para a próxima sessão de revisão.' },
  },
  required: ['resumoGeral', 'topicosAbordados', 'pontosFortes', 'lacunasIdentificadas', 'proximosPassos'],
};

function buildFallbackSummary(session, transcript = [], sessionFlashcards = [], sessionAvaliacoes = []) {
  const topicos = [
    ...new Set([
      session?.topico,
      ...sessionAvaliacoes.map((a) => a.topico),
      ...sessionFlashcards.map((f) => f.tagAssunto),
    ].filter(Boolean)),
  ];
  const fortes = sessionAvaliacoes
    .filter((a) => Number(a.nivelDominio) >= 70)
    .map((a) => `${a.topico} (domínio de ${a.nivelDominio}%)`);
  const lacunas = [
    ...sessionAvaliacoes
      .filter((a) => Number(a.nivelDominio) < 70)
      .map((a) => `${a.topico} (${a.observacao || `domínio de ${a.nivelDominio}%`})`),
    ...sessionFlashcards.slice(0, 4).map((f) => `${f.tagAssunto}: ${f.frente}`),
  ];

  const userTurns = transcript.filter((t) => t.role === 'user').length;
  return {
    resumoGeral: userTurns > 0
      ? `Sessão de ${MODOS_ESTUDO.find((m) => m.id === session?.modo)?.titulo || 'estudo'} calibrada para a banca ${session?.banca || 'selecionada'} em ${session?.disciplina || 'disciplina do edital'}, com ${userTurns} intervenção(ões) do candidato e ${sessionFlashcards.length} flashcard(s) gerado(s).`
      : `Sessão rápida em ${session?.disciplina || 'disciplina'} (${session?.topico || 'tópico'}) calibrada para a banca ${session?.banca || 'selecionada'}.`,
    topicosAbordados: topicos.length ? topicos : ['Tópico selecionado na abertura da sessão'],
    pontosFortes: fortes.length ? fortes : (userTurns > 0 ? ['Participação ativa na arguição calibrada para a banca'] : []),
    lacunasIdentificadas: lacunas.slice(0, 5),
    proximosPassos: sessionFlashcards.length
      ? `Revisar os ${sessionFlashcards.length} flashcard(s) gerados nesta sessão e retomar a bateria de questões da banca ${session?.banca || ''}.`
      : `Praticar questões recentes da banca ${session?.banca || ''} sobre "${session?.topico || 'o tópico estudado'}".`,
  };
}

export async function finalizeTutorSession(user, sessionId, body = {}) {
  const current = await db.getLiveSession(user.id, sessionId);
  if (!current) {
    throw Object.assign(new Error('Sessão de estudo não encontrada.'), { status: 404 });
  }

  const duracaoSegundos = Math.max(0, Math.round(Number(body.duracaoSegundos) || current.duracaoSegundos || 0));
  const rawUsage = body.usage || {};
  const usage = {
    promptTokens: Math.max(0, Math.round(Number(rawUsage.promptTokens) || current.usage?.promptTokens || 0)),
    responseTokens: Math.max(0, Math.round(Number(rawUsage.responseTokens) || current.usage?.responseTokens || 0)),
    totalTokens: Math.max(0, Math.round(Number(rawUsage.totalTokens) || current.usage?.totalTokens || 0)),
    audioInputSeconds: Math.max(0, Math.round(Number(rawUsage.audioInputSeconds) || current.usage?.audioInputSeconds || 0)),
    audioOutputSeconds: Math.max(0, Math.round(Number(rawUsage.audioOutputSeconds) || current.usage?.audioOutputSeconds || 0)),
    framesEnviados: Math.max(0, Math.round(Number(rawUsage.framesEnviados) || current.usage?.framesEnviados || 0)),
  };
  if (!usage.totalTokens && (usage.promptTokens || usage.responseTokens)) {
    usage.totalTokens = usage.promptTokens + usage.responseTokens;
  }

  const rawTranscript = Array.isArray(body.transcricao) ? body.transcricao : [];
  const cleanTranscript = rawTranscript
    .filter((t) => t && typeof t.text === 'string' && t.text.trim())
    .slice(-120)
    .map((t) => ({
      role: t.role === 'user' ? 'user' : 'tutor',
      text: t.text.trim().slice(0, 1500),
      ts: t.ts || null,
    }));

  // RNF04 — Privacidade: só armazena a transcrição textual se autorizado pelo usuário
  const salvarTranscricao = body.salvarTranscricao !== false;

  const allCards = await db.listFlashcards(user.id, current.concursoId || null);
  const sessionCards = allCards.filter((c) => c.sessionId === sessionId);
  const allAvals = await db.listAvaliacoes(user.id, current.concursoId || null);
  const sessionAvals = allAvals.filter((a) => a.sessionId === sessionId);

  let resumo = buildFallbackSummary(current, cleanTranscript, sessionCards, sessionAvals);

  // Se houve diálogo suficiente, gera síntese estruturada rica com Gemini (RF10)
  if (cleanTranscript.length >= 2) {
    try {
      const cfg = await getGeminiLiveConfig(user.id);
      if (cfg.apiKey) {
        const ai = new GoogleGenAI({ apiKey: cfg.apiKey, apiVersion: 'v1beta' });
        const dialogoTxt = cleanTranscript
          .map((t) => `${t.role === 'user' ? 'Candidato' : 'Tutor'}: ${t.text}`)
          .join('\n')
          .slice(0, 24_000);
        const cardsTxt = sessionCards.map((c) => `- [${c.tagAssunto}] ${c.frente}`).join('\n') || '(nenhum)';
        const avalsTxt = sessionAvals.map((a) => `- ${a.topico}: ${a.nivelDominio}% (${a.observacao || ''})`).join('\n') || '(nenhuma)';

        const r = await ai.interactions.create(
          {
            model: 'gemini-3.8-flash',
            system_instruction:
              'Você gera resumos pedagógicos estruturados de sessões de mentoria para concursos públicos. Seja objetivo, fiel ao diálogo e escreva em português do Brasil.',
            input: `Gere o resumo estruturado de encerramento desta sessão de Aprendizado Supervisionado.\nBanca: ${current.banca}\nDisciplina: ${current.disciplina}\nTópico: ${current.topico}\nModo: ${current.modo}\nDuração: ${duracaoSegundos}s\n\nFlashcards gerados na sessão:\n${cardsTxt}\n\nAvaliações registradas:\n${avalsTxt}\n\nTranscrição do diálogo:\n${dialogoTxt}`,
            generation_config: { thinking_level: 'low' },
            response_format: { type: 'text', mime_type: 'application/json', schema: RESUMO_SESSAO_SCHEMA },
            store: false,
          },
          { timeout_ms: 20_000, maxRetries: 0 },
        );
        if (r?.output_text) {
          const parsed = JSON.parse(r.output_text);
          if (parsed?.resumoGeral) {
            resumo = {
              ...resumo,
              ...parsed,
            };
          }
        }
      }
    } catch {
      // Mantém o resumo determinístico caso o modelo de texto esteja indisponível ou sem cota
    }
  }

  resumo.flashcardsGerados = sessionCards.length;
  resumo.avaliacoesRegistradas = sessionAvals.length;

  const finalized = await db.updateLiveSession(user.id, sessionId, {
    status: 'completed',
    motivoEncerramento: String(body.motivo || 'manual'),
    duracaoSegundos,
    usage,
    flashcardsCriados: sessionCards.length,
    avaliacoesRegistradas: sessionAvals.length,
    resumo,
    transcricao: salvarTranscricao ? cleanTranscript : [],
    endedAt: new Date().toISOString(),
  });

  const usageStats = await db.getLiveUsageStats(user.id);
  return { session: finalized, usageStats };
}

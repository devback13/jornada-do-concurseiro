// Motor do Modo "Professor Especialista" (Aprendizado Supervisionado)
// Responsável por:
// 1. Recepção multi-arquivo em chunks binários (compatível com limite de 4,5 MB por requisição na Vercel)
// 2. Análise profunda e 100% fiel de apostilas/materiais didáticos e cadernos de questões em PDF/TXT/Imagem
// 3. Geração de roteiro de aula, resumos fiéis, flashcards, recursos visuais (animações interativas, diagramas e imagens IA)
// 4. Criação de questões inéditas calibradas pelo DNA exato da banca + estilo observado nos arquivos enviados pelo aluno

import { GoogleGenAI } from '@google/genai';
import { db, uid } from './db.js';
import { htmlToText } from './web.js';
import {
  getAiConfig,
  dispatchStructured,
  dispatchPoll,
  dispatchText,
  waitGeminiFileActive,
  openAiFetch,
  parseJsonResult,
  parseJobId,
  buildGeminiError,
  DEFAULT_MODEL,
} from './ai.js';
import { getGeminiLiveConfig } from './liveTutor.js';
import { resolveBancaId, consultarPerfilBanca } from '../src/lib/bancas.js';

const INLINE_STAGE_LIMIT = 360 * 1024; // <= 360 KB pode seguir inline com segurança

// Resolve o provedor de IA para análise documental: usa o provedor ativo em Configurações
// ou faz fallback automático para a chave da Gemini Live API caso apenas ela esteja cadastrada.
export async function resolveStudyAiConfig(userId) {
  const primary = await getAiConfig(userId);
  if (primary?.apiKey) return primary;

  const live = await getGeminiLiveConfig(userId);
  if (live?.apiKey) {
    return {
      provider: 'gemini',
      providerLabel: 'Google Gemini (via chave Live)',
      providerShortLabel: 'Gemini',
      apiKey: live.apiKey,
      model: DEFAULT_MODEL,
      hasUserKey: true,
      source: live.source || 'app',
    };
  }

  const err = new Error(
    'Configure uma chave de IA (Google Gemini, ChatGPT, Claude ou Gemini Live API) em Configurações para analisar seus materiais.',
  );
  err.status = 400;
  throw err;
}

function detectMime(rawMime = '', fileName = '') {
  const m = String(rawMime || '').toLowerCase().trim();
  const ext = String(fileName || '').toLowerCase().split('.').pop();
  if (m === 'application/pdf' || ext === 'pdf') return 'application/pdf';
  if (m === 'image/png' || ext === 'png') return 'image/png';
  if (m === 'image/webp' || ext === 'webp') return 'image/webp';
  if (m === 'image/jpeg' || m === 'image/jpg' || ext === 'jpg' || ext === 'jpeg') return 'image/jpeg';
  if (m === 'text/html' || ext === 'html' || ext === 'htm') return 'text/html';
  if (m.startsWith('text/') || ext === 'txt' || ext === 'md' || ext === 'csv') return 'text/plain';
  return m || 'application/pdf';
}

// ---------------------------------------------------------------------------
// 1. Upload Multi-Arquivo em Chunks + Staging no Provedor de IA
// ---------------------------------------------------------------------------
export async function handleMaterialChunkUpload(userId, {
  uploadId,
  chunkIndex = 0,
  totalChunks = 1,
  fileName = 'material.pdf',
  mimeType = 'application/pdf',
  buffer,
}) {
  if (!Buffer.isBuffer(buffer) || !buffer.length) {
    throw Object.assign(new Error('Nenhum conteúdo binário recebido no envio do arquivo.'), { status: 400 });
  }
  const cleanId = String(uploadId || uid()).replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 80) || uid();
  const idx = Math.max(0, Number(chunkIndex) || 0);
  const total = Math.max(1, Math.min(40, Number(totalChunks) || 1));
  const mime = detectMime(mimeType, fileName);

  if (idx < total - 1) {
    await db.saveUploadChunk(userId, cleanId, idx, buffer, { fileName, mimeType: mime, totalChunks: total });
    return {
      status: 'chunk_received',
      uploadId: cleanId,
      chunkIndex: idx,
      totalChunks: total,
    };
  }

  // Último chunk recebido: remonta o buffer completo do arquivo
  let fullBuffer = buffer;
  if (total > 1) {
    await db.saveUploadChunk(userId, cleanId, idx, buffer, { fileName, mimeType: mime, totalChunks: total });
    const assembled = await db.consumeUploadChunks(userId, cleanId, total);
    fullBuffer = assembled.buffer;
  }

  if (fullBuffer.length > 40 * 1024 * 1024) {
    throw Object.assign(new Error(`O arquivo "${fileName}" excede o limite máximo de 40 MB por arquivo.`), { status: 413 });
  }

  const cfg = await resolveStudyAiConfig(userId);
  const stageId = uid();

  // Caso 1: Texto / Markdown / HTML
  if (mime === 'text/plain' || mime === 'text/html') {
    const rawText = fullBuffer.toString('utf8');
    const cleanText = mime === 'text/html' ? htmlToText(rawText) : rawText;
    await db.saveStagedPayload(userId, stageId, {
      kind: 'text',
      fileName,
      mimeType: 'text/plain',
      sizeBytes: fullBuffer.length,
      text: cleanText.slice(0, 350_000),
    });
    return {
      status: 'staged',
      stagedFile: {
        stageId,
        fileName,
        mimeType: 'text/plain',
        sizeBytes: fullBuffer.length,
        provider: cfg.provider,
      },
    };
  }

  // Caso 2: PDF ou Imagem no Google Gemini -> Files API (ou inline se pequeno)
  if (cfg.provider === 'gemini') {
    if (fullBuffer.length <= INLINE_STAGE_LIMIT) {
      await db.saveStagedPayload(userId, stageId, {
        kind: mime.startsWith('image/') ? 'image_b64' : 'pdf_b64',
        fileName,
        mimeType: mime,
        sizeBytes: fullBuffer.length,
        base64: fullBuffer.toString('base64'),
      });
      return {
        status: 'staged',
        stagedFile: { stageId, fileName, mimeType: mime, sizeBytes: fullBuffer.length, provider: 'gemini' },
      };
    }

    try {
      const ai = new GoogleGenAI({ apiKey: cfg.apiKey, apiVersion: 'v1beta' });
      const uploaded = await waitGeminiFileActive(
        ai,
        await ai.files.upload({
          file: new Blob([fullBuffer], { type: mime }),
          config: { mimeType: mime },
        }),
        cfg.model,
      );
      return {
        status: 'staged',
        stagedFile: {
          stageId,
          fileName,
          mimeType: uploaded.mimeType || mime,
          sizeBytes: fullBuffer.length,
          provider: 'gemini',
          uri: uploaded.uri,
        },
      };
    } catch (err) {
      throw buildGeminiError(err, { model: cfg.model, stage: `o envio do arquivo "${fileName}"` });
    }
  }

  // Caso 3: PDF ou Imagem na OpenAI -> Files API
  if (cfg.provider === 'openai') {
    if (fullBuffer.length <= INLINE_STAGE_LIMIT) {
      await db.saveStagedPayload(userId, stageId, {
        kind: mime.startsWith('image/') ? 'image_b64' : 'pdf_b64',
        fileName,
        mimeType: mime,
        sizeBytes: fullBuffer.length,
        base64: fullBuffer.toString('base64'),
      });
      return {
        status: 'staged',
        stagedFile: { stageId, fileName, mimeType: mime, sizeBytes: fullBuffer.length, provider: 'openai' },
      };
    }

    const form = new FormData();
    form.append('purpose', 'user_data');
    form.append('file', new Blob([fullBuffer], { type: mime }), fileName);
    const uploaded = await openAiFetch(cfg.apiKey, '/files', { method: 'POST', body: form }, 60_000);
    return {
      status: 'staged',
      stagedFile: {
        stageId,
        fileName,
        mimeType: mime,
        sizeBytes: fullBuffer.length,
        provider: 'openai',
        fileId: uploaded.id,
      },
    };
  }

  // Caso 4: Anthropic Claude -> armazena temporariamente em staging para leitura direta de PDF/imagem
  await db.saveStagedPayload(userId, stageId, {
    kind: mime.startsWith('image/') ? 'image_b64' : 'pdf_b64',
    fileName,
    mimeType: mime,
    sizeBytes: fullBuffer.length,
    base64: fullBuffer.toString('base64'),
  });
  return {
    status: 'staged',
    stagedFile: { stageId, fileName, mimeType: mime, sizeBytes: fullBuffer.length, provider: 'anthropic' },
  };
}

// ---------------------------------------------------------------------------
// 2. Esquema Estruturado de Análise Profunda e Fiel dos Materiais
// ---------------------------------------------------------------------------
const str = (description) => ({ type: 'string', description });
const num = (description) => ({ type: 'number', description });

const MATERIAL_DOSSIER_SCHEMA = {
  type: 'object',
  properties: {
    tituloAula: str('Título didático e preciso da aula preparada com base nos arquivos enviados.'),
    tipoAcervoDetectado: {
      type: 'string',
      enum: ['teoria', 'caderno_questoes', 'misto'],
      description: 'Classificação dos arquivos analisados: teoria (apostila/resumo/lei), caderno_questoes (questões/provas comentadas) ou misto (ambos).',
    },
    arquivosClassificados: {
      type: 'array',
      description: 'Papel identificado de cada arquivo enviado pelo aluno.',
      items: {
        type: 'object',
        properties: {
          nomeArquivo: str('Nome do arquivo analisado.'),
          papel: str('Ex.: "Apostila teórica", "Caderno de questões comentadas", "Legislação seca".'),
          principaisAssuntos: str('Síntese em 1 frase do que este arquivo aborda.'),
        },
        required: ['nomeArquivo', 'papel', 'principaisAssuntos'],
      },
    },
    topicosIdentificados: {
      type: 'array',
      items: { type: 'string' },
      description: 'Lista dos tópicos e subtópicos efetivamente encontrados nos arquivos enviados.',
    },
    resumoFiel: {
      type: 'object',
      description: 'Resumo estruturado extraído com base EXCLUSIVA e FIEL nos arquivos enviados.',
      properties: {
        visaoGeral: str('Síntese didática densa (3 a 5 frases) introduzindo e conectando todo o assunto conforme os arquivos.'),
        pontosEssenciais: {
          type: 'array',
          items: { type: 'string' },
          description: '6 a 10 pontos essenciais, regras, características ou teses extraídas fielmente do material.',
        },
        regrasPrazosExcecoes: {
          type: 'array',
          items: { type: 'string' },
          description: 'Prazos, quóruns, fórmulas, requisitos ou exceções expressas nos arquivos enviados.',
        },
      },
      required: ['visaoGeral', 'pontosEssenciais', 'regrasPrazosExcecoes'],
    },
    conceitosChave: {
      type: 'array',
      description: '5 a 10 conceitos-chave fundamentais identificados nos arquivos.',
      items: {
        type: 'object',
        properties: {
          termo: str('Nome do conceito, instituto, regra ou fórmula.'),
          definicaoFiel: str('Explicação clara e fiel ao que consta no material enviado.'),
          comoCaiNaProva: str('Como a banca cobra ou testa esse conceito segundo o material/caderno.'),
          fonteNoMaterial: str('Nome do arquivo ou seção/questão do material de onde foi extraído.'),
        },
        required: ['termo', 'definicaoFiel', 'comoCaiNaProva', 'fonteNoMaterial'],
      },
    },
    dnaBancaNoMaterial: {
      type: 'object',
      description: 'Análise profunda do estilo da banca e padrão de cobrança observado nos arquivos enviados.',
      properties: {
        estiloObservado: str('Como os conceitos e enunciados são estruturados no material/caderno enviado.'),
        padraoDistratoresPegadinhas: {
          type: 'array',
          items: { type: 'string' },
          description: '3 a 6 pegadinhas, inversões conceituais ou armadilhas identificadas nos arquivos enviados.',
        },
        moldesQuestoesExtraidos: {
          type: 'array',
          items: { type: 'string' },
          description: '2 a 4 padrões/moldes reais de cobrança observados nas questões ou exemplos do material.',
        },
      },
      required: ['estiloObservado', 'padraoDistratoresPegadinhas', 'moldesQuestoesExtraidos'],
    },
    modulosAula: {
      type: 'array',
      description: 'Roteiro progressivo de 3 a 5 módulos didáticos para o Professor Especialista ensinar o tópico do zero ao nível de prova.',
      items: {
        type: 'object',
        properties: {
          ordem: num('Número sequencial do módulo (1, 2, 3...).'),
          titulo: str('Título do módulo da aula.'),
          explicacaoDidatica: str('Explicação completa, clara e didática do professor baseada exclusivamente nos arquivos enviados (2 a 4 parágrafos curtos).'),
          pontosDeDestaque: {
            type: 'array',
            items: { type: 'string' },
            description: '2 a 4 tópicos curtos de fixação deste módulo.',
          },
          exemploOuCasoDoMaterial: str('Exemplo prático, aplicação ou questão comentada extraída fielmente do material.'),
          alertaDeBanca: str('O ponto exato em que o candidato precisa redobrar atenção na prova.'),
          fonteNoMaterial: str('Referência ao arquivo/seção correspondente.'),
        },
        required: ['ordem', 'titulo', 'explicacaoDidatica', 'pontosDeDestaque', 'exemploOuCasoDoMaterial', 'alertaDeBanca', 'fonteNoMaterial'],
      },
    },
    animacoesDidaticas: {
      type: 'array',
      description: '1 ou 2 animações interativas passo a passo adaptadas à natureza do tópico (fluxo temporal, comparativo dinâmico ou transformação de regra/cálculo) para ensinar visualmente.',
      items: {
        type: 'object',
        properties: {
          titulo: str('Título da animação visual.'),
          subtipo: {
            type: 'string',
            enum: ['fluxo_processual', 'comparativo_dinamico', 'transformacao'],
            description: 'fluxo_processual = etapas/linha do tempo/ciclo; comparativo_dinamico = contraste entre institutos/casos; transformacao = antes -> aplicação da regra -> resultado.',
          },
          descricao: str('O que esta animação demonstra visualmente ao aluno.'),
          etapas: {
            type: 'array',
            description: '3 a 6 quadros/etapas sequenciais da animação.',
            items: {
              type: 'object',
              properties: {
                ordem: num('Ordem da etapa (1, 2, 3...).'),
                titulo: str('Título curto do quadro animado.'),
                destaqueVisual: str('Fórmula, palavra-chave, prazo, quórum ou relação curta que aparece em destaque no centro visual.'),
                explicacao: str('Explicação objetiva do que acontece nesta etapa conforme o material.'),
                alertaBanca: str('Detalhe ou pegadinha que a banca cobra nesta etapa (ou vazio se não houver).'),
              },
              required: ['ordem', 'titulo', 'destaqueVisual', 'explicacao', 'alertaBanca'],
            },
          },
        },
        required: ['titulo', 'subtipo', 'descricao', 'etapas'],
      },
    },
    diagramasVisuais: {
      type: 'array',
      description: '1 ou 2 mapas mentais / esquemas visuais estruturados sobre o tópico analisado.',
      items: {
        type: 'object',
        properties: {
          titulo: str('Título do mapa visual ou quadro esquematizado.'),
          noCentral: str('Conceito central do diagrama (até 45 caracteres).'),
          ramos: {
            type: 'array',
            description: '3 a 6 ramos principais irradiando do conceito central.',
            items: {
              type: 'object',
              properties: {
                titulo: str('Título curto do ramo (até 38 caracteres).'),
                subtitulo: str('Palavra-chave ou regra síntese do ramo.'),
                itens: {
                  type: 'array',
                  items: { type: 'string' },
                  description: '2 a 4 subpontos curtos ligados a este ramo.',
                },
              },
              required: ['titulo', 'subtitulo', 'itens'],
            },
          },
        },
        required: ['titulo', 'noCentral', 'ramos'],
      },
    },
    questoesIneditas: {
      type: 'array',
      description: '4 a 5 questões inéditas criadas à imagem e semelhança da banca e dos arquivos enviados, usando exclusivamente o conteúdo presente no material.',
      items: {
        type: 'object',
        properties: {
          modalidade: {
            type: 'string',
            enum: ['multipla', 'certo_errado'],
            description: 'multipla (A a E) ou certo_errado (C ou E), seguindo o padrão da banca/caderno enviado.',
          },
          dificuldade: {
            type: 'string',
            enum: ['Média', 'Difícil', 'Nível Prova'],
          },
          topico: str('Subtópico específico cobrado na questão.'),
          enunciado: str('Texto completo do enunciado redigido exatamente no estilo, vocabulário e estrutura da banca e do caderno enviado.'),
          alternativas: {
            type: 'array',
            description: 'Para multipla: 5 alternativas (letras A, B, C, D, E). Para certo_errado: 2 opções ({ letra: "C", texto: "Certo" }, { letra: "E", texto: "Errado" }).',
            items: {
              type: 'object',
              properties: {
                letra: str('Letra da opção: A, B, C, D, E (ou C, E para certo/errado).'),
                texto: str('Texto da alternativa.'),
              },
              required: ['letra', 'texto'],
            },
          },
          gabarito: str('Letra exata do gabarito correto (A, B, C, D, E para múltipla; C ou E para certo_errado).'),
          comentarioFiel: str('Comentário didático completo explicando por que o gabarito está correto e por que os distratores estão errados, com base exclusiva no material enviado.'),
          analisePegadinha: str('Qual foi a pegadinha estilo banca aplicada nesta questão.'),
          fonteBaseNoMaterial: str('Qual arquivo/conceito/questão do material serviu de base fiel para esta questão.'),
        },
        required: [
          'modalidade',
          'dificuldade',
          'topico',
          'enunciado',
          'alternativas',
          'gabarito',
          'comentarioFiel',
          'analisePegadinha',
          'fonteBaseNoMaterial',
        ],
      },
    },
    flashcardsFieis: {
      type: 'array',
      description: '4 a 6 flashcards de alta retenção extraídos diretamente dos pontos mais cobrados nos arquivos enviados.',
      items: {
        type: 'object',
        properties: {
          frente: str('Pergunta direta ou assertiva curta na frente do flashcard.'),
          verso: str('Resposta objetiva e fundamentada conforme o material enviado.'),
          tagAssunto: str('Subtópico curto do cartão.'),
          armadilhaBanca: str('Alerta rápido de pegadinha da banca neste ponto.'),
        },
        required: ['frente', 'verso', 'tagAssunto', 'armadilhaBanca'],
      },
    },
  },
  required: [
    'tituloAula',
    'tipoAcervoDetectado',
    'arquivosClassificados',
    'topicosIdentificados',
    'resumoFiel',
    'conceitosChave',
    'dnaBancaNoMaterial',
    'modulosAula',
    'animacoesDidaticas',
    'diagramasVisuais',
    'questoesIneditas',
    'flashcardsFieis',
  ],
};

const SYSTEM_PROFESSOR_ANALISE = `Você é um Professor Titular Especialista em Concursos Públicos Brasileiros e Engenheiro Pedagógico.
Sua missão é analisar profundamente TODOS os materiais didáticos e/ou cadernos de questões enviados pelo aluno e estruturar uma aula completa, visual e interativa.

REGRAS OBRIGATÓRIAS E INEGOCIÁVEIS:
1. FIDELIDADE EXCLUSIVA AOS ARQUIVOS ENVIADOS: Todo o conteúdo teórico, conceitos, prazos, regras, resumos, animações, diagramas, flashcards e questões inéditas DEVEM ser extraídos e fundamentados EXCLUSIVAMENTE a partir dos arquivos disponibilizados pelo aluno nesta análise. JAMAIS invente artigos, teses, prazos ou assuntos que não estejam amparados nos arquivos enviados.
2. CRUZAMENTO TEORIA + CADERNO DE QUESTÕES + BANCA:
   - Se o aluno enviou cadernos de questões (ou apostilas com questões), disseque profundamente como a banca estrutura os comandos, os casos hipotéticos, as alternativas incorretas (distratores) e as pegadinhas recorrentes.
   - Se o aluno enviou múltiplos arquivos simultâneos (ex.: PDF de teoria + PDF de questões), cruze ambos: ensine a teoria priorizando exatamente os conceitos e detalhes que aparecem cobrados nas questões!
3. RECURSOS VISUAIS RICOS ADAPTADOS AO TÓPICO:
   - Construa animações passo a passo (\`animacoesDidaticas\`) que realmente ajudem o aluno a enxergar o funcionamento do tópico (fluxos, linhas do tempo, contrastes entre institutos parecidos ou transformações passo a passo).
   - Construa mapas conceituais esquematizados (\`diagramasVisuais\`) claros, concisos e visualmente organizados.
4. QUESTÕES INÉDITAS IDÊNTICAS AO ESTILO DO MATERIAL E DA BANCA:
   - Crie questões inéditas (não copie literalmente palavra por palavra, mas modele com altíssima semelhança estrutural, mesmo tom, mesmo formato de alternativas e mesmas armadilhas observadas nos arquivos enviados e na banca selecionada).
5. Escreva tudo em português do Brasil claro, técnico e didático.`;

function normalizeQuestionItem(q, idx = 0) {
  const isCE = q?.modalidade === 'certo_errado' || (Array.isArray(q?.alternativas) && q.alternativas.length === 2 && q.alternativas.some((a) => a?.letra === 'E' && /errado/i.test(a?.texto || '')));
  const modalidade = isCE ? 'certo_errado' : 'multipla';
  let alternativas = Array.isArray(q?.alternativas)
    ? q.alternativas
        .map((a) => ({
          letra: String(a?.letra || '').trim().toUpperCase().slice(0, 1),
          texto: String(a?.texto || '').trim(),
        }))
        .filter((a) => a.letra && a.texto)
    : [];

  if (modalidade === 'certo_errado') {
    alternativas = [
      { letra: 'C', texto: 'Certo' },
      { letra: 'E', texto: 'Errado' },
    ];
  } else if (alternativas.length < 2) {
    alternativas = ['A', 'B', 'C', 'D', 'E'].map((l) => ({ letra: l, texto: `Alternativa ${l}` }));
  }

  let gabarito = String(q?.gabarito || '').trim().toUpperCase();
  if (modalidade === 'certo_errado') {
    gabarito = gabarito.startsWith('E') ? 'E' : 'C';
  } else if (!alternativas.some((a) => a.letra === gabarito)) {
    gabarito = alternativas[0]?.letra || 'A';
  }

  return {
    id: q?.id || `q-${Date.now().toString(36)}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    modalidade,
    dificuldade: q?.dificuldade || 'Nível Prova',
    topico: String(q?.topico || 'Tópico do material').trim(),
    enunciado: String(q?.enunciado || '').trim(),
    alternativas,
    gabarito,
    comentarioFiel: String(q?.comentarioFiel || '').trim(),
    analisePegadinha: String(q?.analisePegadinha || '').trim(),
    fonteBaseNoMaterial: String(q?.fonteBaseNoMaterial || '').trim(),
  };
}

async function finalizeMaterialRecord(user, parsedOutput, meta) {
  const parsed = parseJsonResult(parsedOutput, 'A IA não conseguiu estruturar a análise dos materiais enviados.');
  const bancaId = resolveBancaId(meta.banca || 'CEBRASPE');

  const recursosVisuais = [
    ...(Array.isArray(parsed.animacoesDidaticas) ? parsed.animacoesDidaticas : []).map((a, i) => ({
      id: `vis-anim-${Date.now().toString(36)}-${i}`,
      tipo: 'animacao',
      subtipo: a.subtipo || 'fluxo_processual',
      titulo: String(a.titulo || `Animação Didática ${i + 1}`).trim(),
      descricao: String(a.descricao || '').trim(),
      etapas: (Array.isArray(a.etapas) ? a.etapas : []).map((e, idx) => ({
        ordem: Number(e?.ordem) || idx + 1,
        titulo: String(e?.titulo || `Etapa ${idx + 1}`).trim(),
        destaqueVisual: String(e?.destaqueVisual || '').trim(),
        explicacao: String(e?.explicacao || '').trim(),
        alertaBanca: String(e?.alertaBanca || '').trim(),
      })),
    })),
    ...(Array.isArray(parsed.diagramasVisuais) ? parsed.diagramasVisuais : []).map((d, i) => ({
      id: `vis-diag-${Date.now().toString(36)}-${i}`,
      tipo: 'diagrama_svg',
      titulo: String(d.titulo || `Mapa Conceitual ${i + 1}`).trim(),
      noCentral: String(d.noCentral || meta.topico || 'Tópico Central').trim(),
      ramos: (Array.isArray(d.ramos) ? d.ramos : []).map((r) => ({
        titulo: String(r?.titulo || '').trim(),
        subtitulo: String(r?.subtitulo || '').trim(),
        itens: (Array.isArray(r?.itens) ? r.itens : []).map((it) => String(it || '').trim()).filter(Boolean),
      })),
    })),
  ];

  const questoesIneditas = (Array.isArray(parsed.questoesIneditas) ? parsed.questoesIneditas : [])
    .map((q, idx) => normalizeQuestionItem(q, idx))
    .filter((q) => q.enunciado);

  const modulosAula = (Array.isArray(parsed.modulosAula) ? parsed.modulosAula : []).map((m, idx) => ({
    id: `mod-${idx + 1}`,
    ordem: Number(m?.ordem) || idx + 1,
    titulo: String(m?.titulo || `Módulo ${idx + 1}`).trim(),
    explicacaoDidatica: String(m?.explicacaoDidatica || '').trim(),
    pontosDeDestaque: (Array.isArray(m?.pontosDeDestaque) ? m.pontosDeDestaque : []).map((x) => String(x || '').trim()).filter(Boolean),
    exemploOuCasoDoMaterial: String(m?.exemploOuCasoDoMaterial || '').trim(),
    alertaDeBanca: String(m?.alertaDeBanca || '').trim(),
    fonteNoMaterial: String(m?.fonteNoMaterial || '').trim(),
  }));

  const material = await db.createMaterial(user.id, {
    concursoId: meta.concursoId || null,
    titulo: String(parsed.tituloAula || `${meta.disciplina} — ${meta.topico}`).trim(),
    banca: bancaId,
    cargo: meta.cargo || '',
    disciplina: meta.disciplina || 'Geral',
    topico: meta.topico || 'Conteúdo do material',
    tipoAcervo: parsed.tipoAcervoDetectado || 'misto',
    arquivos: (meta.filesMeta || []).map((fm) => {
      const classified = (parsed.arquivosClassificados || []).find(
        (ac) => ac?.nomeArquivo && fm.fileName && ac.nomeArquivo.toLowerCase().includes(fm.fileName.toLowerCase().slice(0, 14)),
      );
      return {
        nome: fm.fileName,
        mimeType: fm.mimeType,
        tamanhoBytes: fm.sizeBytes || 0,
        papel: classified?.papel || 'Material enviado',
        principaisAssuntos: classified?.principaisAssuntos || '',
      };
    }),
    topicosIdentificados: (Array.isArray(parsed.topicosIdentificados) ? parsed.topicosIdentificados : [])
      .map((t) => String(t || '').trim())
      .filter(Boolean),
    resumoFiel: {
      visaoGeral: String(parsed.resumoFiel?.visaoGeral || '').trim(),
      pontosEssenciais: (parsed.resumoFiel?.pontosEssenciais || []).map((x) => String(x || '').trim()).filter(Boolean),
      regrasPrazosExcecoes: (parsed.resumoFiel?.regrasPrazosExcecoes || []).map((x) => String(x || '').trim()).filter(Boolean),
    },
    resumosExtras: [],
    conceitosChave: (Array.isArray(parsed.conceitosChave) ? parsed.conceitosChave : []).map((c) => ({
      termo: String(c?.termo || '').trim(),
      definicaoFiel: String(c?.definicaoFiel || '').trim(),
      comoCaiNaProva: String(c?.comoCaiNaProva || '').trim(),
      fonteNoMaterial: String(c?.fonteNoMaterial || '').trim(),
    })),
    dnaBancaNoMaterial: {
      estiloObservado: String(parsed.dnaBancaNoMaterial?.estiloObservado || '').trim(),
      padraoDistratoresPegadinhas: (parsed.dnaBancaNoMaterial?.padraoDistratoresPegadinhas || []).map((x) => String(x || '').trim()).filter(Boolean),
      moldesQuestoesExtraidos: (parsed.dnaBancaNoMaterial?.moldesQuestoesExtraidos || []).map((x) => String(x || '').trim()).filter(Boolean),
    },
    modulosAula,
    recursosVisuais,
    questoesIneditas,
    provider: meta.provider || 'gemini',
    model: meta.model || DEFAULT_MODEL,
  });

  // Integração automática com o caderno de Flashcards existente
  const createdFlashcards = [];
  if (meta.autoGerarFlashcards !== false && Array.isArray(parsed.flashcardsFieis)) {
    for (const fc of parsed.flashcardsFieis.slice(0, 8)) {
      const frente = String(fc?.frente || '').trim();
      const verso = String(fc?.verso || '').trim();
      if (!frente || !verso) continue;
      const savedCard = await db.createFlashcard(user.id, {
        concursoId: meta.concursoId || null,
        frente,
        verso,
        disciplina: material.disciplina,
        tagAssunto: String(fc?.tagAssunto || material.topico).trim(),
        banca: bancaId,
        armadilhaBanca: String(fc?.armadilhaBanca || '').trim(),
        origem: 'professor_material',
      });
      createdFlashcards.push(savedCard);
    }
  }

  return {
    status: 'completed',
    material,
    flashcardsCriados: createdFlashcards,
  };
}

export async function startMaterialAnalysis(user, body = {}) {
  const stagedFiles = Array.isArray(body.stagedFiles) ? body.stagedFiles : [];
  if (!stagedFiles.length) {
    throw Object.assign(
      new Error('Envie pelo menos um arquivo (PDF de teoria, apostila ou caderno de questões) para o Professor Especialista analisar.'),
      { status: 400 },
    );
  }

  const cfg = await resolveStudyAiConfig(user.id);
  const bancaId = resolveBancaId(body.banca || 'CEBRASPE');
  const perfilBanca = consultarPerfilBanca({
    banca: bancaId,
    disciplina: body.disciplina || '',
    topico: body.topico || '',
  });
  const disciplina = String(body.disciplina || 'Disciplina do Edital').trim();
  const topico = String(body.topico || 'Conteúdo dos arquivos enviados').trim();
  const cargo = String(body.cargo || '').trim();
  const focoAdicional = String(body.focoAdicional || '').trim();

  const items = [];
  const filesMeta = [];

  for (const sf of stagedFiles.slice(0, 12)) {
    const fileName = String(sf.fileName || 'material.pdf').trim();
    const mimeType = detectMime(sf.mimeType, fileName);
    filesMeta.push({ fileName, mimeType, sizeBytes: Number(sf.sizeBytes) || 0 });

    items.push({
      kind: 'text',
      text: `=== ARQUIVO ENVIADO PELO ALUNO: "${fileName}" (${mimeType}) ===`,
    });

    if (sf.uri && cfg.provider === 'gemini') {
      items.push({ kind: 'file_ref', provider: 'gemini', uri: sf.uri, mimeType });
      continue;
    }
    if (sf.fileId && cfg.provider === 'openai') {
      items.push({ kind: 'file_ref', provider: 'openai', fileId: sf.fileId, mimeType });
      continue;
    }

    const stagedPayload = sf.stageId ? await db.getStagedPayload(user.id, sf.stageId, { consume: true }) : null;
    if (!stagedPayload) {
      throw Object.assign(
        new Error(`O arquivo temporário "${fileName}" expirou ou pertence a outro provedor. Selecione os arquivos novamente.`),
        { status: 400 },
      );
    }

    if (stagedPayload.kind === 'text') {
      items.push({ kind: 'text', text: stagedPayload.text || '' });
    } else if (stagedPayload.kind === 'image_b64') {
      items.push({
        kind: 'image',
        mimeType: stagedPayload.mimeType || 'image/jpeg',
        buffer: Buffer.from(stagedPayload.base64, 'base64'),
      });
    } else {
      items.push({
        kind: 'pdf',
        filename: fileName,
        buffer: Buffer.from(stagedPayload.base64, 'base64'),
      });
    }
  }

  const promptInstrucao = [
    `Analise profundamente os ${filesMeta.length} arquivo(s) enviado(s) acima (${filesMeta.map((f) => `"${f.fileName}"`).join(', ')}) para atuar como Professor Especialista.`,
    `Banca Examinadora de Referência: ${perfilBanca.nome} (${perfilBanca.sigla}) — Formato padrão: ${perfilBanca.formatoPadrao}.`,
    `Disciplina selecionada: ${disciplina}.`,
    `Tópico / Assunto em foco: ${topico}.`,
    cargo ? `Cargo-alvo: ${cargo}.` : '',
    focoAdicional ? `Pedido específico do aluno para esta aula: ${focoAdicional}` : '',
    `Diretrizes obrigatórias:`,
    `1. Extraia os conceitos-chave, regras, prazos, características, módulos de aula e resumo COM BASE EXCLUSIVA E FIEL no conteúdo dos arquivos enviados.`,
    `2. Identifique como a banca cobra esses assuntos dentro dos arquivos/questões enviados e crie 4 a 5 questões inéditas no MESMO estilo, estrutura e formato (${bancaId === 'CEBRASPE' ? 'priorize Certo/Errado, salvo se o caderno enviado for de múltipla escolha' : 'priorize Múltipla Escolha A–E, salvo se o caderno enviado for Certo/Errado'}).`,
    `3. Construa animações interativas passo a passo e mapas visuais didáticos que tornem o aprendizado visual, intuitivo e memorável.`,
  ].filter(Boolean).join('\n');

  items.push({ kind: 'text', text: promptInstrucao });

  const meta = {
    concursoId: body.concursoId ? String(body.concursoId) : null,
    banca: bancaId,
    cargo,
    disciplina,
    topico,
    filesMeta,
    autoGerarFlashcards: body.autoGerarFlashcards !== false,
    provider: cfg.provider,
    model: cfg.model,
  };

  const res = await dispatchStructured(cfg, {
    system: SYSTEM_PROFESSOR_ANALISE,
    items,
    schema: MATERIAL_DOSSIER_SCHEMA,
    schemaName: 'analisar_material_professor_especialista',
  });

  if (res.status === 'completed') {
    return finalizeMaterialRecord(user, res.output, { ...meta, model: res.model || cfg.model });
  }

  // Salva metadados leves do job para finalizar assim que o polling completar
  await db.saveStagedPayload(user.id, `job:${res.jobId}`, meta);
  return {
    status: res.status || 'in_progress',
    jobId: res.jobId,
    provider: cfg.provider,
    model: res.model || cfg.model,
  };
}

export async function pollMaterialAnalysis(user, jobId) {
  const { provider, rawId } = parseJobId(jobId);
  const cfg = await resolveStudyAiConfig(user.id);
  const effectiveCfg = cfg.provider === provider ? cfg : await getAiConfig(user.id, provider);
  const res = await dispatchPoll(effectiveCfg, rawId);

  if (res.status === 'completed') {
    const meta = (await db.getStagedPayload(user.id, `job:${jobId}`, { consume: true })) || {
      banca: 'CEBRASPE',
      disciplina: 'Geral',
      topico: 'Material analisado',
      filesMeta: [],
      autoGerarFlashcards: true,
      provider,
      model: res.model || effectiveCfg.model,
    };
    return finalizeMaterialRecord(user, res.output, { ...meta, model: res.model || effectiveCfg.model });
  }

  return { status: res.status || 'in_progress', jobId, provider };
}

// ---------------------------------------------------------------------------
// 3. Contexto Fiel do Material para o Professor por Voz (Gemini Live API)
// ---------------------------------------------------------------------------
export function buildMaterialDossierPrompt(material) {
  if (!material) return '';

  const arqs = (material.arquivos || []).map((a) => `"${a.nome}" (${a.papel})`).join(', ') || 'Arquivos enviados pelo aluno';
  const conceitos = (material.conceitosChave || [])
    .slice(0, 12)
    .map((c, i) => `  ${i + 1}. ${c.termo}: ${c.definicaoFiel} [Cobrança: ${c.comoCaiNaProva}] (Fonte: ${c.fonteNoMaterial})`)
    .join('\n');
  const modulos = (material.modulosAula || [])
    .map((m) => `  - Módulo ${m.ordem} (${m.titulo}): ${m.explicacaoDidatica.slice(0, 700)} | Alerta de prova: ${m.alertaDeBanca}`)
    .join('\n');
  const visuais = (material.recursosVisuais || [])
    .map((v) => `  - [ID: ${v.id}] (${v.tipo}) "${v.titulo}"`)
    .join('\n');
  const pegadinhas = (material.dnaBancaNoMaterial?.padraoDistratoresPegadinhas || [])
    .map((p) => `  * ${p}`)
    .join('\n');
  const moldes = (material.dnaBancaNoMaterial?.moldesQuestoesExtraidos || [])
    .map((m) => `  * ${m}`)
    .join('\n');

  return `
=== DOSSIÊ FIEL DOS MATERIAIS ENVIADOS PELO ALUNO (FONTE EXCLUSIVA DA AULA) ===
- Título do Estudo: ${material.titulo}
- Arquivos Analisados: ${arqs}
- Tópicos Identificados nos Arquivos: ${(material.topicosIdentificados || []).join('; ')}
- Visão Geral Fiel ao Material: ${material.resumoFiel?.visaoGeral || ''}
- Pontos Essenciais e Regras do Material:
${[...(material.resumoFiel?.pontosEssenciais || []), ...(material.resumoFiel?.regrasPrazosExcecoes || [])].slice(0, 12).map((p) => `  * ${p}`).join('\n')}

- Conceitos-Chave Extraídos dos Arquivos:
${conceitos}

- Roteiro Didático dos Módulos da Aula:
${modulos}

- DNA da Banca Observado nos Arquivos / Caderno de Questões:
  Estilo: ${material.dnaBancaNoMaterial?.estiloObservado || ''}
  Pegadinhas do Material:
${pegadinhas}
  Moldes Reais de Questões:
${moldes}

- Recursos Visuais Já Disponíveis no Quadro Visual do Aluno (você pode exibi-los ou criar novos chamando \`apresentar_recurso_visual\`):
${visuais || '  (Nenhum ainda — chame apresentar_recurso_visual para projetar animações, diagramas ou ilustrações)'}
=== FIM DO DOSSIÊ FIEL DO MATERIAL ===`;
}

// ---------------------------------------------------------------------------
// 4. Geração Sob Demanda de Novas Questões Semelhantes à Banca & Material
// ---------------------------------------------------------------------------
const QUESTOES_BATCH_SCHEMA = {
  type: 'object',
  properties: {
    questoes: MATERIAL_DOSSIER_SCHEMA.properties.questoesIneditas,
  },
  required: ['questoes'],
};

export async function generateMoreQuestionsFromMaterial(user, materialId, {
  quantidade = 3,
  modalidade = 'auto',
  foco = 'equilibrado',
  subtopico = '',
} = {}) {
  const material = await db.getMaterial(user.id, materialId);
  if (!material) {
    throw Object.assign(new Error('Material analisado não encontrado.'), { status: 404 });
  }

  const cfg = await resolveStudyAiConfig(user.id);
  const qtd = Math.max(1, Math.min(6, Number(quantidade) || 3));
  const perfilBanca = consultarPerfilBanca({
    banca: material.banca,
    disciplina: material.disciplina,
    topico: subtopico || material.topico,
  });

  const existingPreview = (material.questoesIneditas || [])
    .slice(-6)
    .map((q, i) => `${i + 1}. ${q.enunciado.slice(0, 140)}…`)
    .join('\n');

  const modalidadeRule =
    modalidade === 'certo_errado'
      ? 'Crie TODAS as questões no formato Certo/Errado (modalidade = "certo_errado", alternativas C e E).'
      : modalidade === 'multipla'
        ? 'Crie TODAS as questões em Múltipla Escolha de 5 alternativas A–E (modalidade = "multipla").'
        : `Siga fielmente o formato predominante das questões do material e da banca ${perfilBanca.sigla} (${perfilBanca.formatoPadrao}).`;

  const focoRule =
    foco === 'pegadinhas'
      ? 'Foque intensamente nas exceções, prazos, inversões sutis e pegadinhas recorrentes identificadas no material.'
      : foco === 'casos_praticos'
        ? 'Contextualize os enunciados em situações hipotéticas / casos práticos no estilo da banca, cobrando aplicação direta dos conceitos do material.'
        : 'Equilibre cobrança conceitual, regras expressas e armadilhas típicas observadas no material.';

  const prompt = `${buildMaterialDossierPrompt(material)}

TAREFA: Crie ${qtd} questão(ões) INÉDITA(S) altamente semelhante(s) à banca ${perfilBanca.nome} (${perfilBanca.sigla}) e aos moldes do caderno/material acima.
- ${modalidadeRule}
- ${focoRule}
${subtopico ? `- Subtópico prioritário pedido pelo aluno: "${subtopico}".` : ''}
- Baseie 100% do conteúdo cobrado e do gabarito comentado EXCLUSIVAMENTE nos conceitos, regras e fatos presentes no dossiê do material acima.
- Evite repetir enunciados já gerados anteriormente:
${existingPreview || '(nenhuma anterior)'}`;

  const res = await dispatchStructured(cfg, {
    system: SYSTEM_PROFESSOR_ANALISE,
    items: [{ kind: 'text', text: prompt }],
    schema: QUESTOES_BATCH_SCHEMA,
    schemaName: 'gerar_questoes_estilo_banca_material',
  });

  let finalOutput = res.output;
  if (res.status !== 'completed' && res.jobId) {
    const { rawId } = parseJobId(res.jobId);
    for (let i = 0; i < 20; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await dispatchPoll(cfg, rawId);
      if (p.status === 'completed') {
        finalOutput = p.output;
        break;
      }
    }
  }

  const parsed = parseJsonResult(finalOutput, 'Não foi possível gerar novas questões neste momento.');
  const novas = (Array.isArray(parsed?.questoes) ? parsed.questoes : [])
    .map((q, idx) => normalizeQuestionItem(q, idx))
    .filter((q) => q.enunciado);

  if (!novas.length) {
    throw new Error('A IA não retornou questões válidas. Tente novamente.');
  }

  const updated = await db.updateMaterial(user.id, material.id, {
    questoesIneditas: [...novas, ...(material.questoesIneditas || [])],
  });

  return { novasQuestoes: novas, material: updated };
}

// ---------------------------------------------------------------------------
// 5. Geração de Recursos Visuais (Animações Interativas, Diagramas e Imagens IA / Infográficos SVG)
// ---------------------------------------------------------------------------
export function sanitizeSvgToDataUri(rawSvg = '') {
  const strSvg = String(rawSvg || '');
  const match = strSvg.match(/<svg[\s\S]*?<\/svg>/i);
  if (!match) return null;

  let svg = match[0]
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/<(iframe|object|embed)[\s\S]*?>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/(?:xlink:)?href\s*=\s*["']\s*(?:javascript:|https?:)[^"']*["']/gi, '');

  if (!/xmlns=/i.test(svg)) {
    svg = svg.replace(/^<svg/i, '<svg xmlns="http://www.w3.org/2000/svg"');
  }
  if (!/viewBox=/i.test(svg)) {
    svg = svg.replace(/^<svg/i, '<svg viewBox="0 0 960 540"');
  }

  return `data:image/svg+xml;base64,${Buffer.from(svg, 'utf8').toString('base64')}`;
}

async function tryGenerateNativeAiIllustration(userId, visualPrompt) {
  // 1. Tenta modelo nativo de imagem do Google Gemini (Nano Banana 2.1 / Lite Image / Nano Banana 3) se houver chave Gemini
  const geminiCfg = await getAiConfig(userId, 'gemini');
  const liveCfg = await getGeminiLiveConfig(userId);
  const geminiKey = geminiCfg?.apiKey || liveCfg?.apiKey || '';

  if (geminiKey) {
    const ai = new GoogleGenAI({ apiKey: geminiKey, apiVersion: 'v1beta' });
    const candidateModels = ['gemini-nano-banana-2.1', 'gemini-3.1-flash-lite-image', 'gemini-nano-banana-3'];
    for (const imgModel of candidateModels) {
      try {
        const r = await ai.interactions.create(
          {
            model: imgModel,
            input: visualPrompt,
            response_modalities: ['image'],
            response_format: {
              type: 'image',
              aspect_ratio: '16:9',
            },
            store: false,
          },
          { timeout_ms: 45_000, maxRetries: 0 },
        );
        if (r?.output_image?.data) {
          const mime = r.output_image.mime_type || 'image/png';
          return {
            imageDataUrl: `data:${mime};base64,${r.output_image.data}`,
            gerador: imgModel,
          };
        }
        for (const step of r?.steps || []) {
          if (step?.type !== 'model_output') continue;
          for (const c of step?.content || []) {
            if (c?.type === 'image' && c?.data) {
              const mime = c.mime_type || 'image/png';
              return {
                imageDataUrl: `data:${mime};base64,${c.data}`,
                gerador: imgModel,
              };
            }
          }
        }
      } catch {
        // Segue para o próximo modelo ou fallback vetorial SVG de alta definição
      }
    }
  }
  return null;
}

const SINGLE_ANIMATION_SCHEMA = {
  type: 'object',
  properties: {
    animacao: MATERIAL_DOSSIER_SCHEMA.properties.animacoesDidaticas.items,
  },
  required: ['animacao'],
};

const SINGLE_DIAGRAM_SCHEMA = {
  type: 'object',
  properties: {
    diagrama: MATERIAL_DOSSIER_SCHEMA.properties.diagramasVisuais.items,
  },
  required: ['diagrama'],
};

export async function generateVisualResourceForMaterial(user, materialId, {
  formato = 'animacao', // 'animacao' | 'diagrama_svg' | 'imagem_ia'
  temaVisual = '',
} = {}) {
  const material = await db.getMaterial(user.id, materialId);
  if (!material) {
    throw Object.assign(new Error('Material analisado não encontrado.'), { status: 404 });
  }

  const cfg = await resolveStudyAiConfig(user.id);
  const focoTxt = String(temaVisual || material.topico || material.titulo).trim();
  let newVisual = null;

  if (formato === 'imagem_ia') {
    const nativePrompt = `Crie um infográfico educacional limpo, moderno, didático e em português do Brasil (proporção 16:9, fundo claro de alta legibilidade, tipografia nítida, caixas organizadas, ícones vetoriais e setas claras) explicando visualmente "${focoTxt}" na disciplina ${material.disciplina} (Banca ${material.banca}). Baseie os rótulos estritamente nestes conceitos do material do aluno: ${(material.conceitosChave || []).slice(0, 5).map((c) => `${c.termo}: ${c.definicaoFiel.slice(0, 90)}`).join(' | ')}.`;

    const nativeImg = await tryGenerateNativeAiIllustration(user.id, nativePrompt);
    if (nativeImg?.imageDataUrl) {
      newVisual = {
        id: `vis-img-${Date.now().toString(36)}`,
        tipo: 'imagem_ia',
        titulo: `Infográfico Visual IA — ${focoTxt}`,
        descricao: `Ilustração didática gerada com base fiel nos conceitos de "${focoTxt}" presentes no seu material.`,
        imageDataUrl: nativeImg.imageDataUrl,
        gerador: nativeImg.gerador,
      };
    } else {
      // Fallback universal 100% garantido: Infográfico Vetorial SVG HD customizado pelo LLM ativo
      const svgSystem = `Você é um designer de infográficos educacionais vetoriais (SVG) para concursos públicos.
Gere EXCLUSIVAMENTE um código <svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 960 540">...</svg> completo, autossuficiente, moderno e altamente legível.
Regras estritas de design SVG:
- Fundo retangular suave (#f8fafc) com borda arredondada, cabeçalho elegante com gradiente (#4f46e5 para #7c3aed) e título claro em branco.
- Organize de 3 a 5 cartões visuais bem espaçados (com sombra leve ou bordas coloridas #6366f1, #059669, #d97706, #0284c7), setas conectoras limpas e um rodapé de "Alerta da Banca ${material.banca}".
- Use fonte system-ui, Inter, sans-serif, textos curtos em português que nunca ultrapassem a largura de cada caixa (quebre linhas usando múltiplos elementos <text> ou <tspan x="..." dy="20">).
- NÃO use <script>, <foreignObject> nem links externos. Retorne apenas o bloco <svg>...</svg>.`;

      const svgPrompt = `${buildMaterialDossierPrompt(material)}\n\nConstrua um infográfico visual SVG 960x540 claro, bonito e 100% fiel ao material acima explicando visualmente: "${focoTxt}".`;
      const rawSvg = await dispatchText(cfg, { system: svgSystem, prompt: svgPrompt });
      const dataUri = sanitizeSvgToDataUri(rawSvg);
      if (!dataUri) {
        throw new Error('Não foi possível renderizar a ilustração visual neste momento. Tente novamente.');
      }
      newVisual = {
        id: `vis-img-${Date.now().toString(36)}`,
        tipo: 'imagem_ia',
        titulo: `Ilustração Esquematizada — ${focoTxt}`,
        descricao: `Infográfico vetorial de alta definição construído fielmente a partir do material analisado.`,
        imageDataUrl: dataUri,
        gerador: `${cfg.providerShortLabel || cfg.provider} Vector Infographic`,
      };
    }
  } else if (formato === 'diagrama_svg') {
    const prompt = `${buildMaterialDossierPrompt(material)}\n\nCrie um novo mapa conceitual / diagrama esquematizado detalhado sobre "${focoTxt}" com base exclusiva no material acima.`;
    const res = await dispatchStructured(cfg, {
      system: SYSTEM_PROFESSOR_ANALISE,
      items: [{ kind: 'text', text: prompt }],
      schema: SINGLE_DIAGRAM_SCHEMA,
      schemaName: 'gerar_diagrama_visual_material',
    });
    let out = res.output;
    if (res.status !== 'completed' && res.jobId) {
      const { rawId } = parseJobId(res.jobId);
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const p = await dispatchPoll(cfg, rawId);
        if (p.status === 'completed') { out = p.output; break; }
      }
    }
    const parsed = parseJsonResult(out);
    const d = parsed?.diagrama || parsed;
    newVisual = {
      id: `vis-diag-${Date.now().toString(36)}`,
      tipo: 'diagrama_svg',
      titulo: String(d?.titulo || `Mapa Visual — ${focoTxt}`).trim(),
      noCentral: String(d?.noCentral || focoTxt).trim(),
      ramos: (Array.isArray(d?.ramos) ? d.ramos : []).map((r) => ({
        titulo: String(r?.titulo || '').trim(),
        subtitulo: String(r?.subtitulo || '').trim(),
        itens: (Array.isArray(r?.itens) ? r.itens : []).map((it) => String(it || '').trim()).filter(Boolean),
      })),
    };
  } else {
    // Animação interativa passo a passo
    const prompt = `${buildMaterialDossierPrompt(material)}\n\nCrie uma nova animação didática interativa passo a passo (3 a 6 etapas claras) explicando visualmente "${focoTxt}" com fidelidade exclusiva ao material acima.`;
    const res = await dispatchStructured(cfg, {
      system: SYSTEM_PROFESSOR_ANALISE,
      items: [{ kind: 'text', text: prompt }],
      schema: SINGLE_ANIMATION_SCHEMA,
      schemaName: 'gerar_animacao_didatica_material',
    });
    let out = res.output;
    if (res.status !== 'completed' && res.jobId) {
      const { rawId } = parseJobId(res.jobId);
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const p = await dispatchPoll(cfg, rawId);
        if (p.status === 'completed') { out = p.output; break; }
      }
    }
    const parsed = parseJsonResult(out);
    const a = parsed?.animacao || parsed;
    newVisual = {
      id: `vis-anim-${Date.now().toString(36)}`,
      tipo: 'animacao',
      subtipo: a?.subtipo || 'fluxo_processual',
      titulo: String(a?.titulo || `Animação — ${focoTxt}`).trim(),
      descricao: String(a?.descricao || '').trim(),
      etapas: (Array.isArray(a?.etapas) ? a.etapas : []).map((e, idx) => ({
        ordem: Number(e?.ordem) || idx + 1,
        titulo: String(e?.titulo || `Etapa ${idx + 1}`).trim(),
        destaqueVisual: String(e?.destaqueVisual || '').trim(),
        explicacao: String(e?.explicacao || '').trim(),
        alertaBanca: String(e?.alertaBanca || '').trim(),
      })),
    };
  }

  const updated = await db.updateMaterial(user.id, material.id, {
    recursosVisuais: [newVisual, ...(material.recursosVisuais || [])],
  });

  return { visual: newVisual, material: updated };
}

// ---------------------------------------------------------------------------
// 6. Síntese Sob Demanda de Flashcards e Resumos Focados Integrados
// ---------------------------------------------------------------------------
const FLASHCARDS_BATCH_SCHEMA = {
  type: 'object',
  properties: {
    flashcards: MATERIAL_DOSSIER_SCHEMA.properties.flashcardsFieis,
  },
  required: ['flashcards'],
};

const RESUMO_FOCADO_SCHEMA = {
  type: 'object',
  properties: {
    titulo: str('Título do resumo focado.'),
    sintese: str('Texto estruturado e objetivo do resumo focado exclusivamente no material.'),
    topicosChave: {
      type: 'array',
      items: { type: 'string' },
      description: 'Lista de bullets diretos de revisão rápida.',
    },
  },
  required: ['titulo', 'sintese', 'topicosChave'],
};

export async function synthesizeFromMaterial(user, materialId, {
  acao = 'flashcards', // 'flashcards' | 'resumo'
  foco = '',
  quantidade = 5,
} = {}) {
  const material = await db.getMaterial(user.id, materialId);
  if (!material) {
    throw Object.assign(new Error('Material analisado não encontrado.'), { status: 404 });
  }
  const cfg = await resolveStudyAiConfig(user.id);

  if (acao === 'resumo') {
    const focoLabel = String(foco || material.topico).trim();
    const res = await dispatchStructured(cfg, {
      system: SYSTEM_PROFESSOR_ANALISE,
      items: [
        {
          kind: 'text',
          text: `${buildMaterialDossierPrompt(material)}\n\nElabore um resumo de revisão focado em "${focoLabel}" utilizando exclusivamente as informações presentes no dossiê do material acima.`,
        },
      ],
      schema: RESUMO_FOCADO_SCHEMA,
      schemaName: 'gerar_resumo_fiel_material',
    });
    let out = res.output;
    if (res.status !== 'completed' && res.jobId) {
      const { rawId } = parseJobId(res.jobId);
      for (let i = 0; i < 15; i++) {
        await new Promise((r) => setTimeout(r, 2000));
        const p = await dispatchPoll(cfg, rawId);
        if (p.status === 'completed') { out = p.output; break; }
      }
    }
    const parsed = parseJsonResult(out);
    const novoResumo = {
      id: `res-${Date.now().toString(36)}`,
      titulo: String(parsed?.titulo || `Resumo Fiel — ${focoLabel}`).trim(),
      sintese: String(parsed?.sintese || '').trim(),
      topicosChave: (Array.isArray(parsed?.topicosChave) ? parsed.topicosChave : []).map((x) => String(x || '').trim()).filter(Boolean),
      createdAt: new Date().toISOString(),
    };
    const updated = await db.updateMaterial(user.id, material.id, {
      resumosExtras: [novoResumo, ...(material.resumosExtras || [])],
    });
    return { resumo: novoResumo, material: updated };
  }

  // Geração em lote de flashcards fiéis ao material
  const qtd = Math.max(2, Math.min(10, Number(quantidade) || 5));
  const res = await dispatchStructured(cfg, {
    system: SYSTEM_PROFESSOR_ANALISE,
    items: [
      {
        kind: 'text',
        text: `${buildMaterialDossierPrompt(material)}\n\nCrie ${qtd} novos flashcards de memorização ativa${foco ? ` focados em "${foco}"` : ''} baseados exclusivamente nos conceitos, prazos e pegadinhas do dossiê acima.`,
      },
    ],
    schema: FLASHCARDS_BATCH_SCHEMA,
    schemaName: 'gerar_flashcards_fieis_material',
  });
  let out = res.output;
  if (res.status !== 'completed' && res.jobId) {
    const { rawId } = parseJobId(res.jobId);
    for (let i = 0; i < 15; i++) {
      await new Promise((r) => setTimeout(r, 2000));
      const p = await dispatchPoll(cfg, rawId);
      if (p.status === 'completed') { out = p.output; break; }
    }
  }
  const parsed = parseJsonResult(out);
  const created = [];
  for (const fc of (parsed?.flashcards || []).slice(0, qtd)) {
    const frente = String(fc?.frente || '').trim();
    const verso = String(fc?.verso || '').trim();
    if (!frente || !verso) continue;
    const card = await db.createFlashcard(user.id, {
      concursoId: material.concursoId || null,
      frente,
      verso,
      disciplina: material.disciplina,
      tagAssunto: String(fc?.tagAssunto || foco || material.topico).trim(),
      banca: material.banca,
      armadilhaBanca: String(fc?.armadilhaBanca || '').trim(),
      origem: 'professor_material',
    });
    created.push(card);
  }
  return { flashcards: created };
}

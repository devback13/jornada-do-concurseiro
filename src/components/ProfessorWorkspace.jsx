import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Upload,
  FileText,
  Sparkles,
  Play,
  Pause,
  SkipBack,
  SkipForward,
  RotateCcw,
  Layers,
  BookOpen,
  HelpCircle,
  Eye,
  Image as ImageIcon,
  Film,
  GitBranch,
  CheckCircle2,
  XCircle,
  AlertTriangle,
  Plus,
  Trash2,
  Download,
  Copy,
  Check,
  Award,
  Loader2,
  ChevronDown,
  ChevronUp,
  Maximize2,
  GraduationCap,
  BookmarkPlus,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { Badge, Modal, useToast } from './ui.jsx';

function fmtBytes(bytes = 0) {
  const b = Number(bytes) || 0;
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / (1024 * 1024)).toFixed(2)} MB`;
}

// ---------------------------------------------------------------------------
// 1. Reprodutor de Animação Didática Interativa Passo a Passo
// ---------------------------------------------------------------------------
function AnimationStagePlayer({ visual, liveHighlighted }) {
  const etapas = Array.isArray(visual?.etapas) && visual.etapas.length ? visual.etapas : [];
  const [stepIdx, setStepIdx] = useState(0);
  const [playing, setPlaying] = useState(false);

  useEffect(() => {
    setStepIdx(0);
    setPlaying(Boolean(liveHighlighted));
  }, [visual?.id, liveHighlighted]);

  useEffect(() => {
    if (!playing || etapas.length <= 1) return undefined;
    const timer = setInterval(() => {
      setStepIdx((prev) => {
        if (prev >= etapas.length - 1) {
          setPlaying(false);
          return prev;
        }
        return prev + 1;
      });
    }, 4200);
    return () => clearInterval(timer);
  }, [playing, etapas.length]);

  if (!etapas.length) {
    return <p className="muted small">Esta animação não possui etapas cadastradas.</p>;
  }

  const current = etapas[Math.min(stepIdx, etapas.length - 1)];
  const progressPct = etapas.length > 1 ? (stepIdx / (etapas.length - 1)) * 100 : 100;
  const subtipoLabel =
    visual.subtipo === 'comparativo_dinamico'
      ? 'Comparativo Dinâmico'
      : visual.subtipo === 'transformacao'
        ? 'Transformação Passo a Passo'
        : 'Fluxo Processual Animado';

  return (
    <div className={`prof-anim-player ${playing ? 'is-playing' : ''}`}>
      <div className="prof-anim-header">
        <div>
          <div className="row gap-sm wrap">
            <Badge tone="primary"><Film size={12} /> {subtipoLabel}</Badge>
            {liveHighlighted && <Badge tone="success"><Sparkles size={11} /> Projetado ao vivo pelo Professor</Badge>}
          </div>
          <h4>{visual.titulo}</h4>
          {visual.descricao && <p className="muted small">{visual.descricao}</p>}
        </div>

        <div className="prof-anim-controls">
          <button
            type="button"
            className="icon-btn sm bordered"
            onClick={() => { setPlaying(false); setStepIdx(0); }}
            title="Reiniciar animação"
            aria-label="Reiniciar animação"
          >
            <RotateCcw size={14} />
          </button>
          <button
            type="button"
            className="icon-btn sm bordered"
            disabled={stepIdx === 0}
            onClick={() => { setPlaying(false); setStepIdx((i) => Math.max(0, i - 1)); }}
            title="Etapa anterior"
            aria-label="Etapa anterior"
          >
            <SkipBack size={14} />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => {
              if (!playing && stepIdx >= etapas.length - 1) setStepIdx(0);
              setPlaying((p) => !p);
            }}
          >
            {playing ? <Pause size={14} /> : <Play size={14} />}
            {playing ? 'Pausar' : 'Animar'}
          </button>
          <button
            type="button"
            className="icon-btn sm bordered"
            disabled={stepIdx >= etapas.length - 1}
            onClick={() => { setPlaying(false); setStepIdx((i) => Math.min(etapas.length - 1, i + 1)); }}
            title="Próxima etapa"
            aria-label="Próxima etapa"
          >
            <SkipForward size={14} />
          </button>
        </div>
      </div>

      {/* Trilha visual animada de nós e conectores */}
      <div className="prof-anim-timeline">
        <div className="prof-anim-track-bg">
          <div className="prof-anim-track-fill" style={{ width: `${progressPct}%` }} />
        </div>
        <div className="prof-anim-nodes">
          {etapas.map((et, idx) => {
            const state = idx === stepIdx ? 'current' : idx < stepIdx ? 'done' : 'upcoming';
            return (
              <button
                key={idx}
                type="button"
                className={`prof-anim-node ${state}`}
                onClick={() => { setPlaying(false); setStepIdx(idx); }}
              >
                <span className="prof-anim-node-circle">{idx + 1}</span>
                <span className="prof-anim-node-label">{et.titulo}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Palco Central com transição animada a cada etapa */}
      <div key={`stage-${visual.id}-${stepIdx}`} className="prof-anim-stage">
        <div className="prof-anim-stage-top">
          <span className="prof-step-counter">Etapa {stepIdx + 1} de {etapas.length}</span>
          {current.destaqueVisual && (
            <div className="prof-visual-spotlight">
              <Sparkles size={15} />
              <strong>{current.destaqueVisual}</strong>
            </div>
          )}
        </div>

        <h3 className="prof-stage-title">{current.titulo}</h3>
        <p className="prof-stage-desc">{current.explicacao}</p>

        {current.alertaBanca && (
          <div className="prof-trap-callout">
            <AlertTriangle size={16} />
            <div>
              <strong>Atenção na prova (Pegadinha / Detalhe da Banca):</strong>{' '}
              <span>{current.alertaBanca}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}

// ---------------------------------------------------------------------------
// 2. Diagrama / Mapa Conceitual Vetorial Interativo (SVG Dinâmico)
// ---------------------------------------------------------------------------
const BRANCH_COLORS = ['#4f46e5', '#059669', '#d97706', '#0284c7', '#9333ea', '#e11d48'];

function ConceptDiagramSvg({ visual, onZoom }) {
  const ramos = (visual?.ramos || []).slice(0, 6);
  const [selectedIdx, setSelectedIdx] = useState(0);

  const svgMarkup = useMemo(() => {
    const W = 920;
    const H = Math.max(440, Math.ceil(ramos.length / 2) * 145 + 110);
    const cx = W / 2;
    const cy = H / 2;
    const leftCount = Math.ceil(ramos.length / 2);
    const rightCount = ramos.length - leftCount;

    const nodes = ramos.map((r, i) => {
      const isLeft = i < leftCount;
      const sideIdx = isLeft ? i : i - leftCount;
      const sideTotal = isLeft ? leftCount : rightCount;
      const spacing = H / (sideTotal + 1);
      const ny = Math.round(spacing * (sideIdx + 1));
      const nx = isLeft ? 175 : W - 175;
      return { ...r, i, isLeft, nx, ny, color: BRANCH_COLORS[i % BRANCH_COLORS.length] };
    });

    return { W, H, cx, cy, nodes };
  }, [ramos]);

  const activeBranch = ramos[selectedIdx] || ramos[0];

  return (
    <div className="prof-diagram-wrap">
      <div className="row between wrap gap-sm">
        <div>
          <Badge tone="primary"><GitBranch size={12} /> Mapa Conceitual Esquematizado</Badge>
          <h4 style={{ marginTop: '.3rem' }}>{visual.titulo}</h4>
        </div>
        {onZoom && (
          <button type="button" className="btn btn-outline btn-sm" onClick={onZoom}>
            <Maximize2 size={14} /> Ampliar esquema
          </button>
        )}
      </div>

      <div className="prof-svg-canvas">
        <svg
          viewBox={`0 0 ${svgMarkup.W} ${svgMarkup.H}`}
          role="img"
          aria-label={`Mapa conceitual sobre ${visual.noCentral}`}
        >
          <defs>
            <linearGradient id="profCenterGrad" x1="0%" y1="0%" x2="100%" y2="100%">
              <stop offset="0%" stopColor="#4f46e5" />
              <stop offset="100%" stopColor="#7c3aed" />
            </linearGradient>
          </defs>

          {/* Curvas Bezier conectando o nó central aos ramos */}
          {svgMarkup.nodes.map((n) => {
            const startX = n.isLeft ? svgMarkup.cx - 105 : svgMarkup.cx + 105;
            const endX = n.isLeft ? n.nx + 135 : n.nx - 135;
            const ctrlX = (startX + endX) / 2;
            const isSel = selectedIdx === n.i;
            return (
              <path
                key={`edge-${n.i}`}
                d={`M ${startX} ${svgMarkup.cy} C ${ctrlX} ${svgMarkup.cy}, ${ctrlX} ${n.ny}, ${endX} ${n.ny}`}
                fill="none"
                stroke={n.color}
                strokeWidth={isSel ? '4' : '2.4'}
                strokeDasharray={isSel ? 'none' : '6 4'}
                opacity={isSel ? '1' : '0.68'}
              />
            );
          })}

          {/* Nó Central */}
          <g transform={`translate(${svgMarkup.cx - 110}, ${svgMarkup.cy - 44})`}>
            <rect width="220" height="88" rx="18" fill="url(#profCenterGrad)" />
            <foreignObject x="12" y="10" width="196" height="68">
              <div
                xmlns="http://www.w3.org/1999/xhtml"
                style={{
                  color: '#fff',
                  fontWeight: 800,
                  fontSize: '13.5px',
                  lineHeight: 1.25,
                  height: '100%',
                  display: 'flex',
                  alignItems: 'center',
                  justifyContent: 'center',
                  textAlign: 'center',
                }}
              >
                {visual.noCentral}
              </div>
            </foreignObject>
          </g>

          {/* Nós dos Ramos */}
          {svgMarkup.nodes.map((n) => {
            const isSel = selectedIdx === n.i;
            return (
              <g
                key={`node-${n.i}`}
                transform={`translate(${n.nx - 140}, ${n.ny - 48})`}
                onClick={() => setSelectedIdx(n.i)}
                style={{ cursor: 'pointer' }}
              >
                <rect
                  width="280"
                  height="96"
                  rx="14"
                  fill={isSel ? n.color : '#ffffff'}
                  stroke={n.color}
                  strokeWidth={isSel ? '3' : '2'}
                />
                <foreignObject x="12" y="8" width="256" height="80">
                  <div
                    xmlns="http://www.w3.org/1999/xhtml"
                    style={{
                      color: isSel ? '#ffffff' : '#1e293b',
                      fontSize: '12.5px',
                      lineHeight: 1.28,
                      height: '100%',
                      display: 'flex',
                      flexDirection: 'column',
                      justifyContent: 'center',
                      overflow: 'hidden',
                    }}
                  >
                    <div style={{ fontWeight: 800, marginBottom: '3px' }}>
                      {n.i + 1}. {n.titulo}
                    </div>
                    {n.subtitulo && (
                      <div style={{ opacity: isSel ? 0.92 : 0.75, fontSize: '11.5px' }}>
                        {n.subtitulo}
                      </div>
                    )}
                  </div>
                </foreignObject>
              </g>
            );
          })}
        </svg>
      </div>

      {/* Detalhamento interativo do ramo clicado */}
      {activeBranch && (
        <div className="prof-branch-detail">
          <strong>
            Ramo {selectedIdx + 1}: {activeBranch.titulo}
          </strong>
          {activeBranch.subtitulo && <span className="muted small"> — {activeBranch.subtitulo}</span>}
          {activeBranch.itens?.length > 0 && (
            <ul>
              {activeBranch.itens.map((it, idx) => <li key={idx}>{it}</li>)}
            </ul>
          )}
        </div>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// 3. Card Interativo de Questão Inédita (Estilo Fiel à Banca & Material)
// ---------------------------------------------------------------------------
function PracticeQuestionCard({ q, index, banca, onAnswered, onSaveAsFlashcard }) {
  const [selected, setSelected] = useState('');
  const [revealed, setRevealed] = useState(false);
  const [savedCard, setSavedCard] = useState(false);

  const isCorrect = revealed && selected === q.gabarito;

  const confirmAnswer = () => {
    if (!selected || revealed) return;
    setRevealed(true);
    onAnswered?.(q.id, selected === q.gabarito);
  };

  return (
    <article className={`card prof-q-card ${revealed ? (isCorrect ? 'is-correct' : 'is-wrong') : ''}`}>
      <div className="prof-q-head">
        <div className="row gap-sm wrap">
          <span className="prof-q-num">Questão #{index + 1}</span>
          <span className="chip-banca">{banca}</span>
          <Badge tone="primary">{q.modalidade === 'certo_errado' ? 'Certo / Errado' : 'Múltipla Escolha'}</Badge>
          {q.dificuldade && <Badge tone="muted">{q.dificuldade}</Badge>}
          {q.topico && <span className="muted small">· {q.topico}</span>}
        </div>
        {revealed && (
          <Badge tone={isCorrect ? 'success' : 'danger'}>
            {isCorrect ? <><CheckCircle2 size={13} /> Você acertou!</> : <><XCircle size={13} /> Gabarito: {q.gabarito}</>}
          </Badge>
        )}
      </div>

      <p className="prof-q-stem">{q.enunciado}</p>

      <div className={`prof-q-options ${q.modalidade === 'certo_errado' ? 'is-ce' : ''}`}>
        {(q.alternativas || []).map((alt) => {
          const isChosen = selected === alt.letra;
          const isRightOpt = revealed && alt.letra === q.gabarito;
          const isWrongChosen = revealed && isChosen && alt.letra !== q.gabarito;
          return (
            <button
              key={alt.letra}
              type="button"
              disabled={revealed}
              className={`prof-q-opt ${isChosen ? 'selected' : ''} ${isRightOpt ? 'correct' : ''} ${isWrongChosen ? 'wrong' : ''}`}
              onClick={() => setSelected(alt.letra)}
            >
              <span className="prof-q-letter">{alt.letra}</span>
              <span className="prof-q-opt-text">{alt.texto}</span>
            </button>
          );
        })}
      </div>

      <div className="prof-q-actions">
        {!revealed ? (
          <button
            type="button"
            className="btn btn-primary btn-sm"
            disabled={!selected}
            onClick={confirmAnswer}
          >
            <Check size={15} /> Confirmar resposta
          </button>
        ) : (
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => { setSelected(''); setRevealed(false); }}
          >
            <RotateCcw size={14} /> Refazer questão
          </button>
        )}

        <button
          type="button"
          className="btn btn-outline btn-sm"
          disabled={savedCard}
          onClick={async () => {
            await onSaveAsFlashcard({
              frente: `[${banca} — ${q.modalidade === 'certo_errado' ? 'Julgue C/E' : 'Questão'}] ${q.enunciado}`,
              verso: `Gabarito: ${q.gabarito}. ${q.comentarioFiel}`,
              tagAssunto: q.topico,
              armadilhaBanca: q.analisePegadinha,
            });
            setSavedCard(true);
          }}
        >
          {savedCard ? <Check size={14} /> : <Layers size={14} />}
          {savedCard ? 'Salva em Flashcards' : 'Transformar em Flashcard'}
        </button>
      </div>

      {revealed && (
        <div className="prof-q-feedback">
          <div className="prof-q-comment">
            <strong>Comentário do Professor Especialista (Fiel ao Material):</strong>
            <p>{q.comentarioFiel}</p>
          </div>
          {q.analisePegadinha && (
            <div className="prof-trap-callout">
              <AlertTriangle size={15} />
              <div>
                <strong>Raio-X da Pegadinha da Banca:</strong> <span>{q.analisePegadinha}</span>
              </div>
            </div>
          )}
          {q.fonteBaseNoMaterial && (
            <p className="muted small">
              <FileText size={12} style={{ verticalAlign: 'middle' }} /> <strong>Base no seu material:</strong> {q.fonteBaseNoMaterial}
            </p>
          )}
        </div>
      )}
    </article>
  );
}

// ---------------------------------------------------------------------------
// 4. Componente Principal: Sala de Aula & Upload Multi-Arquivo do Professor Especialista
// ---------------------------------------------------------------------------
export default function ProfessorWorkspace({
  concurso,
  banca,
  cargo,
  disciplina,
  topico,
  materiais,
  activeMaterialId,
  onSelectMaterialId,
  onMaterialCreatedOrUpdated,
  onMaterialDeleted,
  onFlashcardsAdded,
  onAvaliacaoRecorded,
  onSaveSummaryToConcursoNotes,
  projectedVisualId,
  projectedQuestionId,
  isSessionRunning,
}) {
  const toast = useToast();
  const fileInputRef = useRef(null);

  // Upload simultâneo de múltiplos arquivos
  const [showUploader, setShowUploader] = useState(() => !materiais?.length);
  const [queuedFiles, setQueuedFiles] = useState([]);
  const [dragOver, setDragOver] = useState(false);
  const [focoAdicional, setFocoAdicional] = useState('');
  const [autoFlashcards, setAutoFlashcards] = useState(true);
  const [analyzing, setAnalyzing] = useState(false);
  const [uploadProgressText, setUploadProgressText] = useState('');

  // Navegação interna da Sala de Aula do Professor
  const [subTab, setSubTab] = useState('aula'); // 'aula' | 'visual' | 'questoes' | 'resumo'
  const [activeModIdx, setActiveModIdx] = useState(0);
  const [selectedVisualId, setSelectedVisualId] = useState('');
  const [visualPrompt, setVisualPrompt] = useState('');
  const [busyAction, setBusyAction] = useState('');
  const [zoomVisual, setZoomVisual] = useState(null);

  // Filtros do gerador de questões sob demanda e placar
  const [qModalidade, setQModalidade] = useState('auto');
  const [qFoco, setQFoco] = useState('equilibrado');
  const [qResults, setQResults] = useState({}); // { [qId]: boolean }
  const [showBancaDna, setShowBancaDna] = useState(false);
  const [resumoFocoInput, setResumoFocoInput] = useState('');
  const [copiedSummary, setCopiedSummary] = useState(false);

  const activeMaterial = useMemo(
    () => materiais.find((m) => m.id === activeMaterialId) || materiais[0] || null,
    [materiais, activeMaterialId],
  );

  useEffect(() => {
    if (!materiais.length) {
      setShowUploader(true);
    }
  }, [materiais.length]);

  useEffect(() => {
    if (activeMaterial?.recursosVisuais?.length) {
      if (!selectedVisualId || !activeMaterial.recursosVisuais.some((v) => v.id === selectedVisualId)) {
        setSelectedVisualId(activeMaterial.recursosVisuais[0].id);
      }
    } else {
      setSelectedVisualId('');
    }
    setActiveModIdx(0);
  }, [activeMaterial?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Sincronização automática quando o Professor por Voz projeta um recurso visual ao vivo
  useEffect(() => {
    if (projectedVisualId) {
      setSubTab('visual');
      setSelectedVisualId(projectedVisualId);
    }
  }, [projectedVisualId]);

  // Sincronização automática quando o Professor por Voz projeta uma questão inédita ao vivo
  useEffect(() => {
    if (projectedQuestionId) {
      setSubTab('questoes');
    }
  }, [projectedQuestionId]);

  const addFilesToQueue = (fileList) => {
    const incoming = Array.from(fileList || []);
    if (!incoming.length) return;
    setQueuedFiles((prev) => {
      const next = [...prev];
      for (const f of incoming) {
        if (!next.some((x) => x.name === f.name && x.size === f.size)) {
          next.push(f);
        }
      }
      return next.slice(0, 12);
    });
  };

  const handleAnalyzeFiles = async () => {
    if (!queuedFiles.length || analyzing) return;
    if (!disciplina) {
      toast('Selecione ou informe a Disciplina acima antes de analisar os arquivos.', { type: 'warning' });
      return;
    }

    setAnalyzing(true);
    try {
      const stagedFiles = [];
      for (let i = 0; i < queuedFiles.length; i++) {
        const file = queuedFiles[i];
        setUploadProgressText(`Enviando arquivo ${i + 1} de ${queuedFiles.length}: "${file.name}"…`);
        const staged = await api.uploadMaterialFile(file, {
          onProgress: ({ chunkIndex, totalChunks }) => {
            if (totalChunks > 1) {
              setUploadProgressText(
                `Enviando "${file.name}" (${i + 1}/${queuedFiles.length} · parte ${chunkIndex}/${totalChunks})…`,
              );
            }
          },
        });
        stagedFiles.push(staged);
      }

      setUploadProgressText(
        `Analisando profundamente ${stagedFiles.length} arquivo(s): extraindo conceitos fiéis, estilo da banca ${banca}, animações, resumo e questões inéditas…`,
      );

      const res = await api.analisarMateriaisProfessor({
        concursoId: concurso.id,
        banca,
        cargo,
        disciplina,
        topico,
        focoAdicional: focoAdicional.trim(),
        autoGerarFlashcards: autoFlashcards,
        stagedFiles,
      });

      if (res?.material) {
        onMaterialCreatedOrUpdated(res.material);
        onSelectMaterialId(res.material.id);
        setQueuedFiles([]);
        setFocoAdicional('');
        setShowUploader(false);
        setSubTab('aula');
      }
      if (res?.flashcardsCriados?.length) {
        onFlashcardsAdded(res.flashcardsCriados);
      }
      toast(
        `Aula preparada com sucesso a partir de ${stagedFiles.length} arquivo(s)${res?.flashcardsCriados?.length ? ` (+${res.flashcardsCriados.length} flashcards criados)` : ''}!`,
        { title: 'Professor Especialista pronto' },
      );
    } catch (e) {
      toast(e.message || 'Falha ao analisar os arquivos enviados.', { type: 'error' });
    } finally {
      setAnalyzing(false);
      setUploadProgressText('');
    }
  };

  const handleCreateVisual = async (formato, customTopic = '') => {
    if (!activeMaterial || busyAction) return;
    const tema = String(customTopic || visualPrompt || activeMaterial.modulosAula?.[activeModIdx]?.titulo || activeMaterial.topico).trim();
    setBusyAction(`vis-${formato}`);
    try {
      const res = await api.gerarVisualMaterial(activeMaterial.id, {
        formato,
        temaVisual: tema,
      });
      if (res?.material) onMaterialCreatedOrUpdated(res.material);
      if (res?.visual) {
        setSelectedVisualId(res.visual.id);
        setSubTab('visual');
        setVisualPrompt('');
        toast(`Novo recurso visual gerado: "${res.visual.titulo}"!`);
      }
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setBusyAction('');
    }
  };

  const handleGenerateQuestions = async (qtd = 3) => {
    if (!activeMaterial || busyAction) return;
    setBusyAction('more-q');
    try {
      const res = await api.gerarQuestoesMaterial(activeMaterial.id, {
        quantidade: qtd,
        modalidade: qModalidade,
        foco: qFoco,
        subtopico: topico,
      });
      if (res?.material) onMaterialCreatedOrUpdated(res.material);
      toast(`+${res?.novasQuestoes?.length || qtd} questão(ões) inédita(s) criada(s) no estilo da banca ${activeMaterial.banca}!`);
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setBusyAction('');
    }
  };

  const handleBatchFlashcards = async () => {
    if (!activeMaterial || busyAction) return;
    setBusyAction('batch-fc');
    try {
      const res = await api.sintetizarDoMaterial(activeMaterial.id, {
        acao: 'flashcards',
        foco: resumoFocoInput.trim(),
        quantidade: 5,
      });
      if (res?.flashcards?.length) {
        onFlashcardsAdded(res.flashcards);
        toast(`+${res.flashcards.length} novos flashcards fiéis ao material adicionados ao seu caderno!`);
      }
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setBusyAction('');
    }
  };

  const handleFocusedSummary = async () => {
    if (!activeMaterial || busyAction) return;
    setBusyAction('extra-resumo');
    try {
      const res = await api.sintetizarDoMaterial(activeMaterial.id, {
        acao: 'resumo',
        foco: resumoFocoInput.trim() || activeMaterial.topico,
      });
      if (res?.material) onMaterialCreatedOrUpdated(res.material);
      setResumoFocoInput('');
      toast('Resumo focado gerado com fidelidade ao material!');
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setBusyAction('');
    }
  };

  const handleQuickCreateCard = async ({ frente, verso, tagAssunto, armadilhaBanca }) => {
    if (!activeMaterial) return;
    const card = await api.createFlashcard({
      concursoId: concurso.id,
      frente,
      verso,
      disciplina: activeMaterial.disciplina,
      tagAssunto: tagAssunto || activeMaterial.topico,
      banca: activeMaterial.banca,
      armadilhaBanca: armadilhaBanca || '',
    });
    onFlashcardsAdded([card]);
    toast('Flashcard salvo no seu caderno de memorização!');
  };

  const handleRecordQuizMastery = async () => {
    if (!activeMaterial || busyAction) return;
    const entries = Object.values(qResults);
    if (!entries.length) return;
    const acertos = entries.filter(Boolean).length;
    const erros = entries.length - acertos;
    const pct = Math.round((acertos / entries.length) * 100);

    setBusyAction('eval');
    try {
      const r = await api.avaliarDominioMaterial(activeMaterial.id, {
        concursoId: concurso.id,
        disciplina: activeMaterial.disciplina,
        topico: activeMaterial.topico,
        nivelDominio: pct,
        acertos,
        erros,
        observacao: `Simulado fiel ao material "${activeMaterial.titulo}": ${acertos}/${entries.length} acertos (${pct}%).`,
        marcarComoEstudado: pct >= 75,
      });
      if (r?.sideEffect?.avaliacao) {
        onAvaliacaoRecorded(r.sideEffect.avaliacao, r.sideEffect.concursoAtualizado);
      }
      toast(`Domínio de ${pct}% registrado em "${activeMaterial.topico}"!`);
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setBusyAction('');
    }
  };

  const buildPlainSummaryText = () => {
    if (!activeMaterial) return '';
    const rf = activeMaterial.resumoFiel || {};
    const lines = [
      `# ${activeMaterial.titulo} (${activeMaterial.banca})`,
      `Disciplina: ${activeMaterial.disciplina} | Tópico: ${activeMaterial.topico}`,
      `Arquivos-base: ${(activeMaterial.arquivos || []).map((a) => a.nome).join(', ')}`,
      '',
      rf.visaoGeral || '',
      '',
      '## Pontos Essenciais',
      ...(rf.pontosEssenciais || []).map((p) => `- ${p}`),
      '',
      '## Regras, Prazos e Exceções',
      ...(rf.regrasPrazosExcecoes || []).map((r) => `- ${r}`),
    ];
    return lines.filter((l, i) => l !== '' || lines[i - 1] !== '').join('\n');
  };

  const currentVisual =
    activeMaterial?.recursosVisuais?.find((v) => v.id === selectedVisualId) ||
    activeMaterial?.recursosVisuais?.[0] ||
    null;

  const currentModulo = activeMaterial?.modulosAula?.[activeModIdx] || activeMaterial?.modulosAula?.[0] || null;
  const answeredValues = Object.values(qResults);
  const quizCorrect = answeredValues.filter(Boolean).length;
  const quizTotalAnswered = answeredValues.length;

  return (
    <div className="prof-workspace">
      {/* Barra Superior: Seleção de Materiais Já Analisados + Botão de Novo Upload */}
      <div className="prof-top-bar">
        <div className="row gap-sm wrap">
          <span className="prof-mode-badge">
            <GraduationCap size={16} /> Sala do Professor Especialista
          </span>
          {materiais.length > 0 && (
            <div className="prof-mat-pills">
              {materiais.map((m) => (
                <div key={m.id} className={`prof-mat-pill ${activeMaterial?.id === m.id && !showUploader ? 'active' : ''}`}>
                  <button
                    type="button"
                    className="prof-mat-pill-btn"
                    onClick={() => {
                      onSelectMaterialId(m.id);
                      setShowUploader(false);
                    }}
                  >
                    <FileText size={13} />
                    <span>{m.titulo.length > 42 ? `${m.titulo.slice(0, 42)}…` : m.titulo}</span>
                    <small>({m.arquivos?.length || 1} arq.)</small>
                  </button>
                  {!isSessionRunning && (
                    <button
                      type="button"
                      className="prof-mat-del"
                      title="Remover este material analisado"
                      aria-label={`Remover ${m.titulo}`}
                      onClick={async () => {
                        try {
                          await api.deleteMaterial(m.id);
                          onMaterialDeleted(m.id);
                          toast('Material removido da biblioteca.');
                        } catch (e) {
                          toast(e.message, { type: 'error' });
                        }
                      }}
                    >
                      ×
                    </button>
                  )}
                </div>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`btn btn-sm ${showUploader ? 'btn-ghost' : 'btn-outline'}`}
          onClick={() => setShowUploader((v) => !v)}
          disabled={analyzing}
        >
          <Upload size={14} />
          {showUploader && activeMaterial ? 'Voltar para a aula atual' : '+ Enviar materiais / PDFs'}
        </button>
      </div>

      {/* Painel de Upload Simultâneo de Múltiplos PDFs (Teoria + Cadernos de Questões) */}
      {(showUploader || !activeMaterial) && (
        <div className="prof-upload-panel">
          <div className="prof-upload-intro">
            <strong>Envie seus materiais didáticos e/ou cadernos de questões (múltiplos PDFs simultâneos)</strong>
            <p className="muted small">
              A IA analisará profundamente todos os arquivos enviados em conjunto, extraindo conceitos, estilo da banca{' '}
              <strong>{banca}</strong>, roteiro de aula com fidelidade exclusiva ao seu material, animações interativas, resumos, flashcards e questões inéditas espelhadas.
            </p>
          </div>

          <div
            className={`dropzone prof-dropzone ${dragOver ? 'drag' : ''}`}
            onDragOver={(e) => { e.preventDefault(); setDragOver(true); }}
            onDragLeave={() => setDragOver(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragOver(false);
              addFilesToQueue(e.dataTransfer.files);
            }}
            onClick={() => !analyzing && fileInputRef.current?.click()}
          >
            <input
              ref={fileInputRef}
              type="file"
              multiple
              hidden
              accept=".pdf,.txt,.md,.html,.png,.jpg,.jpeg,application/pdf,text/plain,image/*"
              onChange={(e) => {
                addFilesToQueue(e.target.files);
                e.target.value = '';
              }}
            />
            <div className="dz-icon"><Upload size={26} /></div>
            <strong>Clique para selecionar vários PDFs ou arraste-os aqui</strong>
            <span className="muted small">
              Aceita múltiplos arquivos simultâneos: Apostilas em PDF, PDFs de aulas, Cadernos de Questões Comentadas, legislação (.txt/.html) ou imagens
            </span>
          </div>

          {queuedFiles.length > 0 && (
            <div className="prof-queue-box">
              <div className="row between wrap gap-sm">
                <span className="field-label">{queuedFiles.length} arquivo(s) selecionado(s) para análise conjunta:</span>
                {!analyzing && (
                  <button type="button" className="link-btn danger" onClick={() => setQueuedFiles([])}>
                    Limpar fila
                  </button>
                )}
              </div>
              <ul className="prof-file-list">
                {queuedFiles.map((f, i) => (
                  <li key={`${f.name}-${i}`} className="prof-file-chip">
                    <FileText size={16} />
                    <div className="prof-file-meta">
                      <strong>{f.name}</strong>
                      <span className="muted small">{fmtBytes(f.size)}</span>
                    </div>
                    {!analyzing && (
                      <button
                        type="button"
                        className="icon-btn sm danger"
                        onClick={() => setQueuedFiles((prev) => prev.filter((_, idx) => idx !== i))}
                        aria-label={`Remover ${f.name}`}
                      >
                        <Trash2 size={14} />
                      </button>
                    )}
                  </li>
                ))}
              </ul>

              <div className="prof-upload-options">
                <input
                  value={focoAdicional}
                  onChange={(e) => setFocoAdicional(e.target.value)}
                  placeholder="Opcional: indique um foco específico (ex.: Focar em jurisprudência, prazos ou nas questões mais difíceis do PDF)…"
                  disabled={analyzing}
                />
                <div className="row between wrap gap-sm">
                  <label className="check-inline muted small">
                    <input
                      type="checkbox"
                      checked={autoFlashcards}
                      onChange={(e) => setAutoFlashcards(e.target.checked)}
                      disabled={analyzing}
                    />
                    <span>Gerar e salvar automaticamente flashcards de memorização a partir dos arquivos</span>
                  </label>

                  <button
                    type="button"
                    className="btn btn-primary"
                    disabled={analyzing}
                    onClick={handleAnalyzeFiles}
                  >
                    {analyzing ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
                    {analyzing ? 'Analisando materiais…' : `Analisar ${queuedFiles.length} arquivo(s) e montar aula`}
                  </button>
                </div>
              </div>

              {analyzing && uploadProgressText && (
                <div className="prof-progress-alert">
                  <Loader2 size={17} className="spin" />
                  <span>{uploadProgressText}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Sala de Aula Completa do Material Ativo */}
      {activeMaterial && !showUploader && (
        <div className="prof-classroom">
          <header className="prof-class-header">
            <div>
              <div className="row gap-sm wrap">
                <span className="chip-banca">{activeMaterial.banca}</span>
                <Badge tone="success">100% Fiel ao Material Enviado</Badge>
                <span className="muted small">
                  {activeMaterial.disciplina} · {activeMaterial.topico}
                </span>
              </div>
              <h3>{activeMaterial.titulo}</h3>
              <div className="prof-sources-strip muted small">
                <strong>Fontes analisadas:</strong>{' '}
                {(activeMaterial.arquivos || []).map((a, i) => (
                  <span key={i} className="prof-source-tag">
                    {a.nome} <em>({a.papel})</em>
                  </span>
                ))}
              </div>
            </div>
          </header>

          {/* Sub-abas da Sala de Aula */}
          <div className="segmented prof-subtabs" role="tablist" aria-label="Áreas do Professor Especialista">
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'aula'}
              className={subTab === 'aula' ? 'active' : ''}
              onClick={() => setSubTab('aula')}
            >
              <GraduationCap size={15} /> Aula Guiada ({activeMaterial.modulosAula?.length || 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'visual'}
              className={subTab === 'visual' ? 'active' : ''}
              onClick={() => setSubTab('visual')}
            >
              <Film size={15} /> Quadro Visual: Imagens & Animações ({activeMaterial.recursosVisuais?.length || 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'questoes'}
              className={subTab === 'questoes' ? 'active' : ''}
              onClick={() => setSubTab('questoes')}
            >
              <HelpCircle size={15} /> Questões Estilo Banca ({activeMaterial.questoesIneditas?.length || 0})
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={subTab === 'resumo'}
              className={subTab === 'resumo' ? 'active' : ''}
              onClick={() => setSubTab('resumo')}
            >
              <BookOpen size={15} /> Resumo Fiel & Conceitos ({activeMaterial.conceitosChave?.length || 0})
            </button>
          </div>

          {/* SUB-ABA 1: AULA GUIADA POR MÓDULOS */}
          {subTab === 'aula' && currentModulo && (
            <div className="prof-lesson-panel">
              <div className="prof-module-pills">
                {(activeMaterial.modulosAula || []).map((m, idx) => (
                  <button
                    key={m.id || idx}
                    type="button"
                    className={`prof-mod-pill ${idx === activeModIdx ? 'active' : ''}`}
                    onClick={() => setActiveModIdx(idx)}
                  >
                    <span>Módulo {m.ordem || idx + 1}</span>
                    <strong>{m.titulo}</strong>
                  </button>
                ))}
              </div>

              <article className="prof-module-card">
                <div className="row between wrap gap-sm">
                  <Badge tone="primary">Módulo {currentModulo.ordem} de {activeMaterial.modulosAula.length}</Badge>
                  {currentModulo.fonteNoMaterial && (
                    <span className="muted small">
                      <FileText size={12} style={{ verticalAlign: 'middle' }} /> Fonte: {currentModulo.fonteNoMaterial}
                    </span>
                  )}
                </div>

                <h4>{currentModulo.titulo}</h4>
                <div className="prof-module-text">
                  {currentModulo.explicacaoDidatica.split(/\n+/).map((par, i) => (
                    <p key={i}>{par}</p>
                  ))}
                </div>

                {currentModulo.pontosDeDestaque?.length > 0 && (
                  <div className="prof-highlights-box">
                    <strong>Pontos essenciais para fixar:</strong>
                    <ul>
                      {currentModulo.pontosDeDestaque.map((pt, i) => <li key={i}>{pt}</li>)}
                    </ul>
                  </div>
                )}

                {currentModulo.exemploOuCasoDoMaterial && (
                  <div className="prof-example-box">
                    <strong>Aplicação / Exemplo extraído do seu material:</strong>
                    <p>{currentModulo.exemploOuCasoDoMaterial}</p>
                  </div>
                )}

                {currentModulo.alertaDeBanca && (
                  <div className="prof-trap-callout">
                    <AlertTriangle size={16} />
                    <div>
                      <strong>Como a banca {activeMaterial.banca} cobra este módulo:</strong>{' '}
                      <span>{currentModulo.alertaDeBanca}</span>
                    </div>
                  </div>
                )}

                <footer className="prof-module-actions">
                  <div className="row gap-sm wrap">
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleCreateVisual('animacao', currentModulo.titulo)}
                    >
                      {busyAction === 'vis-animacao' ? <Loader2 size={14} className="spin" /> : <Film size={14} />}
                      Gerar animação deste módulo
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={Boolean(busyAction)}
                      onClick={() => handleCreateVisual('imagem_ia', currentModulo.titulo)}
                    >
                      {busyAction === 'vis-imagem_ia' ? <Loader2 size={14} className="spin" /> : <ImageIcon size={14} />}
                      Gerar imagem / infográfico IA
                    </button>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      onClick={() =>
                        handleQuickCreateCard({
                          frente: `Explique os pontos-chave de "${currentModulo.titulo}" segundo a banca ${activeMaterial.banca}.`,
                          verso: `${currentModulo.pontosDeDestaque?.join(' | ') || currentModulo.explicacaoDidatica.slice(0, 320)}`,
                          tagAssunto: currentModulo.titulo,
                          armadilhaBanca: currentModulo.alertaDeBanca,
                        })
                      }
                    >
                      <Layers size={14} /> Criar Flashcard
                    </button>
                  </div>

                  <div className="row gap-sm">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      disabled={activeModIdx === 0}
                      onClick={() => setActiveModIdx((i) => Math.max(0, i - 1))}
                    >
                      Anterior
                    </button>
                    {activeModIdx < activeMaterial.modulosAula.length - 1 ? (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setActiveModIdx((i) => i + 1)}
                      >
                        Próximo módulo
                      </button>
                    ) : (
                      <button
                        type="button"
                        className="btn btn-primary btn-sm"
                        onClick={() => setSubTab('questoes')}
                      >
                        Treinar questões estilo {activeMaterial.banca}
                      </button>
                    )}
                  </div>
                </footer>
              </article>
            </div>
          )}

          {/* SUB-ABA 2: QUADRO VISUAL INTERATIVO (IMAGENS, DIAGRAMAS E ANIMAÇÕES) */}
          {subTab === 'visual' && (
            <div className="prof-visual-panel">
              <div className="prof-visual-generator">
                <input
                  value={visualPrompt}
                  onChange={(e) => setVisualPrompt(e.target.value)}
                  placeholder={`Digite qualquer conceito ou fluxo de "${activeMaterial.topico}" para gerar uma animação ou imagem…`}
                  disabled={Boolean(busyAction)}
                />
                <div className="row gap-sm wrap">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleCreateVisual('animacao')}
                  >
                    {busyAction === 'vis-animacao' ? <Loader2 size={14} className="spin" /> : <Film size={14} />}
                    + Animação Passo a Passo
                  </button>
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleCreateVisual('diagrama_svg')}
                  >
                    {busyAction === 'vis-diagrama_svg' ? <Loader2 size={14} className="spin" /> : <GitBranch size={14} />}
                    + Mapa Visual
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={() => handleCreateVisual('imagem_ia')}
                  >
                    {busyAction === 'vis-imagem_ia' ? <Loader2 size={14} className="spin" /> : <ImageIcon size={14} />}
                    + Gerar Imagem / Infográfico IA
                  </button>
                </div>
              </div>

              {(activeMaterial.recursosVisuais || []).length > 0 && (
                <div className="prof-visual-selector">
                  {activeMaterial.recursosVisuais.map((v) => (
                    <button
                      key={v.id}
                      type="button"
                      className={`prof-vis-tab ${currentVisual?.id === v.id ? 'active' : ''}`}
                      onClick={() => setSelectedVisualId(v.id)}
                    >
                      {v.tipo === 'animacao' ? (
                        <Film size={14} />
                      ) : v.tipo === 'imagem_ia' ? (
                        <ImageIcon size={14} />
                      ) : (
                        <GitBranch size={14} />
                      )}
                      <span>{v.titulo}</span>
                    </button>
                  ))}
                </div>
              )}

              {currentVisual && currentVisual.tipo === 'animacao' && (
                <AnimationStagePlayer
                  visual={currentVisual}
                  liveHighlighted={projectedVisualId === currentVisual.id}
                />
              )}

              {currentVisual && currentVisual.tipo === 'diagrama_svg' && (
                <ConceptDiagramSvg
                  visual={currentVisual}
                  onZoom={() => setZoomVisual(currentVisual)}
                />
              )}

              {currentVisual && currentVisual.tipo === 'imagem_ia' && (
                <div className="prof-ai-image-card">
                  <div className="row between wrap gap-sm">
                    <div>
                      <div className="row gap-sm wrap">
                        <Badge tone="primary"><ImageIcon size={12} /> Ilustração Didática IA</Badge>
                        {currentVisual.gerador && <span className="muted small">{currentVisual.gerador}</span>}
                        {projectedVisualId === currentVisual.id && (
                          <Badge tone="success"><Sparkles size={11} /> Projetado ao vivo pelo Professor</Badge>
                        )}
                      </div>
                      <h4 style={{ marginTop: '.25rem' }}>{currentVisual.titulo}</h4>
                      {currentVisual.descricao && <p className="muted small">{currentVisual.descricao}</p>}
                    </div>
                    <div className="row gap-sm">
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => setZoomVisual(currentVisual)}
                      >
                        <Eye size={14} /> Ampliar
                      </button>
                      <a
                        className="btn btn-outline btn-sm"
                        href={currentVisual.imageDataUrl}
                        download={`${currentVisual.titulo.replace(/[^a-z0-9_-]+/gi, '_')}.${currentVisual.imageDataUrl?.startsWith('data:image/svg') ? 'svg' : 'png'}`}
                      >
                        <Download size={14} /> Baixar imagem
                      </a>
                    </div>
                  </div>
                  <div className="prof-ai-img-frame" onClick={() => setZoomVisual(currentVisual)}>
                    <img src={currentVisual.imageDataUrl} alt={currentVisual.titulo} />
                  </div>
                </div>
              )}
            </div>
          )}

          {/* SUB-ABA 3: SIMULADOR DE QUESTÕES INÉDITAS NO ESTILO DO MATERIAL & BANCA */}
          {subTab === 'questoes' && (
            <div className="prof-quiz-panel">
              {activeMaterial.dnaBancaNoMaterial?.estiloObservado && (
                <div className="prof-dna-box">
                  <div className="row between wrap gap-sm">
                    <div>
                      <strong>DNA de Cobrança Identificado nos Seus Arquivos ({activeMaterial.banca}):</strong>{' '}
                      <span className="small">{activeMaterial.dnaBancaNoMaterial.estiloObservado}</span>
                    </div>
                    <button type="button" className="link-btn" onClick={() => setShowBancaDna((v) => !v)}>
                      {showBancaDna ? 'Ocultar detalhes' : 'Ver padrões e pegadinhas do PDF'}
                      {showBancaDna ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
                    </button>
                  </div>
                  {showBancaDna && (
                    <div className="prof-dna-grid">
                      {activeMaterial.dnaBancaNoMaterial.padraoDistratoresPegadinhas?.length > 0 && (
                        <div>
                          <h5>Pegadinhas observadas nos arquivos</h5>
                          <ul>
                            {activeMaterial.dnaBancaNoMaterial.padraoDistratoresPegadinhas.map((p, i) => (
                              <li key={i}>{p}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                      {activeMaterial.dnaBancaNoMaterial.moldesQuestoesExtraidos?.length > 0 && (
                        <div>
                          <h5>Moldes de enunciados extraídos</h5>
                          <ul>
                            {activeMaterial.dnaBancaNoMaterial.moldesQuestoesExtraidos.map((m, i) => (
                              <li key={i}>{m}</li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="prof-quiz-toolbar">
                <div className="row gap-sm wrap">
                  <select value={qModalidade} onChange={(e) => setQModalidade(e.target.value)}>
                    <option value="auto">Formato: Padrão do material / {activeMaterial.banca}</option>
                    <option value="multipla">Múltipla Escolha (A–E)</option>
                    <option value="certo_errado">Itens Certo / Errado</option>
                  </select>
                  <select value={qFoco} onChange={(e) => setQFoco(e.target.value)}>
                    <option value="equilibrado">Foco: Equilibrado (Teoria + Prova)</option>
                    <option value="pegadinhas">Foco: Pegadinhas & Exceções do Material</option>
                    <option value="casos_praticos">Foco: Estudos de Caso / Situação-Problema</option>
                  </select>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={busyAction === 'more-q'}
                    onClick={() => handleGenerateQuestions(3)}
                  >
                    {busyAction === 'more-q' ? <Loader2 size={14} className="spin" /> : <Plus size={14} />}
                    Gerar +3 questões semelhantes
                  </button>
                </div>

                {quizTotalAnswered > 0 && (
                  <div className="row gap-sm wrap">
                    <Badge tone={quizCorrect / quizTotalAnswered >= 0.75 ? 'success' : 'primary'}>
                      Placar: {quizCorrect}/{quizTotalAnswered} ({Math.round((quizCorrect / quizTotalAnswered) * 100)}%)
                    </Badge>
                    <button
                      type="button"
                      className="btn btn-outline btn-sm"
                      disabled={busyAction === 'eval'}
                      onClick={handleRecordQuizMastery}
                    >
                      {busyAction === 'eval' ? <Loader2 size={14} className="spin" /> : <Award size={14} />}
                      Registrar domínio no concurso
                    </button>
                  </div>
                )}
              </div>

              <div className="prof-quiz-list">
                {(activeMaterial.questoesIneditas || []).map((q, idx) => (
                  <PracticeQuestionCard
                    key={q.id}
                    q={q}
                    index={idx}
                    banca={activeMaterial.banca}
                    onAnswered={(qId, ok) => setQResults((prev) => ({ ...prev, [qId]: ok }))}
                    onSaveAsFlashcard={handleQuickCreateCard}
                  />
                ))}
              </div>
            </div>
          )}

          {/* SUB-ABA 4: RESUMO FIEL, INTEGRAÇÃO COM ANOTAÇÕES/FLASHCARDS & CONCEITOS-CHAVE */}
          {subTab === 'resumo' && (
            <div className="prof-summary-panel">
              <div className="prof-summary-toolbar">
                <input
                  value={resumoFocoInput}
                  onChange={(e) => setResumoFocoInput(e.target.value)}
                  placeholder="Opcional: subtópico específico para gerar resumo focado ou lote de flashcards…"
                  disabled={Boolean(busyAction)}
                />
                <div className="row gap-sm wrap">
                  <button
                    type="button"
                    className="btn btn-outline btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={handleFocusedSummary}
                  >
                    {busyAction === 'extra-resumo' ? <Loader2 size={14} className="spin" /> : <BookOpen size={14} />}
                    + Gerar resumo focado
                  </button>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={Boolean(busyAction)}
                    onClick={handleBatchFlashcards}
                  >
                    {busyAction === 'batch-fc' ? <Loader2 size={14} className="spin" /> : <Layers size={14} />}
                    + Gerar 5 Flashcards do Material
                  </button>
                </div>
              </div>

              <article className="prof-summary-card">
                <div className="row between wrap gap-sm">
                  <h4>Resumo Estruturado Fiel aos Arquivos</h4>
                  <div className="row gap-sm wrap">
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => {
                        navigator.clipboard?.writeText(buildPlainSummaryText());
                        setCopiedSummary(true);
                        setTimeout(() => setCopiedSummary(false), 2000);
                        toast('Resumo copiado para a área de transferência!');
                      }}
                    >
                      {copiedSummary ? <Check size={14} /> : <Copy size={14} />}
                      {copiedSummary ? 'Copiado' : 'Copiar resumo'}
                    </button>
                    {onSaveSummaryToConcursoNotes && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => onSaveSummaryToConcursoNotes(buildPlainSummaryText())}
                      >
                        <BookmarkPlus size={14} /> Salvar em Anotações do Concurso
                      </button>
                    )}
                  </div>
                </div>

                {activeMaterial.resumoFiel?.visaoGeral && (
                  <p className="prof-summary-lead">{activeMaterial.resumoFiel.visaoGeral}</p>
                )}

                <div className="lt-summary-grid">
                  {activeMaterial.resumoFiel?.pontosEssenciais?.length > 0 && (
                    <div>
                      <h4>Pontos Essenciais</h4>
                      <ul>
                        {activeMaterial.resumoFiel.pontosEssenciais.map((pt, i) => <li key={i}>{pt}</li>)}
                      </ul>
                    </div>
                  )}
                  {activeMaterial.resumoFiel?.regrasPrazosExcecoes?.length > 0 && (
                    <div>
                      <h4>Regras, Prazos e Exceções</h4>
                      <ul>
                        {activeMaterial.resumoFiel.regrasPrazosExcecoes.map((r, i) => <li key={i}>{r}</li>)}
                      </ul>
                    </div>
                  )}
                </div>
              </article>

              {(activeMaterial.resumosExtras || []).map((rx) => (
                <article key={rx.id} className="prof-summary-card">
                  <div className="row between wrap gap-sm">
                    <h4>{rx.titulo}</h4>
                    <Badge tone="primary">Resumo Focado</Badge>
                  </div>
                  <p className="prof-summary-lead">{rx.sintese}</p>
                  {rx.topicosChave?.length > 0 && (
                    <ul>
                      {rx.topicosChave.map((t, i) => <li key={i}>{t}</li>)}
                    </ul>
                  )}
                </article>
              ))}

              {/* Conceitos-Chave Extraídos Fielmente do Material */}
              <div className="prof-concepts-section">
                <h4>Conceitos-Chave Identificados nos Arquivos ({activeMaterial.conceitosChave?.length || 0})</h4>
                <div className="prof-concepts-grid">
                  {(activeMaterial.conceitosChave || []).map((c, idx) => (
                    <article key={idx} className="prof-concept-card">
                      <div className="row between gap-sm">
                        <strong>{c.termo}</strong>
                        <button
                          type="button"
                          className="btn btn-ghost btn-sm"
                          title="Salvar conceito em Flashcards"
                          onClick={() =>
                            handleQuickCreateCard({
                              frente: `O que é e como a banca ${activeMaterial.banca} cobra: ${c.termo}?`,
                              verso: `${c.definicaoFiel} | Na prova: ${c.comoCaiNaProva}`,
                              tagAssunto: c.termo,
                              armadilhaBanca: c.comoCaiNaProva,
                            })
                          }
                        >
                          <Plus size={13} /> Flashcard
                        </button>
                      </div>
                      <p>{c.definicaoFiel}</p>
                      {c.comoCaiNaProva && (
                        <div className="prof-concept-exam small">
                          <strong>Na prova ({activeMaterial.banca}):</strong> {c.comoCaiNaProva}
                        </div>
                      )}
                      {c.fonteNoMaterial && (
                        <span className="muted small">Fonte: {c.fonteNoMaterial}</span>
                      )}
                    </article>
                  ))}
                </div>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Modal de Zoom em Tela Cheia para Imagens IA e Mapas Conceituais */}
      <Modal
        open={Boolean(zoomVisual)}
        onClose={() => setZoomVisual(null)}
        title={zoomVisual?.titulo || 'Recurso Visual'}
        size="lg"
      >
        {zoomVisual?.tipo === 'imagem_ia' && (
          <div style={{ textAlign: 'center' }}>
            <img
              src={zoomVisual.imageDataUrl}
              alt={zoomVisual.titulo}
              style={{ maxWidth: '100%', borderRadius: '10px' }}
            />
          </div>
        )}
        {zoomVisual?.tipo === 'diagrama_svg' && (
          <ConceptDiagramSvg visual={zoomVisual} />
        )}
      </Modal>
    </div>
  );
}

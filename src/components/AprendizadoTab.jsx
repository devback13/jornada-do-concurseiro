import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { GoogleGenAI } from '@google/genai';
import {
  Headphones,
  Mic,
  MicOff,
  Monitor,
  MonitorOff,
  PhoneOff,
  Play,
  Sparkles,
  Brain,
  Zap,
  Layers,
  Target,
  Clock,
  AlertTriangle,
  AlertCircle,
  CheckCircle2,
  RotateCcw,
  Plus,
  Trash2,
  Send,
  Settings,
  ChevronDown,
  ChevronUp,
  ShieldCheck,
  Award,
  Activity,
  BookOpen,
  Loader2,
  Check,
  GraduationCap,
} from 'lucide-react';
import { api } from '../lib/api.js';
import { useConfig } from '../lib/configContext.js';
import { fmtDateTime } from '../lib/format.js';
import { normalizeConteudo } from '../lib/conteudo.js';
import {
  MODOS_ESTUDO,
  BANCA_LIST,
  resolveBancaId,
  consultarPerfilBanca,
} from '../lib/bancas.js';
import {
  createMicCapture,
  createPcmPlayer,
  createScreenCapture,
  isScreenShareSupported,
} from '../lib/liveMedia.js';
import { Badge, EmptyState, Field, Modal, Spinner, useToast } from './ui.jsx';
import ProfessorWorkspace from './ProfessorWorkspace.jsx';

const MODE_ICONS = {
  arguicao_feynman: Mic,
  resolucao_tela: Monitor,
  revisao_rapida: Zap,
  professor_especialista: GraduationCap,
};

const TOOL_LABELS = {
  buscar_questoes_erradas: 'Consultando histórico de erros e vulnerabilidades',
  criar_flashcard: 'Salvando novo flashcard de memorização',
  registrar_avaliacao_topico: 'Registrando avaliação de domínio do tópico',
  consultar_perfil_banca: 'Consultando matriz metodológica da banca',
  consultar_material_aluno: 'Consultando seus materiais didáticos analisados',
  apresentar_recurso_visual: 'Projetando animação / recurso visual no quadro',
  gerar_questao_estilo_material: 'Criando questão inédita no estilo da banca e do material',
};

function fmtClock(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  const mm = String(Math.floor(s / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return `${mm}:${ss}`;
}

function FlashcardItem({ card, isNew, onReview, onDelete }) {
  const [flipped, setFlipped] = useState(false);

  return (
    <article
      className={`lt-flashcard ${flipped ? 'is-flipped' : ''} ${isNew ? 'is-new' : ''}`}
      onClick={() => setFlipped((v) => !v)}
      role="button"
      tabIndex={0}
      onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setFlipped((v) => !v))}
      aria-label={`Flashcard sobre ${card.tagAssunto}. Clique para virar.`}
    >
      <div className="lt-fc-top">
        <div className="row gap-sm wrap">
          {card.banca && <span className="chip-banca">{card.banca}</span>}
          {card.tagAssunto && <Badge tone="primary">{card.tagAssunto}</Badge>}
          {isNew && <Badge tone="success"><Sparkles size={11} /> Novo via IA</Badge>}
        </div>
        <span className="lt-fc-side">{flipped ? 'VERSO · RESPOSTA' : 'FRENTE · PERGUNTA'}</span>
      </div>

      <div className="lt-fc-body">
        {!flipped ? (
          <p className="lt-fc-front">{card.frente}</p>
        ) : (
          <div className="lt-fc-back">
            <p>{card.verso}</p>
            {card.armadilhaBanca && (
              <div className="lt-fc-trap">
                <AlertTriangle size={14} />
                <span><strong>Pegadinha da banca:</strong> {card.armadilhaBanca}</span>
              </div>
            )}
          </div>
        )}
      </div>

      <footer className="lt-fc-foot" onClick={(e) => e.stopPropagation()}>
        <span className="muted small">
          {card.disciplina || 'Geral'}
          {card.revisoes > 0 ? ` · ${card.revisoes}x revisado` : ''}
        </span>
        <div className="row gap-sm">
          <button
            type="button"
            className="btn btn-ghost btn-sm"
            onClick={() => {
              setFlipped(true);
              onReview(card.id);
            }}
            title="Marcar revisão concluída"
          >
            <Check size={14} /> Revisado
          </button>
          <button
            type="button"
            className="icon-btn sm danger"
            onClick={() => onDelete(card.id)}
            aria-label="Excluir flashcard"
            title="Excluir flashcard"
          >
            <Trash2 size={14} />
          </button>
        </div>
      </footer>
    </article>
  );
}

function NewFlashcardModal({ open, onClose, defaultBanca, defaultDisciplina, defaultTopico, onCreate }) {
  const [frente, setFrente] = useState('');
  const [verso, setVerso] = useState('');
  const [disciplina, setDisciplina] = useState('');
  const [tagAssunto, setTagAssunto] = useState('');
  const [armadilhaBanca, setArmadilhaBanca] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!open) return;
    setFrente('');
    setVerso('');
    setDisciplina(defaultDisciplina || '');
    setTagAssunto(defaultTopico || '');
    setArmadilhaBanca('');
  }, [open, defaultDisciplina, defaultTopico]);

  const submit = async () => {
    if (!frente.trim() || !verso.trim()) return;
    setSaving(true);
    try {
      await onCreate({
        frente: frente.trim(),
        verso: verso.trim(),
        disciplina: disciplina.trim() || 'Geral',
        tagAssunto: tagAssunto.trim() || 'Revisão',
        banca: defaultBanca,
        armadilhaBanca: armadilhaBanca.trim(),
      });
      onClose();
    } finally {
      setSaving(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !saving && onClose()}
      title="Criar flashcard manual"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={saving}>Cancelar</button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={submit}
            disabled={saving || !frente.trim() || !verso.trim()}
          >
            {saving ? <Loader2 size={16} className="spin" /> : <Plus size={16} />} Salvar flashcard
          </button>
        </>
      }
    >
      <div className="grid-form">
        <Field label="Disciplina" className="span-2">
          <input value={disciplina} onChange={(e) => setDisciplina(e.target.value)} placeholder="Ex.: Direito Constitucional" />
        </Field>
        <Field label="Tag / Assunto" className="span-2">
          <input value={tagAssunto} onChange={(e) => setTagAssunto(e.target.value)} placeholder="Ex.: Controle de Constitucionalidade" />
        </Field>
        <Field label="Frente (Pergunta ou assertiva estilo banca)" required className="span-4">
          <textarea rows={3} value={frente} onChange={(e) => setFrente(e.target.value)} placeholder="Digite a pergunta ou item de julgamento…" />
        </Field>
        <Field label="Verso (Resposta objetiva e fundamentação)" required className="span-4">
          <textarea rows={3} value={verso} onChange={(e) => setVerso(e.target.value)} placeholder="Digite o gabarito comentado, artigo de lei ou súmula…" />
        </Field>
        <Field label="Pegadinha da banca (opcional)" className="span-4">
          <input value={armadilhaBanca} onChange={(e) => setArmadilhaBanca(e.target.value)} placeholder="Ex.: Atenção à troca de 'exclusiva' por 'privativa'" />
        </Field>
      </div>
    </Modal>
  );
}

function SessionHistoryItem({ s }) {
  const [open, setOpen] = useState(false);
  const modoMeta = MODOS_ESTUDO.find((m) => m.id === s.modo) || MODOS_ESTUDO[0];
  const resumo = s.resumo || {};

  return (
    <li className="lt-hist-item">
      <div className="lt-hist-head" onClick={() => setOpen((v) => !v)} role="button" tabIndex={0}
        onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && (e.preventDefault(), setOpen((v) => !v))}>
        <div className="lt-hist-main">
          <div className="row gap-sm wrap">
            <span className="chip-banca">{s.banca || 'Banca'}</span>
            <Badge tone="primary">{modoMeta.titulo}</Badge>
            <span className="muted small">{fmtDateTime(s.createdAt)}</span>
          </div>
          <strong>{s.disciplina || 'Disciplina'} · <span className="muted">{s.topico || 'Tópico geral'}</span></strong>
          {resumo.resumoGeral && <p className="muted small">{resumo.resumoGeral}</p>}
        </div>
        <div className="lt-hist-metrics">
          <span><Clock size={13} /> {fmtClock(s.duracaoSegundos || 0)}</span>
          <span><Activity size={13} /> {(s.usage?.totalTokens || 0).toLocaleString('pt-BR')} tok</span>
          {s.flashcardsCriados > 0 && <Badge tone="success">+{s.flashcardsCriados} card(s)</Badge>}
          {open ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
        </div>
      </div>

      {open && (
        <div className="lt-hist-details">
          <div className="lt-summary-grid">
            {resumo.topicosAbordados?.length > 0 && (
              <div>
                <h4>Tópicos abordados</h4>
                <ul>{resumo.topicosAbordados.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
            {resumo.pontosFortes?.length > 0 && (
              <div>
                <h4>Pontos fortes</h4>
                <ul>{resumo.pontosFortes.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
            {resumo.lacunasIdentificadas?.length > 0 && (
              <div>
                <h4>Lacunas e pontos de atenção</h4>
                <ul>{resumo.lacunasIdentificadas.map((x, i) => <li key={i}>{x}</li>)}</ul>
              </div>
            )}
          </div>
          {resumo.proximosPassos && (
            <p className="lt-next-step"><strong>Próximo passo sugerido:</strong> {resumo.proximosPassos}</p>
          )}
          <div className="lt-telemetry-line muted small">
            <span>Modelo: <code>{s.model || 'gemini-3.8-live'}</code></span>
            <span>Prompt: {(s.usage?.promptTokens || 0).toLocaleString('pt-BR')} tok</span>
            <span>Resposta: {(s.usage?.responseTokens || 0).toLocaleString('pt-BR')} tok</span>
            <span>Áudio enviado: {s.usage?.audioInputSeconds || 0}s</span>
            <span>Frames de tela: {s.usage?.framesEnviados || 0}</span>
          </div>
        </div>
      )}
    </li>
  );
}

export default function AprendizadoTab({ concurso, onConcursoUpdated }) {
  const { config, reload: reloadGlobalConfig } = useConfig();
  const toast = useToast();

  // Dados persistidos do banco
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [liveCfg, setLiveCfg] = useState(null);
  const [flashcards, setFlashcards] = useState([]);
  const [newCardIds, setNewCardIds] = useState(() => new Set());
  const [avaliacoes, setAvaliacoes] = useState([]);
  const [sessions, setSessions] = useState([]);
  const [materiais, setMateriais] = useState([]);
  const [activeMaterialId, setActiveMaterialId] = useState('');
  const [projectedVisualId, setProjectedVisualId] = useState('');
  const [projectedQuestionId, setProjectedQuestionId] = useState('');
  const [usageStats, setUsageStats] = useState(null);
  const [lastEndedSummary, setLastEndedSummary] = useState(null);
  const [showNewCardModal, setShowNewCardModal] = useState(false);
  const [showBancaMatrix, setShowBancaMatrix] = useState(false);
  const [fcFilter, setFcFilter] = useState('');

  // Seleção da Tríade (Banca + Disciplina + Tópico) & Modo de Estudo (RF01)
  const [modo, setModo] = useState('arguicao_feynman');
  const [banca, setBanca] = useState(() => resolveBancaId(concurso.banca || 'CEBRASPE'));
  const [cargo, setCargo] = useState(() => concurso.cargos?.[0]?.nome || concurso.cargoInteresse || '');
  const [disciplina, setDisciplina] = useState('');
  const [customDisciplina, setCustomDisciplina] = useState('');
  const [topico, setTopico] = useState('');
  const [customTopico, setCustomTopico] = useState('');
  const [salvarTranscricao, setSalvarTranscricao] = useState(true);

  // Estado da Sessão em Tempo Real
  const [connState, setConnState] = useState('idle'); // idle | connecting | active | reconnecting | ending
  const [tutorPhase, setTutorPhase] = useState('listening'); // listening | thinking | speaking
  const [activeToolLabel, setActiveToolLabel] = useState('');
  const [micMuted, setMicMuted] = useState(false);
  const [micVolume, setMicVolume] = useState(0);
  const [screenActive, setScreenActive] = useState(false);
  const [elapsedSec, setElapsedSec] = useState(0);
  const [idleWarning, setIdleWarning] = useState(false);
  const [limits, setLimits] = useState({ maxSeconds: 1200, warnRemainingSeconds: 120, idleSeconds: 180 });
  const [liveUsage, setLiveUsage] = useState({
    promptTokens: 0,
    responseTokens: 0,
    totalTokens: 0,
    audioInputSeconds: 0,
    audioOutputSeconds: 0,
    framesEnviados: 0,
    toolCalls: 0,
  });
  const [transcript, setTranscript] = useState([]);
  const [quickText, setQuickText] = useState('');
  const [sessionError, setSessionError] = useState('');
  const [activeBancaProfile, setActiveBancaProfile] = useState(null);

  // Refs assíncronas para WebSocket, WebAudio e timers sem stale closures
  const liveSessionRef = useRef(null);
  const sessionIdRef = useRef(null);
  const resumptionHandleRef = useRef('');
  const micRef = useRef(null);
  const playerRef = useRef(null);
  const screenRef = useRef(null);
  const screenVideoPreviewRef = useRef(null);
  const transcriptEndRef = useRef(null);
  const cancelledToolIdsRef = useRef(new Set());
  const isEndingRef = useRef(false);
  const reconnectAttemptsRef = useRef(0);
  const lastInteractionAtRef = useRef(Date.now());
  const elapsedSecRef = useRef(0);
  const lastPromptTokensRef = useRef(0);
  const usageRef = useRef({
    promptTokens: 0,
    responseTokens: 0,
    totalTokens: 0,
    audioInputSeconds: 0,
    audioOutputSeconds: 0,
    framesEnviados: 0,
  });
  const transcriptRef = useRef([]);
  const activeContextRef = useRef({ banca, cargo, disciplina: '', topico: '', modo, materialId: '' });

  // Extrai disciplinas e tópicos do Conteúdo Verticalizado + Provas do concurso
  const conteudoNorm = useMemo(() => normalizeConteudo(concurso.conteudoProgramatico), [concurso.conteudoProgramatico]);

  const cargoOptions = useMemo(() => {
    const fromConcurso = (concurso.cargos || []).map((c) => c?.nome).filter(Boolean);
    const fromConteudo = (conteudoNorm.cargos || []).map((c) => c.cargo).filter(Boolean);
    return [...new Set([...fromConcurso, ...fromConteudo])];
  }, [concurso.cargos, conteudoNorm.cargos]);

  const disciplinasMap = useMemo(() => {
    const map = new Map();
    const targetCargos = conteudoNorm.cargos.filter(
      (cg) => !cargo || conteudoNorm.cargos.length === 1 || cg.cargo === cargo,
    );
    const sourceCargos = targetCargos.length ? targetCargos : conteudoNorm.cargos;

    for (const cg of sourceCargos) {
      for (const d of cg.disciplinas || []) {
        if (!d.nome) continue;
        const list = map.get(d.nome) || [];
        for (const t of d.topicos || []) {
          if (t.texto && !list.some((x) => x.texto === t.texto)) {
            list.push({ texto: t.texto, estudado: Boolean(t.estudado) });
          }
        }
        map.set(d.nome, list);
      }
    }

    for (const p of concurso.provas || []) {
      for (const d of p.disciplinas || []) {
        if (d.nome && !map.has(d.nome)) {
          map.set(d.nome, []);
        }
      }
    }
    return map;
  }, [conteudoNorm.cargos, concurso.provas, cargo]);

  const disciplinaOptions = useMemo(() => [...disciplinasMap.keys()], [disciplinasMap]);
  const topicoOptions = useMemo(() => disciplinasMap.get(disciplina) || [], [disciplinasMap, disciplina]);

  const effectiveDisciplina = disciplina === '__custom__' ? customDisciplina.trim() : disciplina.trim();
  const effectiveTopico =
    topico === '__custom__'
      ? customTopico.trim()
      : topico === '__geral__'
        ? `Visão geral e pontos de alta incidência em ${effectiveDisciplina || 'disciplina'}`
        : topico.trim();

  useEffect(() => {
    activeContextRef.current = {
      banca,
      cargo,
      disciplina: effectiveDisciplina,
      topico: effectiveTopico,
      modo,
      materialId: activeMaterialId || '',
    };
  }, [banca, cargo, effectiveDisciplina, effectiveTopico, modo, activeMaterialId]);

  // Inicializa seletores padrão ao abrir o concurso
  useEffect(() => {
    setBanca(resolveBancaId(concurso.banca || 'CEBRASPE'));
    const firstCargo = concurso.cargos?.[0]?.nome || concurso.cargoInteresse || '';
    setCargo(firstCargo);
  }, [concurso.id, concurso.banca, concurso.cargoInteresse, concurso.cargos]);

  useEffect(() => {
    if (disciplinaOptions.length > 0 && (!disciplina || (!disciplinaOptions.includes(disciplina) && disciplina !== '__custom__'))) {
      setDisciplina(disciplinaOptions[0]);
    } else if (disciplinaOptions.length === 0 && !disciplina) {
      setDisciplina('__custom__');
    }
  }, [disciplinaOptions, disciplina]);

  useEffect(() => {
    if (disciplina === '__custom__') {
      setTopico('__custom__');
      return;
    }
    if (topicoOptions.length > 0) {
      const firstPending = topicoOptions.find((t) => !t.estudado) || topicoOptions[0];
      if (!topico || (!topicoOptions.some((t) => t.texto === topico) && topico !== '__geral__' && topico !== '__custom__')) {
        setTopico(firstPending.texto);
      }
    } else if (topico !== '__custom__') {
      setTopico('__geral__');
    }
  }, [disciplina, topicoOptions]); // eslint-disable-line react-hooks/exhaustive-deps

  const currentBancaProfile = useMemo(
    () => activeBancaProfile || consultarPerfilBanca({ banca, disciplina: effectiveDisciplina, topico: effectiveTopico }),
    [activeBancaProfile, banca, effectiveDisciplina, effectiveTopico],
  );

  const loadOverview = useCallback(async () => {
    setLoadingOverview(true);
    try {
      const r = await api.liveOverview(concurso.id);
      setLiveCfg(r.liveConfig || null);
      setFlashcards(r.flashcards || []);
      setAvaliacoes(r.avaliacoes || []);
      setSessions(r.sessions || []);
      setUsageStats(r.usage || null);
      const mats = r.materiais || [];
      setMateriais(mats);
      if (mats.length > 0) {
        setActiveMaterialId((prev) => (prev && mats.some((m) => m.id === prev) ? prev : mats[0].id));
      }
    } catch (e) {
      toast(e.message, { type: 'error' });
    } finally {
      setLoadingOverview(false);
    }
  }, [concurso.id, toast]);

  useEffect(() => {
    loadOverview();
  }, [loadOverview]);

  // Auto-scroll suave na transcrição
  useEffect(() => {
    transcriptEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }, [transcript]);

  // Conecta o stream de vídeo ao elemento <video> de preview quando compartilhamento de tela estiver ativo
  useEffect(() => {
    if (screenActive && screenRef.current?.stream && screenVideoPreviewRef.current) {
      screenVideoPreviewRef.current.srcObject = screenRef.current.stream;
      screenVideoPreviewRef.current.play().catch(() => {});
    }
  }, [screenActive]);

  const appendOrMergeTranscript = useCallback((role, text, { interim = false, finalize = false } = {}) => {
    const clean = String(text || '');
    if (!clean.trim() && !finalize) return;

    setTranscript((prev) => {
      const next = [...prev];
      // Procura a última bolha em aberto do mesmo papel (user ou tutor)
      let openIdx = -1;
      for (let i = next.length - 1; i >= 0; i--) {
        if (next[i].role === 'tool' || next[i].role === 'system') continue;
        if (next[i].role === role && !next[i].finalized) {
          openIdx = i;
        }
        break;
      }

      if (openIdx >= 0) {
        const cur = next[openIdx];
        let updatedText = cur.text;
        if (clean) {
          if (interim) {
            updatedText = clean;
          } else if (cur.wasInterim) {
            updatedText = clean;
          } else {
            const needsSpace = updatedText && !/\s$/.test(updatedText) && !/^[\s.,!?;:]/.test(clean);
            updatedText = `${updatedText}${needsSpace ? ' ' : ''}${clean}`;
          }
        }
        next[openIdx] = {
          ...cur,
          text: updatedText,
          wasInterim: interim,
          finalized: finalize ? true : cur.finalized,
        };
      } else if (clean.trim()) {
        next.push({
          id: `${role}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role,
          text: clean,
          wasInterim: interim,
          finalized: finalize,
          ts: new Date().toISOString(),
        });
      }

      transcriptRef.current = next;
      return next;
    });
  }, []);

  const finalizeOpenTurn = useCallback((role) => {
    setTranscript((prev) => {
      let changed = false;
      const next = prev.map((item) => {
        if ((!role || item.role === role) && !item.finalized && (item.role === 'user' || item.role === 'tutor')) {
          changed = true;
          return { ...item, finalized: true, wasInterim: false };
        }
        return item;
      });
      if (changed) transcriptRef.current = next;
      return changed ? next : prev;
    });
  }, []);

  const pushSystemEvent = useCallback((text, kind = 'system') => {
    setTranscript((prev) => {
      const next = [
        ...prev,
        {
          id: `${kind}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          role: kind,
          text,
          finalized: true,
          ts: new Date().toISOString(),
        },
      ];
      transcriptRef.current = next;
      return next;
    });
  }, []);

  const cleanupMediaAndSocket = useCallback(async () => {
    const mic = micRef.current;
    micRef.current = null;
    if (mic) await mic.stop().catch(() => {});

    const scr = screenRef.current;
    screenRef.current = null;
    if (scr) scr.stop();
    setScreenActive(false);

    const player = playerRef.current;
    playerRef.current = null;
    if (player) await player.destroy().catch(() => {});

    const ws = liveSessionRef.current;
    liveSessionRef.current = null;
    if (ws) {
      try { ws.close(); } catch { /* ignore */ }
    }
    setMicVolume(0);
    setActiveToolLabel('');
  }, []);

  const endSession = useCallback(async (motivo = 'manual') => {
    if (isEndingRef.current) return;
    isEndingRef.current = true;
    setConnState('ending');

    await cleanupMediaAndSocket();

    const sid = sessionIdRef.current;
    sessionIdRef.current = null;
    resumptionHandleRef.current = '';

    if (sid) {
      try {
        const dialogOnly = transcriptRef.current.filter((t) => (t.role === 'user' || t.role === 'tutor') && t.text?.trim());
        const res = await api.endLiveSession(sid, {
          motivo,
          duracaoSegundos: elapsedSecRef.current,
          usage: usageRef.current,
          transcricao: dialogOnly,
          salvarTranscricao,
        });
        if (res?.session) {
          setLastEndedSummary(res.session);
          setSessions((prev) => [res.session, ...prev.filter((x) => x.id !== res.session.id)]);
        }
        if (res?.usageStats) setUsageStats(res.usageStats);
        toast(
          motivo === 'tempo_limite'
            ? 'Sessão encerrada ao atingir o limite máximo configurado. Resumo salvo!'
            : motivo === 'inatividade'
              ? 'Sessão encerrada automaticamente por inatividade prolongada.'
              : 'Sessão finalizada e resumo estruturado registrado!',
          { title: 'Aprendizado Supervisionado' },
        );
      } catch (e) {
        toast(`Sessão encerrada localmente (${e.message}).`, { type: 'warning' });
      }
    }

    setConnState('idle');
    setIdleWarning(false);
    setActiveBancaProfile(null);
    isEndingRef.current = false;
  }, [cleanupMediaAndSocket, salvarTranscricao, toast]);

  // Cronômetro de duração da sessão e encerramento automático por limite ou inatividade (RNF02)
  useEffect(() => {
    if (connState !== 'active' && connState !== 'reconnecting') return undefined;
    const timer = setInterval(() => {
      elapsedSecRef.current += 1;
      const nextElapsed = elapsedSecRef.current;
      setElapsedSec(nextElapsed);

      if (nextElapsed >= limits.maxSeconds) {
        endSession('tempo_limite');
        return;
      }

      const idleForSec = (Date.now() - lastInteractionAtRef.current) / 1000;
      if (idleForSec >= limits.idleSeconds) {
        endSession('inatividade');
      } else if (idleForSec >= Math.max(30, limits.idleSeconds - 30)) {
        setIdleWarning(true);
      } else {
        setIdleWarning(false);
      }
    }, 1000);
    return () => clearInterval(timer);
  }, [connState, limits.maxSeconds, limits.idleSeconds, endSession]);

  // Limpeza garantida ao desmontar a aba
  useEffect(() => () => {
    isEndingRef.current = true;
    cleanupMediaAndSocket();
  }, [cleanupMediaAndSocket]);

  // Processamento de todas as mensagens WebSocket da Gemini Live API
  const handleServerMessage = useCallback(async (message) => {
    lastInteractionAtRef.current = Date.now();

    // 1. Atualização de handle para reconexão transparente (RF03)
    if (message.sessionResumptionUpdate?.newHandle) {
      resumptionHandleRef.current = message.sessionResumptionUpdate.newHandle;
    }

    // 2. Telemetria de consumo de tokens (RNF02 / Critério 5)
    if (message.usageMetadata) {
      const pCount = Number(message.usageMetadata.promptTokenCount) || 0;
      const rCount = Number(message.usageMetadata.responseTokenCount) || 0;
      const pDelta = pCount > lastPromptTokensRef.current ? pCount - lastPromptTokensRef.current : pCount;
      if (pCount > 0) lastPromptTokensRef.current = pCount;

      usageRef.current = {
        ...usageRef.current,
        promptTokens: usageRef.current.promptTokens + pDelta,
        responseTokens: usageRef.current.responseTokens + rCount,
        totalTokens: usageRef.current.promptTokens + pDelta + usageRef.current.responseTokens + rCount,
      };
      setLiveUsage((prev) => ({
        ...prev,
        promptTokens: usageRef.current.promptTokens,
        responseTokens: usageRef.current.responseTokens,
        totalTokens: usageRef.current.totalTokens,
      }));
    }

    // 3. Acompanhamento de raciocínio assíncrono (Gemini 3.8 Live Extended Thinking)
    if (message.interactionStatus === 'IN_PROGRESS' && !playerRef.current?.isPlaying()) {
      setTutorPhase('thinking');
    } else if (message.interactionStatus === 'IDLE' && !playerRef.current?.isPlaying()) {
      setTutorPhase('listening');
    }

    // 4. Processamento completo de todos os parts de áudio, transcrição e interrupção (RF04 / RF05)
    const content = message.serverContent;
    if (content) {
      if (content.interrupted) {
        playerRef.current?.interrupt();
        finalizeOpenTurn('tutor');
        setTutorPhase('listening');
      }

      if (content.modelTurn?.parts?.length) {
        for (const part of content.modelTurn.parts) {
          if (part.inlineData?.data) {
            const mime = part.inlineData.mimeType || 'audio/pcm';
            if (mime.startsWith('audio/')) {
              const dur = playerRef.current?.enqueueBase64Pcm(part.inlineData.data) || 0;
              usageRef.current.audioOutputSeconds = Math.round((usageRef.current.audioOutputSeconds + dur) * 10) / 10;
              setLiveUsage((prev) => ({ ...prev, audioOutputSeconds: Math.round(usageRef.current.audioOutputSeconds) }));
            }
          }
        }
      }

      if (content.interimInputTranscription?.text) {
        appendOrMergeTranscript('user', content.interimInputTranscription.text, { interim: true });
      }
      if (content.inputTranscription?.text) {
        appendOrMergeTranscript('user', content.inputTranscription.text, {
          interim: false,
          finalize: Boolean(content.inputTranscription.finished),
        });
      }
      if (content.outputTranscription?.text) {
        finalizeOpenTurn('user');
        appendOrMergeTranscript('tutor', content.outputTranscription.text, {
          interim: false,
          finalize: Boolean(content.outputTranscription.finished),
        });
      }
      if (content.turnComplete || content.generationComplete) {
        finalizeOpenTurn('tutor');
        if (!playerRef.current?.isPlaying() && message.interactionStatus !== 'IN_PROGRESS') {
          setTutorPhase('listening');
        }
      }
    }

    // 5. Cancelamento de tool calls em caso de barge-in
    if (message.toolCallCancellation?.ids?.length) {
      message.toolCallCancellation.ids.forEach((id) => cancelledToolIdsRef.current.add(id));
    }

    // 6. Execução Assíncrona de Function Calling (RF07, RF08, RF09, RF11)
    if (message.toolCall?.functionCalls?.length) {
      for (const call of message.toolCall.functionCalls) {
        if (!call?.name || cancelledToolIdsRef.current.has(call.id)) continue;
        const friendlyTool = TOOL_LABELS[call.name] || `Executando ${call.name}`;
        setActiveToolLabel(friendlyTool);
        setTutorPhase('thinking');
        pushSystemEvent(`${friendlyTool}…`, 'tool');

        (async () => {
          try {
            const res = await api.execLiveTool({
              sessionId: sessionIdRef.current,
              concursoId: concurso.id,
              toolName: call.name,
              args: call.args || {},
              context: activeContextRef.current,
            });

            setLiveUsage((prev) => ({ ...prev, toolCalls: prev.toolCalls + 1 }));

            const effect = res?.sideEffect;
            if (effect?.type === 'flashcard_criado' && effect.flashcard) {
              setFlashcards((prev) => [effect.flashcard, ...prev.filter((f) => f.id !== effect.flashcard.id)]);
              setNewCardIds((prev) => new Set([...prev, effect.flashcard.id]));
              toast(`Flashcard salvo: "${effect.flashcard.tagAssunto}"`, { title: 'Novo flashcard via IA' });
            } else if (effect?.type === 'avaliacao_registrada' && effect.avaliacao) {
              setAvaliacoes((prev) => [
                effect.avaliacao,
                ...prev.filter((a) => a.id !== effect.avaliacao.id),
              ]);
              if (effect.concursoAtualizado) {
                onConcursoUpdated?.();
              }
              toast(`Domínio registrado: ${effect.avaliacao.nivelDominio}% em "${effect.avaliacao.topico}"`);
            } else if (effect?.type === 'perfil_banca' && effect.bancaProfile) {
              setActiveBancaProfile(effect.bancaProfile);
            } else if (effect?.type === 'recurso_visual_projetado' && effect.visual) {
              if (effect.material) {
                setMateriais((prev) => [
                  effect.material,
                  ...prev.filter((m) => m.id !== effect.material.id),
                ]);
                setActiveMaterialId(effect.material.id);
              }
              setProjectedVisualId(effect.visual.id);
              toast(`Professor abriu no Quadro Visual: "${effect.visual.titulo}"`, { title: 'Quadro Visual Ao Vivo' });
            } else if (effect?.type === 'questao_projetada' && effect.questao) {
              if (effect.material) {
                setMateriais((prev) => [
                  effect.material,
                  ...prev.filter((m) => m.id !== effect.material.id),
                ]);
                setActiveMaterialId(effect.material.id);
              }
              setProjectedQuestionId(effect.questao.id);
              toast('Professor projetou uma nova questão estilo banca no seu quadro!', { title: 'Hora de praticar' });
            }

            if (!cancelledToolIdsRef.current.has(call.id) && liveSessionRef.current) {
              liveSessionRef.current.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: res?.result || { ok: true },
                  },
                ],
              });
            }
          } catch (err) {
            if (!cancelledToolIdsRef.current.has(call.id) && liveSessionRef.current) {
              liveSessionRef.current.sendToolResponse({
                functionResponses: [
                  {
                    id: call.id,
                    name: call.name,
                    response: { ok: false, erro: err.message },
                  },
                ],
              });
            }
          } finally {
            setActiveToolLabel('');
          }
        })();
      }
    }
  }, [appendOrMergeTranscript, concurso.id, finalizeOpenTurn, onConcursoUpdated, pushSystemEvent, toast]);

  // Conexão WebSocket usando Ephemeral Token v1alpha + reconexão automática (RF02 / RF03)
  const connectLiveSocket = useCallback(async ({ isReconnect = false } = {}) => {
    const ctx = activeContextRef.current;
    const sessionData = await api.startLiveSession({
      concursoId: concurso.id,
      banca: ctx.banca,
      cargo: ctx.cargo,
      disciplina: ctx.disciplina,
      topico: ctx.topico,
      modo: ctx.modo,
      materialId: ctx.materialId || undefined,
      sessionId: isReconnect ? sessionIdRef.current : undefined,
      resumptionHandle: isReconnect ? resumptionHandleRef.current : undefined,
    });

    sessionIdRef.current = sessionData.sessionId;
    setActiveBancaProfile(sessionData.bancaProfile);
    if (sessionData.limits) setLimits(sessionData.limits);

    const ai = new GoogleGenAI({
      apiKey: sessionData.ephemeralToken,
      httpOptions: { apiVersion: sessionData.apiVersion || 'v1alpha' },
    });

    const liveSession = await ai.live.connect({
      model: sessionData.model,
      config: sessionData.connectConfig,
      callbacks: {
        onopen: () => {
          reconnectAttemptsRef.current = 0;
          setConnState('active');
          setTutorPhase('listening');
        },
        onmessage: (msg) => {
          handleServerMessage(msg);
        },
        onerror: (err) => {
          console.warn('[Gemini Live WebSocket error]', err);
        },
        onclose: () => {
          if (isEndingRef.current) return;
          liveSessionRef.current = null;
          if (reconnectAttemptsRef.current < 3 && sessionIdRef.current) {
            reconnectAttemptsRef.current += 1;
            const attempt = reconnectAttemptsRef.current;
            setConnState('reconnecting');
            pushSystemEvent(`Oscilação na conexão — reconectando automaticamente (tentativa ${attempt}/3)…`);
            setTimeout(() => {
              if (isEndingRef.current) return;
              connectLiveSocket({ isReconnect: true }).catch(() => {
                if (attempt >= 3 && !isEndingRef.current) {
                  pushSystemEvent('Não foi possível restabelecer a conexão. Seu resumo e flashcards até aqui foram preservados.');
                  endSession('queda_rede');
                }
              });
            }, 1300 * attempt);
          } else if (!isEndingRef.current) {
            endSession('queda_rede');
          }
        },
      },
    });

    liveSessionRef.current = liveSession;

    if (!isReconnect && sessionData.initialGreetingPrompt) {
      setTutorPhase('thinking');
      liveSession.sendRealtimeInput({ text: sessionData.initialGreetingPrompt });
    } else if (isReconnect) {
      pushSystemEvent('Conexão restabelecida com sucesso! Você pode continuar falando.');
    }

    return sessionData;
  }, [concurso.id, endSession, handleServerMessage, pushSystemEvent]);

  const toggleScreenShare = useCallback(async () => {
    if (screenRef.current) {
      screenRef.current.stop();
      screenRef.current = null;
      setScreenActive(false);
      pushSystemEvent('Compartilhamento de tela encerrado.');
      return;
    }

    try {
      const capturer = await createScreenCapture({
        onFrame: (base64Jpeg) => {
          if (!liveSessionRef.current || isEndingRef.current) return;
          try {
            liveSessionRef.current.sendRealtimeInput({
              video: { data: base64Jpeg, mimeType: 'image/jpeg' },
            });
            usageRef.current.framesEnviados += 1;
            setLiveUsage((prev) => ({ ...prev, framesEnviados: usageRef.current.framesEnviados }));
          } catch { /* ignore transient closed state */ }
        },
        onEnded: () => {
          screenRef.current = null;
          setScreenActive(false);
          pushSystemEvent('Compartilhamento de tela finalizado pelo navegador.');
        },
      });
      screenRef.current = capturer;
      setScreenActive(true);
      lastInteractionAtRef.current = Date.now();
      pushSystemEvent('Compartilhamento de tela ativo (captura inteligente JPEG 1 FPS).');
    } catch (e) {
      if (!/Permission denied|NotAllowedError|AbortError/i.test(e?.name || e?.message || '')) {
        toast(e.message || 'Não foi possível capturar a tela.', { type: 'warning' });
      }
    }
  }, [pushSystemEvent, toast]);

  const startSession = async () => {
    setSessionError('');
    if (!banca) return setSessionError('Selecione a Banca Examinadora.');
    if (!effectiveDisciplina) return setSessionError('Informe ou selecione a Disciplina.');
    if (!effectiveTopico) return setSessionError('Informe ou selecione o Tópico de estudo.');

    isEndingRef.current = false;
    reconnectAttemptsRef.current = 0;
    cancelledToolIdsRef.current = new Set();
    resumptionHandleRef.current = '';
    elapsedSecRef.current = 0;
    lastPromptTokensRef.current = 0;
    lastInteractionAtRef.current = Date.now();
    usageRef.current = {
      promptTokens: 0,
      responseTokens: 0,
      totalTokens: 0,
      audioInputSeconds: 0,
      audioOutputSeconds: 0,
      framesEnviados: 0,
    };
    transcriptRef.current = [];

    setElapsedSec(0);
    setLiveUsage({
      promptTokens: 0,
      responseTokens: 0,
      totalTokens: 0,
      audioInputSeconds: 0,
      audioOutputSeconds: 0,
      framesEnviados: 0,
      toolCalls: 0,
    });
    setTranscript([]);
    setLastEndedSummary(null);
    setMicMuted(false);
    setIdleWarning(false);
    setConnState('connecting');

    try {
      // 1. Inicializa reprodutor PCM 24 kHz aproveitando o gesto do usuário (Safari / Chrome autoplay policy)
      const player = createPcmPlayer({
        onSpeakingChange: (isSpeaking) => {
          setTutorPhase(isSpeaking ? 'speaking' : 'listening');
        },
      });
      await player.resume();
      playerRef.current = player;

      // 2. Inicializa captura de microfone PCM 16 kHz via AudioWorklet
      const mic = await createMicCapture({
        onVolume: (v) => setMicVolume(v),
        onChunk: (base64Pcm, { rms, durationSec }) => {
          if (!liveSessionRef.current || isEndingRef.current) return;
          if (rms > 0.025) lastInteractionAtRef.current = Date.now();
          try {
            liveSessionRef.current.sendRealtimeInput({
              audio: { data: base64Pcm, mimeType: 'audio/pcm;rate=16000' },
            });
            usageRef.current.audioInputSeconds += durationSec;
            if (Math.floor(usageRef.current.audioInputSeconds) !== Math.floor(usageRef.current.audioInputSeconds - durationSec)) {
              setLiveUsage((prev) => ({
                ...prev,
                audioInputSeconds: Math.floor(usageRef.current.audioInputSeconds),
              }));
            }
          } catch { /* ignore transient socket close */ }
        },
        onError: (err) => toast(err.message, { type: 'error' }),
      });
      micRef.current = mic;

      // 3. Estabelece sessão WebSocket com Ephemeral Token
      await connectLiveSocket({ isReconnect: false });

      // 4. Se o modo selecionado for Resolução Guiada (Tela), solicita compartilhamento de tela
      const selectedMode = MODOS_ESTUDO.find((m) => m.id === modo);
      if (selectedMode?.usaTela && isScreenShareSupported()) {
        await toggleScreenShare();
      }
    } catch (e) {
      await cleanupMediaAndSocket();
      sessionIdRef.current = null;
      setConnState('idle');
      setSessionError(e.message || 'Falha ao iniciar sessão na Gemini Live API.');
    }
  };

  const toggleMute = () => {
    if (!micRef.current) return;
    const next = !micMuted;
    micRef.current.setMuted(next);
    setMicMuted(next);
    if (next && liveSessionRef.current) {
      // Hybrid VAD best practice: sinaliza fim do fluxo de áudio ao pausar microfone
      try {
        liveSessionRef.current.sendRealtimeInput({ audioStreamEnd: true });
      } catch { /* ignore */ }
    } else {
      lastInteractionAtRef.current = Date.now();
    }
  };

  // Troca dinâmica de Banca Examinadora no meio da sessão ativa (Critério de Aceite 6)
  const handleBancaChange = async (nextBancaId) => {
    setBanca(nextBancaId);
    if (connState !== 'active' || !liveSessionRef.current) return;

    try {
      setTutorPhase('thinking');
      const updated = await api.updateLiveContext({
        sessionId: sessionIdRef.current,
        concursoId: concurso.id,
        banca: nextBancaId,
        cargo,
        disciplina: effectiveDisciplina,
        topico: effectiveTopico,
        modo,
        materialId: activeMaterialId || undefined,
      });
      setActiveBancaProfile(updated.bancaProfile);
      playerRef.current?.interrupt();

      try {
        liveSessionRef.current.sendContextUpdate({
          systemInstruction: updated.systemInstruction,
        });
      } catch { /* fallback via steering prompt abaixo */ }

      liveSessionRef.current.sendRealtimeInput({
        text: updated.steeringPrompt,
      });
      pushSystemEvent(`Banca examinadora alterada ao vivo para ${updated.bancaProfile.nome} (${updated.bancaProfile.sigla}).`);
      toast(`Tutor recalibrado em tempo real para o perfil da banca ${updated.bancaProfile.sigla}!`);
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  };

  const sendTextTurn = (e) => {
    e?.preventDefault();
    const txt = quickText.trim();
    if (!txt || !liveSessionRef.current || connState !== 'active') return;
    setQuickText('');
    lastInteractionAtRef.current = Date.now();
    playerRef.current?.interrupt();
    finalizeOpenTurn('user');
    appendOrMergeTranscript('user', txt, { interim: false, finalize: true });
    setTutorPhase('thinking');
    liveSessionRef.current.sendRealtimeInput({ text: txt });
  };

  const quickEnableWithStandardGemini = async () => {
    try {
      await api.saveConfig({ geminiLiveUseGeminiKey: true });
      await reloadGlobalConfig();
      await loadOverview();
      toast('Gemini Live API ativada reutilizando sua chave do Google Gemini!');
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  };

  const handleReviewFlashcard = async (id) => {
    try {
      const updated = await api.updateFlashcard(id, { registrarRevisao: true });
      setFlashcards((prev) => prev.map((c) => (c.id === id ? updated : c)));
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  };

  const handleDeleteFlashcard = async (id) => {
    try {
      await api.deleteFlashcard(id);
      setFlashcards((prev) => prev.filter((c) => c.id !== id));
      toast('Flashcard removido.');
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  };

  const handleManualCreateFlashcard = async (payload) => {
    const created = await api.createFlashcard({ ...payload, concursoId: concurso.id });
    setFlashcards((prev) => [created, ...prev]);
    toast('Flashcard adicionado ao seu caderno!');
  };

  const handleMaterialCreatedOrUpdated = useCallback((mat) => {
    setMateriais((prev) => [mat, ...prev.filter((m) => m.id !== mat.id)]);
  }, []);

  const handleMaterialDeleted = useCallback((deletedId) => {
    setMateriais((prev) => {
      const next = prev.filter((m) => m.id !== deletedId);
      setActiveMaterialId((cur) => (cur === deletedId ? (next[0]?.id || '') : cur));
      return next;
    });
  }, []);

  const handleFlashcardsAddedFromMaterial = useCallback((cards = []) => {
    if (!cards.length) return;
    setFlashcards((prev) => {
      const ids = new Set(cards.map((c) => c.id));
      return [...cards, ...prev.filter((p) => !ids.has(p.id))];
    });
    setNewCardIds((prev) => new Set([...prev, ...cards.map((c) => c.id)]));
  }, []);

  const handleAvaliacaoFromMaterial = useCallback((avaliacao, concursoAtualizado) => {
    setAvaliacoes((prev) => [avaliacao, ...prev.filter((a) => a.id !== avaliacao.id)]);
    if (concursoAtualizado) onConcursoUpdated?.();
  }, [onConcursoUpdated]);

  const handleSaveSummaryToNotes = useCallback(async (summaryText) => {
    try {
      const prefix = concurso.anotacoes?.trim() ? `${concurso.anotacoes.trim()}\n\n---\n\n` : '';
      await api.updateConcurso(concurso.id, { anotacoes: `${prefix}${summaryText}` });
      onConcursoUpdated?.();
      toast('Resumo salvo nas Anotações Gerais do concurso!');
    } catch (e) {
      toast(e.message, { type: 'error' });
    }
  }, [concurso.anotacoes, concurso.id, onConcursoUpdated, toast]);

  if (loadingOverview) {
    return <div className="page-loading"><Spinner size={26} label="Carregando Aprendizado Supervisionado…" /></div>;
  }

  const isLiveConfigured = Boolean(liveCfg?.disponivel || config?.geminiLive?.disponivel);
  const canQuickShareGemini = Boolean(!isLiveConfigured && (liveCfg?.canShareGeminiKey || config?.providers?.gemini?.disponivel));
  const isSessionRunning = connState === 'connecting' || connState === 'active' || connState === 'reconnecting' || connState === 'ending';
  const remainingSec = Math.max(0, limits.maxSeconds - elapsedSec);
  const isFinalTwoMinutes = isSessionRunning && remainingSec <= limits.warnRemainingSeconds;

  const filteredFlashcards = fcFilter
    ? flashcards.filter(
        (c) =>
          c.disciplina?.toLowerCase().includes(fcFilter.toLowerCase()) ||
          c.tagAssunto?.toLowerCase().includes(fcFilter.toLowerCase()) ||
          c.frente?.toLowerCase().includes(fcFilter.toLowerCase()),
      )
    : flashcards;

  return (
    <div className="lt-tab">
      {/* Banner de configuração da Gemini Live API caso ainda não cadastrada */}
      {!isLiveConfigured && (
        <div className="card callout callout-warning">
          <AlertCircle size={22} />
          <div style={{ flex: 1 }}>
            <strong>Configure a Gemini Live API para iniciar sessões por voz e tela</strong>
            <p>
              Cadastre sua chave no espaço <strong>Gemini Live API</strong> em Configurações. Sua chave principal fica 100% protegida no servidor via tokens efêmeros.
            </p>
            <div className="row gap-sm wrap mt">
              <a className="btn btn-primary btn-sm" href="#/config">
                <Settings size={15} /> Configurar Gemini Live API
              </a>
              {canQuickShareGemini && (
                <button type="button" className="btn btn-outline btn-sm" onClick={quickEnableWithStandardGemini}>
                  <Sparkles size={15} /> Ativar usando minha chave Google Gemini atual
                </button>
              )}
            </div>
          </div>
        </div>
      )}

      {/* Resumo Estruturado recém-encerrado (RF10) */}
      {lastEndedSummary && !isSessionRunning && (
        <section className="card lt-ended-banner">
          <div className="row between wrap gap-sm">
            <div className="row gap-sm wrap">
              <Badge tone="success"><CheckCircle2 size={13} /> Sessão concluída</Badge>
              <strong>
                {lastEndedSummary.banca} · {lastEndedSummary.disciplina} — {lastEndedSummary.topico}
              </strong>
            </div>
            <span className="muted small">
              Duração: {fmtClock(lastEndedSummary.duracaoSegundos)} · {(lastEndedSummary.usage?.totalTokens || 0).toLocaleString('pt-BR')} tokens
            </span>
          </div>
          {lastEndedSummary.resumo?.resumoGeral && (
            <p className="lt-ended-summary-text">{lastEndedSummary.resumo.resumoGeral}</p>
          )}
          <div className="lt-summary-grid">
            {lastEndedSummary.resumo?.pontosFortes?.length > 0 && (
              <div>
                <h4>Pontos fortes demonstrados</h4>
                <ul>{lastEndedSummary.resumo.pontosFortes.map((p, i) => <li key={i}>{p}</li>)}</ul>
              </div>
            )}
            {lastEndedSummary.resumo?.lacunasIdentificadas?.length > 0 && (
              <div>
                <h4>Lacunas identificadas</h4>
                <ul>{lastEndedSummary.resumo.lacunasIdentificadas.map((l, i) => <li key={i}>{l}</li>)}</ul>
              </div>
            )}
          </div>
          {lastEndedSummary.resumo?.proximosPassos && (
            <p className="lt-next-step">
              <strong>Recomendação para o próximo treino:</strong> {lastEndedSummary.resumo.proximosPassos}
            </p>
          )}
        </section>
      )}

      {/* Painel Principal: Configuração da Sessão + Estúdio Multimodal ao Vivo */}
      <section className="card lt-studio">
        <header className="lt-studio-head">
          <div>
            <h2 className="block-title" style={{ marginBottom: '.2rem' }}>
              <Headphones size={20} /> Aprendizado Supervisionado · Tutor Multimodal Live
            </h2>
            <p className="muted small">
              Treino ativo por voz natural com interrupção em tempo real (barge-in), análise socrática de tela e calibração metodológica por banca examinadora.
            </p>
          </div>
          <div className="row gap-sm wrap">
            <span className="status-pill ok">
              <ShieldCheck size={13} /> Token Efêmero Seguro
            </span>
            {liveCfg?.model && (
              <span className="chip">{liveCfg.model}</span>
            )}
          </div>
        </header>

        {/* 1. Escolha do Modo de Operação (Personas — Seção 2 do PRD) */}
        <div className="lt-modes-grid" role="radiogroup" aria-label="Modo de estudo">
          {MODOS_ESTUDO.map((m) => {
            const Icon = MODE_ICONS[m.id] || Mic;
            const active = modo === m.id;
            return (
              <button
                key={m.id}
                type="button"
                role="radio"
                aria-checked={active}
                disabled={isSessionRunning}
                className={`lt-mode-card ${active ? 'active' : ''}`}
                onClick={() => setModo(m.id)}
              >
                <div className="lt-mode-top">
                  <span className="lt-mode-icon"><Icon size={18} /></span>
                  <span className="lt-mode-media">{m.midiaLabel}</span>
                </div>
                <strong>{m.titulo}</strong>
                <span className="muted small">{m.resumo}</span>
              </button>
            );
          })}
        </div>

        {/* 2. Tríade Obrigatória: Banca Examinadora + Disciplina + Tópico/Assunto (RF01 & Seção 3) */}
        <div className="lt-triad-box">
          <div className="lt-banca-bar">
            <span className="field-label">
              Banca Examinadora {isSessionRunning && <Badge tone="primary">Alterável em tempo real</Badge>}
            </span>
            <div className="lt-banca-pills" role="radiogroup" aria-label="Banca Examinadora">
              {BANCA_LIST.map((b) => (
                <button
                  key={b.id}
                  type="button"
                  role="radio"
                  aria-checked={banca === b.id}
                  className={`lt-banca-pill ${banca === b.id ? 'active' : ''}`}
                  onClick={() => handleBancaChange(b.id)}
                >
                  <strong>{b.sigla}</strong>
                </button>
              ))}
            </div>
          </div>

          <div className="grid-form">
            {cargoOptions.length > 1 && (
              <Field label="Cargo de referência" className="span-2">
                <select value={cargo} onChange={(e) => setCargo(e.target.value)} disabled={isSessionRunning}>
                  {cargoOptions.map((c) => <option key={c} value={c}>{c}</option>)}
                </select>
              </Field>
            )}

            <Field label="Disciplina" required className={cargoOptions.length > 1 ? 'span-2' : 'span-2'}>
              {disciplinaOptions.length > 0 ? (
                <select
                  value={disciplina}
                  onChange={(e) => setDisciplina(e.target.value)}
                  disabled={isSessionRunning}
                >
                  {disciplinaOptions.map((d) => (
                    <option key={d} value={d}>{d}</option>
                  ))}
                  <option value="__custom__">+ Outra disciplina (digitar manualmente)…</option>
                </select>
              ) : (
                <input
                  value={customDisciplina}
                  onChange={(e) => { setDisciplina('__custom__'); setCustomDisciplina(e.target.value); }}
                  placeholder="Ex.: Direito Constitucional"
                  disabled={isSessionRunning}
                />
              )}
            </Field>

            {disciplina === '__custom__' && disciplinaOptions.length > 0 && (
              <Field label="Nome da disciplina" required className="span-2">
                <input
                  value={customDisciplina}
                  onChange={(e) => setCustomDisciplina(e.target.value)}
                  placeholder="Ex.: Direito Administrativo"
                  disabled={isSessionRunning}
                />
              </Field>
            )}

            <Field label="Tópico / Assunto do Edital" required className="span-2">
              {disciplina !== '__custom__' && topicoOptions.length > 0 ? (
                <select
                  value={topico}
                  onChange={(e) => setTopico(e.target.value)}
                  disabled={isSessionRunning}
                >
                  <option value="__geral__">⚡ Visão geral / bateria mista da disciplina</option>
                  {topicoOptions.map((t) => (
                    <option key={t.texto} value={t.texto}>
                      {t.estudado ? '✓ ' : '• '}{t.texto.length > 95 ? `${t.texto.slice(0, 95)}…` : t.texto}
                    </option>
                  ))}
                  <option value="__custom__">+ Digitar tópico específico…</option>
                </select>
              ) : (
                <input
                  value={customTopico}
                  onChange={(e) => { setTopico('__custom__'); setCustomTopico(e.target.value); }}
                  placeholder="Ex.: Controle de Constitucionalidade"
                  disabled={isSessionRunning}
                />
              )}
            </Field>

            {topico === '__custom__' && disciplina !== '__custom__' && topicoOptions.length > 0 && (
              <Field label="Especifique o tópico ou assunto" required className="span-4">
                <input
                  value={customTopico}
                  onChange={(e) => setCustomTopico(e.target.value)}
                  placeholder="Ex.: Controle Concentrado e Súmula Vinculante 10"
                  disabled={isSessionRunning}
                />
              </Field>
            )}
          </div>

          {/* Matriz de Calibração da Banca Selecionada */}
          <div className="lt-banca-brief">
            <div className="lt-banca-brief-top">
              <div>
                <strong>Calibração ativa — {currentBancaProfile.nome}:</strong>{' '}
                <span>{currentBancaProfile.calibracaoTutor}</span>
              </div>
              <button
                type="button"
                className="link-btn"
                onClick={() => setShowBancaMatrix((v) => !v)}
              >
                {showBancaMatrix ? 'Ocultar matriz' : 'Ver pegadinhas da banca'}
                {showBancaMatrix ? <ChevronUp size={14} /> : <ChevronDown size={14} />}
              </button>
            </div>
            <p className="muted small" style={{ marginTop: '.35rem' }}>
              <strong>Diretriz na tríade:</strong> {currentBancaProfile.diretrizTriade}
            </p>
            {showBancaMatrix && (
              <ul className="lt-traps-list">
                {currentBancaProfile.pegadinhasRecorrentes.map((p, i) => (
                  <li key={i}>{p}</li>
                ))}
              </ul>
            )}
          </div>
        </div>

        {sessionError && (
          <div className="alert alert-error" role="alert">
            <AlertCircle size={18} /> {sessionError}
          </div>
        )}

        {/* 2.5. Sala de Aula Visual & Upload Multi-Arquivo quando no modo Professor Especialista */}
        {modo === 'professor_especialista' && (
          <ProfessorWorkspace
            concurso={concurso}
            banca={banca}
            cargo={cargo}
            disciplina={effectiveDisciplina}
            topico={effectiveTopico}
            materiais={materiais}
            activeMaterialId={activeMaterialId}
            onSelectMaterialId={setActiveMaterialId}
            onMaterialCreatedOrUpdated={handleMaterialCreatedOrUpdated}
            onMaterialDeleted={handleMaterialDeleted}
            onFlashcardsAdded={handleFlashcardsAddedFromMaterial}
            onAvaliacaoRecorded={handleAvaliacaoFromMaterial}
            onSaveSummaryToConcursoNotes={handleSaveSummaryToNotes}
            projectedVisualId={projectedVisualId}
            projectedQuestionId={projectedQuestionId}
            isSessionRunning={isSessionRunning}
          />
        )}

        {/* 3. Barra de Ação Inicial OU Console Ao Vivo */}
        {!isSessionRunning ? (
          <div className="lt-launch-bar">
            <label className="check-inline muted small">
              <input
                type="checkbox"
                checked={salvarTranscricao}
                onChange={(e) => setSalvarTranscricao(e.target.checked)}
              />
              <span>Salvar transcrição textual e resumo estruturado ao encerrar (nenhum áudio/vídeo bruto é armazenado)</span>
            </label>
            <button
              type="button"
              className="btn btn-primary btn-lg"
              disabled={!isLiveConfigured}
              onClick={startSession}
            >
              <Play size={18} />
              {modo === 'professor_especialista'
                ? 'Iniciar aula por voz ao vivo com o Professor'
                : 'Iniciar sessão ao vivo'}
            </button>
          </div>
        ) : (
          <div className="lt-live-console">
            {/* Avisos de limite de tempo (2 minutos finais) e inatividade (RNF02) */}
            {isFinalTwoMinutes && (
              <div className="callout callout-warning compact">
                <Clock size={17} />
                <span>
                  <strong>Atenção:</strong> restam <strong>{fmtClock(remainingSec)}</strong> para o limite máximo desta sessão. O resumo estruturado será salvo automaticamente ao finalizar.
                </span>
              </div>
            )}
            {idleWarning && (
              <div className="callout callout-info compact">
                <AlertTriangle size={17} />
                <span>
                  Silêncio prolongado detectado — fale ou envie uma mensagem para manter a sessão aberta e preservar sua cota.
                </span>
              </div>
            )}

            <div className="lt-console-main">
              {/* Indicador Visual Multimodal ("Ouvindo", "Pensando", "Falando") */}
              <div className="lt-orb-panel">
                <div
                  className={`lt-voice-orb state-${connState} phase-${micMuted ? 'muted' : tutorPhase}`}
                  style={{ '--mic-scale': (1 + micVolume * 0.38).toFixed(3) }}
                >
                  {connState === 'connecting' || connState === 'reconnecting' ? (
                    <Loader2 size={30} className="spin" />
                  ) : micMuted ? (
                    <MicOff size={28} />
                  ) : tutorPhase === 'thinking' ? (
                    <Brain size={28} />
                  ) : tutorPhase === 'speaking' ? (
                    <Headphones size={28} />
                  ) : (
                    <Mic size={28} />
                  )}
                </div>

                <div className="lt-phase-info">
                  <strong className="lt-phase-title">
                    {connState === 'connecting'
                      ? 'Conectando à Gemini Live API…'
                      : connState === 'reconnecting'
                        ? 'Reconectando sessão automaticamente…'
                        : connState === 'ending'
                          ? 'Gerando resumo estruturado…'
                          : micMuted
                            ? 'Microfone pausado'
                            : tutorPhase === 'speaking'
                              ? `Tutor ${currentBancaProfile.sigla} falando…`
                              : tutorPhase === 'thinking'
                                ? (activeToolLabel || 'Pensando…')
                                : 'Ouvindo você…'}
                  </strong>
                  <span className="muted small">
                    {tutorPhase === 'speaking' && !micMuted
                      ? 'Você pode falar a qualquer momento para interromper naturalmente (barge-in).'
                      : 'Recomendado usar fones de ouvido para melhor detecção de voz.'}
                  </span>
                </div>

                {/* Cronômetro e Telemetria em Tempo Real */}
                <div className="lt-live-metrics">
                  <div className={`lt-timer-chip ${isFinalTwoMinutes ? 'warn' : ''}`}>
                    <Clock size={14} />
                    <strong>{fmtClock(elapsedSec)}</strong>
                    <span>/ {fmtClock(limits.maxSeconds)}</span>
                  </div>
                  <div className="lt-metric-pill" title="Consumo acumulado de tokens na sessão">
                    <Activity size={13} /> {liveUsage.totalTokens.toLocaleString('pt-BR')} tok
                  </div>
                  {screenActive && (
                    <div className="lt-metric-pill ok" title="Frames JPEG enviados com detecção de mudança">
                      <Monitor size={13} /> {liveUsage.framesEnviados} frames
                    </div>
                  )}
                </div>
              </div>

              {/* Preview da Tela Compartilhada (quando ativa — RF06) */}
              {screenActive && (
                <div className="lt-screen-preview">
                  <video ref={screenVideoPreviewRef} muted playsInline />
                  <span className="lt-screen-badge">
                    <Monitor size={12} /> Tela compartilhada · 1 FPS inteligente
                  </span>
                </div>
              )}

              {/* Controles de Mídia e Sessão (RF01 / RF04 / RF06) */}
              <div className="lt-controls-row">
                <button
                  type="button"
                  className={`btn ${micMuted ? 'btn-warning-soft' : 'btn-outline'}`}
                  onClick={toggleMute}
                  disabled={connState !== 'active'}
                >
                  {micMuted ? <MicOff size={17} /> : <Mic size={17} />}
                  {micMuted ? 'Retomar microfone' : 'Pausar microfone'}
                </button>

                {isScreenShareSupported() && (
                  <button
                    type="button"
                    className={`btn ${screenActive ? 'btn-primary' : 'btn-outline'}`}
                    onClick={toggleScreenShare}
                    disabled={connState !== 'active'}
                  >
                    {screenActive ? <MonitorOff size={17} /> : <Monitor size={17} />}
                    {screenActive ? 'Parar tela' : 'Compartilhar tela'}
                  </button>
                )}

                <button
                  type="button"
                  className="btn btn-danger"
                  onClick={() => endSession('manual')}
                  disabled={connState === 'ending'}
                >
                  {connState === 'ending' ? <Loader2 size={17} className="spin" /> : <PhoneOff size={17} />}
                  Encerrar e gerar resumo
                </button>
              </div>

              {/* Transcrição Bidirecional em Tempo Real + Feed de Function Calling */}
              <div className="lt-transcript-box" aria-live="polite">
                {transcript.length === 0 ? (
                  <p className="muted small lt-transcript-empty">
                    A transcrição em tempo real da sua fala e das orientações do tutor aparecerá aqui…
                  </p>
                ) : (
                  <ul className="lt-transcript-list">
                    {transcript.map((item) => {
                      if (item.role === 'tool' || item.role === 'system') {
                        return (
                          <li key={item.id} className={`lt-msg-event ${item.role}`}>
                            {item.role === 'tool' ? <Sparkles size={13} /> : <RotateCcw size={13} />}
                            <span>{item.text}</span>
                          </li>
                        );
                      }
                      return (
                        <li
                          key={item.id}
                          className={`lt-msg lt-msg-${item.role} ${item.wasInterim ? 'interim' : ''}`}
                        >
                          <span className="lt-msg-author">
                            {item.role === 'user' ? 'Você' : `Tutor ${currentBancaProfile.sigla}`}
                          </span>
                          <p>{item.text}</p>
                        </li>
                      );
                    })}
                    <div ref={transcriptEndRef} />
                  </ul>
                )}
              </div>

              {/* Entrada opcional de texto complementar durante a chamada de voz */}
              <form className="lt-text-form" onSubmit={sendTextTurn}>
                <input
                  value={quickText}
                  onChange={(e) => setQuickText(e.target.value)}
                  placeholder="Opcional: envie uma mensagem, artigo ou cole uma questão por texto para o tutor…"
                  disabled={connState !== 'active'}
                />
                <button
                  type="submit"
                  className="btn btn-outline btn-sm"
                  disabled={connState !== 'active' || !quickText.trim()}
                >
                  <Send size={15} /> Enviar
                </button>
              </form>
            </div>
          </div>
        )}
      </section>

      {/* Painel de Flashcards Gerados Automaticamente & Revisão (RF08 / Critério 3) */}
      <section className="card lt-section">
        <div className="lt-section-head">
          <div>
            <h3 className="block-title" style={{ marginBottom: '.15rem' }}>
              <Layers size={18} /> Flashcards de Memorização ({flashcards.length})
            </h3>
            <p className="muted small">
              Criados automaticamente pela IA via <em>Function Calling</em> durante suas arguições ou adicionados manualmente. Clique em qualquer cartão para virar.
            </p>
          </div>
          <div className="row gap-sm wrap">
            {flashcards.length > 3 && (
              <input
                className="cv-inline-input"
                value={fcFilter}
                onChange={(e) => setFcFilter(e.target.value)}
                placeholder="Filtrar flashcards…"
                aria-label="Filtrar flashcards"
              />
            )}
            <button type="button" className="btn btn-outline btn-sm" onClick={() => setShowNewCardModal(true)}>
              <Plus size={15} /> Novo flashcard
            </button>
          </div>
        </div>

        {filteredFlashcards.length === 0 ? (
          <EmptyState icon={Layers} title="Nenhum flashcard neste concurso ainda">
            Durante uma sessão ao vivo, sempre que o tutor identificar uma lacuna conceitual ou pegadinha da banca (ou quando você pedir <em>"crie um flashcard sobre isso"</em>), o cartão aparecerá aqui instantaneamente.
          </EmptyState>
        ) : (
          <div className="lt-flashcards-grid">
            {filteredFlashcards.map((card) => (
              <FlashcardItem
                key={card.id}
                card={card}
                isNew={newCardIds.has(card.id)}
                onReview={handleReviewFlashcard}
                onDelete={handleDeleteFlashcard}
              />
            ))}
          </div>
        )}
      </section>

      {/* Grade Inferior: Domínio por Tópico / Revisão Espaçada (RF09) + Histórico de Sessões & Telemetria (RF10 / RNF02) */}
      <div className="lt-bottom-grid">
        <section className="card lt-section">
          <div className="lt-section-head">
            <div>
              <h3 className="block-title" style={{ marginBottom: '.15rem' }}>
                <Award size={18} /> Domínio por Tópico & Revisão Espaçada
              </h3>
              <p className="muted small">
                Nível de domínio avaliado pelo tutor (0–100%) e agenda de revisão espaçada.
              </p>
            </div>
          </div>

          {avaliacoes.length === 0 ? (
            <p className="muted small">
              Ao concluir uma arguição oral ou bateria rápida, o tutor registra automaticamente seu percentual de domínio e agenda a próxima revisão.
            </p>
          ) : (
            <ul className="lt-aval-list">
              {avaliacoes.map((av) => {
                const dom = Number(av.nivelDominio) || 0;
                const tone = dom >= 75 ? 'success' : dom >= 50 ? 'primary' : 'warning';
                const vencida = av.proximaRevisaoEm && new Date(av.proximaRevisaoEm) <= new Date();
                return (
                  <li key={av.id} className="lt-aval-row">
                    <div className="lt-aval-info">
                      <div className="row gap-sm wrap">
                        <strong>{av.topico}</strong>
                        <Badge tone={tone}>{dom}% domínio</Badge>
                        {vencida && <Badge tone="warning">Revisão hoje</Badge>}
                      </div>
                      <span className="muted small">
                        {av.disciplina}
                        {av.banca ? ` · ${av.banca}` : ''}
                        {(av.acertos || av.erros) ? ` · ${av.acertos || 0}C / ${av.erros || 0}E` : ''}
                        {av.proximaRevisaoEm ? ` · Próxima revisão: ${new Date(av.proximaRevisaoEm).toLocaleDateString('pt-BR')}` : ''}
                      </span>
                      {av.observacao && <p className="muted small">{av.observacao}</p>}
                      <div className="cv-disc-bar" style={{ maxWidth: '100%', marginTop: '.3rem' }}>
                        <span
                          className={dom >= 75 ? 'complete' : ''}
                          style={{ width: `${Math.min(100, dom)}%` }}
                        />
                      </div>
                    </div>
                    {!isSessionRunning && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          if (disciplinaOptions.includes(av.disciplina)) {
                            setDisciplina(av.disciplina);
                          } else {
                            setDisciplina('__custom__');
                            setCustomDisciplina(av.disciplina);
                          }
                          setTopico('__custom__');
                          setCustomTopico(av.topico);
                          window.scrollTo({ top: 0, behavior: 'smooth' });
                        }}
                      >
                        <Target size={14} /> Treinar
                      </button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </section>

        <section className="card lt-section">
          <div className="lt-section-head">
            <div>
              <h3 className="block-title" style={{ marginBottom: '.15rem' }}>
                <BookOpen size={18} /> Histórico de Sessões & Telemetria
              </h3>
              <p className="muted small">
                {usageStats?.totalSessoes
                  ? `${usageStats.totalSessoes} sessão(ões) · ${Math.round((usageStats.totalSegundos || 0) / 60)} min estudados · ${(usageStats.totalTokens || 0).toLocaleString('pt-BR')} tokens`
                  : 'Resumos estruturados, lacunas mapeadas e consumo de tokens por sessão.'}
              </p>
            </div>
          </div>

          {sessions.filter((s) => s.status === 'completed' || s.duracaoSegundos > 0).length === 0 ? (
            <p className="muted small">
              Nenhuma sessão finalizada ainda para este concurso.
            </p>
          ) : (
            <ul className="lt-hist-list">
              {sessions
                .filter((s) => s.status === 'completed' || s.duracaoSegundos > 0)
                .map((s) => <SessionHistoryItem key={s.id} s={s} />)}
            </ul>
          )}
        </section>
      </div>

      <NewFlashcardModal
        open={showNewCardModal}
        onClose={() => setShowNewCardModal(false)}
        defaultBanca={banca}
        defaultDisciplina={effectiveDisciplina}
        defaultTopico={effectiveTopico}
        onCreate={handleManualCreateFlashcard}
      />
    </div>
  );
}

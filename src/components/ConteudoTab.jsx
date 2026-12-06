import { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  FileText,
  FolderPlus,
  Link2,
  Loader2,
  Pencil,
  Plus,
  Search,
  Sparkles,
  Trash2,
  Type,
  UploadCloud,
  AlertCircle,
  AlertTriangle,
  X,
} from 'lucide-react';
import { api, fileToBase64 } from '../lib/api.js';
import { useConfig } from '../lib/configContext.js';
import { fmtDateTime } from '../lib/format.js';
import {
  uid,
  normalizeTextKey,
  normalizeConteudo,
  calcularProgressoDisciplina,
  calcularProgressoCargo,
  calcularProgressoGeral,
  parseTopicosFromText,
  mergeConteudoProgramatico,
  criarConteudoInicial,
} from '../lib/conteudo.js';
import {
  Badge,
  ConfirmDialog,
  EmptyState,
  Field,
  Modal,
  Ring,
  Segmented,
  useDebouncedCallback,
  useToast,
} from './ui.jsx';

const fmtPct = (v) => `${(Number(v || 0) * 100).toFixed(1).replace('.', ',')}%`;
const MAX_MB = 40;

function ImportConteudoModal({ open, onClose, concurso, hasExisting, onImported }) {
  const { config } = useConfig();
  const toast = useToast();
  const fileRef = useRef(null);

  const cargoOptions = useMemo(() => {
    const names = (concurso.cargos || []).map((c) => c?.nome).filter(Boolean);
    if (names.length) return names;
    return (concurso.conteudoProgramatico?.cargos || []).map((c) => c.cargo).filter(Boolean);
  }, [concurso.cargos, concurso.conteudoProgramatico]);

  const [selectedCargos, setSelectedCargos] = useState([]);
  const [extraCargo, setExtraCargo] = useState('');
  const [file, setFile] = useState(null);
  const [url, setUrl] = useState('');
  const [text, setText] = useState('');
  const [showText, setShowText] = useState(false);
  const [drag, setDrag] = useState(false);
  const [modoImport, setModoImport] = useState('manter_progresso');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!open) return;
    setSelectedCargos(cargoOptions);
    setExtraCargo('');
    setFile(null);
    setUrl(concurso.editalUrl || concurso.url || '');
    setText('');
    setShowText(false);
    setModoImport(hasExisting ? 'manter_progresso' : 'substituir');
    setError('');
  }, [open, concurso.id, concurso.editalUrl, concurso.url, cargoOptions, hasExisting]);

  const pickFile = (f) => {
    setError('');
    if (!f) return;
    const okType = f.type === 'application/pdf' || /\.(pdf|txt|html?)$/i.test(f.name);
    if (!okType) return setError('Formato inválido. Envie um arquivo PDF, TXT ou HTML.');
    if (f.size > MAX_MB * 1024 * 1024) return setError(`O arquivo excede o limite de ${MAX_MB} MB.`);
    setFile(f);
  };

  const toggleCargo = (name) => {
    setSelectedCargos((prev) => (prev.includes(name) ? prev.filter((c) => c !== name) : [...prev, name]));
  };

  const submit = async () => {
    setError('');
    if (url.trim()) {
      try {
        new URL(url.trim());
      } catch {
        return setError('Informe uma URL completa, começando com https://');
      }
    }
    if (!file && !url.trim() && text.trim().length < 20) {
      return setError('Envie o arquivo do edital, informe a URL ou cole o conteúdo programático.');
    }

    const cargosTarget = [...selectedCargos];
    if (extraCargo.trim() && !cargosTarget.includes(extraCargo.trim())) {
      cargosTarget.push(extraCargo.trim());
    }
    if (cargoOptions.length > 0 && !cargosTarget.length) {
      return setError('Selecione ao menos um cargo para extrair o conteúdo programático.');
    }

    const disciplinasRef = [...new Set(
      (concurso.provas || []).flatMap((p) => (p.disciplinas || []).map((d) => d.nome)).filter(Boolean),
    )].slice(0, 35);

    setLoading(true);
    try {
      let res;
      if (file && !text.trim()) {
        res = await api.extrairConteudoArquivo(file, {
          url: url.trim() || undefined,
          orgao: concurso.orgao,
          cargos: cargosTarget,
          disciplinasRef,
        });
      } else {
        const payload = {
          url: url.trim() || undefined,
          text: text.trim() || undefined,
          orgao: concurso.orgao,
          cargos: cargosTarget,
          disciplinasRef,
        };
        if (file) {
          payload.fileBase64 = await fileToBase64(file);
          payload.mimeType = file.type || (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'text/plain');
        }
        res = await api.extrairConteudo(payload);
      }

      if (!res?.totalTopicos || !res?.conteudoProgramatico?.cargos?.length) {
        return setError(
          res?.conteudoProgramatico?.observacao ||
            'A IA não encontrou tópicos de conteúdo programático para os cargos informados neste material. Confira o arquivo ou cole o trecho do conteúdo programático.',
        );
      }

      onImported(res.conteudoProgramatico, hasExisting ? modoImport : 'substituir', res);
      toast(
        `${res.totalDisciplinas} disciplina(s) e ${res.totalTopicos} tópico(s) importado(s) com sucesso.`,
        { title: hasExisting ? 'Conteúdo programático atualizado' : 'Conteúdo Verticalizado importado' },
      );
      onClose();
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={() => !loading && onClose()}
      title={hasExisting ? 'Atualizar conteúdo programático via IA' : 'Importar Conteúdo Verticalizado via IA'}
      size="lg"
      footer={
        <>
          <button type="button" className="btn btn-ghost" onClick={onClose} disabled={loading}>
            Cancelar
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={submit}
            disabled={loading || !config?.iaDisponivel}
          >
            {loading ? <Loader2 size={16} className="spin" /> : <Sparkles size={16} />}
            {loading ? 'Processando com IA…' : hasExisting ? 'Processar atualização' : 'Extrair conteúdo verticalizado'}
          </button>
        </>
      }
    >
      {!config?.iaDisponivel && (
        <div className="callout callout-warning compact">
          <AlertCircle size={18} />
          <div>
            <strong>IA não configurada.</strong> Configure sua chave (Gemini, ChatGPT ou Claude) em{' '}
            <a href="#/config">Configurações</a> para importar editais automaticamente.
          </div>
        </div>
      )}

      <div className="cv-import-modal">
        {cargoOptions.length > 0 && (
          <div className="field">
            <span className="field-label">Cargos para extrair o conteúdo programático</span>
            <div className="cv-cargo-checks">
              {cargoOptions.map((nome) => (
                <label key={nome} className="check-inline">
                  <input
                    type="checkbox"
                    checked={selectedCargos.includes(nome)}
                    onChange={() => toggleCargo(nome)}
                    disabled={loading}
                  />
                  <span>{nome}</span>
                </label>
              ))}
            </div>
          </div>
        )}

        <Field
          label={cargoOptions.length > 0 ? 'Outro cargo (opcional)' : 'Cargo de referência (opcional)'}
          hint="Caso queira extrair para outro cargo específico do edital ou retificação."
        >
          <input
            value={extraCargo}
            onChange={(e) => setExtraCargo(e.target.value)}
            placeholder="Ex.: Técnico Judiciário – Área Administrativa"
            disabled={loading}
          />
        </Field>

        <div
          className={`dropzone ${drag ? 'drag' : ''} ${file ? 'has-file' : ''}`}
          style={{ minHeight: file ? '96px' : '140px', padding: '1rem' }}
          onDragOver={(e) => { e.preventDefault(); setDrag(true); }}
          onDragLeave={() => setDrag(false)}
          onDrop={(e) => { e.preventDefault(); setDrag(false); if (!loading) pickFile(e.dataTransfer.files?.[0]); }}
          onClick={() => !file && !loading && fileRef.current?.click()}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => (e.key === 'Enter' || e.key === ' ') && !file && !loading && fileRef.current?.click()}
        >
          <input
            ref={fileRef}
            type="file"
            accept="application/pdf,.pdf,.txt,.html,.htm"
            hidden
            onChange={(e) => pickFile(e.target.files?.[0])}
          />
          {file ? (
            <div className="file-chip">
              <FileText size={20} />
              <div>
                <strong>{file.name}</strong>
                <span className="muted small">{(file.size / 1024 / 1024).toFixed(1)} MB</span>
              </div>
              <button
                type="button"
                className="icon-btn"
                onClick={(e) => { e.stopPropagation(); setFile(null); }}
                aria-label="Remover arquivo"
                disabled={loading}
              >
                <X size={17} />
              </button>
            </div>
          ) : (
            <>
              <span className="dz-icon" style={{ width: 46, height: 46 }}><UploadCloud size={24} /></span>
              <strong>Arraste o edital ou retificação (PDF/TXT/HTML)</strong>
              <span className="muted small">ou clique para selecionar · até {MAX_MB} MB</span>
            </>
          )}
        </div>

        <Field label="Ou informe o link do edital / página">
          <div className="input-icon">
            <Link2 size={16} />
            <input
              type="url"
              value={url}
              onChange={(e) => setUrl(e.target.value)}
              placeholder="https://www.banca.org.br/edital.pdf"
              disabled={loading}
            />
          </div>
        </Field>

        <div>
          <button
            type="button"
            className="link-btn"
            onClick={() => setShowText((s) => !s)}
            aria-expanded={showText}
          >
            <Type size={15} /> Colar texto do conteúdo programático ou retificação{' '}
            <ChevronDown size={15} className={showText ? 'rot' : ''} />
          </button>
          {showText && (
            <textarea
              className="paste-area mt"
              rows={5}
              value={text}
              onChange={(e) => setText(e.target.value)}
              placeholder="Cole aqui o conteúdo programático ou a retificação publicada pela banca…"
              disabled={loading}
            />
          )}
        </div>

        {hasExisting && (
          <div className="field">
            <span className="field-label">Como aplicar ao conteúdo atual?</span>
            <div className="cv-import-modes">
              {[
                {
                  v: 'manter_progresso',
                  t: 'Atualizar mantendo progresso (Recomendado)',
                  d: 'Aplica o novo edital/retificação e preserva automaticamente as marcações dos tópicos já estudados.',
                },
                {
                  v: 'mesclar',
                  t: 'Mesclar novos tópicos',
                  d: 'Mantém intacto o conteúdo atual e apenas acrescenta novas disciplinas ou tópicos novos.',
                },
                {
                  v: 'substituir',
                  t: 'Substituir do zero',
                  d: 'Substitui o conteúdo destes cargos reiniciando o progresso em 0%.',
                },
              ].map((opt) => (
                <label
                  key={opt.v}
                  className={`cv-mode-opt ${modoImport === opt.v ? 'active' : ''}`}
                >
                  <input
                    type="radio"
                    name="cvModoImport"
                    checked={modoImport === opt.v}
                    onChange={() => setModoImport(opt.v)}
                    disabled={loading}
                  />
                  <div>
                    <strong>{opt.t}</strong>
                    <span className="muted small">{opt.d}</span>
                  </div>
                </label>
              ))}
            </div>
          </div>
        )}

        {loading && (
          <div className="callout callout-info compact">
            <Loader2 size={18} className="spin" />
            <p>A IA ({config?.aiProviderShortLabel || 'Gemini'}) está lendo e verticalizando as disciplinas e tópicos. Isso pode levar até 1–2 minutos em editais extensos.</p>
          </div>
        )}

        {error && (
          <div className="alert alert-error" role="alert">
            <AlertCircle size={18} /> {error}
          </div>
        )}
      </div>
    </Modal>
  );
}

function DisciplinaCard({
  disc,
  discIdx,
  totalDiscs,
  editMode,
  filterStatus,
  searchQuery,
  onToggleTopic,
  onToggleAllDisc,
  onRenameDisc,
  onMoveDisc,
  onDeleteDisc,
  onAddTopic,
  onAddBatchTopics,
  onEditTopicText,
  onMoveTopic,
  onDeleteTopic,
}) {
  const [collapsed, setCollapsed] = useState(false);
  const [newTopicText, setNewTopicText] = useState('');
  const [showBatch, setShowBatch] = useState(false);
  const [batchText, setBatchText] = useState('');
  const toast = useToast();

  const prog = calcularProgressoDisciplina(disc);
  const term = normalizeTextKey(searchQuery);
  const discMatchesSearch = !term || normalizeTextKey(disc.nome).includes(term);

  const visibleTopics = useMemo(() => {
    return (disc.topicos || []).filter((t) => {
      if (filterStatus === 'pendentes' && t.estudado) return false;
      if (filterStatus === 'concluidos' && !t.estudado) return false;
      if (term && !discMatchesSearch && !normalizeTextKey(t.texto).includes(term)) return false;
      return true;
    });
  }, [disc.topicos, filterStatus, term, discMatchesSearch]);

  // Quando há filtro ativo e nenhum tópico bate (nem o nome da disciplina), oculta o card
  if (!editMode && (term || filterStatus !== 'todos') && visibleTopics.length === 0) {
    if (!(term && discMatchesSearch && filterStatus === 'todos')) return null;
  }

  const handleAddSingle = () => {
    const clean = newTopicText.trim();
    if (!clean) return;
    onAddTopic(clean);
    setNewTopicText('');
  };

  const handleAddBatch = () => {
    const lines = parseTopicosFromText(batchText, { autoSplit: true });
    if (!lines.length) return toast('Cole ao menos um tópico para adicionar.', { type: 'warning' });
    onAddBatchTopics(lines);
    setBatchText('');
    setShowBatch(false);
    toast(`${lines.length} tópico(s) adicionado(s) em "${disc.nome}".`);
  };

  const pctRounded = Math.round(prog.percentual * 100);

  return (
    <section className={`card cv-disc ${prog.completa ? 'is-complete' : ''}`}>
      <header className="cv-disc-head">
        <button
          type="button"
          className="icon-btn sm cv-collapse-btn"
          onClick={() => setCollapsed((v) => !v)}
          aria-expanded={!collapsed}
          aria-label={collapsed ? `Expandir ${disc.nome}` : `Recolher ${disc.nome}`}
        >
          <ChevronDown size={18} className={collapsed ? '' : 'rot'} />
        </button>

        <div className="cv-disc-title-wrap">
          {editMode ? (
            <input
              className="cv-disc-name-input"
              value={disc.nome}
              onChange={(e) => onRenameDisc(e.target.value)}
              placeholder="Nome da disciplina"
              aria-label="Nome da disciplina"
            />
          ) : (
            <div className="cv-disc-title-row">
              <h3>{disc.nome}</h3>
              {prog.completa && (
                <Badge tone="success">
                  <Check size={12} /> Concluída
                </Badge>
              )}
            </div>
          )}

          <div className="cv-disc-bar-row">
            <div
              className="cv-disc-bar"
              role="progressbar"
              aria-valuenow={pctRounded}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label={`Progresso em ${disc.nome}`}
            >
              <span
                className={prog.completa ? 'complete' : ''}
                style={{ width: `${Math.min(100, prog.percentual * 100)}%` }}
              />
            </div>
            <span className="cv-disc-stats">
              <strong>{fmtPct(prog.percentual)}</strong>
              <span className="muted"> ({prog.concluidos}/{prog.total})</span>
            </span>
          </div>
        </div>

        <div className="cv-disc-actions">
          {!editMode && prog.total > 0 && (
            <button
              type="button"
              className="btn btn-ghost btn-sm"
              onClick={() => onToggleAllDisc(!prog.completa)}
              title={prog.completa ? 'Desmarcar todos os tópicos desta disciplina' : 'Marcar todos os tópicos desta disciplina como concluídos'}
            >
              {prog.completa ? 'Desmarcar todos' : 'Concluir todos'}
            </button>
          )}
          {editMode && (
            <>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => onMoveDisc(-1)}
                disabled={discIdx === 0}
                aria-label="Mover disciplina para cima"
                title="Mover para cima"
              >
                <ChevronUp size={16} />
              </button>
              <button
                type="button"
                className="icon-btn sm"
                onClick={() => onMoveDisc(1)}
                disabled={discIdx === totalDiscs - 1}
                aria-label="Mover disciplina para baixo"
                title="Mover para baixo"
              >
                <ChevronDown size={16} />
              </button>
              <button
                type="button"
                className="icon-btn sm danger"
                onClick={onDeleteDisc}
                aria-label={`Remover disciplina ${disc.nome}`}
                title="Remover disciplina"
              >
                <Trash2 size={16} />
              </button>
            </>
          )}
        </div>
      </header>

      {!collapsed && (
        <div className="cv-disc-body">
          {visibleTopics.length === 0 ? (
            <p className="muted small cv-disc-empty">
              {disc.topicos.length === 0
                ? 'Nenhum tópico cadastrado nesta disciplina ainda.'
                : 'Nenhum tópico corresponde ao filtro atual.'}
            </p>
          ) : (
            <ul className="cv-topic-list">
              {(editMode ? disc.topicos : visibleTopics).map((topico, tIdx) => (
                <li
                  key={topico.id}
                  className={`cv-topic-row ${topico.estudado ? 'done' : ''} ${editMode ? 'editing' : ''}`}
                >
                  <button
                    type="button"
                    role="checkbox"
                    aria-checked={Boolean(topico.estudado)}
                    aria-label={topico.estudado ? `Desmarcar "${topico.texto}"` : `Marcar "${topico.texto}" como estudado`}
                    className={`cv-check ${topico.estudado ? 'checked' : ''}`}
                    onClick={() => onToggleTopic(topico.id)}
                  >
                    {topico.estudado && <Check size={14} strokeWidth={3} />}
                  </button>

                  {editMode ? (
                    <input
                      className="cv-topic-input"
                      value={topico.texto}
                      onChange={(e) => onEditTopicText(topico.id, e.target.value)}
                      placeholder="Descrição do tópico"
                      aria-label="Texto do tópico"
                    />
                  ) : (
                    <span className="cv-topic-text" onClick={() => onToggleTopic(topico.id)}>
                      {topico.texto}
                    </span>
                  )}

                  {editMode && (
                    <div className="cv-topic-edit-btns">
                      <button
                        type="button"
                        className="icon-btn sm"
                        onClick={() => onMoveTopic(tIdx, -1)}
                        disabled={tIdx === 0}
                        aria-label="Mover tópico para cima"
                      >
                        <ChevronUp size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn sm"
                        onClick={() => onMoveTopic(tIdx, 1)}
                        disabled={tIdx === disc.topicos.length - 1}
                        aria-label="Mover tópico para baixo"
                      >
                        <ChevronDown size={15} />
                      </button>
                      <button
                        type="button"
                        className="icon-btn sm danger"
                        onClick={() => onDeleteTopic(topico.id)}
                        aria-label="Remover tópico"
                      >
                        <Trash2 size={15} />
                      </button>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}

          {editMode && (
            <div className="cv-disc-edit-foot">
              <div className="cv-add-row">
                <input
                  value={newTopicText}
                  onChange={(e) => setNewTopicText(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddSingle();
                    }
                  }}
                  placeholder="Adicionar novo tópico (pressione Enter)…"
                  aria-label={`Novo tópico em ${disc.nome}`}
                />
                <button
                  type="button"
                  className="btn btn-outline btn-sm"
                  onClick={handleAddSingle}
                  disabled={!newTopicText.trim()}
                >
                  <Plus size={15} /> Adicionar
                </button>
                <button
                  type="button"
                  className="btn btn-ghost btn-sm"
                  onClick={() => setShowBatch((v) => !v)}
                >
                  <ClipboardPaste size={15} /> Colar lista
                </button>
              </div>

              {showBatch && (
                <div className="cv-batch-box">
                  <textarea
                    rows={4}
                    value={batchText}
                    onChange={(e) => setBatchText(e.target.value)}
                    placeholder="Cole vários tópicos de uma vez (um por linha ou numerados do edital — nós separamos automaticamente em uma linha por tópico)…"
                  />
                  <div className="row gap-sm" style={{ justifyContent: 'flex-end' }}>
                    <button type="button" className="btn btn-ghost btn-sm" onClick={() => setShowBatch(false)}>
                      Cancelar
                    </button>
                    <button
                      type="button"
                      className="btn btn-primary btn-sm"
                      onClick={handleAddBatch}
                      disabled={!batchText.trim()}
                    >
                      <Plus size={15} /> Inserir tópicos
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </section>
  );
}

export default function ConteudoTab({ concurso, onSave }) {
  const [conteudo, setConteudo] = useState(() => normalizeConteudo(concurso.conteudoProgramatico));
  const [selCargoIdx, setSelCargoIdx] = useState(0);
  const [editMode, setEditMode] = useState(false);
  const [search, setSearch] = useState('');
  const [filter, setFilter] = useState('todos');
  const [saveState, setSaveState] = useState('saved');
  const [importOpen, setImportOpen] = useState(false);
  const [confirmDelDisc, setConfirmDelDisc] = useState(null);
  const [newDiscName, setNewDiscName] = useState('');
  const [newCargoName, setNewCargoName] = useState('');
  const toast = useToast();

  useEffect(() => {
    setConteudo(normalizeConteudo(concurso.conteudoProgramatico));
    setSelCargoIdx(0);
    setEditMode(false);
    setSearch('');
    setFilter('todos');
    setSaveState('saved');
  }, [concurso.id]); // eslint-disable-line react-hooks/exhaustive-deps

  // Atualiza caso a geração automática em background finalize enquanto o usuário já abriu o concurso
  useEffect(() => {
    if (!conteudo.cargos.length && concurso.conteudoProgramatico?.cargos?.length) {
      setConteudo(normalizeConteudo(concurso.conteudoProgramatico));
    }
  }, [concurso.conteudoProgramatico]); // eslint-disable-line react-hooks/exhaustive-deps

  const persist = useDebouncedCallback(async (next) => {
    setSaveState('saving');
    try {
      await onSave(next);
      setSaveState('saved');
    } catch {
      setSaveState('error');
    }
  }, 600);

  const commit = (next, { immediate = false } = {}) => {
    const stamped = { ...next, atualizadoEm: new Date().toISOString() };
    setConteudo(stamped);
    if (immediate) {
      setSaveState('saving');
      onSave(stamped)
        .then(() => setSaveState('saved'))
        .catch(() => setSaveState('error'));
    } else {
      setSaveState('pending');
      persist(stamped);
    }
  };

  const progGeral = useMemo(() => calcularProgressoGeral(conteudo), [conteudo]);
  const cargos = conteudo.cargos || [];
  const cargoIdx = cargos.length ? Math.min(selCargoIdx, cargos.length - 1) : 0;
  const currentCargo = cargos[cargoIdx] || null;
  const progCargo = useMemo(
    () => (currentCargo ? calcularProgressoCargo(currentCargo) : progGeral),
    [currentCargo, progGeral],
  );

  const updateCurrentCargo = (updater) => {
    if (!currentCargo) return;
    commit({
      ...conteudo,
      cargos: cargos.map((cg, i) => (i === cargoIdx ? updater(cg) : cg)),
    });
  };

  const handleToggleTopic = (discId, topicId) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId
          ? d
          : {
              ...d,
              topicos: d.topicos.map((t) => (t.id === topicId ? { ...t, estudado: !t.estudado } : t)),
            },
      ),
    }));
  };

  const handleToggleAllDisc = (discId, checked) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId ? d : { ...d, topicos: d.topicos.map((t) => ({ ...t, estudado: checked })) },
      ),
    }));
  };

  const handleRenameDisc = (discId, nome) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) => (d.id === discId ? { ...d, nome } : d)),
    }));
  };

  const handleMoveDisc = (idx, dir) => {
    const j = idx + dir;
    if (!currentCargo || j < 0 || j >= currentCargo.disciplinas.length) return;
    updateCurrentCargo((cg) => {
      const next = [...cg.disciplinas];
      [next[idx], next[j]] = [next[j], next[idx]];
      return { ...cg, disciplinas: next };
    });
  };

  const handleDeleteDisc = (discId) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.filter((d) => d.id !== discId),
    }));
    setConfirmDelDisc(null);
    toast('Disciplina removida do conteúdo.');
  };

  const handleAddDisc = () => {
    const nome = newDiscName.trim();
    if (!nome) return;
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: [...cg.disciplinas, { id: uid('dc'), nome, topicos: [] }],
    }));
    setNewDiscName('');
  };

  const handleAddTopic = (discId, texto) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId ? d : { ...d, topicos: [...d.topicos, { id: uid('tp'), texto, estudado: false }] },
      ),
    }));
  };

  const handleAddBatchTopics = (discId, texts) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId
          ? d
          : {
              ...d,
              topicos: [...d.topicos, ...texts.map((texto) => ({ id: uid('tp'), texto, estudado: false }))],
            },
      ),
    }));
  };

  const handleEditTopicText = (discId, topicId, texto) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId
          ? d
          : { ...d, topicos: d.topicos.map((t) => (t.id === topicId ? { ...t, texto } : t)) },
      ),
    }));
  };

  const handleMoveTopic = (discId, tIdx, dir) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) => {
        if (d.id !== discId) return d;
        const j = tIdx + dir;
        if (j < 0 || j >= d.topicos.length) return d;
        const next = [...d.topicos];
        [next[tIdx], next[j]] = [next[j], next[tIdx]];
        return { ...d, topicos: next };
      }),
    }));
  };

  const handleDeleteTopic = (discId, topicId) => {
    updateCurrentCargo((cg) => ({
      ...cg,
      disciplinas: cg.disciplinas.map((d) =>
        d.id !== discId ? d : { ...d, topicos: d.topicos.filter((t) => t.id !== topicId) },
      ),
    }));
  };

  const handleAddCargo = () => {
    const nome = newCargoName.trim();
    if (!nome) return;
    const nextCargos = [
      ...cargos,
      { id: uid('cg'), cargo: nome, disciplinas: [{ id: uid('dc'), nome: 'Conhecimentos Gerais', topicos: [] }] },
    ];
    commit({ ...conteudo, cargos: nextCargos });
    setSelCargoIdx(nextCargos.length - 1);
    setNewCargoName('');
  };

  const startManual = () => {
    const inicial = criarConteudoInicial(concurso);
    commit(inicial, { immediate: true });
    setEditMode(true);
  };

  const handleImported = (imported, modo) => {
    const merged = mergeConteudoProgramatico(conteudo, imported, modo);
    commit(merged, { immediate: true });
    setSelCargoIdx(0);
    setEditMode(false);
  };

  if (!cargos.length) {
    return (
      <>
        <EmptyState
          icon={BookOpenCheck}
          title="Nenhum conteúdo programático cadastrado"
          actions={
            <>
              <button type="button" className="btn btn-primary" onClick={() => setImportOpen(true)}>
                <Sparkles size={17} /> Importar do edital com IA
              </button>
              <button type="button" className="btn btn-outline" onClick={startManual}>
                <Pencil size={17} /> Criar manualmente
              </button>
            </>
          }
        >
          Verticalize todo o conteúdo programático do edital separado por disciplina e tópico, acompanhe o percentual estudado com barras de progresso e atualize sempre que houver retificações.
        </EmptyState>
        <ImportConteudoModal
          open={importOpen}
          onClose={() => setImportOpen(false)}
          concurso={concurso}
          hasExisting={false}
          onImported={handleImported}
        />
      </>
    );
  }

  const progDisplay = cargos.length > 1 ? progGeral : progCargo;
  const pctGeralRounded = Math.round(progGeral.percentual * 100);

  return (
    <div className="cv-tab">
      {cargos.length > 1 && (
        <div className="provas-bar">
          <div className="prova-pills" role="tablist" aria-label="Cargos com conteúdo verticalizado">
            {cargos.map((cg, i) => {
              const p = calcularProgressoCargo(cg);
              return (
                <button
                  key={cg.id}
                  type="button"
                  role="tab"
                  aria-selected={i === cargoIdx}
                  className={`prova-pill ${i === cargoIdx ? 'active' : ''}`}
                  onClick={() => setSelCargoIdx(i)}
                >
                  <strong>{cg.cargo}</strong>
                  <span>
                    {p.totalDisciplinas} disc. · {p.concluidosTopicos}/{p.totalTopicos} tópicos · {fmtPct(p.percentual)}
                  </span>
                </button>
              );
            })}
          </div>
        </div>
      )}

      {/* Barra e Card de Progresso Geral */}
      <section className="card cv-summary">
        <div className="cv-summary-head">
          <div>
            <h2 className="block-title" style={{ marginBottom: '.2rem' }}>
              <BookOpenCheck size={19} /> Conteúdo Verticalizado
              {cargos.length === 1 && currentCargo?.cargo && (
                <span className="muted small" style={{ fontWeight: 600 }}> · {currentCargo.cargo}</span>
              )}
            </h2>
            <p className="muted small">
              {conteudo.atualizadoEm
                ? `Última atualização em ${fmtDateTime(conteudo.atualizadoEm)}`
                : 'Marque os tópicos abaixo conforme concluir seus estudos.'}
              {conteudo.origem === 'ia' && <> · processado com IA</>}
            </p>
          </div>
          <div className="row gap-sm wrap">
            <button
              type="button"
              className="btn btn-outline btn-sm"
              onClick={() => setImportOpen(true)}
            >
              <Sparkles size={15} /> Importar / Atualizar edital (IA)
            </button>
            <button
              type="button"
              className={`btn btn-sm ${editMode ? 'btn-primary' : 'btn-outline'}`}
              onClick={() => setEditMode((v) => !v)}
            >
              {editMode ? <><Check size={15} /> Concluir edição</> : <><Pencil size={15} /> Editar conteúdo</>}
            </button>
          </div>
        </div>

        <div className="cv-summary-main">
          <Ring
            value={progGeral.percentual}
            size={112}
            stroke={10}
            tone={progGeral.percentual >= 1 ? 'success' : progGeral.percentual >= 0.5 ? 'primary' : 'warning'}
          >
            <strong style={{ fontSize: '1.35rem' }}>{pctGeralRounded}%</strong>
            <span>geral</span>
          </Ring>

          <div className="cv-summary-info">
            <div className="cv-progress-label">
              <span>Progresso geral do conteúdo</span>
              <strong>
                {fmtPct(progGeral.percentual)} ({progGeral.concluidosTopicos} de {progGeral.totalTopicos} tópicos estudados)
              </strong>
            </div>
            <div
              className="cv-progress-lg"
              role="progressbar"
              aria-valuenow={pctGeralRounded}
              aria-valuemin={0}
              aria-valuemax={100}
              aria-label="Progresso geral do conteúdo programático"
            >
              <span
                className={progGeral.percentual >= 1 ? 'complete' : ''}
                style={{ width: `${Math.min(100, progGeral.percentual * 100)}%` }}
              />
            </div>

            <div className="cv-kpis">
              <div className="cv-kpi">
                <strong className="text-success">{progDisplay.concluidosTopicos}</strong>
                <span>Estudados</span>
              </div>
              <div className="cv-kpi">
                <strong>{progDisplay.pendentesTopicos}</strong>
                <span>Pendentes</span>
              </div>
              <div className="cv-kpi">
                <strong>{progDisplay.totalTopicos}</strong>
                <span>Total de tópicos</span>
              </div>
              <div className="cv-kpi">
                <strong>{progDisplay.disciplinasConcluidas}/{progDisplay.totalDisciplinas}</strong>
                <span>Disciplinas concluídas</span>
              </div>
              {cargos.length > 1 && currentCargo && (
                <div className="cv-kpi highlight">
                  <strong>{fmtPct(progCargo.percentual)}</strong>
                  <span>Cargo selecionado</span>
                </div>
              )}
            </div>
          </div>
        </div>

        {conteudo.observacao && (
          <p className="muted small cv-obs">
            <AlertCircle size={14} /> {conteudo.observacao}
          </p>
        )}
      </section>

      {/* Toolbar: busca, filtro e estado de salvamento */}
      <div className="cv-toolbar">
        <div className="search cv-search">
          <Search size={17} />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filtrar por disciplina ou tópico…"
            aria-label="Filtrar conteúdo programático"
          />
        </div>
        <Segmented
          size="sm"
          value={filter}
          onChange={setFilter}
          options={[
            { value: 'todos', label: 'Todos' },
            { value: 'pendentes', label: 'Pendentes' },
            { value: 'concluidos', label: 'Concluídos' },
          ]}
        />
        <span className={`save-indicator ${saveState}`} aria-live="polite">
          {saveState === 'saving' || saveState === 'pending' ? (
            <><Loader2 size={14} className="spin" /> Salvando…</>
          ) : saveState === 'error' ? (
            <><AlertTriangle size={14} /> Erro ao salvar</>
          ) : (
            <><Check size={14} /> Salvo</>
          )}
        </span>
      </div>

      {/* Painel extra de gerenciamento de cargo quando editMode ativo */}
      {editMode && currentCargo && (
        <div className="card cv-edit-banner">
          <div className="row gap-sm wrap between">
            <div className="row gap-sm wrap" style={{ flex: 1 }}>
              <label className="field-label" htmlFor="cv-cargo-rename">Cargo em edição:</label>
              <input
                id="cv-cargo-rename"
                className="cv-inline-input"
                value={currentCargo.cargo}
                onChange={(e) => updateCurrentCargo((cg) => ({ ...cg, cargo: e.target.value }))}
                placeholder="Nome do cargo"
              />
            </div>
            <div className="row gap-sm">
              <input
                className="cv-inline-input"
                value={newCargoName}
                onChange={(e) => setNewCargoName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), handleAddCargo())}
                placeholder="Novo cargo…"
              />
              <button
                type="button"
                className="btn btn-outline btn-sm"
                onClick={handleAddCargo}
                disabled={!newCargoName.trim()}
              >
                <FolderPlus size={15} /> Adicionar cargo
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Lista de Disciplinas e Tópicos (1 por linha) */}
      {currentCargo && (
        <div className="cv-disc-list">
          {currentCargo.disciplinas.map((disc, idx) => (
            <DisciplinaCard
              key={disc.id}
              disc={disc}
              discIdx={idx}
              totalDiscs={currentCargo.disciplinas.length}
              editMode={editMode}
              filterStatus={filter}
              searchQuery={search}
              onToggleTopic={(topicId) => handleToggleTopic(disc.id, topicId)}
              onToggleAllDisc={(checked) => handleToggleAllDisc(disc.id, checked)}
              onRenameDisc={(nome) => handleRenameDisc(disc.id, nome)}
              onMoveDisc={(dir) => handleMoveDisc(idx, dir)}
              onDeleteDisc={() => setConfirmDelDisc(disc)}
              onAddTopic={(texto) => handleAddTopic(disc.id, texto)}
              onAddBatchTopics={(texts) => handleAddBatchTopics(disc.id, texts)}
              onEditTopicText={(topicId, texto) => handleEditTopicText(disc.id, topicId, texto)}
              onMoveTopic={(tIdx, dir) => handleMoveTopic(disc.id, tIdx, dir)}
              onDeleteTopic={(topicId) => handleDeleteTopic(disc.id, topicId)}
            />
          ))}

          {editMode && (
            <div className="card cv-add-disc">
              <input
                value={newDiscName}
                onChange={(e) => setNewDiscName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    handleAddDisc();
                  }
                }}
                placeholder="Nome da nova disciplina (ex.: Direito Administrativo)…"
                aria-label="Nome da nova disciplina"
              />
              <button
                type="button"
                className="btn btn-primary btn-sm"
                onClick={handleAddDisc}
                disabled={!newDiscName.trim()}
              >
                <Plus size={15} /> Adicionar disciplina
              </button>
            </div>
          )}
        </div>
      )}

      <ImportConteudoModal
        open={importOpen}
        onClose={() => setImportOpen(false)}
        concurso={concurso}
        hasExisting={cargos.length > 0}
        onImported={handleImported}
      />

      <ConfirmDialog
        open={Boolean(confirmDelDisc)}
        danger
        title="Excluir disciplina?"
        confirmLabel="Excluir"
        message={`A disciplina "${confirmDelDisc?.nome || ''}" e todos os seus tópicos serão removidos deste conteúdo verticalizado.`}
        onCancel={() => setConfirmDelDisc(null)}
        onConfirm={() => handleDeleteDisc(confirmDelDisc.id)}
      />
    </div>
  );
}

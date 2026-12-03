import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  ArrowLeftRight,
  CheckCircle2,
  Eye,
  FileVideo2,
  FolderOpen,
  Radio,
  RefreshCw,
  ShieldCheck,
  Users,
  Video,
  X,
} from 'lucide-react';
import { MATCH_TYPES } from '../../constants/game.js';
import {
  dedupeOrPrepareMatchImport,
  findDuplicateRiotMatch,
  isDuplicateRiotMatch,
} from '../../domain/matches.js';
import { formatDate } from '../../utils/formatters.js';
import { cleanNick } from '../../utils/string.js';
import { Field } from '../common/Field.jsx';
import { Modal } from '../common/Modal.jsx';

export function inferInitialFriendlyTeam(match, defaultAllyRoster = []) {
  if (!match || typeof match !== 'object') return 'Blue';
  if (
    !match.is_observer &&
    (match.user_team === 'Blue' || match.user_team === 'Red')
  ) {
    return match.user_team;
  }

  const rosterList = Array.isArray(defaultAllyRoster)
    ? defaultAllyRoster.map((n) => String(n || '').trim()).filter(Boolean)
    : [];
  if (rosterList.length > 0) {
    const allyNorms = new Set();
    rosterList.forEach((rawNick) => {
      const full = cleanNick(rawNick);
      const base = cleanNick(rawNick.split('#')[0]);
      if (full) allyNorms.add(full);
      if (base) allyNorms.add(base);
    });

    const countHits = (players = []) =>
      players.reduce((sum, p) => {
        const riotId = String(p?.riot_id || '');
        const full = cleanNick(riotId);
        const base = cleanNick(riotId.split('#')[0]);
        return sum + (allyNorms.has(full) || allyNorms.has(base) ? 1 : 0);
      }, 0);

    const blueHits = countHits(match.blue_players);
    const redHits = countHits(match.red_players);
    if (redHits > blueHits) return 'Red';
    if (blueHits > redHits) return 'Blue';
  }

  return 'Blue';
}

function getTeamResolutionHint(match, friendlyTeam, defaultAllyRoster = []) {
  if (!match) return '';
  if (!match.is_observer && match.user_team === friendlyTeam) {
    return 'Sua conta Riot participou diretamente nesta equipe.';
  }
  const inferred = inferInitialFriendlyTeam(match, defaultAllyRoster);
  if (
    match.is_observer &&
    friendlyTeam === inferred &&
    Array.isArray(defaultAllyRoster) &&
    defaultAllyRoster.some((n) => String(n || '').trim())
  ) {
    return 'Identificado automaticamente pelo Elenco Aliado Fixo (Coach/Observer).';
  }
  if (match.is_observer) {
    return 'Modo Coach/Observer: confirme se o lado aliado está correto antes de importar.';
  }
  return 'Lado aliado ajustado manualmente por você.';
}

export function RiotImportModal({
  existingVods = [],
  catalogs = { maps: [], agents: [] },
  defaultAllyRoster = [],
  onImportRecord,
  onClose,
  onOpenVideoModal,
  onToast,
}) {
  const [loadingStatus, setLoadingStatus] = useState(true);
  const [loadingMatches, setLoadingMatches] = useState(false);
  const [importing, setImporting] = useState(false);
  const [status, setStatus] = useState(null);
  const [matches, setMatches] = useState([]);
  const [errorMsg, setErrorMsg] = useState('');

  const [step, setStep] = useState(1);
  const [selectedMatch, setSelectedMatch] = useState(null);
  const [friendlyTeam, setFriendlyTeam] = useState('Blue');
  const [title, setTitle] = useState('');
  const [matchType, setMatchType] = useState('Scrim');
  const [opponent, setOpponent] = useState('');
  const [localVideoPath, setLocalVideoPath] = useState('');
  const [localVideoName, setLocalVideoName] = useState('');
  const [allowDuplicate, setAllowDuplicate] = useState(false);

  const loadHistory = useCallback(async () => {
    setLoadingStatus(true);
    setErrorMsg('');

    if (!window.kringAPI?.checkRiotStatus) {
      setStatus({
        connected: false,
        error:
          'A leitura do lockfile do Riot Client está disponível apenas no aplicativo desktop Kring VLR.',
      });
      setLoadingStatus(false);
      return;
    }

    try {
      const statusRes = await window.kringAPI.checkRiotStatus();
      if (!statusRes?.ok || !statusRes?.data?.connected) {
        setStatus(
          statusRes?.data || {
            connected: false,
            error:
              statusRes?.error ||
              'Riot Client não encontrado. Abra o Valorant e tente novamente.',
          }
        );
        setMatches([]);
        setLoadingStatus(false);
        return;
      }

      setStatus(statusRes.data);
      setLoadingStatus(false);
      setLoadingMatches(true);

      const listRes = await window.kringAPI.listRiotCustomMatches({
        limit: 15,
        enrichSummary: true,
      });
      if (listRes?.ok && listRes?.data) {
        setMatches(
          Array.isArray(listRes.data.matches) ? listRes.data.matches : []
        );
      } else {
        setMatches([]);
        setErrorMsg(
          listRes?.error ||
            'Não foi possível listar as partidas personalizadas da Riot.'
        );
      }
    } catch (err) {
      setStatus({
        connected: false,
        error: err?.message || 'Erro ao comunicar com o Riot Client.',
      });
      setMatches([]);
    } finally {
      setLoadingStatus(false);
      setLoadingMatches(false);
    }
  }, []);

  useEffect(() => {
    loadHistory();
  }, [loadHistory]);

  const handleSelectMatch = (match) => {
    const initialTeam = inferInitialFriendlyTeam(match, defaultAllyRoster);
    const fScore =
      initialTeam === 'Blue' ? match.blue_rounds : match.red_rounds;
    const eScore =
      initialTeam === 'Blue' ? match.red_rounds : match.blue_rounds;
    const scorePart =
      fScore != null && eScore != null ? ` (${fScore}×${eScore})` : '';

    setSelectedMatch(match);
    setFriendlyTeam(initialTeam);
    setTitle(`Scrim ${match.map || 'Valorant'}${scorePart}`);
    setMatchType('Scrim');
    setOpponent('');
    setLocalVideoPath('');
    setLocalVideoName('');
    setAllowDuplicate(false);
    setErrorMsg('');
    setStep(2);
  };

  const handleInvertFriendlyTeam = () => {
    setFriendlyTeam((prev) => {
      const next = prev === 'Blue' ? 'Red' : 'Blue';
      if (selectedMatch && selectedMatch.blue_rounds != null && selectedMatch.red_rounds != null) {
        const fScore =
          next === 'Blue' ? selectedMatch.blue_rounds : selectedMatch.red_rounds;
        const eScore =
          next === 'Blue' ? selectedMatch.red_rounds : selectedMatch.blue_rounds;
        const autoPrefix = `Scrim ${selectedMatch.map || 'Valorant'} (`;
        if (title.startsWith(autoPrefix)) {
          setTitle(`Scrim ${selectedMatch.map || 'Valorant'} (${fScore}×${eScore})`);
        }
      }
      return next;
    });
  };

  const handlePickLocalVideo = async () => {
    if (!window.kringAPI?.selectVideoFile) {
      onToast?.(
        'Seleção de vídeo local disponível apenas no aplicativo desktop.'
      );
      return;
    }
    const selected = await window.kringAPI.selectVideoFile();
    if (selected) {
      setLocalVideoPath(selected);
      setLocalVideoName(selected.split(/[/\\]/).pop() || selected);
    }
  };

  const existingDuplicate = useMemo(
    () =>
      selectedMatch
        ? findDuplicateRiotMatch(existingVods, selectedMatch.match_id)
        : null,
    [existingVods, selectedMatch]
  );

  const handleConfirmImport = async (event) => {
    event.preventDefault();
    if (!selectedMatch || !title.trim()) {
      onToast?.('Informe o título da partida antes de importar.');
      return;
    }
    if (existingDuplicate && !allowDuplicate) {
      onToast?.(
        'Marque a confirmação para importar uma nova cópia desta partida.'
      );
      return;
    }
    if (!window.kringAPI?.fetchRiotMatchDetails) {
      onToast?.('Integração Riot disponível apenas no aplicativo desktop.');
      return;
    }

    setImporting(true);
    setErrorMsg('');
    try {
      const res = await window.kringAPI.fetchRiotMatchDetails(
        selectedMatch.match_id,
        {
          friendlyTeam,
          allyRoster: defaultAllyRoster,
        }
      );

      if (!res?.ok || !res?.data) {
        setErrorMsg(
          res?.error || 'Não foi possível baixar os detalhes da partida.'
        );
        return;
      }

      const prepared = dedupeOrPrepareMatchImport(existingVods, res.data, {
        allowDuplicate,
        sourceOptions: {
          userPuuid: status?.puuid || '',
          title: title.trim(),
          matchType,
          opponent: opponent.trim(),
          localVideoPath,
          localVideoName,
          catalogs,
        },
      });

      if (!prepared.ok) {
        setErrorMsg(
          'Esta partida já consta na biblioteca com o mesmo Match ID.'
        );
        return;
      }

      onImportRecord?.(prepared.record);
    } catch (err) {
      setErrorMsg(err?.message || 'Erro ao importar partida via API da Riot.');
    } finally {
      setImporting(false);
    }
  };

  const renderVideoFallbackGuidance = (heading, description) => (
    <div className="riot-import-guidance">
      <div className="riot-guidance-icon">
        <AlertTriangle size={20} />
      </div>
      <div className="riot-guidance-body">
        <strong>{heading}</strong>
        <p>{description}</p>
        <p className="riot-guidance-note">
          O histórico local da Riot só registra{' '}
          <strong>partidas personalizadas concluídas até o fim</strong>. Para
          treinos interrompidos (onde jogadores quitam antes do término) ou VODs
          externos do YouTube/Twitch, utilize o fluxo de análise por vídeo.
        </p>
        <div className="riot-guidance-actions">
          <button
            type="button"
            className="button button-secondary button-small"
            onClick={loadHistory}
          >
            <RefreshCw size={14} /> Tentar novamente
          </button>
          {onOpenVideoModal && (
            <button
              type="button"
              className="button button-primary button-small"
              onClick={() => {
                onClose();
                onOpenVideoModal();
              }}
            >
              <Video size={14} /> Analisar por Vídeo (OCR)
            </button>
          )}
        </div>
      </div>
    </div>
  );

  const friendlyPlayers =
    selectedMatch && friendlyTeam === 'Red'
      ? selectedMatch.red_players || []
      : selectedMatch?.blue_players || [];
  const enemyPlayers =
    selectedMatch && friendlyTeam === 'Red'
      ? selectedMatch.blue_players || []
      : selectedMatch?.red_players || [];
  const friendlyScore =
    selectedMatch && friendlyTeam === 'Red'
      ? selectedMatch.red_rounds
      : selectedMatch?.blue_rounds;
  const enemyScore =
    selectedMatch && friendlyTeam === 'Red'
      ? selectedMatch.blue_rounds
      : selectedMatch?.red_rounds;

  return (
    <Modal
      title="Importar via Riot Client (API Local)"
      subtitle="Extraia estatísticas oficiais de partidas personalizadas concluídas com 100% de precisão."
      onClose={onClose}
      closeOnBackdrop={false}
    >
      <div className="riot-import-container">
        {step === 1 ? (
          <>
            <div className="riot-status-bar">
              {loadingStatus ? (
                <span className="riot-status-loading">
                  <RefreshCw size={14} className="spin-icon" /> Verificando
                  Riot Client e sessão local...
                </span>
              ) : status?.connected ? (
                <>
                  <div className="riot-status-connected">
                    <CheckCircle2 size={15} />
                    <span>
                      Conectado como <strong>{status.riot_id}</strong>
                    </span>
                    {status.shard && (
                      <span className="riot-shard-pill">
                        {String(status.shard).toUpperCase()}
                      </span>
                    )}
                  </div>
                  <button
                    type="button"
                    className="button button-quiet button-small"
                    onClick={loadHistory}
                    disabled={loadingMatches}
                  >
                    <RefreshCw
                      size={13}
                      className={loadingMatches ? 'spin-icon' : ''}
                    />{' '}
                    Atualizar
                  </button>
                </>
              ) : (
                <div className="riot-status-disconnected">
                  <Radio size={15} />
                  <span>Riot Client não detectado</span>
                </div>
              )}
            </div>

            {!loadingStatus && !status?.connected ? (
              renderVideoFallbackGuidance(
                'Riot Client / Valorant offline ou não autenticado',
                status?.error ||
                  'Abra o Riot Client / Valorant conectado à sua conta e clique em Tentar novamente.'
              )
            ) : loadingMatches ? (
              <div className="riot-matches-loading">
                <RefreshCw size={18} className="spin-icon" />
                <span>Buscando últimas partidas personalizadas (custom)...</span>
              </div>
            ) : errorMsg ? (
              renderVideoFallbackGuidance(
                'Não foi possível carregar o histórico personalizado',
                errorMsg
              )
            ) : matches.length === 0 ? (
              renderVideoFallbackGuidance(
                'Nenhuma partida personalizada encontrada no histórico recente',
                'Não há jogos no modo Custom registrados para esta conta na janela recente.'
              )
            ) : (
              <div className="riot-match-list">
                {matches.map((m) => {
                  const alreadyImported = isDuplicateRiotMatch(
                    existingVods,
                    m.match_id
                  );
                  return (
                    <button
                      key={m.match_id}
                      type="button"
                      className={`riot-match-card ${alreadyImported ? 'already-imported' : ''}`}
                      onClick={() => handleSelectMatch(m)}
                    >
                      <div className="riot-match-card-main">
                        <div className="riot-match-card-top">
                          <strong>{m.map || 'Partida Personalizada'}</strong>
                          {m.blue_rounds != null && m.red_rounds != null && (
                            <span className="riot-score-pill">
                              {m.blue_rounds} × {m.red_rounds}
                            </span>
                          )}
                          {m.is_observer && (
                            <span
                              className="riot-observer-pill"
                              title="Você entrou nesta partida como Coach ou Espectador"
                            >
                              <Eye size={11} /> Coach / Observer
                            </span>
                          )}
                          {alreadyImported && (
                            <span className="riot-duplicate-pill">
                              Já importada
                            </span>
                          )}
                        </div>
                        <div className="riot-match-card-meta">
                          <span>
                            {m.date ? formatDate(m.date) : 'Data desconhecida'}
                          </span>
                          {m.duration && <span>· {m.duration}</span>}
                          {!m.is_observer && m.user_team && (
                            <span>
                              · Seu time:{' '}
                              {m.user_team === 'Blue' ? 'Azul' : 'Vermelho'}
                            </span>
                          )}
                        </div>
                      </div>
                      <span className="riot-match-select-cta">
                        Selecionar →
                      </span>
                    </button>
                  );
                })}
              </div>
            )}
          </>
        ) : (
          <form onSubmit={handleConfirmImport} className="form-stack">
            <div className="riot-step2-toolbar">
              <button
                type="button"
                className="button button-quiet button-small"
                onClick={() => {
                  setStep(1);
                  setErrorMsg('');
                }}
              >
                <ArrowLeft size={14} /> Voltar à lista
              </button>
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={handleInvertFriendlyTeam}
                title="Alternar qual equipe da Riot (Azul ou Vermelho) representa o seu time"
              >
                <ArrowLeftRight size={14} /> Inverter Time Aliado
              </button>
            </div>

            {selectedMatch && (
              <div className="riot-match-preview-header">
                <div>
                  <strong>{selectedMatch.map || 'Valorant Custom'}</strong>
                  <span>
                    {selectedMatch.date ? formatDate(selectedMatch.date) : ''}
                    {selectedMatch.duration
                      ? ` · ${selectedMatch.duration}`
                      : ''}
                  </span>
                </div>
                {friendlyScore != null && enemyScore != null && (
                  <div className="riot-preview-score">
                    <span className="friendly-score">{friendlyScore}</span>
                    <span>×</span>
                    <span className="enemy-score">{enemyScore}</span>
                  </div>
                )}
              </div>
            )}

            <div className="riot-resolution-hint">
              <ShieldCheck size={14} />
              <span>
                {getTeamResolutionHint(
                  selectedMatch,
                  friendlyTeam,
                  defaultAllyRoster
                )}
              </span>
            </div>

            <div className="riot-teams-preview">
              <div className="riot-team-box friendly">
                <div className="riot-team-box-header">
                  <Users size={14} />
                  <strong>
                    Time Aliado ({friendlyTeam === 'Blue' ? 'Azul' : 'Vermelho'})
                  </strong>
                </div>
                {friendlyPlayers.length > 0 ? (
                  <ul>
                    {friendlyPlayers.map((p) => (
                      <li key={p.puuid || p.riot_id}>
                        <span>{p.riot_id}</span>
                        <span className="agent-tag">{p.agent}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="riot-team-empty">
                    Escalação será carregada ao importar.
                  </p>
                )}
              </div>

              <div className="riot-team-box enemy">
                <div className="riot-team-box-header">
                  <Users size={14} />
                  <strong>
                    Adversário ({friendlyTeam === 'Blue' ? 'Vermelho' : 'Azul'})
                  </strong>
                </div>
                {enemyPlayers.length > 0 ? (
                  <ul>
                    {enemyPlayers.map((p) => (
                      <li key={p.puuid || p.riot_id}>
                        <span>{p.riot_id}</span>
                        <span className="agent-tag">{p.agent}</span>
                      </li>
                    ))}
                  </ul>
                ) : (
                  <p className="riot-team-empty">
                    Escalação será carregada ao importar.
                  </p>
                )}
              </div>
            </div>

            {existingDuplicate && (
              <div className="riot-duplicate-warning">
                <AlertTriangle size={16} />
                <div>
                  <strong>
                    Esta partida já foi importada como &ldquo;
                    {existingDuplicate.title}&rdquo;.
                  </strong>
                  <label className="riot-duplicate-checkbox">
                    <input
                      type="checkbox"
                      checked={allowDuplicate}
                      onChange={(e) => setAllowDuplicate(e.target.checked)}
                    />
                    <span>Importar mesmo assim (criar nova cópia)</span>
                  </label>
                </div>
              </div>
            )}

            <Field label="Título da partida *">
              <input
                required
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Ex.: Scrim vs Team X — Ascent"
              />
            </Field>

            <div className="form-row">
              <Field label="Tipo de partida">
                <select
                  aria-label="Tipo de partida"
                  value={matchType}
                  onChange={(e) => setMatchType(e.target.value)}
                >
                  {MATCH_TYPES.map((typeOpt) => (
                    <option key={typeOpt} value={typeOpt}>
                      {typeOpt}
                    </option>
                  ))}
                </select>
              </Field>
              <Field label="Adversário">
                <input
                  value={opponent}
                  onChange={(e) => setOpponent(e.target.value)}
                  placeholder="Ex.: Team Liquid, MIBR..."
                />
              </Field>
            </div>

            <div className="riot-video-link-box">
              <button
                type="button"
                className="button button-secondary button-small"
                onClick={handlePickLocalVideo}
              >
                <FolderOpen size={14} />{' '}
                {localVideoName || 'Vincular vídeo local (opcional)'}
              </button>
              {localVideoPath && (
                <button
                  type="button"
                  className="icon-button"
                  aria-label="Remover vídeo vinculado"
                  onClick={() => {
                    setLocalVideoPath('');
                    setLocalVideoName('');
                  }}
                >
                  <X size={14} />
                </button>
              )}
              <span className="riot-video-link-hint">
                <FileVideo2 size={13} /> Opcional: vincule agora ou depois para
                assistir aos lances em vídeo.
              </span>
            </div>

            {errorMsg && <div className="riot-error-alert">{errorMsg}</div>}

            <div className="modal-actions">
              <button
                type="button"
                className="button button-quiet"
                onClick={onClose}
              >
                Cancelar
              </button>
              <button
                type="submit"
                className="button button-primary"
                disabled={
                  importing ||
                  !title.trim() ||
                  (Boolean(existingDuplicate) && !allowDuplicate)
                }
              >
                {importing ? 'Baixando detalhes...' : 'Importar Partida'}
              </button>
            </div>
          </form>
        )}
      </div>
    </Modal>
  );
}

import React, { useEffect, useMemo, useRef, useState } from "react";
import { useNavigate } from "react-router-dom";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  AlertCircle,
  ArrowLeft,
  AudioLines,
  Check,
  Download,
  Pencil,
  Plus,
  RotateCcw,
  Trash2,
  X,
} from "lucide-react";
import {
  dotongueApi,
  type DoTongueLang,
  type PersonaDTO,
  type SpeechDTO,
} from "../../api/dotongue";
import { useAuth } from "../../context/AuthContext";
import { MinimalAudioPlayer } from "./MinimalAudioPlayer";
import { VoiceUploadPill, type UploadVisualState } from "./VoiceUploadPill";
import { WaveformLoader } from "./WaveformLoader";
import "./dotongue.css";

const LANG_OPTIONS: { value: DoTongueLang; label: string }[] = [
  { value: "auto", label: "Auto" },
  { value: "ml", label: "Malayalam" },
  { value: "manglish", label: "Manglish" },
  { value: "en", label: "English" },
];

const SPEED_OPTIONS = [0.85, 1.0, 1.15];
const ACTIVE_STATUSES = new Set(["queued", "normalizing", "synthesizing"]);

function isActiveJob(sp: SpeechDTO): boolean {
  return ACTIVE_STATUSES.has(sp.status);
}

function initialsOf(name: string): string {
  const parts = (name || "V").trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
  return (parts[0] || "V").slice(0, 2).toUpperCase();
}

function ActiveSpeechCard({
  speech,
  fetchedAt,
  onDelete,
}: {
  speech: SpeechDTO;
  fetchedAt: number;
  onDelete: () => void;
}) {
  const [nowMs, setNowMs] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowMs(Date.now()), 250);
    return () => window.clearInterval(id);
  }, []);

  const isQueued = speech.status === "queued";
  const localDelta = Math.max(0, (nowMs - fetchedAt) / 1000);
  const elapsedSec = Math.max(0, (speech.elapsed_sec || 0) + localDelta);
  const estTotal = Math.max(6, speech.est_total_sec || 25);
  const ratio = elapsedSec / estTotal;
  const progressPct = isQueued ? 6 : Math.min(92, Math.max(6, ratio * 92));
  const remaining = Math.ceil(estTotal - elapsedSec);
  const badgeLabel = isQueued
    ? "Queued"
    : remaining > 0
      ? `~${remaining}s`
      : "Almost ready";

  return (
    <div
      data-testid={`speech-active-${speech.id}`}
      data-status={speech.status}
      className="dotrade-card p-4 space-y-3 border-[#138A42]/35 dark:border-[#34A877]/35"
    >
      <div className="flex items-center justify-between gap-2.5">
        <div className="flex items-center gap-3 min-w-0 flex-1">
          <WaveformLoader active={!isQueued} />
          <p className="text-xs font-medium text-inkSecondary truncate">
            {speech.input_text}
          </p>
        </div>
        <div className="flex items-center gap-1.5 shrink-0">
          <span
            data-testid="dotongue-eta-badge"
            className={`font-mono tabular-nums text-[11px] font-semibold px-2.5 py-1 rounded-full ${
              isQueued
                ? "bg-subtle text-inkSecondary"
                : "bg-[#EBF6EE] text-[#138A42] dark:bg-[#138A42]/20 dark:text-[#5CD08C]"
            }`}
          >
            {badgeLabel}
          </span>
          <button
            type="button"
            onClick={onDelete}
            aria-label="Delete speech"
            className="dotrade-press w-7 h-7 rounded-full hover:bg-statusDanger/10 text-inkMuted hover:text-statusDanger flex items-center justify-center"
          >
            <Trash2 className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
      <div className="w-full h-1.5 rounded-full bg-subtle overflow-hidden">
        <div
          className={`h-full rounded-full transition-[width] duration-250 ${
            isQueued
              ? "bg-inkMuted/40"
              : "bg-[#138A42] dark:bg-[#34A877]"
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>
    </div>
  );
}

export function DoTongueStudioPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const { workspaceRole } = useAuth();
  const fallbackHome = workspaceRole === "employer" ? "/employer/cockpit" : "/cockpit";

  // Studio UI state
  const [selectedPersonaId, setSelectedPersonaId] = useState<string | null>(null);
  const [text, setText] = useState("");
  const [language, setLanguage] = useState<DoTongueLang>("auto");
  const [speed, setSpeed] = useState<number>(1.0);
  const [justCompletedId, setJustCompletedId] = useState<string | null>(null);
  const [genError, setGenError] = useState<string | null>(null);
  const prevStatusRef = useRef<Map<string, string>>(new Map());
  const editTranscriptRef = useRef<HTMLTextAreaElement | null>(null);
  const generateTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  // Create persona modal state
  const [modalOpen, setModalOpen] = useState(false);
  const [newName, setNewName] = useState("");
  const [newTag, setNewTag] = useState("");
  const [newTranscript, setNewTranscript] = useState("");
  const [newFile, setNewFile] = useState<File | null>(null);
  const [uploadState, setUploadState] = useState<UploadVisualState>("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState<string | null>(null);

  // Inline edit states
  const [editingPersona, setEditingPersona] = useState(false);
  const [personaDraftName, setPersonaDraftName] = useState("");
  const [personaDraftTranscript, setPersonaDraftTranscript] = useState("");
  const [editingSpeechId, setEditingSpeechId] = useState<string | null>(null);
  const [speechDraftTitle, setSpeechDraftTitle] = useState("");

  useQuery({
    queryKey: ["dotongue-meta"],
    queryFn: dotongueApi.getMeta,
    staleTime: 30000,
  });

  const { data: personas = [], isLoading: personasLoading } = useQuery({
    queryKey: ["dotongue-personas"],
    queryFn: dotongueApi.listPersonas,
  });

  useEffect(() => {
    if (!personas.length) {
      setSelectedPersonaId(null);
      return;
    }
    if (!selectedPersonaId || !personas.some((p) => p.id === selectedPersonaId)) {
      setSelectedPersonaId(personas[0].id);
    }
  }, [personas, selectedPersonaId]);

  const selectedPersona: PersonaDTO | null = useMemo(
    () => personas.find((p) => p.id === selectedPersonaId) || null,
    [personas, selectedPersonaId]
  );

  const missingTranscript = Boolean(
    selectedPersona && (!selectedPersona.transcript || selectedPersona.transcript.trim().length < 4)
  );

  useEffect(() => {
    setEditingPersona(false);
    setPersonaDraftName(selectedPersona?.name || "");
    setPersonaDraftTranscript(selectedPersona?.transcript || "");
    setGenError(null);
    prevStatusRef.current = new Map();
  }, [selectedPersona?.id]);

  const {
    data: speeches = [],
    isLoading: speechesLoading,
    dataUpdatedAt: speechesUpdatedAt,
  } = useQuery({
    queryKey: ["dotongue-speeches", selectedPersonaId],
    queryFn: () => dotongueApi.listSpeeches(selectedPersonaId!),
    enabled: Boolean(selectedPersonaId),
    refetchInterval: (query) => {
      const rows = (query.state.data as SpeechDTO[] | undefined) || [];
      return rows.some(isActiveJob) ? 1500 : false;
    },
  });

  // Immediately refresh active jobs when mobile tab regains visibility
  useEffect(() => {
    const onVis = () => {
      if (document.visibilityState === "visible" && selectedPersonaId) {
        qc.invalidateQueries({ queryKey: ["dotongue-speeches", selectedPersonaId] });
      }
    };
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, [qc, selectedPersonaId]);

  // Detect active -> ready transitions for emerald glow + persona counter sync
  useEffect(() => {
    let anySettled = false;
    const nextMap = new Map<string, string>();
    for (const sp of speeches) {
      nextMap.set(sp.id, sp.status);
      const prev = prevStatusRef.current.get(sp.id);
      if (prev && ACTIVE_STATUSES.has(prev) && sp.status === "ready") {
        anySettled = true;
        setJustCompletedId(sp.id);
        window.setTimeout(
          () => setJustCompletedId((cur) => (cur === sp.id ? null : cur)),
          900
        );
      } else if (prev && ACTIVE_STATUSES.has(prev) && sp.status === "failed") {
        anySettled = true;
      }
    }
    prevStatusRef.current = nextMap;
    if (anySettled) {
      qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
    }
  }, [speeches, qc]);

  const hasActiveJob = useMemo(() => speeches.some(isActiveJob), [speeches]);

  const openTranscriptEditor = () => {
    if (!selectedPersona) return;
    setPersonaDraftName(selectedPersona.name);
    setPersonaDraftTranscript(selectedPersona.transcript || "");
    setEditingPersona(true);
    window.setTimeout(() => editTranscriptRef.current?.focus(), 40);
  };

  const updatePersonaMut = useMutation({
    mutationFn: ({ id, name, transcript }: { id: string; name: string; transcript: string }) =>
      dotongueApi.updatePersona(id, { name, transcript }),
    onSuccess: () => {
      setEditingPersona(false);
      setGenError(null);
      qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
    },
  });

  const deletePersonaMut = useMutation({
    mutationFn: (id: string) => dotongueApi.deletePersona(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
    },
  });

  const createSpeechMut = useMutation({
    mutationFn: ({
      personaId,
      payload,
    }: {
      personaId: string;
      payload: { text: string; language: DoTongueLang; speed: number };
    }) => dotongueApi.generateSpeech(personaId, payload),
    onSuccess: (created) => {
      setGenError(null);
      setText("");
      qc.setQueryData<SpeechDTO[]>(["dotongue-speeches", created.persona_id], (old) => {
        const list = old || [];
        return list.some((s) => s.id === created.id) ? list : [created, ...list];
      });
      qc.invalidateQueries({ queryKey: ["dotongue-speeches", created.persona_id] });
      qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
    },
    onError: (err: Error) => {
      setGenError(err.message || "Generation failed");
    },
  });

  const retrySpeechMut = useMutation({
    mutationFn: (speechId: string) => dotongueApi.retrySpeech(speechId),
    onSuccess: (updated) => {
      qc.setQueryData<SpeechDTO[]>(["dotongue-speeches", updated.persona_id], (old) =>
        (old || []).map((s) => (s.id === updated.id ? updated : s))
      );
      qc.invalidateQueries({ queryKey: ["dotongue-speeches", updated.persona_id] });
    },
    onError: (err: Error) => {
      setGenError(err.message || "Retry failed");
    },
  });

  const renameSpeechMut = useMutation({
    mutationFn: ({ id, title }: { id: string; title: string }) =>
      dotongueApi.updateSpeech(id, title),
    onSuccess: () => {
      setEditingSpeechId(null);
      qc.invalidateQueries({ queryKey: ["dotongue-speeches", selectedPersonaId] });
    },
  });

  const deleteSpeechMut = useMutation({
    mutationFn: (id: string) => dotongueApi.deleteSpeech(id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: ["dotongue-speeches", selectedPersonaId] });
      qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
    },
  });

  const resetModal = () => {
    setNewName("");
    setNewTag("");
    setNewTranscript("");
    setNewFile(null);
    setUploadState("idle");
    setUploadProgress(0);
    setUploadError(null);
  };

  const openNewPersonaModal = () => {
    resetModal();
    setModalOpen(true);
  };

  const handleBack = () => {
    if (window.history.length > 1) {
      navigate(-1);
    } else {
      navigate(fallbackHome, { replace: true });
    }
  };

  const handleCreatePersona = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFile) {
      setUploadState("error");
      setUploadError("Select audio clip");
      return;
    }
    const cleanName = newName.trim();
    const cleanTranscript = newTranscript.trim();
    if (!cleanName || cleanTranscript.length < 4) return;

    setUploadError(null);
    setUploadState("uploading");
    setUploadProgress(4);

    try {
      const created = await dotongueApi.createPersonaWithProgress(
        { name: cleanName, transcript: cleanTranscript, styleTag: newTag, file: newFile },
        (pct) => setUploadProgress(pct)
      );
      setUploadState("complete");
      setUploadProgress(100);
      await qc.invalidateQueries({ queryKey: ["dotongue-personas"] });
      setSelectedPersonaId(created.id);
      window.setTimeout(() => {
        setModalOpen(false);
        resetModal();
      }, 850);
    } catch (err) {
      setUploadState("error");
      setUploadError(err instanceof Error ? err.message : "Upload failed");
    }
  };

  const insertCue = (cue: "[laughter]" | "[sigh]") => {
    const el = generateTextareaRef.current;
    const token = `${cue} `;
    if (!el) {
      setText((prev) => {
        if (!prev) return token;
        return `${prev}${/\s$/.test(prev) ? "" : " "}${token}`;
      });
      return;
    }
    const start = el.selectionStart ?? text.length;
    const end = el.selectionEnd ?? start;
    const before = text.slice(0, start);
    const after = text.slice(end);
    const prefixSpace = before.length > 0 && !/\s$/.test(before) ? " " : "";
    const insertion = `${prefixSpace}${token}`;
    const next = `${before}${insertion}${after}`.slice(0, 2000);
    setText(next);
    const nextPos = Math.min(next.length, before.length + insertion.length);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleGenerate = (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPersona || !text.trim() || createSpeechMut.isPending) return;
    if (missingTranscript) {
      openTranscriptEditor();
      return;
    }
    createSpeechMut.mutate({
      personaId: selectedPersona.id,
      payload: { text: text.trim(), language, speed },
    });
  };

  return (
    <div data-testid="dotongue-studio-page" className="min-h-screen dt-studio-bg flex flex-col">
      {/* Minimal Studio Top Bar (no HireDoT header or bottom dock) */}
      <header className="sticky top-0 z-30 h-16 bg-canvas/90 backdrop-blur-md border-b border-borderSubtle">
        <div className="max-w-6xl mx-auto h-full px-3 sm:px-6 flex items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              data-testid="dotongue-back-button"
              onClick={handleBack}
              aria-label="Back"
              className="dotrade-press w-9 h-9 rounded-full bg-surface border border-borderSubtle hover:border-borderStrong flex items-center justify-center text-inkPrimary shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>
            <div className="inline-flex items-center gap-2 min-w-0">
              <span className="w-7 h-7 rounded-xl bg-inkPrimary text-canvas flex items-center justify-center shrink-0">
                <AudioLines className="w-4 h-4" />
              </span>
              <h1 className="text-sm sm:text-base font-display font-bold tracking-tight text-inkPrimary truncate">
                doTongue Studio
              </h1>
            </div>
          </div>

          <button
            type="button"
            data-testid="dotongue-new-persona-btn"
            onClick={openNewPersonaModal}
            className="dotrade-press h-9 px-3.5 sm:px-4 rounded-full bg-inkPrimary text-canvas text-xs font-semibold inline-flex items-center gap-1.5 shrink-0 hover:opacity-90"
          >
            <Plus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">New Persona</span>
          </button>
        </div>
      </header>

      {/* Main Studio Workspace */}
      <main className="flex-1 max-w-6xl w-full mx-auto px-3 sm:px-6 py-5 sm:py-6">
        {!personasLoading && personas.length === 0 ? (
          <div className="min-h-[60vh] flex flex-col items-center justify-center gap-5">
            <div className="w-full max-w-sm">
              <VoiceUploadPill
                file={null}
                state="idle"
                progress={0}
                onFileSelected={(f) => {
                  resetModal();
                  setNewFile(f);
                  const stem = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
                  if (stem) setNewName(stem.slice(0, 48));
                  setModalOpen(true);
                }}
                onValidationError={(msg) => {
                  resetModal();
                  setUploadState("error");
                  setUploadError(msg);
                  setModalOpen(true);
                }}
              />
            </div>
            <button
              type="button"
              onClick={openNewPersonaModal}
              className="dotrade-press h-10 px-5 rounded-full bg-inkPrimary text-canvas text-xs font-semibold inline-flex items-center gap-2"
            >
              <Plus className="w-3.5 h-3.5" />
              New Persona
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-[270px_1fr] gap-5 items-start">
            {/* Persona Rail (desktop vertical card, mobile horizontal strip) */}
            <aside aria-label="Personas" className="min-w-0">
              <div className="md:hidden flex items-center gap-2 overflow-x-auto no-scrollbar pb-1">
                {personas.map((p) => {
                  const active = p.id === selectedPersonaId;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      data-testid={`persona-pill-${p.id}`}
                      onClick={() => setSelectedPersonaId(p.id)}
                      className={`dotrade-press shrink-0 h-10 pl-2 pr-3 rounded-full border inline-flex items-center gap-2 text-xs font-medium transition-colors ${
                        active
                          ? "bg-inkPrimary text-canvas border-inkPrimary"
                          : "bg-surface text-inkPrimary border-borderSubtle"
                      }`}
                    >
                      <span
                        className={`w-6 h-6 rounded-lg font-mono text-[10px] font-bold flex items-center justify-center ${
                          active ? "bg-canvas/20 text-canvas" : "bg-subtle text-inkSecondary"
                        }`}
                      >
                        {initialsOf(p.name)}
                      </span>
                      <span className="truncate max-w-[120px]">{p.name}</span>
                      <span
                        className={`font-mono tabular-nums text-[10px] ${
                          active ? "text-canvas/80" : "text-inkMuted"
                        }`}
                      >
                        {p.speech_count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="hidden md:block dotrade-card p-2.5 space-y-1.5">
                {personas.map((p) => {
                  const active = p.id === selectedPersonaId;
                  return (
                    <div
                      key={p.id}
                      data-testid={`persona-row-${p.id}`}
                      data-active={active ? "true" : "false"}
                      onClick={() => setSelectedPersonaId(p.id)}
                      className={`group rounded-2xl p-2 flex items-center justify-between gap-2 cursor-pointer ${
                        active
                          ? "bg-subtle border border-borderStrong"
                          : "border border-transparent hover:bg-subtle/60"
                      }`}
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span className="w-9 h-9 rounded-xl bg-surface border border-borderSubtle font-mono text-xs font-bold text-inkPrimary flex items-center justify-center shrink-0">
                          {initialsOf(p.name)}
                        </span>
                        <div className="min-w-0">
                          <p className="text-xs font-semibold text-inkPrimary truncate">{p.name}</p>
                          <div className="flex items-center gap-1.5 mt-0.5">
                            {p.style_tag && (
                              <span className="text-[10px] font-mono text-inkMuted truncate max-w-[90px]">
                                {p.style_tag}
                              </span>
                            )}
                            <span className="text-[10px] font-mono tabular-nums px-1.5 py-0.2 rounded-full bg-surface border border-borderSubtle text-inkSecondary">
                              {p.speech_count}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="shrink-0" onClick={(e) => e.stopPropagation()}>
                        <MinimalAudioPlayer
                          src={p.sample_url}
                          initialDuration={p.sample_duration_sec}
                          compact
                          label={`Play ${p.name} sample`}
                        />
                      </div>
                    </div>
                  );
                })}
              </div>
            </aside>

            {/* Right: Selected Persona Workspace */}
            {selectedPersona && (
              <section className="space-y-4 min-w-0">
                {/* Compact Persona Header + Legacy Transcript Guard */}
                <div className="dotrade-card px-4 py-3 space-y-3">
                  <div className="flex items-center justify-between gap-3 flex-wrap">
                    <div className="flex items-center gap-3 min-w-0 flex-1">
                      <span className="w-10 h-10 rounded-xl bg-subtle border border-borderSubtle font-mono text-xs font-bold text-inkPrimary flex items-center justify-center shrink-0">
                        {initialsOf(selectedPersona.name)}
                      </span>

                      <div className="flex items-center gap-2 min-w-0">
                        <h2 className="text-sm sm:text-base font-display font-bold text-inkPrimary truncate">
                          {selectedPersona.name}
                        </h2>
                        {selectedPersona.style_tag && (
                          <span className="px-2 py-0.5 rounded-full bg-subtle border border-borderSubtle text-[10px] font-mono text-inkSecondary shrink-0">
                            {selectedPersona.style_tag}
                          </span>
                        )}
                        <button
                          type="button"
                          data-testid="dotongue-edit-persona-btn"
                          onClick={() => {
                            if (editingPersona) {
                              setEditingPersona(false);
                            } else {
                              openTranscriptEditor();
                            }
                          }}
                          aria-label="Edit persona"
                          className="w-7 h-7 rounded-full hover:bg-subtle text-inkMuted hover:text-inkPrimary flex items-center justify-center shrink-0"
                        >
                          <Pencil className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <div className="w-10 sm:w-auto">
                        <MinimalAudioPlayer
                          src={selectedPersona.sample_url}
                          initialDuration={selectedPersona.sample_duration_sec}
                          compact
                          label="Play reference voice"
                        />
                      </div>
                      <button
                        type="button"
                        data-testid="dotongue-delete-persona-btn"
                        onClick={() => {
                          if (window.confirm(`Delete "${selectedPersona.name}"?`)) {
                            deletePersonaMut.mutate(selectedPersona.id);
                          }
                        }}
                        aria-label="Delete persona"
                        className="dotrade-press w-8 h-8 rounded-full border border-borderSubtle hover:border-statusDanger/50 hover:bg-statusDanger/10 text-inkMuted hover:text-statusDanger flex items-center justify-center"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>

                  {missingTranscript && !editingPersona && (
                    <div
                      data-testid="dotongue-missing-transcript-bar"
                      className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-amber-50/80 dark:bg-amber-950/30 border border-amber-200/80 dark:border-amber-800/50"
                    >
                      <span className="text-xs font-medium text-amber-900 dark:text-amber-200 truncate">
                        Add clip transcript to generate
                      </span>
                      <button
                        type="button"
                        data-testid="dotongue-add-transcript-btn"
                        onClick={openTranscriptEditor}
                        className="dotrade-press shrink-0 h-7 px-3 rounded-full bg-inkPrimary text-canvas text-[11px] font-semibold"
                      >
                        Add
                      </button>
                    </div>
                  )}

                  {editingPersona && (
                    <form
                      data-testid="dotongue-edit-persona-form"
                      className="pt-2.5 border-t border-borderSubtle space-y-2.5"
                      onSubmit={(e) => {
                        e.preventDefault();
                        const nextName = personaDraftName.trim();
                        const nextTranscript = personaDraftTranscript.trim();
                        if (nextName && nextTranscript.length >= 4) {
                          updatePersonaMut.mutate({
                            id: selectedPersona.id,
                            name: nextName,
                            transcript: nextTranscript,
                          });
                        }
                      }}
                    >
                      <input
                        data-testid="dotongue-edit-persona-name"
                        value={personaDraftName}
                        onChange={(e) => setPersonaDraftName(e.target.value)}
                        placeholder="Persona name"
                        maxLength={80}
                        className="w-full h-9 px-3 rounded-xl bg-canvas border border-borderSubtle focus:border-borderStrong text-sm text-inkPrimary placeholder:text-inkMuted"
                      />
                      <div className="space-y-1">
                        <label
                          htmlFor="edit-persona-transcript"
                          className="block text-[11px] font-medium text-inkSecondary px-0.5"
                        >
                          Transcript
                        </label>
                        <textarea
                          ref={editTranscriptRef}
                          id="edit-persona-transcript"
                          data-testid="dotongue-edit-persona-transcript"
                          value={personaDraftTranscript}
                          onChange={(e) => setPersonaDraftTranscript(e.target.value)}
                          placeholder="Exact words spoken in the clip"
                          rows={2}
                          maxLength={1000}
                          className="w-full p-2.5 rounded-xl bg-canvas border border-borderSubtle focus:border-borderStrong text-xs text-inkPrimary placeholder:text-inkMuted resize-y"
                        />
                      </div>
                      <div className="flex items-center justify-end gap-2">
                        <button
                          type="button"
                          onClick={() => setEditingPersona(false)}
                          className="h-8 px-3 rounded-full bg-subtle text-inkSecondary text-xs font-medium inline-flex items-center gap-1"
                        >
                          <X className="w-3.5 h-3.5" />
                          Cancel
                        </button>
                        <button
                          type="submit"
                          data-testid="dotongue-save-persona-btn"
                          disabled={
                            !personaDraftName.trim() ||
                            personaDraftTranscript.trim().length < 4 ||
                            updatePersonaMut.isPending
                          }
                          className="dotrade-press h-8 px-4 rounded-full bg-inkPrimary text-canvas text-xs font-semibold inline-flex items-center gap-1 disabled:opacity-45"
                        >
                          <Check className="w-3.5 h-3.5" />
                          Save
                        </button>
                      </div>
                    </form>
                  )}
                </div>

                {/* Generate Card */}
                <form onSubmit={handleGenerate} className="dotrade-card p-4 space-y-3">
                  <textarea
                    ref={generateTextareaRef}
                    data-testid="dotongue-text-input"
                    value={text}
                    onChange={(e) => setText(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Enter" && (e.metaKey || e.ctrlKey)) {
                        e.preventDefault();
                        handleGenerate(e as unknown as React.FormEvent);
                      }
                    }}
                    rows={3}
                    maxLength={2000}
                    placeholder="Write Malayalam or Manglish…"
                    className="w-full p-3.5 rounded-2xl bg-canvas border border-borderSubtle focus:border-borderStrong text-sm text-inkPrimary placeholder:text-inkMuted resize-y min-h-[96px]"
                  />

                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <div className="inline-flex items-center p-0.5 rounded-full bg-subtle border border-borderSubtle">
                        {LANG_OPTIONS.map((opt) => (
                          <button
                            key={opt.value}
                            type="button"
                            onClick={() => setLanguage(opt.value)}
                            className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                              language === opt.value
                                ? "bg-surface text-inkPrimary shadow-sm"
                                : "text-inkSecondary hover:text-inkPrimary"
                            }`}
                          >
                            {opt.label}
                          </button>
                        ))}
                      </div>

                      <div className="inline-flex items-center p-0.5 rounded-full bg-subtle border border-borderSubtle">
                        {SPEED_OPTIONS.map((s) => (
                          <button
                            key={s}
                            type="button"
                            onClick={() => setSpeed(s)}
                            className={`px-2 py-1 rounded-full text-[11px] font-mono tabular-nums transition-colors ${
                              speed === s
                                ? "bg-surface text-inkPrimary shadow-sm font-semibold"
                                : "text-inkSecondary hover:text-inkPrimary"
                            }`}
                          >
                            {s === 1.0 ? "1.0×" : `${s}×`}
                          </button>
                        ))}
                      </div>

                      <div className="inline-flex items-center gap-1.5" role="group" aria-label="Vocal cues">
                        <button
                          type="button"
                          data-testid="dotongue-cue-laugh"
                          onClick={() => insertCue("[laughter]")}
                          className="dotrade-press h-7 px-2.5 rounded-full bg-surface border border-borderSubtle hover:border-borderStrong text-[11px] font-medium text-inkSecondary hover:text-inkPrimary transition-colors"
                        >
                          Laugh
                        </button>
                        <button
                          type="button"
                          data-testid="dotongue-cue-sigh"
                          onClick={() => insertCue("[sigh]")}
                          className="dotrade-press h-7 px-2.5 rounded-full bg-surface border border-borderSubtle hover:border-borderStrong text-[11px] font-medium text-inkSecondary hover:text-inkPrimary transition-colors"
                        >
                          Sigh
                        </button>
                      </div>
                    </div>

                    <button
                      type="submit"
                      data-testid="dotongue-generate-btn"
                      disabled={!text.trim() || createSpeechMut.isPending}
                      className="dotrade-press h-9 px-5 rounded-full bg-inkPrimary text-canvas text-xs font-semibold inline-flex items-center gap-2 disabled:opacity-45 hover:opacity-90"
                    >
                      <AudioLines className="w-3.5 h-3.5" />
                      {hasActiveJob ? "Queue" : "Generate"}
                    </button>
                  </div>

                  {genError && (
                    <p className="text-xs font-medium text-statusDanger">{genError}</p>
                  )}
                </form>

                {/* Speeches List (persisted server jobs: queued / synthesizing / failed / ready) */}
                <div className="space-y-3" data-testid="dotongue-speeches-list">
                  {!speechesLoading &&
                    speeches.map((sp) => {
                      if (isActiveJob(sp)) {
                        return (
                          <ActiveSpeechCard
                            key={sp.id}
                            speech={sp}
                            fetchedAt={speechesUpdatedAt || Date.now()}
                            onDelete={() => deleteSpeechMut.mutate(sp.id)}
                          />
                        );
                      }

                      if (sp.status === "failed") {
                        return (
                          <article
                            key={sp.id}
                            data-testid={`speech-failed-${sp.id}`}
                            className="dotrade-card p-4 border-statusDanger/35 bg-red-50/40 dark:bg-red-950/20 flex items-center justify-between gap-3"
                          >
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <AlertCircle className="w-4 h-4 text-statusDanger shrink-0 mt-0.5" />
                              <div className="min-w-0">
                                <p className="text-xs font-semibold text-inkPrimary truncate">
                                  {sp.title}
                                </p>
                                <p className="text-[11px] text-statusDanger truncate">
                                  {sp.error_message || "Generation failed"}
                                </p>
                              </div>
                            </div>
                            <div className="flex items-center gap-1.5 shrink-0">
                              <button
                                type="button"
                                data-testid={`speech-retry-${sp.id}`}
                                disabled={retrySpeechMut.isPending}
                                onClick={() => retrySpeechMut.mutate(sp.id)}
                                className="dotrade-press h-7 px-3 rounded-full bg-inkPrimary text-canvas text-[11px] font-semibold inline-flex items-center gap-1 disabled:opacity-45"
                              >
                                <RotateCcw className="w-3 h-3" />
                                Retry
                              </button>
                              <button
                                type="button"
                                onClick={() => deleteSpeechMut.mutate(sp.id)}
                                aria-label="Delete speech"
                                className="dotrade-press w-7 h-7 rounded-full hover:bg-statusDanger/10 text-inkMuted hover:text-statusDanger flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </article>
                        );
                      }

                      return (
                        <article
                          key={sp.id}
                          data-testid={`speech-card-${sp.id}`}
                          className={`dotrade-card p-4 space-y-2.5 ${
                            justCompletedId === sp.id ? "dt-complete-glow" : ""
                          }`}
                        >
                          <div className="flex items-start justify-between gap-2">
                            {editingSpeechId === sp.id ? (
                              <form
                                className="flex items-center gap-1.5 flex-1 min-w-0"
                                onSubmit={(e) => {
                                  e.preventDefault();
                                  if (speechDraftTitle.trim()) {
                                    renameSpeechMut.mutate({
                                      id: sp.id,
                                      title: speechDraftTitle.trim(),
                                    });
                                  }
                                }}
                              >
                                <input
                                  autoFocus
                                  value={speechDraftTitle}
                                  onChange={(e) => setSpeechDraftTitle(e.target.value)}
                                  maxLength={80}
                                  className="flex-1 min-w-0 h-7 px-2 rounded-lg bg-canvas border border-borderStrong text-xs font-medium text-inkPrimary"
                                />
                                <button
                                  type="submit"
                                  aria-label="Save title"
                                  className="w-7 h-7 rounded-lg bg-inkPrimary text-canvas flex items-center justify-center"
                                >
                                  <Check className="w-3 h-3" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingSpeechId(null)}
                                  aria-label="Cancel"
                                  className="w-7 h-7 rounded-lg bg-subtle text-inkSecondary flex items-center justify-center"
                                >
                                  <X className="w-3 h-3" />
                                </button>
                              </form>
                            ) : (
                              <div className="min-w-0 flex-1">
                                <div className="flex items-center gap-1.5">
                                  <h3 className="text-xs font-semibold text-inkPrimary truncate">
                                    {sp.title}
                                  </h3>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      setSpeechDraftTitle(sp.title);
                                      setEditingSpeechId(sp.id);
                                    }}
                                    aria-label="Rename speech"
                                    className="w-6 h-6 rounded-full hover:bg-subtle text-inkMuted hover:text-inkPrimary flex items-center justify-center shrink-0"
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                </div>
                              </div>
                            )}

                            <div className="flex items-center gap-1 shrink-0">
                              <a
                                href={sp.download_url}
                                download
                                aria-label="Download WAV"
                                className="dotrade-press w-7 h-7 rounded-full hover:bg-subtle text-inkMuted hover:text-inkPrimary flex items-center justify-center"
                              >
                                <Download className="w-3.5 h-3.5" />
                              </a>
                              <button
                                type="button"
                                onClick={() => deleteSpeechMut.mutate(sp.id)}
                                aria-label="Delete speech"
                                className="dotrade-press w-7 h-7 rounded-full hover:bg-statusDanger/10 text-inkMuted hover:text-statusDanger flex items-center justify-center"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          </div>

                          <MinimalAudioPlayer
                            src={sp.audio_url}
                            initialDuration={sp.duration_sec}
                            label={`Play ${sp.title}`}
                          />
                        </article>
                      );
                    })}
                </div>
              </section>
            )}
          </div>
        )}
      </main>

      {/* Create Persona Modal */}
      {modalOpen && (
        <div
          className="fixed inset-0 z-50 bg-black/45 backdrop-blur-[2px] flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => {
            if (uploadState !== "uploading") setModalOpen(false);
          }}
        >
          <div
            data-testid="dotongue-persona-modal"
            className="w-full sm:max-w-md rounded-t-[24px] sm:rounded-[24px] bg-surface border border-borderSubtle shadow-2xl p-5 space-y-4 pb-[max(1.25rem,env(safe-area-inset-bottom))]"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h2 className="text-sm font-display font-bold text-inkPrimary tracking-normal">
                New Persona
              </h2>
              <button
                type="button"
                disabled={uploadState === "uploading"}
                onClick={() => setModalOpen(false)}
                aria-label="Close"
                className="w-8 h-8 rounded-full hover:bg-subtle flex items-center justify-center text-inkMuted"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={handleCreatePersona} className="space-y-3.5">
              <input
                required
                data-testid="dotongue-persona-name-input"
                value={newName}
                onChange={(e) => setNewName(e.target.value)}
                disabled={uploadState === "uploading" || uploadState === "complete"}
                placeholder="Persona name"
                maxLength={80}
                className="w-full h-10 px-3.5 rounded-xl bg-canvas border border-borderSubtle focus:border-borderStrong text-sm text-inkPrimary placeholder:text-inkMuted"
              />

              <input
                value={newTag}
                onChange={(e) => setNewTag(e.target.value)}
                disabled={uploadState === "uploading" || uploadState === "complete"}
                placeholder="Tone (optional)"
                maxLength={32}
                className="w-full h-10 px-3.5 rounded-xl bg-canvas border border-borderSubtle focus:border-borderStrong text-sm text-inkPrimary placeholder:text-inkMuted"
              />

              <div className="pt-1">
                <VoiceUploadPill
                  file={newFile}
                  state={uploadState}
                  progress={uploadProgress}
                  errorMsg={uploadError}
                  disabled={uploadState === "uploading"}
                  onFileSelected={(f) => {
                    setNewFile(f);
                    setUploadState("idle");
                    setUploadError(null);
                    if (!newName.trim()) {
                      const stem = f.name.replace(/\.[^.]+$/, "").replace(/[_-]+/g, " ").trim();
                      if (stem) setNewName(stem.slice(0, 48));
                    }
                  }}
                  onValidationError={(msg) => {
                    setUploadState("error");
                    setUploadError(msg);
                  }}
                  onClear={() => {
                    setNewFile(null);
                    setUploadState("idle");
                    setUploadError(null);
                  }}
                />
              </div>

              <div className="space-y-1.5">
                <label
                  htmlFor="new-persona-transcript"
                  className="block text-xs font-medium text-inkSecondary px-0.5"
                >
                  Transcript
                </label>
                <textarea
                  id="new-persona-transcript"
                  required
                  data-testid="dotongue-persona-transcript-input"
                  value={newTranscript}
                  onChange={(e) => setNewTranscript(e.target.value)}
                  disabled={uploadState === "uploading" || uploadState === "complete"}
                  placeholder="Exact words spoken in the clip"
                  rows={3}
                  maxLength={1000}
                  className="w-full p-3 rounded-xl bg-canvas border border-borderSubtle focus:border-borderStrong text-sm text-inkPrimary placeholder:text-inkMuted resize-y"
                />
              </div>

              <button
                type="submit"
                data-testid="dotongue-create-persona-submit"
                disabled={
                  !newName.trim() ||
                  !newFile ||
                  newTranscript.trim().length < 4 ||
                  uploadState === "uploading" ||
                  uploadState === "complete"
                }
                className="dotrade-press w-full h-10 rounded-full bg-inkPrimary text-canvas text-xs font-semibold disabled:opacity-45 hover:opacity-90"
              >
                Create Persona
              </button>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
export default DoTongueStudioPage;

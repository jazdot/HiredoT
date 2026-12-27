/** Typed API helpers for doTongue Studio (same-origin backend proxy). */

export type DoTongueLang = "auto" | "ml" | "manglish" | "en";

export interface DoTongueMeta {
  model?: string;
  avg_rtf: number;
  avg_ttfa_ms: number;
  avg_norm_ms?: number;
  max_clip_sec?: number;
  supported_formats: string[];
  max_file_mb: number;
}

export interface PersonaDTO {
  id: string;
  remote_voice_id: string;
  name: string;
  style_tag: string | null;
  transcript: string;
  sample_filename: string;
  sample_duration_sec: number;
  sample_url: string;
  speech_count: number;
  created_at: string;
  updated_at: string;
  last_activity_at: string;
}

export type SpeechJobStatus =
  | "queued"
  | "normalizing"
  | "synthesizing"
  | "ready"
  | "failed";

export interface SpeechDTO {
  id: string;
  persona_id: string;
  title: string;
  input_text: string;
  language: DoTongueLang;
  speed: number;
  status: SpeechJobStatus;
  error_message: string;
  est_total_sec: number;
  elapsed_sec: number;
  started_at: string | null;
  duration_sec: number;
  generation_ms: number;
  audio_url: string;
  download_url: string;
  created_at: string;
}

async function dtFetch<T>(path: string, init: RequestInit = {}, retry = true): Promise<T> {
  const headers = new Headers(init.headers || {});
  if (!(init.body instanceof FormData) && !headers.has("Content-Type")) {
    headers.set("Content-Type", "application/json");
  }
  const resp = await fetch(path, { ...init, headers, credentials: "include" });
  if (resp.status === 401 && retry) {
    const ref = await fetch("/api/v1/auth/refresh", { method: "POST", credentials: "include" });
    if (ref.ok) return dtFetch<T>(path, init, false);
  }
  if (!resp.ok) {
    let msg = `Request failed (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) msg = typeof data.detail === "string" ? data.detail : "Request failed";
    } catch {
      // ignore
    }
    throw new Error(msg);
  }
  if (resp.status === 204) return undefined as T;
  return resp.json() as Promise<T>;
}

export const dotongueApi = {
  getMeta: () => dtFetch<DoTongueMeta>("/api/dotongue/meta"),
  listPersonas: () => dtFetch<PersonaDTO[]>("/api/dotongue/personas"),
  updatePersona: (
    id: string,
    patch: { name?: string; style_tag?: string | null; transcript?: string }
  ) =>
    dtFetch<PersonaDTO>(`/api/dotongue/personas/${id}`, {
      method: "PATCH",
      body: JSON.stringify(patch),
    }),
  deletePersona: (id: string) =>
    dtFetch<{ status: string; id: string }>(`/api/dotongue/personas/${id}`, {
      method: "DELETE",
    }),
  listSpeeches: (personaId: string) =>
    dtFetch<SpeechDTO[]>(`/api/dotongue/personas/${personaId}/speeches`),
  generateSpeech: (
    personaId: string,
    payload: { text: string; title?: string; language: DoTongueLang; speed: number }
  ) =>
    dtFetch<SpeechDTO>(`/api/dotongue/personas/${personaId}/speeches`, {
      method: "POST",
      body: JSON.stringify(payload),
    }),
  getSpeech: (speechId: string) => dtFetch<SpeechDTO>(`/api/dotongue/speeches/${speechId}`),
  retrySpeech: (speechId: string) =>
    dtFetch<SpeechDTO>(`/api/dotongue/speeches/${speechId}/retry`, {
      method: "POST",
    }),
  updateSpeech: (speechId: string, title: string) =>
    dtFetch<SpeechDTO>(`/api/dotongue/speeches/${speechId}`, {
      method: "PATCH",
      body: JSON.stringify({ title }),
    }),
  deleteSpeech: (speechId: string) =>
    dtFetch<{ status: string; id: string }>(`/api/dotongue/speeches/${speechId}`, {
      method: "DELETE",
    }),

  /** Upload persona audio with real byte progress (0-70%) + smooth encoding ease (70-96%). */
  createPersonaWithProgress: (
    params: { name: string; transcript: string; styleTag?: string; file: File },
    onProgress: (pct: number) => void
  ): Promise<PersonaDTO> => {
    return new Promise((resolve, reject) => {
      const form = new FormData();
      form.append("name", params.name);
      form.append("transcript", params.transcript.trim());
      if (params.styleTag && params.styleTag.trim()) {
        form.append("style_tag", params.styleTag.trim());
      }
      form.append("file", params.file);

      const xhr = new XMLHttpRequest();
      let easeTimer: number | null = null;
      let currentPct = 0;

      const emit = (v: number) => {
        const next = Math.max(currentPct, Math.min(100, Math.round(v)));
        if (next !== currentPct) {
          currentPct = next;
          onProgress(next);
        }
      };

      const stopEase = () => {
        if (easeTimer !== null) {
          window.clearInterval(easeTimer);
          easeTimer = null;
        }
      };

      xhr.open("POST", "/api/dotongue/personas", true);
      xhr.withCredentials = true;

      xhr.upload.onprogress = (ev) => {
        if (ev.lengthComputable && ev.total > 0) {
          const uploadPct = (ev.loaded / ev.total) * 70;
          emit(uploadPct);
          if (ev.loaded >= ev.total && easeTimer === null) {
            easeTimer = window.setInterval(() => {
              if (currentPct < 96) {
                emit(currentPct + (currentPct < 86 ? 3 : 1));
              }
            }, 180);
          }
        }
      };

      xhr.upload.onload = () => {
        emit(72);
        if (easeTimer === null) {
          easeTimer = window.setInterval(() => {
            if (currentPct < 96) {
              emit(currentPct + (currentPct < 86 ? 3 : 1));
            }
          }, 180);
        }
      };

      xhr.onerror = () => {
        stopEase();
        reject(new Error("Upload failed"));
      };

      xhr.onload = () => {
        stopEase();
        if (xhr.status >= 200 && xhr.status < 300) {
          emit(100);
          try {
            resolve(JSON.parse(xhr.responseText) as PersonaDTO);
          } catch {
            reject(new Error("Upload failed"));
          }
          return;
        }
        let msg = "Upload failed";
        try {
          const parsed = JSON.parse(xhr.responseText);
          if (parsed?.detail && typeof parsed.detail === "string") {
            msg = parsed.detail;
          }
        } catch {
          // ignore
        }
        reject(new Error(msg));
      };

      xhr.send(form);
    });
  },
};

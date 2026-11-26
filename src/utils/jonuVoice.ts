export const JONU_GREETING_TEXT =
  'जय मसी! मेरो नाम जोनु हो। म तपाईँको नेपाली बाइबल क्विज एपको सहायक हुँ। तपाईँलाई केही मद्दत चाहिन्छ? म तपाईँको लागि हाजिर छु। म केवल पवित्र बाइबलसँग सम्बन्धित प्रश्नहरूको उत्तर दिन्छु।';

export interface JonuVoiceCallbacks {
  onLoading?: () => void;
  onStart?: () => void;
  onPause?: () => void;
  onResume?: () => void;
  onEnd?: () => void;
  onAutoplayBlocked?: () => void;
  onError?: (err: unknown) => void;
}

let activeAudio: HTMLAudioElement | null = null;
let activeCallbacks: JonuVoiceCallbacks | null = null;
let currentPlaybackToken = 0;

export function pauseJonuVoice(): boolean {
  if (activeAudio && !activeAudio.paused && !activeAudio.ended) {
    activeAudio.pause();
    activeCallbacks?.onPause?.();
    return true;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    if (window.speechSynthesis.speaking && !window.speechSynthesis.paused) {
      window.speechSynthesis.pause();
      activeCallbacks?.onPause?.();
      return true;
    }
  }
  return false;
}

export function resumeJonuVoice(): boolean {
  if (activeAudio && activeAudio.paused && !activeAudio.ended) {
    void activeAudio.play().then(
      () => activeCallbacks?.onResume?.(),
      () => activeCallbacks?.onAutoplayBlocked?.()
    );
    return true;
  }
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      activeCallbacks?.onResume?.();
      return true;
    }
  }
  return false;
}

export function stopJonuVoice() {
  currentPlaybackToken += 1;
  if (activeAudio) {
    try {
      activeAudio.onplaying = null;
      activeAudio.onended = null;
      activeAudio.onerror = null;
      activeAudio.pause();
      activeAudio.currentTime = 0;
    } catch {
      // ignore cleanup error
    }
    activeAudio = null;
  }
  activeCallbacks = null;
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    window.speechSynthesis.cancel();
  }
}

export async function speakWithJonuFemaleVoice(
  text: string,
  callbacks?: JonuVoiceCallbacks | (() => void)
): Promise<void> {
  const cb: JonuVoiceCallbacks =
    typeof callbacks === 'function' ? { onEnd: callbacks } : callbacks || {};

  stopJonuVoice();
  const token = ++currentPlaybackToken;
  activeCallbacks = cb;

  cb.onLoading?.();
  try {
    const res = await fetch('/api/ai/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (token !== currentPlaybackToken) return;

    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.error || `TTS request failed with status ${res.status}`);
    }
    const data = await res.json();
    if (token !== currentPlaybackToken) return;

    const audioBase64 = data.audioBase64;
    const mimeType = data.mimeType || 'audio/mpeg';
    if (!audioBase64) {
      throw new Error('No audio data received from server.');
    }

    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    activeAudio = audio;
    audio.onplaying = () => {
      if (token === currentPlaybackToken) cb.onStart?.();
    };
    audio.onended = () => {
      if (activeAudio === audio) {
        activeAudio = null;
        activeCallbacks = null;
      }
      if (token === currentPlaybackToken) cb.onEnd?.();
    };
    audio.onerror = (e) => {
      if (activeAudio === audio) {
        activeAudio = null;
        activeCallbacks = null;
      }
      if (token === currentPlaybackToken) cb.onError?.(e);
    };

    try {
      await audio.play();
    } catch (playErr) {
      if (token !== currentPlaybackToken) return;
      const errName = playErr instanceof DOMException ? playErr.name : '';
      if (errName === 'NotAllowedError') {
        activeAudio = null;
        activeCallbacks = null;
        cb.onAutoplayBlocked?.();
        return;
      }
      throw playErr;
    }
  } catch (err) {
    if (token !== currentPlaybackToken) return;
    // Fallback to browser SpeechSynthesis only if server TTS request itself failed
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = text.includes('जय') || /[\u0900-\u097F]/.test(text) ? 'ne-NP' : 'en-US';
      utterance.rate = 0.95;
      utterance.onstart = () => {
        if (token === currentPlaybackToken) cb.onStart?.();
      };
      utterance.onend = () => {
        activeCallbacks = null;
        if (token === currentPlaybackToken) cb.onEnd?.();
      };
      utterance.onerror = (e) => {
        activeCallbacks = null;
        if (token === currentPlaybackToken) cb.onError?.(e);
      };
      window.speechSynthesis.speak(utterance);
      return;
    }
    cb.onError?.(err);
  }
}

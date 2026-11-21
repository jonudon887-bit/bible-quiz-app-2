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

export function pauseJonuVoice(): boolean {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    if (window.speechSynthesis.speaking) {
      window.speechSynthesis.pause();
      return true;
    }
  }
  return false;
}

export function resumeJonuVoice(): boolean {
  if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
    if (window.speechSynthesis.paused) {
      window.speechSynthesis.resume();
      return true;
    }
  }
  return false;
}

export function stopJonuVoice() {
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

  cb.onLoading?.();
  try {
    const res = await fetch('/api/ai/tts', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ text }),
    });
    if (!res.ok) {
      const errJson = await res.json().catch(() => ({}));
      throw new Error(errJson.error || `TTS request failed with status ${res.status}`);
    }
    const data = await res.json();
    const audioBase64 = data.audioBase64;
    const mimeType = data.mimeType || 'audio/wav';
    if (!audioBase64) {
      throw new Error('No audio data received from server.');
    }

    const audio = new Audio(`data:${mimeType};base64,${audioBase64}`);
    audio.onplaying = () => {
      cb.onStart?.();
    };
    audio.onended = () => {
      cb.onEnd?.();
    };
    audio.onerror = (e) => {
      cb.onError?.(e);
    };
    await audio.play();
  } catch (err) {
    // Fallback to browser SpeechSynthesis if server TTS encounters an issue
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const utterance = new SpeechSynthesisUtterance(text);
      utterance.lang = text.includes('जय') || /[\u0900-\u097F]/.test(text) ? 'ne-NP' : 'en-US';
      utterance.rate = 0.95;
      utterance.onstart = () => cb.onStart?.();
      utterance.onend = () => cb.onEnd?.();
      utterance.onerror = (e) => cb.onError?.(e);
      window.speechSynthesis.speak(utterance);
      return;
    }
    cb.onError?.(err);
  }
}

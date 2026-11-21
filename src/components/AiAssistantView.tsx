import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  BookOpen,
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  Database,
  History,
  Loader2,
  MessageSquarePlus,
  Mic,
  MicOff,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  Send,
  Sparkles,
  Square,
  Trash2,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import {
  auth,
  signInWithFirebaseGoogle,
  signOutFirebase,
  type FirebaseUser,
} from '@/firebase';
import {
  deleteUserConversation,
  listUserConversations,
  loadConversationMessages,
  saveConversationTurn,
  type CloudConversationSummary,
} from '@/services/firestoreConversations';
import type { AiProviderId, BibleBook, QuestionCategory } from '@/types';
import { apiRequest } from '@/utils/api';
import {
  JONU_GREETING_TEXT,
  pauseJonuVoice,
  resumeJonuVoice,
  speakWithJonuFemaleVoice,
  stopJonuVoice,
} from '@/utils/jonuVoice';
import { JonuWelcomeView } from '@/components/JonuWelcomeView';

interface AiAssistantViewProps {
  books: BibleBook[];
  contextBook?: BibleBook | null;
  contextCategory?: QuestionCategory;
  isOnline?: boolean;
  onNavigateRoute?: (route: any) => void;
  onSelectBook?: (book: BibleBook) => void;
  onToggleTheme?: () => void;
  onToggleReadingMode?: () => void;
}

interface DatabaseMatch {
  question_id: string;
  book_id: string;
  book_nepali: string;
  book_english: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref?: string;
  question_text: string;
  answer_text: string;
}

interface ChatMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  meta?: string;
  provider?: AiProviderId;
  model?: string;
  fallbackUsed?: boolean;
  databaseMatches?: DatabaseMatch[];
  createdAt: string;
}

interface ChatSession {
  session_id: string;
  title: string;
  book_id: string;
  messages: ChatMessage[];
  updated_at: string;
}

type SpeechRecInstance = {
  lang: string;
  interimResults: boolean;
  continuous: boolean;
  onresult: ((event: SpeechRecEvent) => void) | null;
  onerror: ((event: { error?: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};

type SpeechRecEvent = {
  resultIndex: number;
  results: ArrayLike<{
    isFinal: boolean;
    0: { transcript: string };
  }>;
};

const SESSIONS_STORAGE_KEY = 'nbq_ai_chat_sessions_v1';
const ACTIVE_SESSION_STORAGE_KEY = 'nbq_ai_active_session_v1';
const MAX_STORED_SESSIONS = 20;

function createGreetingMessage(): ChatMessage {
  return {
    id: `msg_welcome_${Date.now()}`,
    role: 'assistant',
    content: JONU_GREETING_TEXT,
    createdAt: new Date().toISOString(),
  };
}

function createFreshSession(bookId = ''): ChatSession {
  return {
    session_id: `chat_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    title: 'New Bible Study',
    book_id: bookId,
    messages: [createGreetingMessage()],
    updated_at: new Date().toISOString(),
  };
}

function loadStoredSessions(): ChatSession[] {
  try {
    const raw = localStorage.getItem(SESSIONS_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as ChatSession[];
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function saveStoredSessions(sessions: ChatSession[]) {
  try {
    localStorage.setItem(
      SESSIONS_STORAGE_KEY,
      JSON.stringify(sessions.slice(0, MAX_STORED_SESSIONS))
    );
  } catch {
    // ignore storage quota errors
  }
}

function getSpeechRecognitionConstructor(): (new () => SpeechRecInstance) | null {
  if (typeof window === 'undefined') return null;
  const win = window as unknown as {
    SpeechRecognition?: new () => SpeechRecInstance;
    webkitSpeechRecognition?: new () => SpeechRecInstance;
  };
  return win.SpeechRecognition || win.webkitSpeechRecognition || null;
}

function detectLanguageCode(text: string): 'ne-NP' | 'en-US' {
  return /[\u0900-\u097F]/.test(text) ? 'ne-NP' : 'en-US';
}

export const AiAssistantView: React.FC<AiAssistantViewProps> = ({
  books,
  contextBook,
  contextCategory,
  isOnline = true,
}) => {
  const [sessions, setSessions] = useState<ChatSession[]>(() => loadStoredSessions());
  const [activeSession, setActiveSession] = useState<ChatSession>(() => {
    const stored = loadStoredSessions();
    const activeId = localStorage.getItem(ACTIVE_SESSION_STORAGE_KEY);
    if (!contextBook && activeId) {
      const found = stored.find((s) => s.session_id === activeId);
      if (found) return found;
    }
    if (!contextBook && stored.length > 0) {
      return stored[0];
    }
    return createFreshSession(contextBook?.book_id || '');
  });

  const [selectedBookId, setSelectedBookId] = useState(
    contextBook?.book_id || activeSession.book_id || ''
  );
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [streamingMatches, setStreamingMatches] = useState<DatabaseMatch[]>([]);
  const [error, setError] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedMatchIds, setExpandedMatchIds] = useState<Set<string>>(() => new Set());
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [showWelcome, setShowWelcome] = useState<boolean>(() => {
    return !activeSession.messages.some((m) => m.role === 'user');
  });

  // Dual AI status
  const [aiStatus, setAiStatus] = useState<{
    enabled: boolean;
    configured: boolean;
    provider: string;
    backupProvider: string;
    model: string;
    backupModel: string;
  } | null>(null);

  // Voice Mode (Google Gemini Female Voice Kore + Native Mic STT)
  const [communicationMode, setCommunicationMode] = useState<'text' | 'voice'>('text');
  const [speechLang, setSpeechLang] = useState<'ne-NP' | 'en-US'>('ne-NP');
  const [isListening, setIsListening] = useState(false);
  const [interimTranscript, setInterimTranscript] = useState('');
  const [voiceError, setVoiceError] = useState('');
  const [autoSpeakReplies, setAutoSpeakReplies] = useState(true);
  const [autoSendVoice, setAutoSendVoice] = useState(true);
  const [speakingMessageId, setSpeakingMessageId] = useState<string | null>(null);
  const [ttsStatus, setTtsStatus] = useState<'idle' | 'loading' | 'speaking' | 'paused'>('idle');

  const speechRecAvailable = Boolean(getSpeechRecognitionConstructor());
  const ttsAvailable = true;

  // Firebase Google Auth + Firestore Private Conversation Sync
  const [firebaseUser, setFirebaseUser] = useState<FirebaseUser | null>(null);
  const [cloudConversations, setCloudConversations] = useState<CloudConversationSummary[]>([]);
  const [cloudSyncing, setCloudSyncing] = useState(false);
  const [cloudNotice, setCloudNotice] = useState('');
  const [syncedConvIds, setSyncedConvIds] = useState<Set<string>>(() => new Set());

  const messagesEndRef = useRef<HTMLDivElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecInstance | null>(null);

  // Sync contextBook changes
  useEffect(() => {
    if (contextBook?.book_id) {
      setSelectedBookId(contextBook.book_id);
    }
  }, [contextBook?.book_id]);

  // Listen to Firebase Auth state and load cloud conversations
  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      setFirebaseUser(fbUser);
      if (fbUser && fbUser.emailVerified && isOnline) {
        setCloudSyncing(true);
        try {
          const list = await listUserConversations(fbUser.uid);
          setCloudConversations(list);
          setSyncedConvIds(new Set(list.map((c: CloudConversationSummary) => c.conversationId)));
          setCloudNotice('');
        } catch {
          setCloudNotice('Cloud history unavailable offline; using local history.');
        } finally {
          setCloudSyncing(false);
        }
      } else {
        setCloudConversations([]);
      }
    });
    return () => unsub();
  }, [isOnline]);

  // Fetch non-secret Dual AI status
  useEffect(() => {
    if (!isOnline) return;
    apiRequest<{
      enabled: boolean;
      configured: boolean;
      provider: string;
      backupProvider: string;
      model: string;
      backupModel: string;
    }>('/api/ai/status')
      .then((res: any) => setAiStatus(res))
      .catch(() => {
        // handled when sending prompt
      });
  }, [isOnline]);

  // Persist active session locally
  useEffect(() => {
    localStorage.setItem(ACTIVE_SESSION_STORAGE_KEY, activeSession.session_id);
    const hasUserMessage = activeSession.messages.some((m) => m.role === 'user');
    if (!hasUserMessage) return;

    setSessions((prev) => {
      const others = prev.filter((s) => s.session_id !== activeSession.session_id);
      const next = [activeSession, ...others].slice(0, MAX_STORED_SESSIONS);
      saveStoredSessions(next);
      return next;
    });
  }, [activeSession]);

  // Scroll to bottom on message or stream update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession.messages.length, streamingReply, loading]);

  // Clean up mic / TTS on unmount
  useEffect(() => {
    return () => {
      recognitionRef.current?.abort();
      stopJonuVoice();
    };
  }, []);

  const activeBook = books.find((b) => b.book_id === selectedBookId);

  // ==================== VOICE: GOOGLE GEMINI FEMALE VOICE (KORE) ====================
  const stopSpeaking = () => {
    stopJonuVoice();
    setSpeakingMessageId(null);
    setTtsStatus('idle');
  };

  const speakMessage = (messageId: string, rawText: string) => {
    setVoiceError('');
    setSpeakingMessageId(messageId);
    setTtsStatus('loading');
    void speakWithJonuFemaleVoice(rawText, {
      onLoading: () => {
        setSpeakingMessageId(messageId);
        setTtsStatus('loading');
      },
      onStart: () => {
        setSpeakingMessageId(messageId);
        setTtsStatus('speaking');
      },
      onPause: () => setTtsStatus('paused'),
      onResume: () => setTtsStatus('speaking'),
      onEnd: () => {
        setSpeakingMessageId(null);
        setTtsStatus('idle');
      },
      onAutoplayBlocked: () => {
        setSpeakingMessageId(null);
        setTtsStatus('idle');
        setVoiceError('Tap "Listen" on Jonu’s message to hear her female voice.');
      },
      onError: (msg: unknown) => {
        setSpeakingMessageId(null);
        setTtsStatus('idle');
        setVoiceError(msg instanceof Error ? msg.message : String(msg));
      },
    });
  };

  const togglePauseResumeSpeech = () => {
    if (ttsStatus === 'speaking') {
      if (pauseJonuVoice()) setTtsStatus('paused');
    } else if (ttsStatus === 'paused') {
      if (resumeJonuVoice()) setTtsStatus('speaking');
    }
  };

  // ==================== VOICE: MICROPHONE SPEECH-TO-TEXT (FREE NATIVE) ====================
  const stopListening = () => {
    try {
      recognitionRef.current?.stop();
    } catch {
      // ignore
    }
    setIsListening(false);
    setInterimTranscript('');
  };

  const startListening = () => {
    const SpeechRec = getSpeechRecognitionConstructor();
    if (!SpeechRec) {
      setVoiceError(
        'Voice input (SpeechRecognition) is unavailable on this browser. Please type your Bible question below.'
      );
      return;
    }

    // Interrupt AI speech immediately when user taps mic
    stopSpeaking();
    setVoiceError('');

    try {
      const rec = new SpeechRec();
      rec.lang = speechLang;
      rec.interimResults = true;
      rec.continuous = false;

      rec.onresult = (event: SpeechRecEvent) => {
        let finalChunk = '';
        let interimChunk = '';
        for (let i = event.resultIndex; i < event.results.length; i += 1) {
          const item = event.results[i];
          const text = item[0]?.transcript || '';
          if (item.isFinal) {
            finalChunk += `${text} `;
          } else {
            interimChunk += text;
          }
        }
        setInterimTranscript(interimChunk.trim());
        if (finalChunk.trim()) {
          const spokenText = finalChunk.trim();
          setInterimTranscript('');
          if (communicationMode === 'voice' && autoSendVoice) {
            setIsListening(false);
            try {
              rec.stop();
            } catch {
              // ignore
            }
            void sendPrompt(spokenText);
          } else {
            setInput((prev) => {
              const base = prev.trim();
              return base ? `${base} ${spokenText}` : spokenText;
            });
          }
        }
      };

      rec.onerror = (ev) => {
        const code = ev.error || 'unknown';
        if (code === 'not-allowed' || code === 'service-not-allowed') {
          setVoiceError('Microphone permission denied. Allow microphone access or type your question.');
        } else if (code === 'no-speech') {
          setVoiceError('No speech detected. Please speak clearly into the microphone and try again.');
        } else {
          setVoiceError(`Voice recognition unavailable (${code}). You can continue using Text mode.`);
        }
        setIsListening(false);
        setInterimTranscript('');
      };

      rec.onend = () => {
        setIsListening(false);
        setInterimTranscript('');
      };

      recognitionRef.current = rec;
      setIsListening(true);
      rec.start();
    } catch {
      setIsListening(false);
      setVoiceError('Could not start microphone recognition. Please type your Bible question.');
    }
  };

  // ==================== CLOUD SYNC & SESSION ACTIONS ====================
  const handleFirebaseSignIn = async () => {
    setCloudNotice('');
    try {
      const u = await signInWithFirebaseGoogle();
      setFirebaseUser(u);
    } catch (err) {
      setCloudNotice(
        err instanceof Error
          ? `Google Sign-In skipped (${err.message.slice(0, 80)}). Local chat history still works.`
          : 'Google Sign-In failed. Local chat history remains active.'
      );
    }
  };

  const handleFirebaseSignOut = async () => {
    await signOutFirebase();
    setFirebaseUser(null);
    setCloudConversations([]);
  };

  const handleNewChat = () => {
    stopSpeaking();
    stopListening();
    setError('');
    setLastFailedPrompt('');
    setConfirmClear(false);
    const fresh = createFreshSession(selectedBookId);
    setActiveSession(fresh);
    setHistoryOpen(false);
  };

  const handleClearConversation = () => {
    if (!confirmClear) {
      setConfirmClear(true);
      return;
    }
    stopSpeaking();
    setConfirmClear(false);
    setError('');
    setLastFailedPrompt('');
    const cleared: ChatSession = {
      ...activeSession,
      title: 'New Bible Study',
      messages: [createGreetingMessage()],
      updated_at: new Date().toISOString(),
    };
    setActiveSession(cleared);
    setSessions((prev) => {
      const next = prev.filter((s) => s.session_id !== activeSession.session_id);
      saveStoredSessions(next);
      return next;
    });
  };

  const handleLoadSession = (session: ChatSession) => {
    stopSpeaking();
    setError('');
    setLastFailedPrompt('');
    setConfirmClear(false);
    setActiveSession(session);
    setSelectedBookId(session.book_id || '');
    setHistoryOpen(false);
  };

  const handleLoadCloudConversation = async (summary: CloudConversationSummary) => {
    if (!firebaseUser) return;
    stopSpeaking();
    setCloudSyncing(true);
    setError('');
    try {
      const cloudMsgs = await loadConversationMessages(firebaseUser.uid, summary.conversationId);
      const mapped: ChatMessage[] = cloudMsgs.map((m) => {
        const provider: AiProviderId | undefined =
          m.provider === 'freellmapi' || m.provider === 'gemini' || m.provider === 'openrouter'
            ? m.provider
            : undefined;
        const providerTitle =
          provider === 'freellmapi'
            ? 'FreeLLMAPI'
            : provider === 'openrouter'
            ? 'OpenRouter Secondary'
            : 'Google Gemini';
        return {
          id: m.messageId,
          role: m.role,
          content: m.content,
          provider,
          model: m.model,
          meta: provider ? `${providerTitle} · ${m.model || 'free'}` : undefined,
          createdAt: m.createdAtIso,
        };
      });
      setActiveSession({
        session_id: summary.conversationId,
        title: summary.title,
        book_id: summary.bookId,
        messages: mapped.length > 0 ? mapped : [createGreetingMessage()],
        updated_at: summary.updatedAtIso,
      });
      setSelectedBookId(summary.bookId || '');
      setHistoryOpen(false);
    } catch {
      setError('Could not load conversation from Cloud Firestore.');
    } finally {
      setCloudSyncing(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.session_id !== sessionId);
      saveStoredSessions(next);
      return next;
    });
    if (firebaseUser && syncedConvIds.has(sessionId)) {
      try {
        await deleteUserConversation(firebaseUser.uid, sessionId);
        setCloudConversations((prev) => prev.filter((c) => c.conversationId !== sessionId));
        setSyncedConvIds((prev) => {
          const next = new Set(prev);
          next.delete(sessionId);
          return next;
        });
      } catch {
        // ignore if already removed
      }
    }
    if (activeSession.session_id === sessionId) {
      setActiveSession(createFreshSession(selectedBookId));
    }
  };

  const handleClearAllHistory = () => {
    setSessions([]);
    saveStoredSessions([]);
    setActiveSession(createFreshSession(selectedBookId));
    setHistoryOpen(false);
  };

  const toggleMatchExpand = (key: string) => {
    setExpandedMatchIds((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  };

  const handleCopyMessage = async (msgId: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(msgId);
      setTimeout(() => setCopiedId((prev) => (prev === msgId ? null : prev)), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleStopStream = () => {
    abortControllerRef.current?.abort();
    abortControllerRef.current = null;
    setLoading(false);
  };

  // ==================== STREAMING DUAL AI PROMPT EXECUTION ====================
  const sendPrompt = async (
    textToSend: string,
    options?: { isRetry?: boolean; isRegenerate?: boolean }
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading) return;

    if (isListening) stopListening();
    stopSpeaking();

    if (!isOnline) {
      setError('You are currently offline. Connect to the internet to ask the Dual AI Bible Assistant.');
      setLastFailedPrompt(trimmed);
      return;
    }

    setError('');
    setLastFailedPrompt('');
    setConfirmClear(false);
    setStreamingReply('');
    setStreamingMatches([]);

    const priorMessages = activeSession.messages;
    let workingMessages = priorMessages;
    let currentUserMsg: ChatMessage | null = null;

    if (options?.isRegenerate) {
      // Drop last assistant message if regenerating, keep user question intact
      const last = workingMessages[workingMessages.length - 1];
      if (last && last.role === 'assistant') {
        workingMessages = workingMessages.slice(0, -1);
      }
      setActiveSession((prev) => ({
        ...prev,
        messages: workingMessages,
        updated_at: new Date().toISOString(),
      }));
    } else if (!options?.isRetry) {
      currentUserMsg = {
        id: `msg_usr_${Date.now()}`,
        role: 'user',
        content: trimmed,
        createdAt: new Date().toISOString(),
      };
      workingMessages = [...priorMessages, currentUserMsg];

      const derivedTitle =
        priorMessages.some((m) => m.role === 'user') && activeSession.title !== 'New Bible Study'
          ? activeSession.title
          : trimmed.slice(0, 48) + (trimmed.length > 48 ? '...' : '');

      setActiveSession((prev) => ({
        ...prev,
        title: derivedTitle,
        book_id: selectedBookId,
        messages: workingMessages,
        updated_at: new Date().toISOString(),
      }));
      setInput('');
    } else {
      const lastUser = [...workingMessages].reverse().find((m) => m.role === 'user');
      if (lastUser) currentUserMsg = lastUser;
    }

    setLoading(true);
    const controller = new AbortController();
    abortControllerRef.current = controller;

    let assembledReply = '';
    let assembledMatches: DatabaseMatch[] = [];
    let finalMeta: {
      reply?: string;
      provider?: AiProviderId;
      model?: string;
      fallback_used?: boolean;
      latency_ms?: number;
      database_matches?: DatabaseMatch[];
    } | null = null;

    try {
      const response = await fetch('/api/ai/assistant/stream', {
        method: 'POST',
        credentials: 'include',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          message: trimmed,
          bookId: activeBook ? activeBook.book_id : '',
          bookName: activeBook ? `${activeBook.nepali_name} (${activeBook.english_name})` : '',
          category: contextCategory || '',
          allowDuplicate: Boolean(options?.isRetry || options?.isRegenerate),
          history: workingMessages
            .slice(-8)
            .map((m) => ({ role: m.role, content: m.content })),
        }),
      });

      const contentType = response.headers.get('content-type') || '';
      if (!response.ok || !contentType.includes('text/event-stream') || !response.body) {
        const errBody = await response.json().catch(() => ({ error: `HTTP ${response.status}` }));
        throw new Error(errBody.error || `Request failed (${response.status})`);
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let streamError: string | null = null;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });

        const frames = buffer.split('\n\n');
        buffer = frames.pop() || '';

        for (const frame of frames) {
          const lines = frame.split('\n');
          let eventName = 'message';
          let dataLine = '';
          for (const line of lines) {
            if (line.startsWith('event:')) eventName = line.slice(6).trim();
            else if (line.startsWith('data:')) dataLine += line.slice(5).trim();
          }
          if (!dataLine) continue;
          try {
            const payload = JSON.parse(dataLine);
            if (eventName === 'meta' && Array.isArray(payload.database_matches)) {
              assembledMatches = payload.database_matches;
              setStreamingMatches(assembledMatches);
            } else if (eventName === 'chunk' && typeof payload.text === 'string') {
              assembledReply += payload.text;
              setStreamingReply(assembledReply);
            } else if (eventName === 'done') {
              finalMeta = payload;
            } else if (eventName === 'error') {
              streamError = payload.error || 'AI provider failed.';
            }
          } catch {
            // ignore incomplete JSON
          }
        }
      }

      if (streamError) {
        throw new Error(streamError);
      }

      const finalText = (finalMeta?.reply || assembledReply).trim();
      if (!finalText) {
        throw new Error('The AI assistant returned an empty response. Please tap Retry.');
      }

      const usedProvider: AiProviderId =
        finalMeta?.provider === 'freellmapi' ||
        finalMeta?.provider === 'gemini' ||
        finalMeta?.provider === 'openrouter'
          ? finalMeta.provider
          : 'freellmapi';
      const usedModel = finalMeta?.model || aiStatus?.model || 'auto';
      const fallbackUsed = Boolean(finalMeta?.fallback_used);
      const providerName =
        usedProvider === 'freellmapi'
          ? 'FreeLLMAPI'
          : usedProvider === 'openrouter'
          ? 'OpenRouter'
          : 'Google Gemini';
      const providerLabel = `${providerName} · ${usedModel}${fallbackUsed ? ' (Secondary Fallback)' : ''}`;

      const assistantMsg: ChatMessage = {
        id: `msg_ai_${Date.now()}`,
        role: 'assistant',
        content: finalText,
        provider: usedProvider,
        model: usedModel,
        fallbackUsed,
        meta: `${providerLabel}${finalMeta?.latency_ms ? ` · ${finalMeta.latency_ms}ms` : ''}`,
        databaseMatches: finalMeta?.database_matches || assembledMatches,
        createdAt: new Date().toISOString(),
      };

      const nextTitle =
        priorMessages.some((m) => m.role === 'user') && activeSession.title !== 'New Bible Study'
          ? activeSession.title
          : trimmed.slice(0, 48) + (trimmed.length > 48 ? '...' : '');

      setActiveSession((prev) => ({
        ...prev,
        title: nextTitle,
        book_id: selectedBookId,
        messages: [...prev.messages, assistantMsg],
        updated_at: new Date().toISOString(),
      }));
      setStreamingReply('');
      setStreamingMatches([]);

      // Auto-speak answer if user is in Voice Mode with Auto-Speak enabled
      if (communicationMode === 'voice' && autoSpeakReplies && ttsAvailable) {
        speakMessage(assistantMsg.id, assistantMsg.content);
      }

      // Persist turn to private Cloud Firestore if authenticated via Firebase Google Auth
      if (firebaseUser && firebaseUser.emailVerified && currentUserMsg) {
        const isNewCloud = !syncedConvIds.has(activeSession.session_id);
        const targetConvId = activeSession.session_id;
        saveConversationTurn({
          uid: firebaseUser.uid,
          conversationId: targetConvId,
          isNewConversation: isNewCloud,
          title: nextTitle,
          bookId: selectedBookId,
          totalMessageCount: workingMessages.length + 1,
          userMessage: { id: currentUserMsg.id, content: currentUserMsg.content },
          assistantMessage: {
            id: assistantMsg.id,
            content: assistantMsg.content,
            provider: usedProvider,
            model: usedModel,
          },
        })
          .then(async () => {
            setSyncedConvIds((prev) => new Set(prev).add(targetConvId));
            const updatedList = await listUserConversations(firebaseUser.uid);
            setCloudConversations(updatedList);
          })
          .catch(() => {
            setCloudNotice('Could not sync latest message to Firestore; kept safely in local storage.');
          });
      }
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        if (assembledReply.trim()) {
          const partialMsg: ChatMessage = {
            id: `msg_ai_${Date.now()}`,
            role: 'assistant',
            content: `${assembledReply.trim()}\n\n[Stopped by user]`,
            meta: 'Stopped mid-stream',
            databaseMatches: assembledMatches,
            createdAt: new Date().toISOString(),
          };
          setActiveSession((prev) => ({
            ...prev,
            messages: [...prev.messages, partialMsg],
            updated_at: new Date().toISOString(),
          }));
        }
      } else {
        setError(err instanceof Error ? err.message : 'Unable to reach Dual AI Bible Assistant.');
        setLastFailedPrompt(trimmed);
      }
      setStreamingReply('');
      setStreamingMatches([]);
    } finally {
      abortControllerRef.current = null;
      setLoading(false);
    }
  };

  const handleRegenerateLast = () => {
    const lastUser = [...activeSession.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    sendPrompt(lastUser.content, { isRegenerate: true });
  };

  const quickPrompts = [
    {
      label: 'पद व्याख्या (नेपाली)',
      prompt: 'यूहन्ना ३:१६ को अर्थ सरल नेपालीमा बुझाउनुहोस्।',
    },
    {
      label: 'अध्याय / कथा',
      prompt: 'उत्पत्ति १ अनुसार ६ दिनको सृष्टि क्रम सरल नेपालीमा बुझाउनुहोस्।',
    },
    {
      label: 'VIQ बनाउनुहोस्',
      prompt: 'प्रस्थान पुस्तकबाट ३ वटा VIQ (Very Important Questions) र उत्तर बनाउनुहोस्।',
    },
    {
      label: 'DQ बनाउनुहोस्',
      prompt: 'रूथको पुस्तकबाट २ वटा DQ (Detailed Questions) र विस्तृत उत्तर बनाउनुहोस्।',
    },
    {
      label: 'कठिन शब्द अर्थ',
      prompt: 'बाइबलमा "अनुग्रह" (Grace) र "पवित्रता" शब्दको अर्थ बुझाउनुहोस्।',
    },
    {
      label: 'English Study + Quiz',
      prompt: 'Explain Psalm 23 briefly and create 2 Bible quiz questions with answers.',
    },
  ];

  const hasUserMessages = activeSession.messages.some((m) => m.role === 'user');
  const lastAssistantId = [...activeSession.messages]
    .reverse()
    .find((m) => m.role === 'assistant' && !m.id.startsWith('msg_welcome_'))?.id;

  if (showWelcome) {
    return (
      <JonuWelcomeView
        onStartChat={() => setShowWelcome(false)}
        onSelectShortcut={(promptText) => {
          setShowWelcome(false);
          void sendPrompt(promptText);
        }}
      />
    );
  }

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>Dual AI Bible Study Assistant</span>
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-slate-400">
            Primary: FreeLLMAPI ({aiStatus?.provider === 'freellmapi' ? aiStatus.model : 'auto'}) · Secondary: Google Gemini &amp; OpenRouter · Nepali &amp; English Text + Voice
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Text / Voice Mode Toggle */}
          <div className="inline-flex p-0.5 rounded-lg bg-stone-200/80 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                stopListening();
                setCommunicationMode('text');
              }}
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold transition-colors ${
                communicationMode === 'text'
                  ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                  : 'text-stone-600 dark:text-slate-400'
              }`}
            >
              Text
            </button>
            <button
              type="button"
              onClick={() => setCommunicationMode('voice')}
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1 transition-colors ${
                communicationMode === 'voice'
                  ? 'bg-amber-700 text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-400'
              }`}
            >
              <Mic className="w-3.5 h-3.5" />
              <span>Voice</span>
            </button>
          </div>

          <button
            type="button"
            onClick={handleNewChat}
            className="min-h-[42px] px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0" />
            <span>New Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className={`min-h-[42px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors ${
              historyOpen
                ? 'bg-amber-50 border-amber-600 text-amber-800 dark:bg-amber-950/60 dark:border-amber-600 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span>
              History ({firebaseUser ? Math.max(cloudConversations.length, sessions.length) : sessions.length})
            </span>
          </button>

          {hasUserMessages && (
            <button
              type="button"
              onClick={handleClearConversation}
              className={`min-h-[42px] px-3 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 transition-colors ${
                confirmClear
                  ? 'bg-red-600 border-red-600 text-white'
                  : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300 hover:text-red-600'
              }`}
              title="Clear current conversation"
            >
              <RotateCcw className="w-4 h-4 shrink-0" />
              <span>{confirmClear ? 'Confirm Clear' : 'Clear'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Book Context + Cloud Firestore Sync Bar */}
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
        <div className="flex flex-wrap items-center gap-2.5">
          <select
            value={selectedBookId}
            onChange={(e) => setSelectedBookId(e.target.value)}
            className="w-full sm:w-auto sm:min-w-[260px] min-h-[42px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100"
            aria-label="Bible book context"
          >
            <option value="">General Bible Study (All 66 Books)</option>
            {books.map((b) => (
              <option key={b.book_id} value={b.book_id}>
                {b.book_order}. {b.nepali_name} ({b.english_name})
              </option>
            ))}
          </select>

          {communicationMode === 'voice' && (
            <div className="flex flex-wrap items-center gap-2">
              <select
                value={speechLang}
                onChange={(e) => setSpeechLang(e.target.value === 'en-US' ? 'en-US' : 'ne-NP')}
                className="min-h-[42px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                aria-label="Voice language"
              >
                <option value="ne-NP">Voice: Nepali (नेपाली)</option>
                <option value="en-US">Voice: English</option>
              </select>

              <button
                type="button"
                onClick={() => setAutoSpeakReplies((v) => !v)}
                className={`min-h-[42px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                  autoSpeakReplies
                    ? 'bg-amber-50 border-amber-500 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300'
                }`}
              >
                {autoSpeakReplies ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
                <span>{autoSpeakReplies ? 'Auto-Speak On' : 'Auto-Speak Off'}</span>
              </button>

              <button
                type="button"
                onClick={() => setAutoSendVoice((v) => !v)}
                className={`min-h-[42px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
                  autoSendVoice
                    ? 'bg-amber-50 border-amber-500 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300'
                    : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-600 dark:text-slate-300'
                }`}
              >
                <Mic className="w-3.5 h-3.5" />
                <span>{autoSendVoice ? 'Auto-Send On' : 'Edit First'}</span>
              </button>
            </div>
          )}
        </div>

        {/* Firebase Google Cloud Sync Status */}
        <div className="flex flex-wrap items-center gap-2">
          {firebaseUser ? (
            <div className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 text-xs text-emerald-800 dark:text-emerald-300">
              <Cloud className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate max-w-[180px]">
                {cloudSyncing ? 'Syncing...' : `Synced: ${firebaseUser.email || 'Google'}`}
              </span>
              <button
                type="button"
                onClick={handleFirebaseSignOut}
                className="ml-1 underline hover:no-underline font-medium"
              >
                Sign out
              </button>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleFirebaseSignIn}
              className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 text-xs font-medium text-stone-700 dark:text-slate-200 inline-flex items-center gap-1.5"
            >
              <CloudOff className="w-3.5 h-3.5 text-stone-400" />
              <span>Sync Chats via Google (Firestore)</span>
            </button>
          )}
        </div>
      </div>

      {/* Offline / Disabled / Voice Capability Notices */}
      {!isOnline && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 text-xs text-amber-800 dark:text-amber-300">
          <WifiOff className="w-4 h-4 shrink-0" />
          <span>Offline mode: AI Assistant needs internet. Downloaded Bible books remain readable offline.</span>
        </div>
      )}

      {isOnline && aiStatus && !aiStatus.enabled && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>Bible AI Assistant is currently disabled in Admin Settings.</span>
        </div>
      )}

      {communicationMode === 'voice' && (!speechRecAvailable || !ttsAvailable) && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-stone-100 dark:bg-slate-800/80 border border-stone-200 dark:border-slate-700 text-xs text-stone-700 dark:text-slate-300">
          <MicOff className="w-4 h-4 shrink-0 text-amber-700" />
          <span>
            {!speechRecAvailable && !ttsAvailable
              ? 'Voice APIs are unavailable on this browser. Automatic Text-Only fallback is active.'
              : !speechRecAvailable
              ? 'Microphone speech-to-text is unavailable on this browser; text input + voice playback remain available.'
              : 'Voice playback (speechSynthesis) is unavailable; speech-to-text & text chat remain active.'}
          </span>
        </div>
      )}

      {voiceError && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800 text-xs text-amber-900 dark:text-amber-200">
          <span>{voiceError}</span>
          <button type="button" onClick={() => setVoiceError('')} aria-label="Dismiss voice warning">
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {cloudNotice && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-stone-100 dark:bg-slate-800 text-xs text-stone-600 dark:text-slate-300">
          <span>{cloudNotice}</span>
          <button type="button" onClick={() => setCloudNotice('')}>
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Collapsible Chat History Panel (Cloud Firestore + Local Sessions) */}
      {historyOpen && (
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900 dark:text-slate-100 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>
                Saved Bible Study Conversations {firebaseUser ? '(Firestore Cloud + Local)' : '(Local Device)'}
              </span>
            </h2>
            <div className="flex items-center gap-2">
              {sessions.length > 0 && (
                <button
                  type="button"
                  onClick={handleClearAllHistory}
                  className="min-h-[36px] px-2.5 py-1 rounded-md text-xs text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 font-medium"
                >
                  Clear Local
                </button>
              )}
              <button
                type="button"
                onClick={() => setHistoryOpen(false)}
                className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-md text-stone-500 hover:bg-stone-100 dark:hover:bg-slate-800"
                aria-label="Close chat history"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>

          {firebaseUser && cloudConversations.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-semibold uppercase tracking-wide text-emerald-700 dark:text-emerald-400 flex items-center gap-1">
                <Cloud className="w-3.5 h-3.5" />
                <span>Private Cloud History ({cloudConversations.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                {cloudConversations.map((c: any) => {
                  const isCurrent = c.conversationId === activeSession.session_id;
                  const cBook = books.find((b) => b.book_id === c.bookId);
                  return (
                    <div
                      key={c.conversationId}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                        isCurrent
                          ? 'bg-amber-50/70 border-amber-500 dark:bg-amber-950/40 dark:border-amber-700'
                          : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadCloudConversation(c)}
                        className="flex-1 min-w-0 text-left space-y-0.5 py-0.5"
                      >
                        <div className="text-xs font-semibold font-nepali text-stone-900 dark:text-slate-100 truncate">
                          {c.title}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                          {cBook ? `${cBook.nepali_name} · ` : ''}
                          {c.messageCount} msgs · {new Date(c.updatedAtIso).toLocaleDateString()}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(c.conversationId)}
                        className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600"
                        aria-label="Delete cloud conversation"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {sessions.length === 0 && cloudConversations.length === 0 ? (
            <p className="text-xs text-stone-500 dark:text-slate-400 py-2">
              No saved conversations yet. Ask a Bible question below and your study chats will be saved here.
            </p>
          ) : (
            sessions.length > 0 && (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-52 overflow-y-auto">
                {sessions.map((s) => {
                  const isCurrent = s.session_id === activeSession.session_id;
                  const sessionBook = books.find((b) => b.book_id === s.book_id);
                  const msgCount = s.messages.filter((m) => m.role === 'user').length;
                  return (
                    <div
                      key={s.session_id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border transition-colors ${
                        isCurrent
                          ? 'bg-amber-50/70 border-amber-500 dark:bg-amber-950/40 dark:border-amber-700'
                          : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => handleLoadSession(s)}
                        className="flex-1 min-w-0 text-left space-y-0.5 py-1"
                      >
                        <div className="text-xs font-semibold font-nepali text-stone-900 dark:text-slate-100 truncate">
                          {s.title}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                          {sessionBook ? `${sessionBook.nepali_name} · ` : 'All Books · '}
                          {msgCount} {msgCount === 1 ? 'question' : 'questions'}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(s.session_id)}
                        className="min-h-[36px] min-w-[36px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600 hover:bg-red-50 dark:hover:bg-red-950/40 shrink-0"
                        aria-label="Delete conversation"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )
          )}
        </div>
      )}

      {/* Suggested Bible Questions */}
      <div className="flex flex-wrap gap-2">
        {quickPrompts.map((qp) => (
          <button
            key={qp.prompt}
            type="button"
            disabled={loading}
            onClick={() => sendPrompt(qp.prompt)}
            className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 disabled:opacity-50 text-xs text-stone-700 dark:text-slate-300 text-left transition-colors"
          >
            <span className="font-semibold text-amber-800 dark:text-amber-400 mr-1.5">
              {qp.label}:
            </span>
            <span className="font-nepali">{qp.prompt}</span>
          </button>
        ))}
      </div>

      {/* Active Voice Status / Waveform Bar */}
      {(isListening || ttsStatus !== 'idle') && (
        <div className="px-4 py-2.5 rounded-xl bg-amber-50 dark:bg-amber-950/50 border border-amber-200 dark:border-amber-800 flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3">
            {/* Animated Equalizer Bars */}
            <div className="flex items-end gap-1 h-4" aria-hidden="true">
              <span className="w-1 h-2 bg-amber-700 dark:bg-amber-400 rounded-full animate-pulse motion-reduce:animate-none" />
              <span className="w-1 h-4 bg-amber-700 dark:bg-amber-400 rounded-full animate-pulse motion-reduce:animate-none" />
              <span className="w-1 h-3 bg-amber-700 dark:bg-amber-400 rounded-full animate-pulse motion-reduce:animate-none" />
              <span className="w-1 h-4 bg-amber-700 dark:bg-amber-400 rounded-full animate-pulse motion-reduce:animate-none" />
            </div>
            <span className="text-xs font-medium text-amber-900 dark:text-amber-200">
              {isListening
                ? `Listening (${speechLang === 'ne-NP' ? 'नेपाली' : 'English'})... ${interimTranscript ? `"${interimTranscript}"` : 'Speak now'}`
                : ttsStatus === 'loading'
                ? 'Generating Jonu female voice...'
                : ttsStatus === 'speaking'
                ? 'Jonu is speaking aloud...'
                : 'Voice playback paused'}
            </span>
          </div>

          <div className="flex items-center gap-2">
            {isListening && (
              <button
                type="button"
                onClick={stopListening}
                className="min-h-[34px] px-3 py-1 rounded-md bg-red-600 text-white text-xs font-semibold inline-flex items-center gap-1"
              >
                <Square className="w-3 h-3" />
                <span>Stop Mic</span>
              </button>
            )}
            {ttsStatus !== 'idle' && (
              <>
                {ttsStatus !== 'loading' && (
                  <button
                    type="button"
                    onClick={togglePauseResumeSpeech}
                    className="min-h-[34px] px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-xs font-semibold inline-flex items-center gap-1"
                  >
                    {ttsStatus === 'speaking' ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                    <span>{ttsStatus === 'speaking' ? 'Pause' : 'Resume'}</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={stopSpeaking}
                  className="min-h-[34px] px-2.5 py-1 rounded-md bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1"
                >
                  <Square className="w-3 h-3" />
                  <span>Stop Voice</span>
                </button>
              </>
            )}
          </div>
        </div>
      )}

      {/* Conversation Box */}
      <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl flex flex-col min-h-[420px] max-h-[65vh] overflow-hidden">
        <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4">
          {activeSession.messages.map((msg) => {
            const isSpeakingThis = speakingMessageId === msg.id && ttsStatus !== 'idle';
            const isLastAi = msg.id === lastAssistantId;
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap font-nepali leading-relaxed break-words ${
                    msg.role === 'user'
                      ? 'bg-amber-700 text-white rounded-br-sm'
                      : 'bg-stone-100 dark:bg-slate-800 text-stone-900 dark:text-slate-100 rounded-bl-sm'
                  }`}
                >
                  {msg.content}
                </div>

                {msg.databaseMatches && msg.databaseMatches.length > 0 && (
                  <div className="mt-2 max-w-[92%] sm:max-w-[85%] w-full space-y-1.5">
                    <div className="text-[11px] font-medium text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      <span>Prioritized Approved Bible Q&amp;A Database ({msg.databaseMatches.length})</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {msg.databaseMatches.slice(0, 4).map((m) => {
                        const cardKey = `${msg.id}_${m.question_id}`;
                        const isExpanded = expandedMatchIds.has(cardKey);
                        return (
                          <button
                            key={m.question_id}
                            type="button"
                            onClick={() => toggleMatchExpand(cardKey)}
                            className="p-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 hover:border-amber-500 text-xs text-left space-y-1 transition-colors"
                          >
                            <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400">
                              <span className="truncate">
                                {m.book_nepali} ({m.book_english}) · {m.category} #{m.question_number}
                                {m.chapter_ref ? ` · ${m.chapter_ref}` : ''}
                              </span>
                              {isExpanded ? (
                                <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                              ) : (
                                <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                              )}
                            </div>
                            <div
                              className={`font-nepali font-medium text-stone-900 dark:text-slate-100 ${
                                isExpanded ? '' : 'line-clamp-2'
                              }`}
                            >
                              {m.question_text}
                            </div>
                            {isExpanded && (
                              <div className="pt-1.5 border-t border-stone-200 dark:border-slate-800 font-nepali text-stone-700 dark:text-slate-300">
                                <span className="font-semibold text-amber-800 dark:text-amber-400">
                                  उत्तर:{' '}
                                </span>
                                {m.answer_text}
                              </div>
                            )}
                          </button>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Assistant Action Bar: Provider Metadata, Copy, Listen/Stop TTS, Regenerate */}
                {msg.role === 'assistant' && (
                  <div className="mt-1.5 flex flex-wrap items-center gap-2 text-[11px] text-stone-500 dark:text-slate-400">
                    {msg.meta && <span>{msg.meta}</span>}

                    <button
                      type="button"
                      onClick={() => handleCopyMessage(msg.id, msg.content)}
                      className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                      title="Copy response"
                    >
                      {copiedId === msg.id ? (
                        <>
                          <Check className="w-3 h-3 text-emerald-600" />
                          <span className="text-emerald-700 dark:text-emerald-400">Copied</span>
                        </>
                      ) : (
                        <>
                          <Copy className="w-3 h-3" />
                          <span>Copy</span>
                        </>
                      )}
                    </button>

                    {ttsAvailable && (
                      isSpeakingThis ? (
                        <button
                          type="button"
                          onClick={stopSpeaking}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 font-medium"
                        >
                          <Square className="w-3 h-3" />
                          <span>Stop Voice</span>
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => speakMessage(msg.id, msg.content)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                          title="Read aloud"
                        >
                          <Volume2 className="w-3 h-3" />
                          <span>Listen</span>
                        </button>
                      )
                    )}

                    {isLastAi && !loading && (
                      <button
                        type="button"
                        onClick={handleRegenerateLast}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                        title="Regenerate response"
                      >
                        <RefreshCw className="w-3 h-3" />
                        <span>Regenerate</span>
                      </button>
                    )}
                  </div>
                )}
              </div>
            );
          })}

          {/* Live Streaming Assistant Preview */}
          {loading && (
            <div className="flex flex-col items-start space-y-2">
              {streamingReply ? (
                <div className="max-w-[92%] sm:max-w-[85%] rounded-2xl rounded-bl-sm px-4 py-3 text-sm whitespace-pre-wrap font-nepali leading-relaxed bg-stone-100 dark:bg-slate-800 text-stone-900 dark:text-slate-100 break-words">
                  {streamingReply}
                  <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-amber-700 animate-pulse" />
                </div>
              ) : (
                <div className="flex items-center gap-2.5 px-3 py-2 rounded-xl bg-stone-50 dark:bg-slate-800/60 border border-stone-200 dark:border-slate-800 w-fit text-xs text-stone-600 dark:text-slate-300">
                  <Loader2 className="w-4 h-4 animate-spin text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>Searching approved Bible database &amp; streaming answer...</span>
                </div>
              )}

              {streamingMatches.length > 0 && (
                <div className="text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-1.5">
                  <Database className="w-3.5 h-3.5" />
                  <span>Found {streamingMatches.length} matching approved VIQ/DQ database records</span>
                </div>
              )}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {error && (
          <div className="mx-4 mb-3 p-3 rounded-xl bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 flex flex-wrap items-center justify-between gap-2 text-xs text-red-700 dark:text-red-300">
            <div className="flex items-center gap-2 flex-1 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span className="break-words">{error}</span>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              {lastFailedPrompt && (
                <button
                  type="button"
                  disabled={loading}
                  onClick={() => sendPrompt(lastFailedPrompt, { isRetry: true })}
                  className="px-2.5 py-1 rounded-md bg-red-600 text-white font-semibold hover:bg-red-700"
                >
                  Retry
                </button>
              )}
              <button
                type="button"
                onClick={() => setError('')}
                className="px-2 py-1 rounded-md hover:bg-red-100 dark:hover:bg-red-900/50"
              >
                Dismiss
              </button>
            </div>
          </div>
        )}

        {/* Composer Form (Editable Voice Transcript + Text Input + Mic + Send/Stop) */}
        <form
          onSubmit={(e) => {
            e.preventDefault();
            sendPrompt(input);
          }}
          className="p-3 sm:p-4 border-t border-stone-200 dark:border-slate-800 flex items-end gap-2 bg-white dark:bg-slate-900"
        >
          <BookOpen className="w-4 h-4 text-stone-400 hidden sm:block shrink-0 mb-3" />

          {speechRecAvailable && (
            <button
              type="button"
              disabled={loading}
              onClick={isListening ? stopListening : startListening}
              className={`min-h-[44px] min-w-[44px] rounded-xl flex items-center justify-center shrink-0 transition-colors ${
                isListening
                  ? 'bg-red-600 text-white animate-pulse motion-reduce:animate-none'
                  : 'bg-stone-100 dark:bg-slate-800 text-stone-700 dark:text-slate-200 hover:bg-amber-50 hover:text-amber-800 dark:hover:bg-slate-700'
              }`}
              title={isListening ? 'Stop voice recognition' : 'Speak Bible question (Nepali/English)'}
              aria-label={isListening ? 'Stop voice recognition' : 'Start microphone input'}
            >
              {isListening ? <MicOff className="w-4 h-4" /> : <Mic className="w-4 h-4" />}
            </button>
          )}

          <textarea
            rows={1}
            value={input}
            onChange={(e) => setInput(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey) {
                e.preventDefault();
                sendPrompt(input);
              }
            }}
            placeholder={
              communicationMode === 'voice'
                ? 'माइक थिचेर बोल्नुहोस् वा यहाँ सम्पादन गर्नुहोस् (Speak or edit transcript before sending)...'
                : 'नेपाली वा अङ्ग्रेजीमा बाइबल सम्बन्धी प्रश्न सोध्नुहोस्...'
            }
            className="flex-1 min-w-0 min-h-[44px] max-h-32 px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-sm sm:text-base font-nepali text-stone-900 dark:text-slate-100 focus:outline-none focus:border-amber-600 resize-y"
            maxLength={2000}
          />

          {loading ? (
            <button
              type="button"
              onClick={handleStopStream}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-stone-800 hover:bg-stone-900 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
              aria-label="Stop generating"
            >
              <Square className="w-4 h-4" />
              <span>Stop</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!input.trim()}
              className="min-h-[44px] px-4 py-2 rounded-xl bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-sm font-semibold inline-flex items-center gap-1.5 shrink-0 transition-colors"
              aria-label="Send Bible question"
            >
              <Send className="w-4 h-4" />
              <span>Send</span>
            </button>
          )}
        </form>
      </div>
    </div>
  );
};

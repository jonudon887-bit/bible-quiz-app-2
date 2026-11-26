import React, { useEffect, useRef, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import {
  AlertCircle,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Cloud,
  CloudOff,
  Copy,
  Database,
  Eye,
  HelpCircle,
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
import { syncJonuOfflineDatabase } from '@/services/jonuOfflineSync';
import type { AiProviderId, BibleBook, QuestionCategory } from '@/types';
import { apiRequest } from '@/utils/api';
import {
  evaluateOfflineAnswer,
  generateOfflineExplanation,
  searchOfflineBibleDatabase,
  type OfflineDatabaseMatch,
  type OfflineLanguage,
} from '@/utils/jonuOfflineEngine';
import {
  jonuSqliteDb,
  type JonuLearningSummary,
  type JonuSqliteConversationRow,
} from '@/utils/jonuSqliteDb';
import {
  JONU_GREETING_TEXT,
  pauseJonuVoice,
  resumeJonuVoice,
  speakWithJonuFemaleVoice,
  stopJonuVoice,
} from '@/utils/jonuVoice';
import { BIBLICA_NPIONCB_ATTRIBUTION } from '@/utils/bibleReferenceParser';
import { JonuQuizPanel } from '@/components/JonuQuizPanel';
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
  onNavigateRoute,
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
  const [selectedCategory, setSelectedCategory] = useState<'ALL' | QuestionCategory>(
    contextCategory || 'ALL'
  );
  const [offlineLang, setOfflineLang] = useState<OfflineLanguage>('auto');
  const [workspaceTab, setWorkspaceTab] = useState<'chat' | 'quiz' | 'progress'>('chat');
  const [brainMode, setBrainMode] = useState<'offline_db' | 'online_ai'>(() =>
    isOnline ? 'online_ai' : 'offline_db'
  );
  const [learningSummary, setLearningSummary] = useState<JonuLearningSummary | null>(null);
  const [sqliteSyncing, setSqliteSyncing] = useState(false);
  const [sqliteConversations, setSqliteConversations] = useState<JonuSqliteConversationRow[]>([]);
  const [progressBookFilter, setProgressBookFilter] = useState<'downloaded' | 'all'>('downloaded');
  const [pendingChatQuestion, setPendingChatQuestion] = useState<OfflineDatabaseMatch | null>(null);
  const [quizLaunchRevisionOnly, setQuizLaunchRevisionOnly] = useState(false);

  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [thinkingStage, setThinkingStage] = useState<0 | 1 | 2>(0);
  const [newlyArrivedId, setNewlyArrivedId] = useState<string | null>(null);
  const [arrivalBannerText, setArrivalBannerText] = useState('');
  const [showScrollToNew, setShowScrollToNew] = useState(false);
  const [streamingReply, setStreamingReply] = useState('');
  const [streamingMatches, setStreamingMatches] = useState<DatabaseMatch[]>([]);
  const [error, setError] = useState('');
  const [lastFailedPrompt, setLastFailedPrompt] = useState('');
  const [historyOpen, setHistoryOpen] = useState(false);
  const [confirmClear, setConfirmClear] = useState(false);
  const [expandedMatchIds, setExpandedMatchIds] = useState<Set<string>>(() => new Set());
  const [openSourcesMsgIds, setOpenSourcesMsgIds] = useState<Set<string>>(() => new Set());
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
  const chatScrollContainerRef = useRef<HTMLDivElement | null>(null);
  const arrivalTimerRef = useRef<number | null>(null);
  const manualBrainChoiceRef = useRef(false);
  const abortControllerRef = useRef<AbortController | null>(null);
  const recognitionRef = useRef<SpeechRecInstance | null>(null);

  const triggerAnswerArrivalMotion = (messageId: string, promptHint: string) => {
    if (arrivalTimerRef.current !== null) {
      window.clearTimeout(arrivalTimerRef.current);
    }
    setNewlyArrivedId(messageId);
    const isNe = /[\u0900-\u097F]/.test(promptHint);
    setArrivalBannerText(
      isNe ? 'तपाईंको प्रश्नको सटिक उत्तर आइसक्यो' : 'Your exact answer has arrived'
    );
    const scroller = chatScrollContainerRef.current;
    if (scroller) {
      const distanceFromBottom = scroller.scrollHeight - scroller.scrollTop - scroller.clientHeight;
      if (distanceFromBottom > 100) {
        setShowScrollToNew(true);
      }
    }
    arrivalTimerRef.current = window.setTimeout(() => {
      setNewlyArrivedId((curr) => (curr === messageId ? null : curr));
      setArrivalBannerText('');
      setShowScrollToNew(false);
      arrivalTimerRef.current = null;
    }, 4500);
  };

  const refreshSqliteState = async () => {
    try {
      const [summary, convs] = await Promise.all([
        jonuSqliteDb.getLearningSummary(),
        jonuSqliteDb.listConversations(),
      ]);
      setLearningSummary(summary);
      setSqliteConversations(convs);
    } catch {
      // ignore non-fatal SQLite read refresh issue
    }
  };

  // Switch between Online AI (default when online) and Offline SQLite DB smoothly
  useEffect(() => {
    if (!isOnline) {
      setBrainMode('offline_db');
    } else if (!manualBrainChoiceRef.current) {
      setBrainMode('online_ai');
    }
  }, [isOnline]);

  // Sync Jonu Offline SQLite database on mount and when books or online state changes
  useEffect(() => {
    let cancelled = false;
    setSqliteSyncing(true);
    syncJonuOfflineDatabase({ books, isOnline })
      .then(async (summary) => {
        if (cancelled) return;
        setLearningSummary(summary);
        const convs = await jonuSqliteDb.listConversations().catch(() => []);
        if (!cancelled) setSqliteConversations(convs);
      })
      .catch(() => {
        // non-fatal if storage blocked
      })
      .finally(() => {
        if (!cancelled) setSqliteSyncing(false);
      });
    return () => {
      cancelled = true;
    };
  }, [books, isOnline]);

  // Sync contextBook & contextCategory changes
  useEffect(() => {
    if (contextBook?.book_id) {
      setSelectedBookId(contextBook.book_id);
    }
  }, [contextBook?.book_id]);

  useEffect(() => {
    if (contextCategory) {
      setSelectedCategory(contextCategory);
    }
  }, [contextCategory]);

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

  // Animate thinking progress stages while Jonu reads Bible context
  useEffect(() => {
    if (!loading || streamingReply) {
      setThinkingStage(0);
      return;
    }
    setThinkingStage(0);
    const t1 = window.setTimeout(() => setThinkingStage(1), 700);
    const t2 = window.setTimeout(() => setThinkingStage(2), 1800);
    return () => {
      window.clearTimeout(t1);
      window.clearTimeout(t2);
    };
  }, [loading, streamingReply]);

  // Scroll to bottom on message or stream update
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [activeSession.messages.length, streamingReply, loading]);

  // Clean up mic / TTS / timers on unmount
  useEffect(() => {
    return () => {
      if (arrivalTimerRef.current !== null) {
        window.clearTimeout(arrivalTimerRef.current);
      }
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
    setPendingChatQuestion(null);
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
    setPendingChatQuestion(null);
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
    setPendingChatQuestion(null);
    setActiveSession(session);
    setSelectedBookId(session.book_id || '');
    setHistoryOpen(false);
  };

  const handleLoadCloudConversation = async (summary: CloudConversationSummary) => {
    if (!firebaseUser) return;
    stopSpeaking();
    setPendingChatQuestion(null);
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

  const handleLoadSqliteConversation = async (conv: JonuSqliteConversationRow) => {
    stopSpeaking();
    setError('');
    setLastFailedPrompt('');
    setConfirmClear(false);
    setPendingChatQuestion(null);
    try {
      const rows = await jonuSqliteDb.getConversationMessages(conv.session_id);
      const mapped: ChatMessage[] = rows.map((r) => {
        let parsedMatches: DatabaseMatch[] | undefined;
        try {
          const arr = JSON.parse(r.matches_json || '[]');
          if (Array.isArray(arr) && arr.length > 0) parsedMatches = arr;
        } catch {
          parsedMatches = undefined;
        }
        return {
          id: r.message_id,
          role: r.role,
          content: r.content,
          meta: r.meta || undefined,
          databaseMatches: parsedMatches,
          createdAt: r.created_at,
        };
      });
      setActiveSession({
        session_id: conv.session_id,
        title: conv.title,
        book_id: conv.book_id || '',
        messages: mapped.length > 0 ? mapped : [createGreetingMessage()],
        updated_at: conv.updated_at,
      });
      setSelectedBookId(conv.book_id || '');
      setWorkspaceTab('chat');
      setHistoryOpen(false);
    } catch {
      setError('Could not load saved conversation from local SQLite.');
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setSessions((prev) => {
      const next = prev.filter((s) => s.session_id !== sessionId);
      saveStoredSessions(next);
      return next;
    });
    try {
      await jonuSqliteDb.deleteConversation(sessionId);
      setSqliteConversations((prev) => prev.filter((c) => c.session_id !== sessionId));
    } catch {
      // ignore
    }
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

  const handleClearAllHistory = async () => {
    setSessions([]);
    saveStoredSessions([]);
    try {
      await jonuSqliteDb.clearAllConversations();
      setSqliteConversations([]);
    } catch {
      // ignore
    }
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

  const toggleSourcesVisible = (msgId: string) => {
    setOpenSourcesMsgIds((prev) => {
      const next = new Set(prev);
      if (next.has(msgId)) next.delete(msgId);
      else next.add(msgId);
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

  // ==================== OFFLINE SQLITE + STREAMING DUAL AI EXECUTION ====================
  const sendPrompt = async (
    textToSend: string,
    options?: { isRetry?: boolean; isRegenerate?: boolean }
  ) => {
    const trimmed = textToSend.trim();
    if (!trimmed || loading) return;

    if (isListening) stopListening();
    stopSpeaking();
    setWorkspaceTab('chat');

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

    const targetSessionId = activeSession.session_id;
    const derivedTitle =
      priorMessages.some((m) => m.role === 'user') && activeSession.title !== 'New Bible Study'
        ? activeSession.title
        : trimmed.slice(0, 48) + (trimmed.length > 48 ? '...' : '');

    // Route through Offline SQLite when offline, Offline DB mode selected, AI disabled/unconfigured, OR when grading an active chat quiz question
    const aiUnavailable = aiStatus !== null && (!aiStatus.enabled || !aiStatus.configured);
    const useOfflineDb =
      !isOnline ||
      brainMode === 'offline_db' ||
      aiUnavailable ||
      Boolean(pendingChatQuestion && !options?.isRegenerate);

    if (useOfflineDb) {
      setLoading(true);
      try {
        if (currentUserMsg) {
          await jonuSqliteDb.saveConversationMessage({
            sessionId: targetSessionId,
            title: derivedTitle,
            bookId: selectedBookId,
            language: offlineLang,
            message: {
              id: currentUserMsg.id,
              role: 'user',
              content: currentUserMsg.content,
              createdAt: currentUserMsg.createdAt,
            },
          });
        }

        let assistantContent = '';
        let sourceMeta = 'Offline SQLite Search';
        let resultSourceType = 'database_verified';
        let resultMatches: DatabaseMatch[] = [];
        let detectedOrSelectedBookId = selectedBookId;

        if (pendingChatQuestion && !options?.isRegenerate) {
          const evalLanguage: 'ne' | 'en' =
            offlineLang === 'en'
              ? 'en'
              : offlineLang === 'ne'
              ? 'ne'
              : /[\u0900-\u097F]/.test(`${trimmed} ${pendingChatQuestion.question_text}`)
              ? 'ne'
              : 'en';

          const evalRes = evaluateOfflineAnswer({
            userAnswer: trimmed,
            question: pendingChatQuestion,
            bookNameNepali: pendingChatQuestion.book_nepali,
            bookNameEnglish: pendingChatQuestion.book_english,
            language: evalLanguage,
          });

          await jonuSqliteDb.recordQuizAttempt({
            questionId: pendingChatQuestion.question_id,
            bookId: pendingChatQuestion.book_id,
            category: pendingChatQuestion.category,
            verdict: evalRes.verdict,
            score: evalRes.score,
          });

          const verdictTitle =
            evalLanguage === 'ne'
              ? evalRes.verdict === 'correct'
                ? `सही उत्तर (Correct · ${evalRes.score}%)`
                : evalRes.verdict === 'partially_correct'
                ? `आंशिक रूपमा सही (Partially Correct · ${evalRes.score}%)`
                : `थप अभ्यास आवश्यक (Needs Revision · ${evalRes.score}%)`
              : evalRes.verdict === 'correct'
              ? `Correct (${evalRes.score}%)`
              : evalRes.verdict === 'partially_correct'
              ? `Partially Correct (${evalRes.score}%)`
              : `Incorrect (${evalRes.score}%)`;

          const lines: string[] = [verdictTitle, '', evalRes.feedback, ''];
          if (evalLanguage === 'ne') {
            lines.push(`प्रमाणित उत्तर: ${pendingChatQuestion.answer_text}`);
            lines.push(`सन्दर्भ: ${evalRes.referenceText}`);
            if (evalRes.matchedPoints.length > 0) {
              lines.push(`मिलेका मुख्य बुँदाहरू: ${evalRes.matchedPoints.join(', ')}`);
            }
            if (evalRes.missingPoints.length > 0) {
              lines.push(`थप्नुपर्ने मुख्य बुँदाहरू: ${evalRes.missingPoints.join(', ')}`);
            }
            lines.push('', evalRes.explanation);
            lines.push(
              '',
              evalRes.verdict === 'correct'
                ? 'तपाईँको सिकाइ प्रगति सुरक्षित गरिएको छ।'
                : 'यो प्रश्नलाई अभ्यास दोहोर्याउन (Revision Queue) सूचीमा राखिएको छ।'
            );
          } else {
            lines.push(`Verified Answer: ${pendingChatQuestion.answer_text}`);
            lines.push(`Reference: ${evalRes.referenceText}`);
            if (evalRes.matchedPoints.length > 0) {
              lines.push(`Matched Key Points: ${evalRes.matchedPoints.join(', ')}`);
            }
            if (evalRes.missingPoints.length > 0) {
              lines.push(`Missing Key Points: ${evalRes.missingPoints.join(', ')}`);
            }
            lines.push('', evalRes.explanation);
            lines.push(
              '',
              evalRes.verdict === 'correct'
                ? 'Saved as mastered in your local SQLite progress.'
                : 'Added to your Revision Queue in SQLite Progress.'
            );
          }

          assistantContent = lines.join('\n');
          sourceMeta = 'Answer Check · Offline SQLite';
          resultSourceType = 'database_verified';
          resultMatches = [pendingChatQuestion];
          detectedOrSelectedBookId = pendingChatQuestion.book_id;
          setPendingChatQuestion(null);
        } else {
          const offlineResult = await searchOfflineBibleDatabase({
            query: trimmed,
            selectedBookId: selectedBookId || 'ALL',
            selectedCategory,
            language: offlineLang,
          });

          if (offlineResult.sourceType === 'quiz_prompt' && offlineResult.activeQuestion) {
            setPendingChatQuestion(offlineResult.activeQuestion);
          }

          sourceMeta =
            offlineResult.sourceType === 'database_verified'
              ? 'Database Verified · Offline SQLite'
              : offlineResult.sourceType === 'quiz_prompt'
              ? 'Interactive Quiz · Offline SQLite'
              : offlineResult.sourceType === 'scope_guard'
              ? 'Bible Study & Privacy Guard · Offline SQLite'
              : offlineResult.sourceType === 'not_downloaded'
              ? 'Offline SQLite · Book Download Needed'
              : offlineResult.sourceType === 'greeting'
              ? 'Jonu Offline Assistant'
              : 'Offline SQLite Search';

          assistantContent = offlineResult.reply;
          resultSourceType = offlineResult.sourceType;
          resultMatches = offlineResult.matches;
          detectedOrSelectedBookId = offlineResult.detectedBookId || selectedBookId;
        }

        const assistantMsg: ChatMessage = {
          id: `msg_ai_${Date.now()}`,
          role: 'assistant',
          content: assistantContent,
          meta: sourceMeta,
          databaseMatches: resultMatches,
          createdAt: new Date().toISOString(),
        };

        await jonuSqliteDb.saveConversationMessage({
          sessionId: targetSessionId,
          title: derivedTitle,
          bookId: detectedOrSelectedBookId,
          language: offlineLang,
          message: {
            id: assistantMsg.id,
            role: 'assistant',
            content: assistantMsg.content,
            meta: assistantMsg.meta,
            sourceType: resultSourceType,
            matches: resultMatches,
            createdAt: assistantMsg.createdAt,
          },
        });

        setActiveSession((prev) => ({
          ...prev,
          title: derivedTitle,
          book_id: selectedBookId,
          messages: [...workingMessages, assistantMsg],
          updated_at: new Date().toISOString(),
        }));
        triggerAnswerArrivalMotion(assistantMsg.id, trimmed);
        void refreshSqliteState();

        if (communicationMode === 'voice' && autoSpeakReplies && ttsAvailable) {
          speakMessage(assistantMsg.id, assistantMsg.content);
        }
      } catch (err) {
        setError(
          err instanceof Error
            ? `Offline SQLite error: ${err.message}`
            : 'Could not query local offline Bible SQLite database.'
        );
        setLastFailedPrompt(trimmed);
      } finally {
        setLoading(false);
      }
      return;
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
      triggerAnswerArrivalMotion(assistantMsg.id, trimmed);
      setStreamingReply('');
      setStreamingMatches([]);

      // Also persist online turns locally in SQLite so history stays available offline
      if (currentUserMsg) {
        void jonuSqliteDb
          .saveConversationMessage({
            sessionId: targetSessionId,
            title: nextTitle,
            bookId: selectedBookId,
            language: offlineLang,
            message: {
              id: currentUserMsg.id,
              role: 'user',
              content: currentUserMsg.content,
              createdAt: currentUserMsg.createdAt,
            },
          })
          .then(() =>
            jonuSqliteDb.saveConversationMessage({
              sessionId: targetSessionId,
              title: nextTitle,
              bookId: selectedBookId,
              language: offlineLang,
              message: {
                id: assistantMsg.id,
                role: 'assistant',
                content: assistantMsg.content,
                meta: assistantMsg.meta,
                sourceType: 'online_ai_grounded',
                matches: assistantMsg.databaseMatches,
                createdAt: assistantMsg.createdAt,
              },
            })
          )
          .then(() => refreshSqliteState())
          .catch(() => {});
      }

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

  const handleStartChatAnswerCheck = async (match: DatabaseMatch) => {
    const offlineMatch: OfflineDatabaseMatch = {
      ...match,
      relevance_score: 100,
    };
    setPendingChatQuestion(offlineMatch);
    setConfirmClear(false);

    const lang: 'ne' | 'en' =
      offlineLang === 'en'
        ? 'en'
        : offlineLang === 'ne'
        ? 'ne'
        : /[\u0900-\u097F]/.test(match.question_text)
        ? 'ne'
        : 'en';

    const refLabel = `${match.book_nepali} (${match.book_english}) · ${match.category} #${match.question_number}${
      match.chapter_ref ? ` · ${match.chapter_ref}` : ''
    }`;

    const promptText =
      lang === 'ne'
        ? `अभ्यास प्रश्न (${refLabel}):\n\n${match.question_text}\n\nतल आफ्नो उत्तर नेपाली वा अङ्ग्रेजीमा लेख्नुहोस्, म जाँच गरिदिन्छु।`
        : `Practice Question (${refLabel}):\n\n${match.question_text}\n\nType your answer below in Nepali or English and I will check it.`;

    const quizAskMsg: ChatMessage = {
      id: `msg_ai_q_${Date.now()}`,
      role: 'assistant',
      content: promptText,
      meta: 'Interactive Quiz · Offline SQLite',
      createdAt: new Date().toISOString(),
    };

    await jonuSqliteDb
      .saveConversationMessage({
        sessionId: activeSession.session_id,
        title: activeSession.title,
        bookId: match.book_id || selectedBookId,
        language: offlineLang,
        message: {
          id: quizAskMsg.id,
          role: 'assistant',
          content: quizAskMsg.content,
          meta: quizAskMsg.meta,
          sourceType: 'quiz_prompt',
          createdAt: quizAskMsg.createdAt,
        },
      })
      .catch(() => {});

    setActiveSession((prev) => ({
      ...prev,
      messages: [...prev.messages, quizAskMsg],
      updated_at: new Date().toISOString(),
    }));
  };

  const handleRevealPendingChatAnswer = async () => {
    if (!pendingChatQuestion) return;
    const q = pendingChatQuestion;
    const lang: 'ne' | 'en' =
      offlineLang === 'en'
        ? 'en'
        : offlineLang === 'ne'
        ? 'ne'
        : /[\u0900-\u097F]/.test(q.question_text)
        ? 'ne'
        : 'en';
    const explanation = generateOfflineExplanation({
      question: q,
      bookNameNepali: q.book_nepali,
      bookNameEnglish: q.book_english,
      language: lang,
    });
    const refLabel = `${q.book_nepali} (${q.book_english}) · ${q.category} #${q.question_number}${
      q.chapter_ref ? ` · ${q.chapter_ref}` : ''
    }`;

    const revealText =
      lang === 'ne'
        ? `प्रमाणित उत्तर (${refLabel}):\n\nप्रश्न: ${q.question_text}\nउत्तर: ${q.answer_text}\n\n${explanation}`
        : `Verified Answer (${refLabel}):\n\nQuestion: ${q.question_text}\nAnswer: ${q.answer_text}\n\n${explanation}`;

    const revealMsg: ChatMessage = {
      id: `msg_ai_ans_${Date.now()}`,
      role: 'assistant',
      content: revealText,
      meta: 'Database Verified · Offline SQLite',
      databaseMatches: [q],
      createdAt: new Date().toISOString(),
    };

    setPendingChatQuestion(null);
    await jonuSqliteDb
      .saveConversationMessage({
        sessionId: activeSession.session_id,
        title: activeSession.title,
        bookId: q.book_id || selectedBookId,
        language: offlineLang,
        message: {
          id: revealMsg.id,
          role: 'assistant',
          content: revealMsg.content,
          meta: revealMsg.meta,
          sourceType: 'database_verified',
          matches: [q],
          createdAt: revealMsg.createdAt,
        },
      })
      .catch(() => {});

    setActiveSession((prev) => ({
      ...prev,
      messages: [...prev.messages, revealMsg],
      updated_at: new Date().toISOString(),
    }));
  };

  const handleRegenerateLast = () => {
    const lastUser = [...activeSession.messages].reverse().find((m) => m.role === 'user');
    if (!lastUser) return;
    sendPrompt(lastUser.content, { isRegenerate: true });
  };

  const quickPrompts = [
    {
      label: 'उत्पत्ति सृष्टि क्रम',
      prompt: 'उत्पत्ति १ अध्याय अनुसार ६ दिनको सृष्टि क्रम के थियो?',
    },
    {
      label: 'यूहन्ना ३:१६ पद',
      prompt: 'यूहन्ना ३:१६ मा बाइबलले के भन्छ?',
    },
    {
      label: 'भजनसंग्रह २३',
      prompt: 'भजनसंग्रह २३:१-४ मा परमप्रभुको बारेमा के लेखिएको छ?',
    },
    {
      label: 'नूहको जहाज (VIQ)',
      prompt: 'जलप्रलयबाट बच्न परमेश्वरले नूहलाई कुन काठको जहाज बनाउन आज्ञा दिनुभयो?',
    },
    {
      label: 'सम्पूर्ण बाइबल (HBQ)',
      prompt: 'सम्पूर्ण प्रोटेस्टेन्ट बाइबलमा जम्मा कति वटा पुस्तकहरू छन्?',
    },
    {
      label: 'प्रश्न सोध (Answer Check)',
      prompt: 'उत्पत्ति पुस्तकबाट मलाई एउटा अभ्यास प्रश्न सोध्नुहोस्।',
    },
    {
      label: 'English Bible Study',
      prompt: 'What does John 3:16 say and why is it important?',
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

  const effectiveBrainMode: 'offline_db' | 'online_ai' = !isOnline ? 'offline_db' : brainMode;
  const totalSavedHistoryCount = Math.max(
    sessions.length,
    sqliteConversations.length,
    firebaseUser ? cloudConversations.length : 0
  );
  const progressBooksToRender =
    progressBookFilter === 'downloaded'
      ? books.filter((b) => learningSummary?.downloadedBookIds.includes(b.book_id))
      : books;

  return (
    <div className="max-w-5xl mx-auto space-y-4">
      {/* Header & Controls */}
      <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
        <div>
          <h1 className="text-xl sm:text-2xl font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" />
            <span>Jonu Bible Study Assistant</span>
          </h1>
          <p className="text-xs sm:text-sm text-stone-600 dark:text-slate-400 tabular-nums">
            {effectiveBrainMode === 'offline_db'
              ? `Offline SQLite Database Mode · ${(learningSummary?.offlineVerseCount ?? 0).toLocaleString()} verses (66 books) · ${learningSummary?.offlineQuestionCount ?? 0} verified Qs · Nepali & English`
              : `Online Dual AI · Grounded on 66 Books (${(learningSummary?.offlineVerseCount ?? 0).toLocaleString()} verses) · ${aiStatus?.provider === 'freellmapi' ? aiStatus.model : 'auto'}`}
          </p>
        </div>

        {/* Action Buttons */}
        <div className="flex flex-wrap items-center gap-2">
          {/* Brain Mode Toggle: Online Dual AI (default when online) vs Offline SQLite DB */}
          <div className="inline-flex p-0.5 rounded-lg bg-stone-200/80 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
            <button
              type="button"
              disabled={!isOnline}
              onClick={() => {
                manualBrainChoiceRef.current = true;
                setBrainMode('online_ai');
              }}
              title={isOnline ? 'Switch to Online Thinking AI' : 'Internet required for Online Thinking AI'}
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors disabled:opacity-45 ${
                effectiveBrainMode === 'online_ai'
                  ? 'bg-amber-700 text-white shadow-xs'
                  : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
              }`}
            >
              <Sparkles className="w-3.5 h-3.5" />
              <span>Smart AI</span>
            </button>
            <button
              type="button"
              onClick={() => {
                manualBrainChoiceRef.current = true;
                setBrainMode('offline_db');
              }}
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
                effectiveBrainMode === 'offline_db'
                  ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                  : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Offline DB</span>
            </button>
          </div>

          {/* Text / Voice Mode Toggle */}
          <div className="inline-flex p-0.5 rounded-lg bg-stone-200/80 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
            <button
              type="button"
              onClick={() => {
                stopListening();
                setCommunicationMode('text');
              }}
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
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
              className={`min-h-[38px] px-3 py-1 rounded-md text-xs font-semibold inline-flex items-center gap-1 whitespace-nowrap transition-colors ${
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
            className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors"
          >
            <MessageSquarePlus className="w-4 h-4 shrink-0" />
            <span>New Chat</span>
          </button>

          <button
            type="button"
            onClick={() => setHistoryOpen((prev) => !prev)}
            className={`min-h-[40px] px-3.5 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              historyOpen
                ? 'bg-amber-50 border-amber-600 text-amber-800 dark:bg-amber-950/60 dark:border-amber-600 dark:text-amber-300'
                : 'bg-white dark:bg-slate-900 border-stone-200 dark:border-slate-800 text-stone-700 dark:text-slate-200 hover:bg-stone-50 dark:hover:bg-slate-800'
            }`}
          >
            <History className="w-4 h-4 shrink-0" />
            <span className="tabular-nums">History ({totalSavedHistoryCount})</span>
          </button>

          {hasUserMessages && workspaceTab === 'chat' && (
            <button
              type="button"
              onClick={handleClearConversation}
              className={`min-h-[40px] px-3 py-2 rounded-lg border text-xs sm:text-sm font-medium inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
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

      {/* Workspace Navigation Tabs: Study Chat · Quiz Mode · SQLite Progress */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-stone-200 dark:border-slate-800 pb-2">
        <div className="inline-flex p-1 rounded-xl bg-stone-100 dark:bg-slate-800/90 border border-stone-200 dark:border-slate-700">
          <button
            type="button"
            onClick={() => setWorkspaceTab('chat')}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              workspaceTab === 'chat'
                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
            }`}
          >
            <BookOpen className="w-4 h-4" />
            <span>Bible Study &amp; Search</span>
          </button>
          <button
            type="button"
            onClick={() => {
              setQuizLaunchRevisionOnly(false);
              setWorkspaceTab('quiz');
            }}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              workspaceTab === 'quiz'
                ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
            }`}
          >
            <HelpCircle className="w-4 h-4" />
            <span>Quiz Mode</span>
          </button>
          <button
            type="button"
            onClick={() => {
              void refreshSqliteState();
              setWorkspaceTab('progress');
            }}
            className={`min-h-[38px] px-3.5 py-1.5 rounded-lg text-xs sm:text-sm font-semibold inline-flex items-center gap-1.5 whitespace-nowrap transition-colors ${
              workspaceTab === 'progress'
                ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                : 'text-stone-600 dark:text-slate-400 hover:text-stone-900 dark:hover:text-slate-200'
            }`}
          >
            <BarChart3 className="w-4 h-4" />
            <span className="tabular-nums">
              SQLite Progress{(learningSummary?.revisionNeededCount ?? 0) > 0 ? ` (${learningSummary?.revisionNeededCount} due)` : ''}
            </span>
          </button>
        </div>

        <div className="text-xs text-stone-500 dark:text-slate-400 tabular-nums">
          {sqliteSyncing ? (
            <span>Syncing local SQLite Bible index...</span>
          ) : learningSummary ? (
            <span>
              66 Books Ready · {learningSummary.offlineVerseCount.toLocaleString()} Verses · {learningSummary.offlineQuestionCount} Offline Qs (VIQ {learningSummary.countsByCategory.VIQ} / DQ {learningSummary.countsByCategory.DQ} / HBQ {learningSummary.countsByCategory.HBQ})
            </span>
          ) : null}
        </div>
      </div>

      {/* Book Context + Category + Language + Cloud Firestore Sync Bar */}
      {workspaceTab === 'chat' && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={selectedBookId}
              onChange={(e) => setSelectedBookId(e.target.value)}
              className="w-full sm:w-auto sm:min-w-[240px] min-h-[42px] px-3 py-2 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-sm text-stone-900 dark:text-slate-100"
              aria-label="Bible book context"
            >
              <option value="">All 66 Bible Books + Whole Bible</option>
              <option value="whole_bible">सम्पूर्ण बाइबल (Whole Bible HBQ)</option>
              {books.map((b) => (
                <option key={b.book_id} value={b.book_id}>
                  {b.book_order}. {b.nepali_name} ({b.english_name})
                </option>
              ))}
            </select>

            <div className="inline-flex p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
              {(['ALL', 'VIQ', 'DQ', 'HBQ'] as const).map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setSelectedCategory(cat)}
                  className={`min-h-[36px] px-2.5 py-1 rounded-md text-xs font-semibold whitespace-nowrap transition-colors ${
                    selectedCategory === cat
                      ? 'bg-white dark:bg-slate-900 text-amber-800 dark:text-amber-300 shadow-xs'
                      : 'text-stone-600 dark:text-slate-400 hover:text-stone-900'
                  }`}
                >
                  {cat}
                </button>
              ))}
            </div>

            <select
              value={offlineLang}
              onChange={(e) => setOfflineLang(e.target.value as OfflineLanguage)}
              className="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium text-stone-800 dark:text-slate-200"
              aria-label="Response language"
            >
              <option value="auto">Lang: Auto (NE / EN)</option>
              <option value="ne">Lang: नेपाली (Nepali)</option>
              <option value="en">Lang: English</option>
            </select>

            {communicationMode === 'voice' && (
              <div className="flex flex-wrap items-center gap-2">
                <select
                  value={speechLang}
                  onChange={(e) => setSpeechLang(e.target.value === 'en-US' ? 'en-US' : 'ne-NP')}
                  className="min-h-[40px] px-2.5 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 text-xs font-medium"
                  aria-label="Voice language"
                >
                  <option value="ne-NP">Voice: Nepali (नेपाली)</option>
                  <option value="en-US">Voice: English</option>
                </select>

                <button
                  type="button"
                  onClick={() => setAutoSpeakReplies((v) => !v)}
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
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
                  className={`min-h-[40px] px-3 py-1.5 rounded-lg border text-xs font-medium inline-flex items-center gap-1.5 ${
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
          <div className="flex flex-wrap items-center gap-2 shrink-0">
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
                className="min-h-[40px] px-3 py-1.5 rounded-lg bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 hover:border-amber-600 text-xs font-medium text-stone-700 dark:text-slate-200 inline-flex items-center gap-1.5 whitespace-nowrap"
              >
                <CloudOff className="w-3.5 h-3.5 text-stone-400" />
                <span>Sync Chats via Google</span>
              </button>
            )}
          </div>
        </div>
      )}

      {/* Offline SQLite Active Notice */}
      {!isOnline && (
        <div className="flex items-center gap-2 px-3 py-2 rounded-lg bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs text-emerald-900 dark:text-emerald-200 tabular-nums">
          <WifiOff className="w-4 h-4 shrink-0 text-emerald-700 dark:text-emerald-400" />
          <span>
            Offline mode active: Jonu is running locally on your SQLite Bible database ({(learningSummary?.offlineVerseCount ?? 0).toLocaleString()} Nepali Bible verses across all 66 books + {learningSummary?.offlineQuestionCount ?? 0} verified Q&amp;As).
          </span>
        </div>
      )}

      {isOnline && effectiveBrainMode === 'online_ai' && aiStatus && !aiStatus.enabled && (
        <div className="flex items-center justify-between gap-2 px-3 py-2 rounded-lg bg-red-50 dark:bg-red-950/40 border border-red-200 dark:border-red-900 text-xs text-red-700 dark:text-red-300">
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span>Online AI Assistant is currently disabled in Admin Settings. Offline SQLite DB remains active.</span>
          </div>
          <button
            type="button"
            onClick={() => setBrainMode('offline_db')}
            className="px-2.5 py-1 rounded-md bg-white dark:bg-slate-900 border border-red-200 dark:border-red-800 font-semibold whitespace-nowrap"
          >
            Use Offline SQLite DB
          </button>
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

      {/* Collapsible Chat History Panel (SQLite Local + Cloud Firestore + Local Sessions) */}
      {historyOpen && (
        <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-4 space-y-3 shadow-sm">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-stone-900 dark:text-slate-100 flex items-center gap-2">
              <History className="w-4 h-4 text-amber-700 dark:text-amber-400" />
              <span>
                Saved Bible Study Conversations (Offline SQLite{firebaseUser ? ' + Cloud' : ''})
              </span>
            </h2>
            <div className="flex items-center gap-2">
              {(sessions.length > 0 || sqliteConversations.length > 0) && (
                <button
                  type="button"
                  onClick={() => void handleClearAllHistory()}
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

          {sqliteConversations.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-amber-800 dark:text-amber-400 flex items-center gap-1.5">
                <Database className="w-3.5 h-3.5" />
                <span>Offline SQLite Conversations ({sqliteConversations.length})</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 max-h-48 overflow-y-auto">
                {sqliteConversations.map((c) => {
                  const isCurrent = c.session_id === activeSession.session_id;
                  const cBook = books.find((b) => b.book_id === c.book_id);
                  return (
                    <div
                      key={c.session_id}
                      className={`flex items-center justify-between gap-2 p-2.5 rounded-xl border ${
                        isCurrent
                          ? 'bg-amber-50/70 border-amber-500 dark:bg-amber-950/40 dark:border-amber-700'
                          : 'bg-stone-50 dark:bg-slate-950 border-stone-200 dark:border-slate-800'
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => void handleLoadSqliteConversation(c)}
                        className="flex-1 min-w-0 text-left space-y-0.5 py-0.5"
                      >
                        <div className="text-xs font-semibold font-nepali text-stone-900 dark:text-slate-100 truncate">
                          {c.title}
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 truncate">
                          {cBook ? `${cBook.nepali_name} · ` : 'All Books · '}
                          {new Date(c.updated_at).toLocaleDateString()}
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => void handleDeleteSession(c.session_id)}
                        className="min-h-[34px] min-w-[34px] flex items-center justify-center rounded-lg text-stone-400 hover:text-red-600"
                        aria-label="Delete SQLite conversation"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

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

          {sessions.length === 0 && sqliteConversations.length === 0 && cloudConversations.length === 0 ? (
            <p className="text-xs text-stone-500 dark:text-slate-400 py-2">
              No saved conversations yet. Ask a Bible question below and your study chats will be saved locally in SQLite.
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

      {/* Quiz Mode Tab */}
      {workspaceTab === 'quiz' && (
        <JonuQuizPanel
          books={books}
          learningSummary={learningSummary}
          onProgressUpdated={() => void refreshSqliteState()}
          initialBookId={selectedBookId || 'ALL'}
          initialCategory={selectedCategory}
          initialRevisionOnly={quizLaunchRevisionOnly}
          onNavigateToBooks={() => onNavigateRoute?.('books')}
        />
      )}

      {/* SQLite Learning Progress & Book Coverage Tab */}
      {workspaceTab === 'progress' && (
        <div className="space-y-4">
          <div className="bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl p-5 sm:p-6 space-y-5">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-stone-200 dark:border-slate-800 pb-4">
              <div>
                <h2 className="text-lg font-bold text-stone-900 dark:text-slate-100 flex items-center gap-2">
                  <Database className="w-5 h-5 text-amber-700 dark:text-amber-400 shrink-0" />
                  <span>Offline SQLite Database &amp; Learning Progress</span>
                </h2>
                <p className="text-xs sm:text-sm text-stone-600 dark:text-slate-400">
                  Engine: {learningSummary?.engine === 'capacitor-sqlite-android' ? 'Android Native SQLite' : 'WebAssembly SQLite (IndexedDB Persisted)'} · Privacy-isolated Bible storage only
                </p>
              </div>
              <button
                type="button"
                onClick={() => {
                  setSqliteSyncing(true);
                  void syncJonuOfflineDatabase({ books, isOnline })
                    .then((s) => setLearningSummary(s))
                    .finally(() => setSqliteSyncing(false));
                }}
                className="min-h-[40px] px-3.5 py-2 rounded-xl border border-stone-200 dark:border-slate-700 bg-stone-50 dark:bg-slate-800 text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap self-start"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${sqliteSyncing ? 'animate-spin' : ''}`} />
                <span>Refresh Local Index</span>
              </button>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Nepali Bible Verses</div>
                <div className="text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {(learningSummary?.offlineVerseCount ?? 0).toLocaleString()}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 tabular-nums mt-0.5">
                  66 books · 1,189 chapters
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Offline Questions</div>
                <div className="text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {learningSummary?.offlineQuestionCount ?? 0}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 tabular-nums mt-0.5">
                  VIQ {learningSummary?.countsByCategory.VIQ ?? 0} · DQ {learningSummary?.countsByCategory.DQ ?? 0} · HBQ {learningSummary?.countsByCategory.HBQ ?? 0}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Quiz Packs Offline</div>
                <div className="text-2xl font-bold text-stone-900 dark:text-slate-100 tabular-nums mt-0.5">
                  {learningSummary?.downloadedBookIds.filter((id) => id !== 'whole_bible').length ?? 1} / {learningSummary?.totalBooks ?? 66}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  All 66 Bible texts included
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Mastered Questions</div>
                <div className="text-2xl font-bold text-emerald-700 dark:text-emerald-400 tabular-nums mt-0.5">
                  {learningSummary?.masteredQuestionsCount ?? 0}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {learningSummary?.practicedQuestionsCount ?? 0} practiced
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Revision Queue</div>
                <div className="text-2xl font-bold text-amber-800 dark:text-amber-300 tabular-nums mt-0.5">
                  {learningSummary?.revisionNeededCount ?? 0}
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 mt-0.5">
                  {(learningSummary?.revisionNeededCount ?? 0) > 0 ? 'Due for review' : 'All clear'}
                </div>
              </div>
              <div className="p-3.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800">
                <div className="text-xs text-stone-500 dark:text-slate-400">Average Quiz Score</div>
                <div className="text-2xl font-bold text-amber-700 dark:text-amber-400 tabular-nums mt-0.5">
                  {learningSummary?.averageQuizScore ?? 0}%
                </div>
                <div className="text-[11px] text-stone-500 dark:text-slate-400 tabular-nums mt-0.5">
                  {learningSummary?.totalQuizSessions ?? 0} rounds saved
                </div>
              </div>
            </div>

            <div className="px-3.5 py-2.5 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 text-[11px] text-stone-600 dark:text-slate-400 font-nepali leading-relaxed">
              <span className="font-sans font-semibold text-stone-700 dark:text-slate-300">Scripture Source &amp; Legal License (CC BY-SA 4.0): </span>
              {BIBLICA_NPIONCB_ATTRIBUTION}
            </div>

            {/* Revision Queue Section */}
            <div className="p-4 rounded-xl bg-amber-50/60 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-900/60 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 shrink-0" />
                  <h3 className="text-sm font-semibold text-stone-900 dark:text-slate-100 tabular-nums">
                    Revision Queue ({learningSummary?.revisionNeededCount ?? 0} Questions Due)
                  </h3>
                </div>
                {(learningSummary?.revisionNeededCount ?? 0) > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      setQuizLaunchRevisionOnly(true);
                      setWorkspaceTab('quiz');
                    }}
                    className="min-h-[36px] px-3 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 whitespace-nowrap"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Start Revision Quiz</span>
                  </button>
                )}
              </div>

              {learningSummary && learningSummary.revisionItems.length > 0 ? (
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2">
                  {learningSummary.revisionItems.slice(0, 6).map((item) => {
                    const bObj = books.find((b) => b.book_id === item.book_id);
                    const bookLabel =
                      item.book_id === 'whole_bible'
                        ? 'सम्पूर्ण बाइबल (Whole Bible)'
                        : bObj
                        ? `${bObj.nepali_name} (${bObj.english_name})`
                        : item.book_id;
                    const verdictLabel =
                      item.last_verdict === 'partially_correct' ? 'Partially Correct' : 'Needs Practice';
                    return (
                      <div
                        key={item.question_id}
                        className="p-3 rounded-lg bg-white dark:bg-slate-900 border border-amber-200/80 dark:border-amber-900/40 space-y-1 text-xs"
                      >
                        <div className="flex items-center justify-between gap-2 text-[11px] text-stone-500 dark:text-slate-400 tabular-nums">
                          <span className="truncate font-medium">
                            {bookLabel} · {item.category} #{item.question_number}
                          </span>
                          <span className="shrink-0 font-semibold text-amber-800 dark:text-amber-300">
                            {verdictLabel} · Best {item.best_score}%
                          </span>
                        </div>
                        <div className="font-nepali text-stone-900 dark:text-slate-100 line-clamp-2 font-medium">
                          {item.question_text}
                        </div>
                      </div>
                    );
                  })}
                </div>
              ) : (
                <p className="text-xs text-stone-600 dark:text-slate-400">
                  No questions are currently marked for revision. Any incorrect or partially correct quiz answers appear here automatically for targeted review.
                </p>
              )}
            </div>

            {/* Book Coverage List */}
            <div className="space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-slate-100">
                  Bible Book Coverage ({progressBookFilter === 'downloaded' ? 'Downloaded Offline' : 'All 66 Books'})
                </h3>
                <div className="inline-flex p-0.5 rounded-lg bg-stone-100 dark:bg-slate-800 border border-stone-200 dark:border-slate-700">
                  <button
                    type="button"
                    onClick={() => setProgressBookFilter('downloaded')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold ${
                      progressBookFilter === 'downloaded'
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    Downloaded Only
                  </button>
                  <button
                    type="button"
                    onClick={() => setProgressBookFilter('all')}
                    className={`px-3 py-1 rounded-md text-xs font-semibold ${
                      progressBookFilter === 'all'
                        ? 'bg-white dark:bg-slate-900 text-stone-900 dark:text-slate-100 shadow-xs'
                        : 'text-stone-600 dark:text-slate-400'
                    }`}
                  >
                    All 66 Books
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2.5 max-h-72 overflow-y-auto pr-1">
                {progressBooksToRender.map((b) => {
                  const stat = learningSummary?.bookProgress.find((p) => p.book_id === b.book_id);
                  const totalQ = stat?.total_questions ?? 0;
                  const masteredQ = stat?.mastered ?? 0;
                  const isDownloaded = learningSummary?.downloadedBookIds.includes(b.book_id);
                  return (
                    <div
                      key={b.book_id}
                      className="p-3 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-semibold font-nepali text-stone-900 dark:text-slate-100 truncate">
                          {b.book_order}. {b.nepali_name} ({b.english_name})
                        </div>
                        <div className="text-[11px] text-stone-500 dark:text-slate-400 tabular-nums">
                          {isDownloaded ? `${totalQ} Qs · ${masteredQ} mastered` : 'Not downloaded yet'}
                        </div>
                      </div>
                      {isDownloaded ? (
                        <button
                          type="button"
                          onClick={() => {
                            setSelectedBookId(b.book_id);
                            setWorkspaceTab('quiz');
                          }}
                          className="px-2.5 py-1.5 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-[11px] font-semibold shrink-0 whitespace-nowrap"
                        >
                          Quiz
                        </button>
                      ) : (
                        <button
                          type="button"
                          onClick={() => onNavigateRoute?.('books')}
                          className="px-2.5 py-1.5 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 text-[11px] font-semibold shrink-0 whitespace-nowrap"
                        >
                          Download
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Recent Quiz Sessions */}
            {learningSummary && learningSummary.recentSessions.length > 0 && (
              <div className="space-y-2 pt-2 border-t border-stone-200 dark:border-slate-800">
                <h3 className="text-sm font-semibold text-stone-900 dark:text-slate-100 flex items-center gap-1.5">
                  <CheckCircle2 className="w-4 h-4 text-emerald-600" />
                  <span>Recent Offline Quiz Rounds</span>
                </h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {learningSummary.recentSessions.slice(0, 6).map((rs) => {
                    const bObj = books.find((b) => b.book_id === rs.book_id);
                    const bLabel =
                      rs.book_id === 'ALL'
                        ? 'All Offline Books'
                        : rs.book_id === 'whole_bible'
                        ? 'Whole Bible (HBQ)'
                        : bObj
                        ? `${bObj.nepali_name} (${bObj.english_name})`
                        : rs.book_id;
                    return (
                      <div
                        key={rs.quiz_session_id}
                        className="p-3 rounded-xl bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 flex items-center justify-between gap-2 text-xs tabular-nums"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold font-nepali text-stone-900 dark:text-slate-100 truncate">
                            {bLabel} · {rs.category} · {(rs.difficulty || 'all').toUpperCase()}
                          </div>
                          <div className="text-[11px] text-stone-500 dark:text-slate-400">
                            {rs.correct_count} correct · {rs.partial_count} partial · {rs.total_questions} Qs ·{' '}
                            {new Date(rs.completed_at).toLocaleDateString()}
                          </div>
                        </div>
                        <div className="text-sm font-bold text-amber-800 dark:text-amber-300 shrink-0">
                          {rs.score}%
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Study Chat Tab Content */}
      {workspaceTab === 'chat' && (
        <>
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
      <div className="relative bg-white dark:bg-slate-900 border border-stone-200 dark:border-slate-800 rounded-2xl flex flex-col min-h-[420px] max-h-[65vh] overflow-hidden">
        {arrivalBannerText && (
          <div
            role="status"
            aria-live="polite"
            className="jonu-arrival-badge px-4 py-2 bg-emerald-50/95 dark:bg-emerald-950/75 border-b border-emerald-200 dark:border-emerald-800 flex items-center justify-between gap-2 text-xs font-semibold text-emerald-800 dark:text-emerald-200"
          >
            <div className="flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
              <span className="font-nepali">{arrivalBannerText}</span>
            </div>
            <button
              type="button"
              onClick={() => {
                setArrivalBannerText('');
                setShowScrollToNew(false);
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
              }}
              className="text-emerald-700 dark:text-emerald-300 underline hover:no-underline whitespace-nowrap"
            >
              View
            </button>
          </div>
        )}

        <div
          ref={chatScrollContainerRef}
          onScroll={() => {
            const el = chatScrollContainerRef.current;
            if (!el) return;
            if (el.scrollHeight - el.scrollTop - el.clientHeight < 60) {
              setShowScrollToNew(false);
            }
          }}
          className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-4"
        >
          {activeSession.messages.map((msg) => {
            const isSpeakingThis = speakingMessageId === msg.id && ttsStatus !== 'idle';
            const isLastAi = msg.id === lastAssistantId;
            const isNewlyArrived = msg.id === newlyArrivedId;
            const sourcesOpen = openSourcesMsgIds.has(msg.id);
            const hasDbMatches = Boolean(msg.databaseMatches && msg.databaseMatches.length > 0);
            return (
              <div
                key={msg.id}
                className={`flex flex-col ${msg.role === 'user' ? 'items-end' : 'items-start'}`}
              >
                <div
                  className={`max-w-[92%] sm:max-w-[85%] rounded-2xl px-4 py-3 text-sm whitespace-pre-wrap font-nepali leading-relaxed break-words transition-colors ${
                    msg.role === 'user'
                      ? 'bg-amber-700 text-white rounded-br-sm'
                      : isNewlyArrived
                      ? 'jonu-answer-arrived bg-amber-50/70 dark:bg-slate-800 border border-amber-500/70 dark:border-amber-500/60 text-stone-900 dark:text-slate-100 rounded-bl-sm'
                      : 'bg-stone-100 dark:bg-slate-800 border border-transparent text-stone-900 dark:text-slate-100 rounded-bl-sm'
                  }`}
                >
                  {isNewlyArrived && msg.role === 'assistant' && (
                    <div className="jonu-arrival-badge mb-1.5 flex items-center gap-1.5 text-[11px] font-sans font-semibold text-emerald-700 dark:text-emerald-400">
                      <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                      <span>उत्तर तयार भयो · Answer Ready</span>
                    </div>
                  )}
                  {msg.content}
                </div>

                {hasDbMatches && sourcesOpen && (
                  <div className="mt-2 max-w-[92%] sm:max-w-[85%] w-full space-y-1.5 jonu-arrival-badge">
                    <div className="text-[11px] font-medium text-stone-600 dark:text-slate-400 flex items-center gap-1.5">
                      <Database className="w-3.5 h-3.5 shrink-0" />
                      <span>Supporting Bible Database ({msg.databaseMatches!.length})</span>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {msg.databaseMatches!.slice(0, 4).map((m) => {
                        const cardKey = `${msg.id}_${m.question_id}`;
                        const isExpanded = expandedMatchIds.has(cardKey);
                        return (
                          <div
                            key={m.question_id}
                            className="p-2.5 rounded-lg bg-stone-50 dark:bg-slate-950 border border-stone-200 dark:border-slate-800 hover:border-amber-500 text-xs text-left space-y-1.5 transition-colors"
                          >
                            <button
                              type="button"
                              onClick={() => toggleMatchExpand(cardKey)}
                              className="w-full text-left space-y-1"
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
                            </button>
                            {isExpanded && (
                              <div className="pt-1.5 border-t border-stone-200 dark:border-slate-800 space-y-2 font-nepali text-stone-700 dark:text-slate-300">
                                <div>
                                  <span className="font-semibold text-amber-800 dark:text-amber-400">
                                    उत्तर:{' '}
                                  </span>
                                  {m.answer_text}
                                </div>
                                <button
                                  type="button"
                                  disabled={loading}
                                  onClick={() => void handleStartChatAnswerCheck(m)}
                                  className="min-h-[30px] px-2.5 py-1 rounded-md bg-amber-700 hover:bg-amber-800 disabled:opacity-50 text-white text-[11px] font-sans font-semibold inline-flex items-center gap-1 whitespace-nowrap"
                                >
                                  <HelpCircle className="w-3 h-3" />
                                  <span>Test Answer in Chat</span>
                                </button>
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                )}

                {/* Assistant Action Bar: Provider Metadata, Copy, Listen/Stop TTS, Sources Toggle, Regenerate */}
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

                    {hasDbMatches && (
                      <button
                        type="button"
                        onClick={() => toggleSourcesVisible(msg.id)}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md hover:bg-stone-100 dark:hover:bg-slate-800 text-stone-600 dark:text-slate-300"
                      >
                        <Database className="w-3 h-3" />
                        <span>
                          {sourcesOpen
                            ? 'Hide Sources'
                            : `Sources (${msg.databaseMatches!.length})`}
                        </span>
                      </button>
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

          {/* Live Thinking Motion & Streaming Answer Preview */}
          {loading && (
            <div className="flex flex-col items-start space-y-2 jonu-arrival-badge">
              {streamingReply ? (
                <div className="max-w-[92%] sm:max-w-[85%] rounded-2xl rounded-bl-sm px-4 py-3 text-sm whitespace-pre-wrap font-nepali leading-relaxed bg-amber-50/50 dark:bg-slate-800 border border-amber-300/60 dark:border-amber-700/50 text-stone-900 dark:text-slate-100 break-words">
                  {streamingReply}
                  <span className="inline-block w-1.5 h-4 ml-1 align-middle bg-amber-700 animate-pulse" />
                </div>
              ) : (
                <div className="w-full max-w-md rounded-xl bg-stone-50 dark:bg-slate-800/75 border border-stone-200 dark:border-slate-700 p-3 space-y-2">
                  <div className="flex items-center gap-2.5 text-xs font-medium text-stone-700 dark:text-slate-200">
                    <Loader2 className="w-4 h-4 animate-spin text-amber-700 dark:text-amber-400 shrink-0" />
                    <span className="font-nepali">
                      {effectiveBrainMode === 'offline_db'
                        ? 'बाइबल पद र उत्तर खोज्दै...'
                        : thinkingStage === 0
                        ? '६६ पुस्तकमा बाइबल सन्दर्भ खोज्दै...'
                        : thinkingStage === 1
                        ? 'पदहरू नियालेर सरल सटिक उत्तर सोच्दै...'
                        : 'उत्तर तयार पारिँदैछ...'}
                    </span>
                  </div>
                  <div className="h-1.5 w-full rounded-full bg-stone-200 dark:bg-slate-700 overflow-hidden">
                    <div className="h-full w-2/5 rounded-full bg-amber-600 dark:bg-amber-400 jonu-thinking-sweep" />
                  </div>
                </div>
              )}
            </div>
          )}

          <div ref={messagesEndRef} />
        </div>

        {showScrollToNew && (
          <div className="flex justify-center pb-2 bg-transparent">
            <button
              type="button"
              onClick={() => {
                setShowScrollToNew(false);
                messagesEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
              }}
              className="jonu-arrival-badge min-h-[34px] px-3.5 py-1 rounded-lg bg-amber-700 hover:bg-amber-800 text-white text-xs font-semibold inline-flex items-center gap-1.5 shadow-sm"
            >
              <ChevronDown className="w-3.5 h-3.5 jonu-scroll-bob" />
              <span className="font-nepali">नयाँ उत्तर आइपुग्यो · तल हेर्नुहोस्</span>
            </button>
          </div>
        )}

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

        {pendingChatQuestion && (
          <div className="mx-3 sm:mx-4 mb-2 p-3 rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-300 dark:border-amber-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 text-xs">
            <div className="min-w-0 space-y-0.5">
              <div className="font-semibold text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <HelpCircle className="w-3.5 h-3.5 shrink-0" />
                <span className="truncate">
                  Answer Check Active · {pendingChatQuestion.book_nepali} ({pendingChatQuestion.book_english}) · {pendingChatQuestion.category} #{pendingChatQuestion.question_number}
                </span>
              </div>
              <div className="font-nepali text-stone-700 dark:text-slate-300 line-clamp-2">
                {pendingChatQuestion.question_text}
              </div>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={() => void handleRevealPendingChatAnswer()}
                className="min-h-[34px] px-2.5 py-1 rounded-lg bg-white dark:bg-slate-900 border border-amber-300 dark:border-amber-700 text-amber-900 dark:text-amber-200 font-semibold inline-flex items-center gap-1 whitespace-nowrap"
              >
                <Eye className="w-3.5 h-3.5" />
                <span>Show Answer</span>
              </button>
              <button
                type="button"
                onClick={() => setPendingChatQuestion(null)}
                className="min-h-[34px] px-2.5 py-1 rounded-lg border border-stone-200 dark:border-slate-700 text-stone-600 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800 font-medium whitespace-nowrap"
              >
                Cancel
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
              pendingChatQuestion
                ? 'माथिको प्रश्नको उत्तर नेपाली वा अङ्ग्रेजीमा लेख्नुहोस् (Type your answer to check)...'
                : communicationMode === 'voice'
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
      <p className="text-[11px] text-stone-500 dark:text-slate-400 text-center font-nepali px-2">
        {BIBLICA_NPIONCB_ATTRIBUTION}
      </p>
        </>
      )}
    </div>
  );
};

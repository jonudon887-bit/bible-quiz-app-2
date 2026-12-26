import {
  collection,
  deleteDoc,
  doc,
  getDoc,
  getDocs,
  limit,
  onSnapshot,
  query,
  setDoc,
  where,
  writeBatch,
} from 'firebase/firestore';
import { db, handleFirestoreError, OperationType } from '../firebase.ts';
import type {
  ActivityLog,
  AdSettings,
  AppSettings,
  BibleBook,
  BibleIllustration,
  QuestionCorrectionReport,
  QuestionRequest,
  QuizQuestion,
} from '../types.ts';

export interface FirestoreCmsSnapshot {
  initialized: boolean;
  books: BibleBook[];
  questions: QuizQuestion[];
  illustrations: BibleIllustration[];
  requests: QuestionRequest[];
  corrections: QuestionCorrectionReport[];
  app_settings?: Partial<AppSettings>;
  ad_settings?: Partial<AdSettings>;
  cms_meta?: {
    initialized: boolean;
    seeded_at?: string;
    last_sync_at?: string;
    total_questions?: number;
    cleared_all_at?: string;
  };
}

function clampStr(val: unknown, maxLen: number): string {
  const s = String(val ?? '').trim();
  return s.length > maxLen ? s.slice(0, maxLen) : s;
}

function normalizeId(val: unknown, fallbackPrefix: string): string {
  const cleaned = String(val ?? '')
    .trim()
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 128);
  if (cleaned.length >= 3) return cleaned;
  return `${fallbackPrefix}_${Date.now()}`;
}

export function sanitizeBookForFirestore(b: BibleBook) {
  return {
    book_id: clampStr(b.book_id, 64),
    book_order: Math.max(1, Math.min(66, Math.trunc(Number(b.book_order) || 1))),
    nepali_name: clampStr(b.nepali_name, 120) || clampStr(b.english_name, 120) || 'Book',
    english_name: clampStr(b.english_name, 120) || 'Book',
    testament: b.testament === 'NT' ? 'NT' : 'OT',
    is_free: true,
    illustration_id: clampStr(b.illustration_id, 128) || 'ill_genesis_creation',
    content_version: Math.max(1, Math.min(1000000, Math.trunc(Number(b.content_version) || 1))),
    updated_at: clampStr(b.updated_at || new Date().toISOString(), 64),
  };
}

export function sanitizeQuestionForFirestore(q: QuizQuestion) {
  const now = new Date().toISOString();
  const obj: Record<string, unknown> = {
    question_id: normalizeId(q.question_id, 'q'),
    book_id: clampStr(q.book_id, 64) || 'genesis',
    category: q.category === 'DQ' || q.category === 'HBQ' ? q.category : 'VIQ',
    question_number: Math.max(1, Math.min(100000, Math.trunc(Number(q.question_number) || 1))),
    question_text: clampStr(q.question_text, 2000) || '...',
    answer_text: clampStr(q.answer_text, 5000) || '...',
    publication_status: q.publication_status === 'Draft' ? 'Draft' : 'Published',
    created_at: clampStr(q.created_at || now, 64),
    updated_at: clampStr(q.updated_at || now, 64),
  };
  const ch = clampStr(q.chapter_ref || '', 200);
  if (ch) obj.chapter_ref = ch;
  return obj;
}

export function sanitizeRequestForFirestore(r: QuestionRequest) {
  const now = new Date().toISOString();
  const obj: Record<string, unknown> = {
    request_id: normalizeId(r.request_id, 'req'),
    user_id: clampStr(r.user_id || 'public_reader', 128) || 'public_reader',
    user_email: clampStr(r.user_email || 'public-reader', 128),
    user_name: clampStr(r.user_name || 'Bible Reader', 100) || 'Bible Reader',
    book_id: clampStr(r.book_id || 'genesis', 64) || 'genesis',
    category: r.category === 'DQ' || r.category === 'HBQ' ? r.category : 'VIQ',
    question_text: clampStr(r.question_text, 1000),
    answer_text: clampStr(r.answer_text, 2500),
    status: r.status === 'Approved' || r.status === 'Rejected' ? r.status : 'Pending',
    created_at: clampStr(r.created_at || now, 64),
  };
  if (r.chapter_ref && clampStr(r.chapter_ref, 200)) {
    obj.chapter_ref = clampStr(r.chapter_ref, 200);
  }
  if (r.admin_note && clampStr(r.admin_note, 1000)) {
    obj.admin_note = clampStr(r.admin_note, 1000);
  }
  if (r.reviewed_at && clampStr(r.reviewed_at, 64)) {
    obj.reviewed_at = clampStr(r.reviewed_at, 64);
  }
  if (r.reviewed_by && clampStr(r.reviewed_by, 64)) {
    obj.reviewed_by = clampStr(r.reviewed_by, 64);
  }
  return obj;
}

export function sanitizeCorrectionForFirestore(c: QuestionCorrectionReport) {
  const now = new Date().toISOString();
  const obj: Record<string, unknown> = {
    report_id: normalizeId(c.report_id, 'rep'),
    question_id: normalizeId(c.question_id, 'q'),
    book_id: clampStr(c.book_id || 'genesis', 64) || 'genesis',
    category: c.category === 'DQ' || c.category === 'HBQ' ? c.category : 'VIQ',
    question_number: Math.max(1, Math.min(100000, Math.trunc(Number(c.question_number) || 1))),
    issue_type: c.issue_type === 'wrong_question' ? 'wrong_question' : 'wrong_answer',
    original_question: clampStr(c.original_question, 2000) || '...',
    original_answer: clampStr(c.original_answer, 5000) || '...',
    reporter_name: clampStr(c.reporter_name || 'Bible Reader', 100) || 'Bible Reader',
    user_id: clampStr(c.user_id || 'public_reader', 128) || 'public_reader',
    status: c.status === 'Applied' || c.status === 'Dismissed' ? c.status : 'Pending',
    created_at: clampStr(c.created_at || now, 64),
  };
  if (c.chapter_ref && clampStr(c.chapter_ref, 200)) {
    obj.chapter_ref = clampStr(c.chapter_ref, 200);
  }
  if (c.suggested_question && clampStr(c.suggested_question, 2000)) {
    obj.suggested_question = clampStr(c.suggested_question, 2000);
  }
  if (c.suggested_answer && clampStr(c.suggested_answer, 5000)) {
    obj.suggested_answer = clampStr(c.suggested_answer, 5000);
  }
  if (c.user_note && clampStr(c.user_note, 1000)) {
    obj.user_note = clampStr(c.user_note, 1000);
  }
  if (c.admin_note && clampStr(c.admin_note, 1000)) {
    obj.admin_note = clampStr(c.admin_note, 1000);
  }
  if (c.reviewed_at && clampStr(c.reviewed_at, 64)) {
    obj.reviewed_at = clampStr(c.reviewed_at, 64);
  }
  return obj;
}

export function sanitizeIllustrationForFirestore(ill: BibleIllustration) {
  return {
    illustration_id: normalizeId(ill.illustration_id, 'ill'),
    title: clampStr(ill.title, 120) || 'Illustration',
    nepali_caption: clampStr(ill.nepali_caption || ill.title, 300) || 'Illustration',
    url: clampStr(ill.url, 1024),
    category_tag: clampStr(ill.category_tag || 'Biblical History', 100),
    is_builtin: Boolean(ill.is_builtin),
    created_at: clampStr(ill.created_at || new Date().toISOString(), 64),
  };
}

export function sanitizeAppSettingsForFirestore(app: AppSettings) {
  return {
    setting_id: 'app',
    app_name: clampStr(app.app_name || 'Nepali Bible Quiz App', 120),
    admin_dashboard_enabled: Boolean(app.admin_dashboard_enabled),
    ai_assistant_enabled: Boolean(app.ai_assistant_enabled),
    ai_provider:
      app.ai_provider === 'gemini' || app.ai_provider === 'openrouter' || app.ai_provider === 'freellmapi'
        ? app.ai_provider
        : 'gemini',
    freellmapi_model: clampStr(app.freellmapi_model || 'auto', 128),
    gemini_model: clampStr(app.gemini_model || 'gemini-3.1-flash-lite', 128),
    openrouter_model: clampStr(app.openrouter_model || 'openrouter/free', 128),
    openrouter_free_models: Array.isArray(app.openrouter_free_models)
      ? app.openrouter_free_models.slice(0, 20).map((m) => clampStr(m, 128))
      : ['openrouter/free'],
    support_email: clampStr(app.support_email || 'support@nepalibiblequiz.org', 128),
    privacy_policy_text: clampStr(app.privacy_policy_text || '', 8000),
    terms_text: clampStr(app.terms_text || '', 8000),
    about_text: clampStr(app.about_text || '', 8000),
    global_font_size: Math.min(35, Math.max(14, Math.round(Number(app.global_font_size) || 18))),
    updated_at: new Date().toISOString(),
  };
}

export function sanitizeAdSettingsForFirestore(ads: AdSettings) {
  return {
    setting_id: 'ads',
    ads_enabled: Boolean(ads.ads_enabled),
    test_mode: Boolean(ads.test_mode),
    banner_enabled: Boolean(ads.banner_enabled),
    rewarded_enabled: Boolean(ads.rewarded_enabled),
    app_id: clampStr(ads.app_id || '', 128),
    banner_ad_unit_id: clampStr(ads.banner_ad_unit_id || '', 128),
    rewarded_ad_unit_id: clampStr(ads.rewarded_ad_unit_id || '', 128),
    child_directed_treatment: Boolean(ads.child_directed_treatment),
    under_age_of_consent: Boolean(ads.under_age_of_consent),
    strict_ssv_required: Boolean(ads.strict_ssv_required),
    updated_at: new Date().toISOString(),
  };
}

export function sanitizeActivityLogForFirestore(log: ActivityLog) {
  return {
    activity_id: normalizeId(log.activity_id, 'act'),
    admin_id: clampStr(log.admin_id || 'owner', 64),
    admin_email: clampStr(log.admin_email || 'admin', 128),
    action: clampStr(log.action, 80) || 'ACTION',
    target_id: clampStr(log.target_id, 128) || 'cms',
    details: clampStr(log.details, 500) || 'Updated CMS',
    timestamp: clampStr(log.timestamp || new Date().toISOString(), 64),
  };
}

async function commitInBatches(
  operations: Array<{
    type: 'set' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
  }>
) {
  const CHUNK_SIZE = 400;
  for (let i = 0; i < operations.length; i += CHUNK_SIZE) {
    const chunk = operations.slice(i, i + CHUNK_SIZE);
    const batch = writeBatch(db);
    for (const op of chunk) {
      const ref = doc(db, op.collectionName, op.docId);
      if (op.type === 'delete') {
        batch.delete(ref);
      } else if (op.data) {
        batch.set(ref, op.data);
      }
    }
    try {
      await batch.commit();
    } catch (err) {
      handleFirestoreError(
        err,
        OperationType.WRITE,
        chunk[0] ? `${chunk[0].collectionName}/${chunk[0].docId}` : 'batch'
      );
    }
  }
}

export async function fetchFirestoreSnapshot(): Promise<FirestoreCmsSnapshot> {
  let cmsMetaDoc: Record<string, unknown> | undefined;
  let appDoc: Record<string, unknown> | undefined;
  let adsDoc: Record<string, unknown> | undefined;

  try {
    const metaSnap = await getDoc(doc(db, 'settings', 'cms_meta'));
    if (metaSnap.exists()) cmsMetaDoc = metaSnap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings/cms_meta');
  }

  try {
    const [appSnap, adsSnap] = await Promise.all([
      getDoc(doc(db, 'settings', 'app')),
      getDoc(doc(db, 'settings', 'ads')),
    ]);
    if (appSnap.exists()) appDoc = appSnap.data() as Record<string, unknown>;
    if (adsSnap.exists()) adsDoc = adsSnap.data() as Record<string, unknown>;
  } catch (err) {
    handleFirestoreError(err, OperationType.GET, 'settings');
  }

  let books: BibleBook[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'books'), where('testament', 'in', ['OT', 'NT']))
    );
    books = snap.docs.map((d) => d.data() as BibleBook);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'books');
  }

  let questions: QuizQuestion[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'questions'), where('category', 'in', ['VIQ', 'DQ', 'HBQ']))
    );
    questions = snap.docs.map((d) => d.data() as QuizQuestion);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'questions');
  }

  let illustrations: BibleIllustration[] = [];
  try {
    const snap = await getDocs(
      query(collection(db, 'illustrations'), where('is_builtin', 'in', [true, false]))
    );
    illustrations = snap.docs.map((d) => d.data() as BibleIllustration);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'illustrations');
  }

  let requests: QuestionRequest[] = [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'question_requests'),
        where('status', 'in', ['Pending', 'Approved', 'Rejected'])
      )
    );
    requests = snap.docs.map((d) => d.data() as QuestionRequest);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'question_requests');
  }

  let corrections: QuestionCorrectionReport[] = [];
  try {
    const snap = await getDocs(
      query(
        collection(db, 'question_corrections'),
        where('status', 'in', ['Pending', 'Applied', 'Dismissed']),
        limit(250)
      )
    );
    corrections = snap.docs.map((d) => d.data() as QuestionCorrectionReport);
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'question_corrections');
  }

  const initialized = Boolean(
    cmsMetaDoc?.initialized === true || books.length > 0 || questions.length > 0
  );

  return {
    initialized,
    books: books.sort((a, b) => a.book_order - b.book_order),
    questions,
    illustrations,
    requests: requests.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    corrections: corrections.sort((a, b) => b.created_at.localeCompare(a.created_at)),
    app_settings: appDoc as Partial<AppSettings> | undefined,
    ad_settings: adsDoc as Partial<AdSettings> | undefined,
    cms_meta: cmsMetaDoc as FirestoreCmsSnapshot['cms_meta'],
  };
}

export async function pushFullSnapshotToFirestore(
  snapshot: {
    books: BibleBook[];
    questions: QuizQuestion[];
    illustrations?: BibleIllustration[];
    requests?: QuestionRequest[];
    corrections?: QuestionCorrectionReport[];
    app_settings?: AppSettings;
    ad_settings?: AdSettings;
  },
  options?: { replaceExistingQuestions?: boolean }
): Promise<void> {
  const ops: Array<{
    type: 'set' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
  }> = [];

  if (options?.replaceExistingQuestions) {
    try {
      const existingSnap = await getDocs(
        query(collection(db, 'questions'), where('category', 'in', ['VIQ', 'DQ', 'HBQ']))
      );
      const keepIds = new Set(snapshot.questions.map((q) => normalizeId(q.question_id, 'q')));
      for (const d of existingSnap.docs) {
        if (!keepIds.has(d.id)) {
          ops.push({ type: 'delete', collectionName: 'questions', docId: d.id });
        }
      }
    } catch (err) {
      handleFirestoreError(err, OperationType.LIST, 'questions');
    }
  }

  for (const b of snapshot.books) {
    const clean = sanitizeBookForFirestore(b);
    ops.push({ type: 'set', collectionName: 'books', docId: clean.book_id, data: clean });
  }

  for (const q of snapshot.questions) {
    const clean = sanitizeQuestionForFirestore(q);
    ops.push({
      type: 'set',
      collectionName: 'questions',
      docId: String(clean.question_id),
      data: clean,
    });
  }

  for (const ill of snapshot.illustrations || []) {
    const clean = sanitizeIllustrationForFirestore(ill);
    ops.push({
      type: 'set',
      collectionName: 'illustrations',
      docId: clean.illustration_id,
      data: clean,
    });
  }

  for (const reqItem of snapshot.requests || []) {
    const clean = sanitizeRequestForFirestore(reqItem);
    ops.push({
      type: 'set',
      collectionName: 'question_requests',
      docId: String(clean.request_id),
      data: clean,
    });
  }

  for (const corrItem of snapshot.corrections || []) {
    const clean = sanitizeCorrectionForFirestore(corrItem);
    ops.push({
      type: 'set',
      collectionName: 'question_corrections',
      docId: String(clean.report_id),
      data: clean,
    });
  }

  if (snapshot.app_settings) {
    ops.push({
      type: 'set',
      collectionName: 'settings',
      docId: 'app',
      data: sanitizeAppSettingsForFirestore(snapshot.app_settings),
    });
  }

  if (snapshot.ad_settings) {
    ops.push({
      type: 'set',
      collectionName: 'settings',
      docId: 'ads',
      data: sanitizeAdSettingsForFirestore(snapshot.ad_settings),
    });
  }

  const now = new Date().toISOString();
  ops.push({
    type: 'set',
    collectionName: 'settings',
    docId: 'cms_meta',
    data: {
      setting_id: 'cms_meta',
      initialized: true,
      seeded_at: now,
      last_sync_at: now,
      total_questions: snapshot.questions.length,
      updated_at: now,
    },
  });

  await commitInBatches(ops);
}

export async function fsSaveQuestion(
  question: QuizQuestion,
  affectedBooks: BibleBook[] = [],
  totalQuestions?: number
): Promise<void> {
  const ops: Array<{
    type: 'set' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
  }> = [];

  const cleanQ = sanitizeQuestionForFirestore(question);
  ops.push({
    type: 'set',
    collectionName: 'questions',
    docId: String(cleanQ.question_id),
    data: cleanQ,
  });

  for (const b of affectedBooks) {
    const cleanB = sanitizeBookForFirestore(b);
    ops.push({ type: 'set', collectionName: 'books', docId: cleanB.book_id, data: cleanB });
  }

  const now = new Date().toISOString();
  const metaData: Record<string, unknown> = {
    setting_id: 'cms_meta',
    initialized: true,
    last_sync_at: now,
    updated_at: now,
  };
  if (typeof totalQuestions === 'number') {
    metaData.total_questions = totalQuestions;
  }
  ops.push({ type: 'set', collectionName: 'settings', docId: 'cms_meta', data: metaData });

  await commitInBatches(ops);
}

export async function fsDeleteQuestions(
  questionIds: string[],
  affectedBooks: BibleBook[] = [],
  totalQuestionsRemaining?: number
): Promise<void> {
  if (questionIds.length === 0) return;

  const ops: Array<{
    type: 'set' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
  }> = [];

  for (const id of questionIds) {
    ops.push({ type: 'delete', collectionName: 'questions', docId: normalizeId(id, 'q') });
  }

  for (const b of affectedBooks) {
    const cleanB = sanitizeBookForFirestore(b);
    ops.push({ type: 'set', collectionName: 'books', docId: cleanB.book_id, data: cleanB });
  }

  const now = new Date().toISOString();
  const metaData: Record<string, unknown> = {
    setting_id: 'cms_meta',
    initialized: true,
    last_sync_at: now,
    updated_at: now,
  };
  if (typeof totalQuestionsRemaining === 'number') {
    metaData.total_questions = totalQuestionsRemaining;
    if (totalQuestionsRemaining === 0) {
      metaData.cleared_all_at = now;
    }
  }
  ops.push({ type: 'set', collectionName: 'settings', docId: 'cms_meta', data: metaData });

  await commitInBatches(ops);
}

export async function fsBulkUpdateQuestions(
  questions: QuizQuestion[],
  affectedBooks: BibleBook[] = []
): Promise<void> {
  const ops: Array<{
    type: 'set' | 'delete';
    collectionName: string;
    docId: string;
    data?: Record<string, unknown>;
  }> = [];

  for (const q of questions) {
    const cleanQ = sanitizeQuestionForFirestore(q);
    ops.push({
      type: 'set',
      collectionName: 'questions',
      docId: String(cleanQ.question_id),
      data: cleanQ,
    });
  }

  for (const b of affectedBooks) {
    const cleanB = sanitizeBookForFirestore(b);
    ops.push({ type: 'set', collectionName: 'books', docId: cleanB.book_id, data: cleanB });
  }

  const now = new Date().toISOString();
  ops.push({
    type: 'set',
    collectionName: 'settings',
    docId: 'cms_meta',
    data: {
      setting_id: 'cms_meta',
      initialized: true,
      last_sync_at: now,
      updated_at: now,
    },
  });

  await commitInBatches(ops);
}

export async function fsSaveBook(book: BibleBook): Promise<void> {
  const clean = sanitizeBookForFirestore(book);
  try {
    await setDoc(doc(db, 'books', clean.book_id), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, `books/${clean.book_id}`);
  }
}

export async function fsSaveQuestionRequest(reqItem: QuestionRequest): Promise<void> {
  const clean = sanitizeRequestForFirestore(reqItem);
  const path = `question_requests/${String(clean.request_id)}`;
  try {
    await setDoc(doc(db, 'question_requests', String(clean.request_id)), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fsSaveQuestionCorrection(report: QuestionCorrectionReport): Promise<void> {
  const clean = sanitizeCorrectionForFirestore(report);
  const path = `question_corrections/${String(clean.report_id)}`;
  try {
    await setDoc(doc(db, 'question_corrections', String(clean.report_id)), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fsDeleteQuestionCorrection(reportId: string): Promise<void> {
  const id = normalizeId(reportId, 'rep');
  const path = `question_corrections/${id}`;
  try {
    await deleteDoc(doc(db, 'question_corrections', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fsFetchQuestionCorrections(): Promise<QuestionCorrectionReport[]> {
  try {
    const snap = await getDocs(
      query(
        collection(db, 'question_corrections'),
        where('status', 'in', ['Pending', 'Applied', 'Dismissed']),
        limit(250)
      )
    );
    return snap.docs
      .map((d) => d.data() as QuestionCorrectionReport)
      .sort((a, b) => b.created_at.localeCompare(a.created_at));
  } catch (err) {
    handleFirestoreError(err, OperationType.LIST, 'question_corrections');
  }
}

export async function fsSaveIllustration(ill: BibleIllustration): Promise<void> {
  const clean = sanitizeIllustrationForFirestore(ill);
  const path = `illustrations/${clean.illustration_id}`;
  try {
    await setDoc(doc(db, 'illustrations', clean.illustration_id), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, path);
  }
}

export async function fsDeleteIllustration(illustrationId: string): Promise<void> {
  const id = normalizeId(illustrationId, 'ill');
  const path = `illustrations/${id}`;
  try {
    await deleteDoc(doc(db, 'illustrations', id));
  } catch (err) {
    handleFirestoreError(err, OperationType.DELETE, path);
  }
}

export async function fsSaveAppSettings(app: AppSettings): Promise<void> {
  const clean = sanitizeAppSettingsForFirestore(app);
  try {
    await setDoc(doc(db, 'settings', 'app'), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/app');
  }
}

export async function fsSaveAdSettings(ads: AdSettings): Promise<void> {
  const clean = sanitizeAdSettingsForFirestore(ads);
  try {
    await setDoc(doc(db, 'settings', 'ads'), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.WRITE, 'settings/ads');
  }
}

export async function fsLogActivity(log: ActivityLog): Promise<void> {
  const clean = sanitizeActivityLogForFirestore(log);
  const path = `activity_logs/${clean.activity_id}`;
  try {
    await setDoc(doc(db, 'activity_logs', clean.activity_id), clean);
  } catch (err) {
    handleFirestoreError(err, OperationType.CREATE, path);
  }
}

export function subscribeToFirestoreCmsChanges(onRemoteChange: () => void): () => void {
  let readyQuestions = false;
  let readyBooks = false;
  let readyAppSettings = false;
  let readyAdSettings = false;
  let readyCmsMeta = false;
  let debounceTimer: number | null = null;

  const trigger = () => {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    debounceTimer = window.setTimeout(() => {
      onRemoteChange();
    }, 650);
  };

  const unsubQuestions = onSnapshot(
    query(collection(db, 'questions'), where('category', 'in', ['VIQ', 'DQ', 'HBQ'])),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!readyQuestions) {
        readyQuestions = true;
        return;
      }
      trigger();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'questions');
    }
  );

  const unsubBooks = onSnapshot(
    query(collection(db, 'books'), where('testament', 'in', ['OT', 'NT'])),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!readyBooks) {
        readyBooks = true;
        return;
      }
      trigger();
    },
    (error) => {
      handleFirestoreError(error, OperationType.LIST, 'books');
    }
  );

  const unsubAppSettings = onSnapshot(
    doc(db, 'settings', 'app'),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!readyAppSettings) {
        readyAppSettings = true;
        return;
      }
      trigger();
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/app');
    }
  );

  const unsubAdSettings = onSnapshot(
    doc(db, 'settings', 'ads'),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!readyAdSettings) {
        readyAdSettings = true;
        return;
      }
      trigger();
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/ads');
    }
  );

  const unsubCmsMeta = onSnapshot(
    doc(db, 'settings', 'cms_meta'),
    (snap) => {
      if (snap.metadata.hasPendingWrites) return;
      if (!readyCmsMeta) {
        readyCmsMeta = true;
        return;
      }
      trigger();
    },
    (error) => {
      handleFirestoreError(error, OperationType.GET, 'settings/cms_meta');
    }
  );

  return () => {
    if (debounceTimer) window.clearTimeout(debounceTimer);
    unsubQuestions();
    unsubBooks();
    unsubAppSettings();
    unsubAdSettings();
    unsubCmsMeta();
  };
}

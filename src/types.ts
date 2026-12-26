export type QuestionCategory = 'VIQ' | 'DQ' | 'HBQ';
export type PublicationStatus = 'Draft' | 'Published';
export type ReadingMode = 'direct' | 'indirect';
export type ThemeMode = 'light' | 'dark';
export type Testament = 'OT' | 'NT';
export type RequestStatus = 'Pending' | 'Approved' | 'Rejected';
export type CorrectionIssueType = 'wrong_answer' | 'wrong_question';
export type CorrectionStatus = 'Pending' | 'Applied' | 'Dismissed';

export interface QuestionCorrectionReport {
  report_id: string;
  question_id: string;
  book_id: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref?: string;
  issue_type: CorrectionIssueType;
  original_question: string;
  original_answer: string;
  suggested_question?: string;
  suggested_answer?: string;
  user_note?: string;
  reporter_name: string;
  user_id: string;
  status: CorrectionStatus;
  admin_note?: string;
  reviewed_at?: string;
  created_at: string;
}

export interface BibleBook {
  book_id: string;
  book_order: number;
  nepali_name: string;
  english_name: string;
  testament: Testament;
  is_free: boolean;
  illustration_id: string;
  content_version: number;
  updated_at: string;
  published_viq_count?: number;
  published_dq_count?: number;
  published_hbq_count?: number;
  total_published_count?: number;
  file_checksum?: string;
  file_size?: number;
  unlocked?: boolean;
}

export interface QuizQuestion {
  question_id: string;
  book_id: string;
  category: QuestionCategory;
  question_number: number;
  chapter_ref?: string;
  question_text: string;
  answer_text: string;
  publication_status: PublicationStatus;
  created_at: string;
  updated_at: string;
}

export interface QuestionRequest {
  request_id: string;
  user_id: string;
  user_email: string;
  user_name: string;
  book_id: string;
  category: QuestionCategory;
  chapter_ref?: string;
  question_text: string;
  answer_text: string;
  status: RequestStatus;
  admin_note?: string;
  created_at: string;
  reviewed_at?: string;
  reviewed_by?: string;
}

export interface BibleIllustration {
  illustration_id: string;
  title: string;
  nepali_caption: string;
  url: string;
  category_tag: string;
  is_builtin: boolean;
  created_at: string;
}

export interface UserPreferences {
  reading_mode: ReadingMode;
  theme: ThemeMode;
  font_size: number;
  search_category_pref: 'ALL' | QuestionCategory;
}

export interface AdSettings {
  ads_enabled: boolean;
  test_mode: boolean;
  banner_enabled: boolean;
  rewarded_enabled: boolean;
  app_id?: string;
  banner_ad_unit_id: string;
  rewarded_ad_unit_id: string;
  child_directed_treatment?: boolean;
  under_age_of_consent?: boolean;
  strict_ssv_required?: boolean;
}

export interface AdTelemetrySnapshot {
  banner_loaded: number;
  banner_failed: number;
  banner_no_fill: number;
  rewarded_loaded: number;
  rewarded_failed: number;
  rewarded_no_fill: number;
  reward_earned: number;
  ssv_verified: number;
  last_error?: string;
  last_error_code?: number;
  last_event_at?: string;
}

export interface RewardSessionChallenge {
  challenge_id: string;
  book_id: string;
  subject_id: string;
  ad_unit_id: string;
  custom_data: string;
  created_at: string;
  expires_at: number;
  ssv_verified: boolean;
  ssv_transaction_id?: string;
  redeemed: boolean;
}

export type AiProviderId = 'freellmapi' | 'gemini' | 'openrouter';

export interface AppSettings {
  app_name: string;
  admin_dashboard_enabled: boolean;
  ai_assistant_enabled: boolean;
  ai_provider: AiProviderId;
  freellmapi_model?: string;
  gemini_model: string;
  openrouter_model: string;
  openrouter_free_models: string[];
  support_email: string;
  privacy_policy_text: string;
  terms_text: string;
  about_text: string;
  global_font_size?: number;
}

export interface AiProviderStatusSnapshot {
  zeroBudgetEnforced: boolean;
  allowPaidModels: false;
  primaryProvider: AiProviderId;
  backupProvider: AiProviderId;
  secondaryProviders: AiProviderId[];
  providers: {
    freellmapi: {
      configured: boolean;
      status: 'ready' | 'degraded' | 'error' | 'unconfigured';
      activeModel: string;
      baseUrl: string;
      requests: number;
      successes: number;
      errors: number;
      lastError?: string;
      lastErrorAt?: string;
    };
    gemini: {
      configured: boolean;
      status: 'ready' | 'degraded' | 'error' | 'unconfigured';
      activeModel: string;
      allowedFreeModels: string[];
      requests: number;
      successes: number;
      errors: number;
      lastError?: string;
      lastErrorAt?: string;
    };
    openrouter: {
      configured: boolean;
      status: 'ready' | 'degraded' | 'error' | 'unconfigured';
      activeModel: string;
      freeModels: string[];
      requests: number;
      successes: number;
      errors: number;
      lastError?: string;
      lastErrorAt?: string;
    };
  };
  counters: {
    totalRequests: number;
    fallbackCount: number;
    blockedPaidAttempts: number;
    rateLimitedCount: number;
  };
  lastSuccess: {
    provider: AiProviderId;
    model: string;
    timestamp: string;
    latencyMs: number;
  } | null;
  lastError: {
    provider: AiProviderId | 'system';
    message: string;
    code: string;
    timestamp: string;
  } | null;
}

export interface BookmarkItem {
  bookmark_id: string;
  question_id: string;
  book_id: string;
  category: QuestionCategory;
  question_number: number;
  question_text: string;
  answer_text: string;
  created_at: string;
}

export interface ReadingHistoryItem {
  book_id: string;
  nepali_name: string;
  english_name: string;
  last_category: QuestionCategory;
  last_opened_at: string;
  completed_chapters?: number[];
}

export interface ActivityLog {
  activity_id: string;
  admin_id: string;
  admin_email: string;
  action: string;
  target_id: string;
  details: string;
  timestamp: string;
}

export interface OfflineBookBundle {
  book_id: string;
  content_version: number;
  file_checksum: string;
  downloaded_at: string;
  viq_questions: QuizQuestion[];
  dq_questions: QuizQuestion[];
  hbq_questions?: QuizQuestion[];
}

export interface ImportReport {
  total_rows: number;
  imported_count: number;
  skipped_duplicates: number;
  error_count: number;
  errors: Array<{ row: number; reason: string }>;
}

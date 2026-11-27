import React from 'react';
import {
  BookOpen,
  Bookmark,
  Download,
  FileText,
  HelpCircle,
  History,
  Home,
  Info,
  Library,
  LogIn,
  Mail,
  MessageSquarePlus,
  Search,
  Settings,
  ShieldCheck,
  Sparkles,
  UserCheck,
  X,
} from 'lucide-react';
import type { UserAccount } from '../types.ts';

export type AppRoute =
  | 'home'
  | 'books'
  | 'reader'
  | 'search'
  | 'downloads'
  | 'bookmarks'
  | 'history'
  | 'settings'
  | 'about'
  | 'privacy'
  | 'terms'
  | 'support'
  | 'auth'
  | 'request-question'
  | 'holl-bible'
  | 'ai-assistant'
  | 'admin';

interface DrawerNavProps {
  open: boolean;
  onClose: () => void;
  activeRoute: AppRoute;
  onNavigate: (route: AppRoute) => void;
  onOpenAdminLogin?: () => void;
  user: UserAccount | null;
}

export const DrawerNav: React.FC<DrawerNavProps> = ({
  open,
  onClose,
  activeRoute,
  onNavigate,
  onOpenAdminLogin,
  user,
}) => {
  if (!open) return null;

  const primaryItems: Array<{ id: AppRoute; label: string; icon: React.ReactNode }> = [
    { id: 'home', label: 'Home', icon: <Home className="w-4 h-4" /> },
    { id: 'books', label: 'All Bible Books', icon: <Library className="w-4 h-4" /> },
    { id: 'search', label: 'Search', icon: <Search className="w-4 h-4" /> },
    { id: 'downloads', label: 'Downloaded Books', icon: <Download className="w-4 h-4" /> },
    { id: 'bookmarks', label: 'Bookmarks', icon: <Bookmark className="w-4 h-4" /> },
    { id: 'history', label: 'Reading History', icon: <History className="w-4 h-4" /> },
    { id: 'holl-bible', label: 'Whole Bible (HBQ)', icon: <BookOpen className="w-4 h-4 text-amber-700" /> },
    { id: 'request-question', label: 'Submit Question Request', icon: <MessageSquarePlus className="w-4 h-4 text-emerald-700" /> },
    { id: 'ai-assistant', label: 'Jonu AI Assistant', icon: <Sparkles className="w-4 h-4 text-cyan-600" /> },
    { id: 'settings', label: 'Settings', icon: <Settings className="w-4 h-4" /> },
  ];

  const secondaryItems: Array<{
    id: string;
    route: AppRoute;
    label: string;
    icon: React.ReactNode;
    onCustomClick?: () => void;
  }> = [
    { id: 'admin', route: 'admin', label: 'Admin', icon: <ShieldCheck className="w-4 h-4 text-amber-600" /> },
    { id: 'about', route: 'about', label: 'About the App', icon: <Info className="w-4 h-4" /> },
    { id: 'privacy', route: 'privacy', label: 'Privacy Policy', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'terms', route: 'terms', label: 'Terms and Conditions', icon: <FileText className="w-4 h-4" /> },
    { id: 'support', route: 'support', label: 'Contact Support', icon: <Mail className="w-4 h-4" /> },
  ];

  const handleSelect = (route: AppRoute, customClick?: () => void) => {
    if (customClick) {
      customClick();
    } else {
      onNavigate(route);
    }
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex">
      <div
        className="fixed inset-0 bg-stone-950/50 backdrop-blur-xs transition-opacity"
        onClick={onClose}
        aria-hidden="true"
      />
      <aside
        className="relative z-10 w-80 max-w-[85vw] h-full bg-white dark:bg-slate-900 border-r border-stone-200 dark:border-slate-800 flex flex-col shadow-xl"
        aria-label="Main navigation drawer"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-stone-200 dark:border-slate-800">
          <div className="flex items-center gap-3 min-w-0">
            <div className="w-13 h-13 rounded-xl overflow-hidden shrink-0 shadow-md border-2 border-amber-500/60 bg-amber-950">
              <img
                src="/src/assets/images/classic_royal_bible_logo_1795802086105.jpg"
                alt="Nepali Bible Quiz Classic Royal Logo"
                className="w-full h-full object-cover scale-105"
              />
            </div>
            <div className="min-w-0">
              <div className="text-sm font-semibold text-stone-900 dark:text-slate-100 truncate">
                Nepali Bible Quiz
              </div>
              <div className="text-xs text-stone-500 dark:text-slate-400 font-nepali truncate">
                नेपाली बाइबल प्रश्नोत्तर
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-lg text-stone-500 hover:text-stone-900 dark:text-slate-400 dark:hover:text-slate-100 hover:bg-stone-100 dark:hover:bg-slate-800 transition-colors"
            aria-label="Close navigation menu"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-3 py-4 space-y-6">
          <nav className="space-y-1">
            {primaryItems.map((item) => {
              const active = activeRoute === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => handleSelect(item.id)}
                  className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left ${
                    active
                      ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                      : 'text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800/70'
                  }`}
                >
                  <span className="shrink-0">{item.icon}</span>
                  <span className="truncate">{item.label}</span>
                </button>
              );
            })}
          </nav>

          <div className="border-t border-stone-200 dark:border-slate-800 pt-4">
            <nav className="space-y-1">
              {secondaryItems.map((item) => {
                const active = activeRoute === item.route && !item.onCustomClick;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => handleSelect(item.route, item.onCustomClick)}
                    className={`w-full min-h-[44px] flex items-center gap-3 px-3 py-2.5 rounded-lg text-sm font-medium transition-colors text-left ${
                      active
                        ? 'bg-amber-50 text-amber-800 dark:bg-amber-950/60 dark:text-amber-300'
                        : 'text-stone-700 dark:text-slate-300 hover:bg-stone-100 dark:hover:bg-slate-800/70'
                    }`}
                  >
                    <span className="shrink-0">{item.icon}</span>
                    <span className="truncate">{item.label}</span>
                  </button>
                );
              })}
            </nav>
          </div>
        </div>
      </aside>
    </div>
  );
};

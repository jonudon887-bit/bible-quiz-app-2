import React, { useState } from 'react';
import { Sparkles, Mic, Volume2, Cpu, Zap, ShieldAlert } from 'lucide-react';

export type JonuState = 'idle' | 'listening' | 'thinking' | 'speaking' | 'executing' | 'error' | 'offline';

interface JonuFloatingOrbProps {
  state: JonuState;
  onClick: () => void;
  unreadCount?: number;
}

export const JonuFloatingOrb: React.FC<JonuFloatingOrbProps> = ({ state, onClick, unreadCount = 0 }) => {
  const [isHovered, setIsHovered] = useState(false);

  const getStateColor = () => {
    switch (state) {
      case 'listening': return 'from-cyan-400 via-blue-500 to-indigo-600 animate-pulse';
      case 'thinking': return 'from-indigo-500 via-purple-600 to-pink-500 animate-spin';
      case 'speaking': return 'from-blue-400 via-cyan-400 to-teal-400 animate-bounce';
      case 'executing': return 'from-emerald-400 via-teal-500 to-blue-600 animate-pulse';
      case 'error': return 'from-red-500 via-orange-500 to-amber-600';
      case 'offline': return 'from-stone-500 via-zinc-600 to-slate-700';
      default: return 'from-blue-600 via-indigo-600 to-cyan-400';
    }
  };

  const getStateTooltip = () => {
    switch (state) {
      case 'listening': return 'JONU is listening...';
      case 'thinking': return 'JONU is computing...';
      case 'speaking': return 'JONU is responding...';
      case 'executing': return 'JONU is executing action...';
      case 'error': return 'JONU error encountered';
      case 'offline': return 'JONU is offline';
      default: return 'Tap JONU (Assistant)';
    }
  };

  return (
    <div className="fixed bottom-16 right-6 z-50 flex items-center group">
      {/* Tooltip / Status popup on hover */}
      <div className={`absolute right-16 px-3 py-1.5 rounded-xl bg-slate-900/90 dark:bg-slate-900 text-white text-xs font-medium shadow-xl border border-blue-500/30 backdrop-blur-md transition-all duration-300 pointer-events-none whitespace-nowrap flex items-center gap-1.5 ${isHovered ? 'opacity-100 translate-x-0' : 'opacity-0 translate-x-2'}`}>
        <Sparkles className="w-3.5 h-3.5 text-cyan-400" />
        <span>{getStateTooltip()}</span>
      </div>

      {/* Floating Orb Button */}
      <button
        type="button"
        onClick={onClick}
        onMouseEnter={() => setIsHovered(true)}
        onMouseLeave={() => setIsHovered(false)}
        className="relative w-14 h-14 sm:w-16 sm:h-16 rounded-full p-0.5 focus:outline-none focus:ring-4 focus:ring-cyan-500/40 shadow-2xl transition-transform hover:scale-110 active:scale-95 group"
        aria-label="Open JONU Assistant"
      >
        {/* Outer glowing ring */}
        <div className="absolute inset-0 rounded-full bg-gradient-to-r from-cyan-500 via-blue-600 to-purple-600 opacity-75 blur-md group-hover:opacity-100 transition-opacity animate-pulse" />

        {/* Inner Orb Container */}
        <div className={`relative w-full h-full rounded-full bg-gradient-to-tr ${getStateColor()} flex items-center justify-center shadow-inner border border-cyan-300/50 text-white`}>
          {/* Core Icon */}
          <div className="flex flex-col items-center justify-center">
            {state === 'listening' ? (
              <Mic className="w-6 h-6 text-white animate-bounce" />
            ) : state === 'thinking' ? (
              <Cpu className="w-6 h-6 text-white animate-spin" />
            ) : state === 'speaking' ? (
              <Volume2 className="w-6 h-6 text-white animate-pulse" />
            ) : state === 'executing' ? (
              <Zap className="w-6 h-6 text-white animate-pulse" />
            ) : state === 'error' ? (
              <ShieldAlert className="w-6 h-6 text-white" />
            ) : (
              <div className="flex items-center gap-0.5 font-bold tracking-tighter text-sm sm:text-base font-sans">
                <span className="text-cyan-200">J</span>
                <span className="text-white">O</span>
                <span className="text-blue-200">N</span>
                <span className="text-indigo-200">U</span>
              </div>
            )}
          </div>

          {/* Unread Badge */}
          {unreadCount > 0 && (
            <span className="absolute -top-1 -right-1 w-5 h-5 rounded-full bg-cyan-500 text-slate-950 font-bold text-[10px] flex items-center justify-center shadow-lg border-2 border-slate-900">
              {unreadCount}
            </span>
          )}
        </div>
      </button>
    </div>
  );
};

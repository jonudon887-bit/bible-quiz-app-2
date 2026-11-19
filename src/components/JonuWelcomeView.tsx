import React, { useEffect } from 'react';
import { Sparkles, MessageSquare, BookOpen, Volume2, ArrowRight } from 'lucide-react';

interface JonuWelcomeViewProps {
  onStartChat: () => void;
  onSelectShortcut: (prompt: string) => void;
}

export const JonuWelcomeView: React.FC<JonuWelcomeViewProps> = ({ onStartChat, onSelectShortcut }) => {
  useEffect(() => {
    // Speak initial greeting: "जयमसी! नेपाली बाइबल क्विजको Jonu AI मा तपाईंलाई हार्दिक स्वागत छ..."
    if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
      const greeting = 'जयमसी! नेपाली बाइबल क्विजको Jonu AI मा तपाईंलाई हार्दिक स्वागत छ। म तपाईंलाई बाइबल अध्ययन गर्न, बाइबलका प्रश्नहरूको उत्तर खोज्न र आफ्नो बाइबल ज्ञान जाँच गर्न सहयोग गर्नेछु।';
      const utterance = new SpeechSynthesisUtterance(greeting);
      utterance.lang = 'ne-NP';
      utterance.rate = 0.95;

      const voices = window.speechSynthesis.getVoices();
      const femaleVoice = voices.find(
        (v) => (v.name.toLowerCase().includes('female') || v.name.toLowerCase().includes('woman') || v.lang.toLowerCase().includes('ne'))
      ) || voices.find((v) => v.lang.toLowerCase().startsWith('ne')) || voices[0];

      if (femaleVoice) {
        utterance.voice = femaleVoice;
      }
      window.speechSynthesis.speak(utterance);
    }
    return () => {
      if (typeof window !== 'undefined' && 'speechSynthesis' in window) {
        window.speechSynthesis.cancel();
      }
    };
  }, []);

  const shortcuts = [
    { label: 'उत्पत्ति पुस्तकबाट प्रश्न सोध', prompt: 'उत्पत्ति पुस्तकबाट एउटा महत्वपूर्ण प्रश्न सोध।' },
    { label: 'यूहन्ना ३:१६ को अर्थ', prompt: 'यूहन्ना ३:१६ को अर्थ सरल नेपालीमा बुझाउनुहोस्।' },
    { label: 'सृष्टि क्रम व्याख्या', prompt: 'उत्पत्ति १ अनुसार ६ दिनको सृष्टि क्रम बुझाउनुहोस्।' },
    { label: 'VIQ/DQ अभ्यास गरौं', prompt: 'मलाई बाइबल क्विजको अभ्यास प्रश्न सोध्नुहोस्।' },
  ];

  return (
    <div className="max-w-3xl mx-auto py-8 px-4">
      <div className="bg-gradient-to-br from-slate-900 via-blue-950 to-indigo-950 border border-cyan-500/30 rounded-3xl p-8 sm:p-12 shadow-2xl text-white text-center space-y-6 relative overflow-hidden">
        {/* Glow background accent */}
        <div className="absolute -top-24 -right-24 w-72 h-72 rounded-full bg-cyan-500/10 blur-3xl pointer-events-none" />
        <div className="absolute -bottom-24 -left-24 w-72 h-72 rounded-full bg-indigo-500/10 blur-3xl pointer-events-none" />

        <div className="relative z-10 flex flex-col items-center space-y-4">
          <div className="w-20 h-20 rounded-2xl bg-gradient-to-tr from-cyan-400 via-blue-600 to-indigo-600 flex items-center justify-center shadow-xl border border-cyan-300/50 animate-bounce">
            <Sparkles className="w-10 h-10 text-white" />
          </div>

          <div className="space-y-2">
            <div className="inline-flex items-center gap-1.5 px-3 py-1 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 text-xs font-semibold">
              <Volume2 className="w-3.5 h-3.5 animate-pulse" />
              <span>JONU AI · Nepali Female Voice Active</span>
            </div>
            <h1 className="text-2xl sm:text-4xl font-extrabold tracking-tight">
              जयमसी! 🙏
            </h1>
            <p className="text-sm sm:text-base text-cyan-100/95 max-w-xl mx-auto font-nepali leading-relaxed">
              नेपाली बाइबल क्विजको JONU AI मा तपाईंलाई हार्दिक स्वागत छ। म तपाईंलाई बाइबल अध्ययन गर्न, बाइबलका प्रश्नहरूको उत्तर खोज्न, धर्मशास्त्रका पदहरू बुझ्न र आफ्नो बाइबल ज्ञान जाँच गर्न सहयोग गर्नेछु।
            </p>
          </div>

          <div className="pt-2">
            <button
              type="button"
              onClick={onStartChat}
              className="min-h-[50px] px-8 py-3.5 rounded-2xl bg-gradient-to-r from-cyan-500 to-blue-600 hover:from-cyan-400 hover:to-blue-500 text-slate-950 font-bold text-base shadow-xl inline-flex items-center gap-2.5 transition-transform hover:scale-105 active:scale-95"
            >
              <MessageSquare className="w-5 h-5" />
              <span>Start Conversation</span>
              <ArrowRight className="w-4 h-4 ml-1" />
            </button>
          </div>

          {/* Shortcuts Grid */}
          <div className="pt-6 border-t border-cyan-500/20 w-full space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-cyan-300">
              Quick Bible Study Shortcuts
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {shortcuts.map((s, i) => (
                <button
                  key={i}
                  type="button"
                  onClick={() => onSelectShortcut(s.prompt)}
                  className="p-3 rounded-xl bg-slate-800/80 hover:bg-slate-800 border border-slate-700/80 hover:border-cyan-500/50 text-left text-xs font-medium text-slate-200 transition-all flex items-center justify-between group"
                >
                  <span className="font-nepali">{s.label}</span>
                  <BookOpen className="w-3.5 h-3.5 text-cyan-400 group-hover:translate-x-0.5 transition-transform" />
                </button>
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};

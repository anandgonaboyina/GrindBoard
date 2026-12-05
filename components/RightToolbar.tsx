'use client';

import { useState, useEffect, useRef } from 'react';
import { useDashboardStore } from '@/store/dashboardStore';
import { Map, ListTodo, BarChart2, StickyNote, Settings, Clock, Timer as TimerIcon, Calendar, EyeOff, Image as ImageIcon, Lock, Eye } from 'lucide-react';
import Tooltip from './Tooltip';
import ConfirmationModal from './ConfirmationModal';
import { performSignOut } from '@/lib/authLogout';

export default function RightToolbar() {
  const isHidden = useDashboardStore((state) => state.isHidden);
  const isPanicHidden = useDashboardStore((state) => state.isPanicHidden);

  const isPlansOpen = useDashboardStore((state) => state.isPlansOpen);
  const togglePlans = useDashboardStore((state) => state.togglePlans);

  const isTaskManagerOpen = useDashboardStore((state) => state.isTaskManagerOpen);
  const toggleTaskManager = useDashboardStore((state) => state.toggleTaskManager);
  const showTasks = useDashboardStore((state) => state.showTasks);

  const isStatsOpen = useDashboardStore((state) => state.isStatsOpen);
  const toggleStats = useDashboardStore((state) => state.toggleStats);

  const isStopwatchOpen = useDashboardStore((state) => state.isStopwatchOpen);
  const toggleStopwatch = useDashboardStore((state) => state.toggleStopwatch);
  const showStopwatch = useDashboardStore((state) => state.showStopwatch);

  const isTimerOpen = useDashboardStore((state) => state.isTimerOpen);
  const toggleTimer = useDashboardStore((state) => state.toggleTimer);
  const showTimer = useDashboardStore((state) => state.showTimer);

  const isCalendarOpen = useDashboardStore((state) => state.isCalendarOpen);
  const toggleCalendar = useDashboardStore((state) => state.toggleCalendar);
  const showCalendar = useDashboardStore((state) => state.showCalendar);

  const isNotesOpen = useDashboardStore((state) => state.isNotesOpen);
  const toggleNotes = useDashboardStore((state) => state.toggleNotes);

  const toggleSettings = useDashboardStore((state) => state.toggleSettings);
  const showSettingsBtn = useDashboardStore((state) => state.showSettingsBtn);

  const baseHideConfig = useDashboardStore((state) => state.hideConfig);
  const mobileHideConfig = useDashboardStore((state) => state.mobileHideConfig);
  const [isMobile, setIsMobile] = useState(false);
  const toggleHide = useDashboardStore(state=>state.toggleHide);


  useEffect(() => {
    setIsMobile(window.innerWidth <= 768);
    const handleResize = () => setIsMobile(window.innerWidth <= 768);
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);


  const hideConfig = isMobile ? mobileHideConfig : baseHideConfig;

  const showPlans = useDashboardStore((state) => state.showPlans);
  const showStats = useDashboardStore((state) => state.showStats);
  const showNotes = useDashboardStore((state) => state.showNotes);
  const enablePanicButton = useDashboardStore((state) => state.enablePanicButton);
  const panicButtonMode = useDashboardStore((state) => state.panicButtonMode);
  const togglePanicHide = useDashboardStore((state) => state.togglePanicHide);

  const handlePanic = () => {
    togglePanicHide();
  };

  const [isUnlockModalOpen, setIsUnlockModalOpen] = useState(false);
  const [isForgotConfirmOpen, setIsForgotConfirmOpen] = useState(false);
  const [unlockLoading, setUnlockLoading] = useState(false);
  const [unlockError, setUnlockError] = useState('');

  const handleUnlockSubmit = async (pass?: string) => {
    if (!pass) return;
    const username = localStorage.getItem('dashboard_username')?.trim();
    if (!username) {
      setUnlockError('Session missing. Please sign in again.');
      return;
    }
    setUnlockLoading(true);
    setUnlockError('');
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username, password: pass })
      });
      if (res.ok) {
        useDashboardStore.getState().unlockDashboardModes();
        setUnlockError('');
        setIsUnlockModalOpen(false);
      } else {
        setUnlockError("Incorrect password!");
        // Keep modal open so they can try again
      }
    } catch {
      setUnlockError("Error verifying password");
    } finally {
      setUnlockLoading(false);
    }
  };

  const handleForgotPasswordLogout = async () => {
    setIsForgotConfirmOpen(false);
    setIsUnlockModalOpen(false);
    await performSignOut('/');
  };

  return (
    <div
      className="relative flex flex-col gap-2 md:gap-3 pointer-events-auto transition-transform duration-700 ease-[cubic-bezier(0.23,1,0.32,1)] translate-x-0"
    >
      <div
        className={`relative z-20 flex flex-col gap-2 md:gap-3`}
      >
        {(isPanicHidden || isHidden ) ? (
          <>
            <Tooltip text="Unlock Peek Mode" position="left">
              <button
                onClick={() => {
                  const username = localStorage.getItem('dashboard_username');
                  const demoEnv = (process.env.NEXT_PUBLIC_DEMO_USERNAME || process.env.DEMO_USERNAME || '').toLowerCase();
                  if (demoEnv && username?.toLowerCase() === demoEnv) {
                    useDashboardStore.getState().unlockDashboardModes();
                  } else {
                    setUnlockError('');
                    setIsUnlockModalOpen(true);
                  }
                }}
                className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-red-500/30 bg-red-500/20 text-red-400 hover:bg-red-500/40 hover:text-red-300 shadow-xl shadow-red-500/10 transition-all backdrop-blur-xl opacity-100 pointer-events-auto`}
              >
                <Lock size={20} className="sm:w-6 sm:h-6" />
              </button>
            </Tooltip>
            
            <ConfirmationModal
              isOpen={isUnlockModalOpen}
              onClose={() => {
                setUnlockError('');
                setIsUnlockModalOpen(false);
              }}
              onConfirm={handleUnlockSubmit}
              title="Unlock Dashboard"
              message="Enter your password to unlock the dashboard."
              isPrompt={true}
              inputType="password"
              promptPlaceholder="Password"
              confirmText={unlockLoading ? "Verifying..." : "Unlock"}
              isLoading={unlockLoading}
              closeOnConfirm={false} // Stops it from vanishing instantly!
              
              inputFooter={
                <div className="flex justify-between items-center mt-1">
                  {unlockError && <span className="text-red-400 text-xs">{unlockError}</span>}
                  <button 
                    type="button" 
                    onClick={() => setIsForgotConfirmOpen(true)} 
                    className="text-[10px] text-blue-400 hover:text-blue-300 underline ml-auto"
                  >
                    Forgot Password?
                  </button>
                </div>
              }
            />

            <ConfirmationModal
              isOpen={isForgotConfirmOpen}
              onClose={() => setIsForgotConfirmOpen(false)}
              onConfirm={handleForgotPasswordLogout}
              title="Reset Password"
              message="You will be signed out to reset your password. Continue?"
              confirmText="Sign Out & Reset"
              isDestructive={true}
            />
          </>
        ) : (
          <>

              <button
                data-tour="eye-toggle"
                onClick={handlePanic}
                className={`lg:hidden p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-red-500/30 bg-red-500/20 text-red-400 hover:bg-red-500/40 hover:text-red-300 shadow-xl shadow-red-500/10 transition-all backdrop-blur-xl ${isHidden && panicButtonMode === 'hide' ? 'opacity-0' : 'opacity-100'}`}
              >
                <Eye size={20} className="sm:w-6 sm:h-6" />
              </button>

            {/* Plans Toggle Button */}
            {showPlans && (
              <Tooltip text="Roadmap & Plans" position="left">
                <button
                  data-tour="plans-btn"
                  onClick={togglePlans}
                  className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all ${isPlansOpen ? 'glass-btn-active' : 'glass-btn'} ${isHidden && hideConfig.plans ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
                >
                  <Map size={20} className="sm:w-6 sm:h-6" />
                </button>
              </Tooltip>
            )}

        {/* Stats Toggle Button */}
        {showStats && (
          <Tooltip text="Focus History" position="left">
            <button
              data-tour="stats-btn"
              onClick={toggleStats}
              className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all ${isStatsOpen ? 'glass-btn-active' : 'glass-btn'} ${isHidden && hideConfig.stats ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
              <BarChart2 size={20} className="sm:w-6 sm:h-6" />
            </button>
          </Tooltip>
        )}

        {/* Stopwatch Toggle Button */}
        {showStopwatch && (
          <Tooltip text="Stopwatch" position="left">
            <button
              data-tour="stopwatch-btn"
              onClick={toggleStopwatch}
              className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all ${isStopwatchOpen ? 'glass-btn-active' : 'glass-btn'} ${isHidden && hideConfig.stopwatch ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
              <Clock size={20} className="sm:w-6 sm:h-6" />
            </button>
          </Tooltip>
        )}

        {/* Timer Toggle Button */}
        {showTimer && (
          <Tooltip text="Session Timer" position="left">
            <button
              data-tour="timer-btn"
              onClick={toggleTimer}
              className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all ${isTimerOpen ? 'glass-btn-active' : 'glass-btn'} ${isHidden && hideConfig.timer ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
              <TimerIcon size={20} className="sm:w-6 sm:h-6" />
            </button>
          </Tooltip>
        )}

        {/* Notes Toggle Button */}
        {showNotes && (
          <Tooltip text="Quick Notes" position="left">
            <button
              data-tour="notes-btn"
              onClick={toggleNotes}
              className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all ${isNotesOpen ? 'glass-btn-active' : 'glass-btn'} ${isHidden && hideConfig.notes ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
              <StickyNote size={20} className="sm:w-6 sm:h-6" />
            </button>
          </Tooltip>
        )}

        {/* Settings Toggle Button */}
        {showSettingsBtn && (
          <Tooltip text="Settings" position="left">
            <button
              data-tour="settings-btn"
              onClick={(e) => {
                e.stopPropagation();
                toggleSettings(); // This now forces 'preferences' every time!
              }}
              className={`p-2.5 sm:p-3 rounded-xl sm:rounded-2xl border border-white/20 shadow-xl transition-all glass-btn ${isHidden && hideConfig.settingsBtn ? 'opacity-0 pointer-events-none' : 'opacity-100'}`}
            >
              <Settings size={20} className="sm:w-6 sm:h-6" />
            </button>
          </Tooltip>
        )}
        </>
        )}
      </div>
    </div>
  );
}

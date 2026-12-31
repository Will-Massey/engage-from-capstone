import { useState, useEffect } from 'react';
import { Outlet } from 'react-router-dom';
import Sidebar from './Sidebar';
import Header from './Header';
import AppRouteHeader from './AppRouteHeader';
import { initializeTheme } from '../../stores/themeStore';
import OnboardingTour from '../onboarding/OnboardingTour';
import { useOnboarding } from '../onboarding/useOnboarding';
import AiAssistant from '../ai/AiAssistant';
import { LegalFooterLinks } from '../legal/LegalPageLayout';
import NativeTabBar from './NativeTabBar';
import { COMPANY_PHONE_DISPLAY, COMPANY_PHONE_TEL } from '../../lib/companyContact';

const DashboardLayout = () => {
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [scrolled, setScrolled] = useState(false);
  const { showOnboarding, setShowOnboarding } = useOnboarding();

  useEffect(() => {
    initializeTheme();

    const handleScroll = () => {
      setScrolled(window.scrollY > 20);
    };

    window.addEventListener('scroll', handleScroll, { passive: true });
    return () => window.removeEventListener('scroll', handleScroll);
  }, []);

  return (
    <div className="neu-app neu-ground min-h-screen overflow-x-clip">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:absolute focus:top-2 focus:left-2 focus:z-50 btn-primary text-sm"
      >
        Skip to content
      </a>
      {sidebarOpen && (
        <div
          className="shell-overlay fixed inset-0 z-40 bg-slate-900/60 lg:hidden transition-opacity duration-300"
          onClick={() => setSidebarOpen(false)}
        />
      )}

      <Sidebar isOpen={sidebarOpen} onClose={() => setSidebarOpen(false)} />

      <div className="shell-main lg:pl-72 xl:pl-80 min-w-0">
        <div
          className={`shell-header print-hide-chrome fixed top-0 right-0 left-0 lg:left-72 xl:left-80 z-30 transition-all duration-300 pt-[env(safe-area-inset-top)] ${
            scrolled ? 'shadow-none' : ''
          }`}
        >
          <div className="bg-[var(--neu-surface)] border-b border-[color-mix(in_oklch,var(--neu-text)_10%,transparent)]">
            <Header onMenuClick={() => setSidebarOpen(true)} />
          </div>
        </div>

        <main
          id="main-content"
          className="px-4 pt-20 pb-[calc(5.75rem+env(safe-area-inset-bottom))] sm:px-6 lg:px-8 lg:pb-28"
        >
          <div className="mx-auto max-w-7xl space-y-4 sm:space-y-5">
            <div className="print-hide-chrome">
              <AppRouteHeader />
            </div>
            <Outlet />
            <footer className="pt-5 pb-2 text-slate-500">
              <div className="neu-line mb-4" />
              <LegalFooterLinks />
              <p className="mt-3 text-center text-xs text-slate-500 dark:text-slate-400">
                Capstone Software Ltd ·{' '}
                <a href={`tel:${COMPANY_PHONE_TEL}`} className="underline-offset-2 hover:underline">
                  {COMPANY_PHONE_DISPLAY}
                </a>
              </p>
            </footer>
          </div>
        </main>
      </div>

      <OnboardingTour isOpen={showOnboarding} onClose={() => setShowOnboarding(false)} />
      <AiAssistant />
      <NativeTabBar />
    </div>
  );
};

export default DashboardLayout;

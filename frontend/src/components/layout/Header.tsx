import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  Bars3Icon,
  PlusIcon,
  MagnifyingGlassIcon,
  SparklesIcon,
  UserCircleIcon,
  ArrowRightOnRectangleIcon,
} from '@heroicons/react/24/outline';
import { useAuthStore } from '../../stores/authStore';
import ThemeToggle from '../theme/ThemeToggle';
import NotificationsBell from './NotificationsBell';
import toast from 'react-hot-toast';
import useCommandPalette from '../../hooks/useCommandPalette';
import { useAiAssistantStore } from '../../stores/aiAssistantStore';
import { AI_COPILOT } from '../../config/aiCopilot';

interface HeaderProps {
  onMenuClick: () => void;
}

const Header = ({ onMenuClick }: HeaderProps) => {
  const { user, clearAuth } = useAuthStore();
  const navigate = useNavigate();
  const [showUserMenu, setShowUserMenu] = useState(false);
  const { open: openCommandPalette } = useCommandPalette();
  const toggleClara = useAiAssistantStore((s) => s.toggle);

  const handleLogout = () => {
    clearAuth();
    toast.success('Logged out successfully');
    navigate('/login');
  };

  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');

  return (
    <div
      data-testid="app-header"
      className="px-3 sm:px-6 lg:px-8 pr-[max(0.75rem,env(safe-area-inset-right))]"
    >
      <div className="flex h-16 min-w-0 items-center justify-between gap-1">
        <div className="flex min-w-0 flex-1 items-center gap-1">
          <button
            type="button"
            onClick={onMenuClick}
            className="shell-menu inline-flex h-10 w-10 shrink-0 items-center justify-center text-slate-500 dark:text-slate-300 rounded-xl lg:hidden transition-colors cursor-pointer neu neu-convex"
            aria-label="Open navigation menu"
          >
            <Bars3Icon className="w-6 h-6" />
          </button>

          <div className="hidden sm:flex items-center gap-2 ml-1">
            <Link to="/proposals/new" className="btn-primary btn-sm min-h-9">
              <PlusIcon className="w-4 h-4" aria-hidden />
              New proposal
            </Link>
            <Link to="/clients/new" className="btn-secondary btn-sm min-h-9 hidden md:inline-flex">
              New client
            </Link>
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1 sm:gap-2">
          <button
            type="button"
            onClick={openCommandPalette}
            className="md:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer neu neu-convex"
            aria-label="Search and jump to"
          >
            <MagnifyingGlassIcon className="w-5 h-5" />
          </button>

          <button
            type="button"
            onClick={toggleClara}
            className="lg:hidden inline-flex h-10 w-10 items-center justify-center rounded-xl cursor-pointer neu neu-convex"
            aria-label={AI_COPILOT.panelAriaLabel}
          >
            <SparklesIcon className="w-5 h-5" />
          </button>

          <div className="hidden md:flex items-center">
            <button
              type="button"
              onClick={openCommandPalette}
              className="neu-search neu-pressed neu-concave neu-field group relative flex items-center w-52 lg:w-72 cursor-pointer text-left text-sm"
              data-tour="command-palette"
              aria-label="Open command palette"
            >
              <MagnifyingGlassIcon className="h-4 w-4 shrink-0" />
              <span className="truncate">Search or jump to...</span>
              <kbd className="ml-auto hidden lg:inline text-[10px] font-semibold text-slate-400">
                Ctrl K
              </kbd>
            </button>
          </div>

          <ThemeToggle />
          <NotificationsBell />

          <div className="relative min-w-0">
            <button
              type="button"
              onClick={() => setShowUserMenu(!showUserMenu)}
              className="flex min-h-10 items-center gap-2 rounded-xl px-0.5 transition-colors cursor-pointer"
              title={fullName || undefined}
              aria-expanded={showUserMenu}
              aria-haspopup="menu"
            >
              <div className="neu neu-convex w-8 h-8 rounded-full flex items-center justify-center text-sm font-medium shrink-0">
                {user?.firstName?.charAt(0)}
              </div>
              <span
                data-testid="header-user-name"
                className="hidden sm:block text-sm font-medium truncate max-w-[6rem] md:max-w-[9rem] lg:max-w-[12rem] xl:max-w-none"
              >
                {fullName || user?.firstName}
              </span>
            </button>

            {showUserMenu && (
              <div className="neu-overlay absolute right-0 mt-2 w-48 rounded-xl overflow-hidden animate-scale-in z-50">
                <Link
                  to="/settings"
                  onClick={() => setShowUserMenu(false)}
                  className="flex items-center px-4 py-3 text-sm transition-colors"
                >
                  <UserCircleIcon className="w-4 h-4 mr-3" />
                  Profile
                </Link>
                <button
                  onClick={handleLogout}
                  className="flex items-center w-full px-4 py-3 text-sm text-red-600 dark:text-red-400 transition-colors"
                >
                  <ArrowRightOnRectangleIcon className="w-4 h-4 mr-3" />
                  Logout
                </button>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
};

export default Header;

import { useLocation } from 'react-router-dom';
import { XMarkIcon, ArrowRightOnRectangleIcon } from '@heroicons/react/24/outline';
import { useAuthStore } from '../../stores/authStore';
import { appPath } from '../../utils/appBase';
import { BrandLogo } from '../ui/BrandLogo';
import SidebarNavItems from './SidebarNavItems';

interface SidebarProps {
  isOpen: boolean;
  onClose: () => void;
}

const SidebarPanel = ({
  tenantLogo,
  tenantName,
  pathname,
  onClose,
  onLogout,
  showClose,
}: {
  tenantLogo?: string | null;
  tenantName: string;
  pathname: string;
  onClose?: () => void;
  onLogout: () => void;
  showClose?: boolean;
}) => (
  <div className="flex flex-col h-full">
    <div className="flex items-center h-[4.75rem] px-3 sm:px-4 shrink-0 gap-2">
      {tenantLogo ? (
        <BrandLogo
          tenantLogo={tenantLogo}
          alt={tenantName}
          className="h-10 w-auto max-w-[8rem] object-contain object-left"
          frameClassName="max-w-full"
        />
      ) : (
        <div className="neu neu-convex flex h-10 w-10 items-center justify-center text-sm font-semibold shrink-0">
          E
        </div>
      )}
      <div className="min-w-0">
        <p className="text-sm font-semibold truncate">{tenantName}</p>
        <p className="text-[11px] text-slate-500">Practice workspace</p>
      </div>
      {showClose && onClose && (
        <button
          type="button"
          onClick={onClose}
          className="ml-auto p-2 rounded-xl text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors lg:hidden"
          aria-label="Close menu"
        >
          <XMarkIcon className="h-6 w-6" />
        </button>
      )}
    </div>

    <nav className="flex-1 px-2 py-4 overflow-y-auto scrollbar-hide" aria-label="Main">
      <SidebarNavItems pathname={pathname} onNavigate={onClose} />
    </nav>

    <div className="p-3 sm:p-4 shrink-0 min-w-0">
      <UserFooter onLogout={onLogout} />
    </div>
  </div>
);

const UserFooter = ({ onLogout }: { onLogout: () => void }) => {
  const { user } = useAuthStore();
  const fullName = [user?.firstName, user?.lastName].filter(Boolean).join(' ');

  return (
    <div className="neu p-3 min-w-0" style={{ ['--neu-depth' as string]: 0.5 }}>
      <div className="flex items-center gap-3 min-w-0">
        <div className="neu neu-convex w-10 h-10 rounded-full flex items-center justify-center font-medium shrink-0">
          {user?.firstName?.charAt(0)}
          {user?.lastName?.charAt(0)}
        </div>
        <div className="min-w-0 flex-1">
          <p
            data-testid="sidebar-user-name"
            className="text-sm font-semibold leading-snug break-words"
            title={fullName || undefined}
          >
            {fullName || 'Not set'}
          </p>
          <p className="text-xs text-slate-500 capitalize truncate">{user?.role?.toLowerCase()}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={onLogout}
        className="mt-3 flex items-center w-full px-3 py-2 text-sm text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-200 rounded-lg transition-colors"
      >
        <ArrowRightOnRectangleIcon className="h-5 w-5 mr-2" />
        Logout
      </button>
    </div>
  );
};

const Sidebar = ({ isOpen, onClose }: SidebarProps) => {
  const { tenant, clearAuth } = useAuthStore();
  const { pathname } = useLocation();
  const tenantName = tenant?.name || 'Capstone Engage';

  const handleLogout = () => {
    clearAuth();
    window.location.href = appPath('/login');
  };

  const shellClass =
    'neu-ground bg-[var(--neu-surface)] border-r border-[color-mix(in_oklch,var(--neu-text)_10%,transparent)]';

  return (
    <>
      <div
        className={`shell-drawer print-hide-chrome fixed inset-y-0 left-0 z-50 w-72 pt-[env(safe-area-inset-top)] xl:w-80 transform transition-transform duration-300 ease-in-out lg:hidden ${shellClass} ${
          isOpen ? 'translate-x-0' : '-translate-x-full'
        }`}
      >
        <SidebarPanel
          tenantLogo={tenant?.logo}
          tenantName={tenantName}
          pathname={pathname}
          onClose={onClose}
          onLogout={handleLogout}
          showClose
        />
      </div>

      <aside
        className={`shell-sidebar print-hide-chrome hidden pt-[env(safe-area-inset-top)] lg:fixed lg:inset-y-0 lg:left-0 lg:z-40 lg:flex lg:w-72 xl:w-80 lg:flex-col ${shellClass}`}
      >
        <SidebarPanel
          tenantLogo={tenant?.logo}
          tenantName={tenantName}
          pathname={pathname}
          onLogout={handleLogout}
        />
      </aside>
    </>
  );
};

export default Sidebar;

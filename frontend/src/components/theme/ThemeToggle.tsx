import { SunIcon, MoonIcon } from '@heroicons/react/24/outline';
import { useThemeStore } from '../../stores/themeStore';

const ThemeToggle = () => {
  const { isDark, setTheme } = useThemeStore();

  return (
    <>
      <button
        type="button"
        className="neu neu-convex neu-icon-btn text-slate-500 dark:text-slate-300 sm:hidden"
        aria-label={isDark ? 'Switch to light mode' : 'Switch to dark mode'}
        onClick={() => setTheme(isDark ? 'light' : 'dark')}
      >
        {isDark ? (
          <SunIcon className="h-5 w-5" aria-hidden />
        ) : (
          <MoonIcon className="h-5 w-5" aria-hidden />
        )}
      </button>
      <div
        className="neu-mode-tray neu-pressed neu-concave hidden sm:inline-flex"
        role="group"
        aria-label="Colour mode"
      >
        <button
          type="button"
          aria-pressed={!isDark}
          className={!isDark ? 'neu-state-cap neu-cap-lift-sm' : undefined}
          data-state={!isDark ? 'on' : 'off'}
          onClick={() => setTheme('light')}
        >
          <SunIcon className="h-4 w-4" aria-hidden />
          <span className="label hidden sm:inline">Light</span>
        </button>
        <button
          type="button"
          aria-pressed={isDark}
          className={isDark ? 'neu-state-cap neu-cap-lift-sm' : undefined}
          data-state={isDark ? 'on' : 'off'}
          onClick={() => setTheme('dark')}
        >
          <MoonIcon className="h-4 w-4" aria-hidden />
          <span className="label hidden sm:inline">Dark</span>
        </button>
      </div>
    </>
  );
};

export default ThemeToggle;

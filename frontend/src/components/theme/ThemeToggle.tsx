import { SunIcon, MoonIcon } from '@heroicons/react/24/outline';
import { useThemeStore } from '../../stores/themeStore';

const ThemeToggle = () => {
  const { isDark, setTheme } = useThemeStore();

  return (
    <div
      className="neu-mode-tray neu-pressed neu-concave"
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
  );
};

export default ThemeToggle;

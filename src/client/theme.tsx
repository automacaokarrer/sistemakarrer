import { Moon, Sun } from "lucide-react";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

export type Theme = "light" | "dark";

const THEME_STORAGE_KEY = "karrer.theme";

type ThemeContextValue = {
  theme: Theme;
  setTheme: (theme: Theme) => void;
  toggleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

function systemTheme(): Theme {
  return typeof window !== "undefined" && window.matchMedia?.("(prefers-color-scheme: dark)").matches ? "dark" : "light";
}

function readTheme(): Theme {
  if (typeof window === "undefined") return "light";
  try {
    const stored = window.localStorage.getItem(THEME_STORAGE_KEY);
    if (stored === "light" || stored === "dark") return stored;
  } catch {
    // A bloqueio de armazenamento não deve impedir o carregamento do CRM.
  }
  return systemTheme();
}

function applyTheme(theme: Theme) {
  const root = document.documentElement;
  root.dataset.theme = theme;
  root.style.colorScheme = theme;
  document.querySelector('meta[name="theme-color"]')?.setAttribute("content", theme === "dark" ? "#171513" : "#f3f1ec");
}

export function ThemeProvider({ children }: { children: ReactNode }) {
  const [theme, setTheme] = useState<Theme>(readTheme);

  useEffect(() => {
    applyTheme(theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // A preferência continua válida nesta sessão mesmo sem localStorage.
    }
  }, [theme]);

  const toggleTheme = useCallback(() => setTheme((current) => current === "dark" ? "light" : "dark"), []);
  const value = useMemo(() => ({ theme, setTheme, toggleTheme }), [theme, toggleTheme]);

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme() {
  const value = useContext(ThemeContext);
  if (!value) throw new Error("useTheme precisa estar dentro de ThemeProvider");
  return value;
}

export function ThemeToggle({ className = "" }: { className?: string }) {
  const { theme, toggleTheme } = useTheme();
  const nextTheme = theme === "dark" ? "claro" : "escuro";
  const Icon = theme === "dark" ? Sun : Moon;
  return (
    <button
      type="button"
      className={`theme-toggle ${className}`.trim()}
      onClick={toggleTheme}
      aria-label={`Ativar modo ${nextTheme}`}
      aria-pressed={theme === "dark"}
      title={`Ativar modo ${nextTheme}`}
    >
      <Icon size={16} aria-hidden="true" />
      <span>{theme === "dark" ? "Claro" : "Escuro"}</span>
    </button>
  );
}

/**
 * Imprime SEMPRE no tema claro. No tema escuro o PDF saía com a página preta e o texto escuro sobre fundo escuro (parecia vazio).
 * Troca o tema só durante a impressão e restaura quando ela termina (afterprint) ou, no máximo, 30 s depois.
 */
export function printLight(): void {
  const root = document.documentElement;
  const previousTheme = root.dataset.theme;
  const previousScheme = root.style.colorScheme;
  let restored = false;
  const restore = () => {
    if (restored) return;
    restored = true;
    window.removeEventListener("afterprint", restore);
    if (previousTheme === undefined) delete root.dataset.theme; else root.dataset.theme = previousTheme;
    root.style.colorScheme = previousScheme;
  };
  root.dataset.theme = "light";
  root.style.colorScheme = "light";
  window.addEventListener("afterprint", restore);
  window.setTimeout(restore, 30_000);
  window.print();
}

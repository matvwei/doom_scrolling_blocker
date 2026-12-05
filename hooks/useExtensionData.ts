import { useCallback, useEffect, useRef, useState } from 'react';
import type { ExtensionConfig } from '../core/config';
import { sessionResetThresholdMs } from '../core/limits';
import { CONFIG_KEY, STATE_KEY, loadConfig, loadState, saveConfig, type StoredState } from '../adapters/storage';

export interface ExtensionData {
  config: ExtensionConfig | null;
  state: StoredState | null;
  saveConfig: (config: ExtensionConfig) => Promise<boolean>;
}

/** Конфигурация и статистика из chrome.storage с автоматическим обновлением. */
export function useExtensionData(): ExtensionData {
  const [config, setConfig] = useState<ExtensionConfig | null>(null);
  const [state, setState] = useState<StoredState | null>(null);
  /** Актуальный порог сброса сессии для интервального перечитывания состояния. */
  const resetAfterMsRef = useRef<number>(sessionResetThresholdMs(undefined));

  useEffect(() => {
    let cancelled = false;

    const reload = async () => {
      const nextConfig = await loadConfig();
      // Порог сброса сессии берётся из конфигурации: 0 — не сбрасывать до полуночи.
      const resetAfterMs = sessionResetThresholdMs(nextConfig.sessionResetMinutes);
      const nextState = await loadState(undefined, undefined, resetAfterMs);
      if (cancelled) return;
      resetAfterMsRef.current = resetAfterMs;
      setConfig(nextConfig);
      setState(nextState);
    };

    void reload();

    const onChanged = (changes: Record<string, unknown>, area: string) => {
      if (area !== 'local') return;
      if (changes[CONFIG_KEY] || changes[STATE_KEY]) void reload();
    };
    chrome.storage.onChanged.addListener(onChanged);

    // Интервал подстраховывает там, где событие storage.onChanged недоступно,
    // и обновляет оставшееся время в popup раз в секунду.
    const interval = setInterval(() => {
      void loadState(undefined, undefined, resetAfterMsRef.current).then((nextState) => {
        if (!cancelled) setState(nextState);
      });
    }, 1000);

    return () => {
      cancelled = true;
      chrome.storage.onChanged.removeListener(onChanged);
      clearInterval(interval);
    };
  }, []);

  const save = useCallback(async (next: ExtensionConfig) => {
    const ok = await saveConfig(next);
    if (ok) {
      resetAfterMsRef.current = sessionResetThresholdMs(next.sessionResetMinutes);
      setConfig(next);
    }
    return ok;
  }, []);

  return { config, state, saveConfig: save };
}

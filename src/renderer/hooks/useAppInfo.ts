import { useEffect, useState } from 'react';
import type { AppInfo } from '../../shared/types';
import { electronAPI } from '../electronApi';

/** Build flavor and version; null until main answers. */
export function useAppInfo(): AppInfo | null {
  const [info, setInfo] = useState<AppInfo | null>(null);
  useEffect(() => {
    let cancelled = false;
    electronAPI.getAppInfo().then(
      (i) => !cancelled && setInfo(i),
      () => undefined,
    );
    return () => {
      cancelled = true;
    };
  }, []);
  return info;
}

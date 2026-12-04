// The bridge to main for the whole window: window.electronAPI, with every failed
// call rejected as an AppError. Electron keeps only the message of an error that
// crosses the preload's bridge, so the classified error main wrote in it is
// rebuilt here (src/shared/errors.ts). Use this, never window.electronAPI.
import { fromIpcFailure } from '../shared/errors';
import type { IElectronAPI } from '../shared/types';

function withAppErrors(api: IElectronAPI): IElectronAPI {
  const wrapped: Record<string, unknown> = {};
  for (const [name, value] of Object.entries(api)) {
    if (typeof value !== 'function') {
      wrapped[name] = value;
      continue;
    }
    const call = value as (...args: unknown[]) => unknown;
    wrapped[name] = (...args: unknown[]): unknown => {
      const result = call(...args);
      // Calls that answer later can fail later; subscriptions return a function.
      if (result && typeof (result as PromiseLike<unknown>).then === 'function') {
        return Promise.resolve(result).catch((err: unknown) => {
          throw fromIpcFailure(err, name);
        });
      }
      return result;
    };
  }
  return wrapped as unknown as IElectronAPI;
}

export const electronAPI: IElectronAPI = withAppErrors(window.electronAPI);

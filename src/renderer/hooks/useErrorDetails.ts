import { createContext, useContext } from 'react';
import type { AppError } from '../../shared/errors';

/** What the dialog says about where the error happened, besides the error itself. */
export interface ErrorDetailsInfo {
  /** What failed: "Couldn’t read the messages". */
  title?: string;
  /** The connection's label, and its environment's name. */
  connection?: string;
  environment?: string;
}

export interface ErrorDetailsApi {
  /** Opens the Error details dialog on this error. */
  show: (error: AppError, info?: ErrorDetailsInfo) => void;
}

/** Provided by App, which renders the one Error details dialog. */
export const ErrorDetailsContext = createContext<ErrorDetailsApi | null>(null);

/** The Error details dialog, when the window has one (null outside App). */
export function useErrorDetails(): ErrorDetailsApi | null {
  return useContext(ErrorDetailsContext);
}

import type { TimelineSeverity } from '../../core/types';
import { installConsoleSink } from '../console/hook';
import { redactValue, scrubText } from '../network/redact';

/** A captured error / console event. */
export interface ErrorEntry {
  message: string;
  severity: TimelineSeverity;
  /** Where it came from. */
  source: 'uncaught' | 'console.error' | 'console.warn';
  fatal?: boolean;
}

export interface ErrorTrackerOptions {
  onEntry: (entry: ErrorEntry) => void;
}

type GlobalErrorHandler = (error: unknown, isFatal?: boolean) => void;
interface ErrorUtilsLike {
  getGlobalHandler?: () => GlobalErrorHandler;
  setGlobalHandler?: (handler: GlobalErrorHandler) => void;
}

/** A hostile getter, `toString` or Proxy must not break the app's own logging. */
function describe(arg: unknown): string {
  try {
    if (arg instanceof Error) {
      return arg.message;
    }
    return typeof arg === 'object' ? safeJson(redactValue(arg)) : String(arg);
  } catch {
    return '[unserializable]';
  }
}

function describeText(value: unknown): string {
  try {
    return String(value);
  } catch {
    return '[unserializable]';
  }
}

function stringify(args: unknown[]): string {
  return scrubText(args.map(describe).join(' '));
}

function safeJson(value: unknown): string {
  try {
    return JSON.stringify(value);
  } catch {
    return String(value);
  }
}

/**
 * Captures uncaught JS errors (via `ErrorUtils`) and `console.error` /
 * `console.warn`, routing each to the timeline. Patching is reversible.
 */
export class ErrorTracker {
  private readonly onEntry: (entry: ErrorEntry) => void;
  private running = false;
  private previousHandler: GlobalErrorHandler | null = null;
  private uninstallConsole: (() => void) | null = null;

  constructor(options: ErrorTrackerOptions) {
    this.onEntry = options.onEntry;
  }

  start(): void {
    if (this.running) {
      return;
    }
    this.running = true;
    this.patchGlobalHandler();
    this.patchConsole();
  }

  stop(): void {
    if (!this.running) {
      return;
    }
    const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike })
      .ErrorUtils;
    if (this.previousHandler && errorUtils?.setGlobalHandler) {
      errorUtils.setGlobalHandler(this.previousHandler);
    }
    this.uninstallConsole?.();
    this.previousHandler = null;
    this.uninstallConsole = null;
    this.running = false;
  }

  private patchGlobalHandler(): void {
    const errorUtils = (globalThis as { ErrorUtils?: ErrorUtilsLike })
      .ErrorUtils;
    if (!errorUtils?.getGlobalHandler || !errorUtils.setGlobalHandler) {
      return;
    }
    this.previousHandler = errorUtils.getGlobalHandler();
    const previous = this.previousHandler;
    errorUtils.setGlobalHandler((error: unknown, isFatal?: boolean) => {
      try {
        this.onEntry({
          message: scrubText(
            error instanceof Error ? describe(error) : describeText(error),
          ),
          severity: 'error',
          source: 'uncaught',
          fatal: isFatal,
        });
      } catch {
        // Recording must never keep the app's own handler from running.
      }
      previous?.(error, isFatal);
    });
  }

  private patchConsole(): void {
    this.uninstallConsole = installConsoleSink(
      ['warn', 'error'],
      (method, args) => {
        const isError = method === 'error';
        this.onEntry({
          message: stringify(args),
          severity: isError ? 'error' : 'warn',
          source: isError ? 'console.error' : 'console.warn',
        });
      },
    );
  }
}

import { redactBounded, scrubText } from '../network/redact';

/** Bounds the whole formatting pass, whatever the arguments weigh. */
const MAX_RAW_CHARS = 20_000;
const MAX_ARGS = 100;
// eslint-disable-next-line no-control-regex
const ANSI = /\u001b\[[0-9;]*[A-Za-z]/g;
const DIRECTIVE = /%[sdifoOjc%]/g;
/** React's StrictMode double-render prefix: dimmed repeats of the same line. */
const DIMMED_PREFIX = '\u001b[2;38;2;124;124;124m';

export function isDimmedTemplate(args: readonly unknown[]): boolean {
  const first = args[0];
  return typeof first === 'string' && first.startsWith(DIMMED_PREFIX);
}

/** Hermes defines `stack` as an accessor, so this one getter has to run. */
function stackOf(error: Error): string | undefined {
  try {
    const stack: unknown = error.stack;
    return typeof stack === 'string' && stack
      ? stack.slice(0, MAX_RAW_CHARS)
      : undefined;
  } catch {
    return undefined;
  }
}

/** One argument as text: no `toString`, no getters but `stack`, bounded. */
function formatValue(value: unknown): string {
  try {
    if (typeof value === 'string') {
      return value.slice(0, MAX_RAW_CHARS);
    }
    if (value instanceof Error) {
      const stack = stackOf(value);
      if (stack !== undefined) {
        return stack;
      }
    }
    const bounded = redactBounded(value);
    return typeof bounded === 'string'
      ? bounded
      : (JSON.stringify(bounded) ?? 'undefined');
  } catch {
    return '[unreadable]';
  }
}

function formatNumber(value: unknown, directive: 'd' | 'i' | 'f'): string {
  if (typeof value === 'bigint') {
    return `${value}n`;
  }
  if (typeof value !== 'number' && typeof value !== 'string') {
    return 'NaN';
  }
  if (directive === 'f') {
    return String(typeof value === 'number' ? value : parseFloat(value));
  }
  if (directive === 'i') {
    return String(
      typeof value === 'number' ? Math.trunc(value) : parseInt(value, 10),
    );
  }
  return String(Number(value));
}

function applyDirective(directive: string, arg: unknown): string {
  switch (directive) {
    case 's':
    case 'o':
    case 'O':
    case 'j':
      return formatValue(arg);
    case 'd':
    case 'i':
    case 'f':
      return formatNumber(arg, directive);
    default:
      return '';
  }
}

/**
 * The message `console.*` would print, minus what the log must never carry:
 * `%s %d %i %f %o %O %j %c %%` are honoured, objects are bounded copies,
 * ANSI colour is stripped, secrets are redacted and the result is capped.
 */
export function formatConsoleArgs(args: readonly unknown[]): string {
  if (args.length === 0) {
    return '';
  }
  const first = args[0];
  let used = 1;
  let out: string;
  if (typeof first === 'string' && first.includes('%')) {
    out = first.slice(0, MAX_RAW_CHARS).replace(DIRECTIVE, (match) => {
      if (match === '%%') {
        return '%';
      }
      if (used >= args.length) {
        return match;
      }
      return applyDirective(match[1] ?? '', args[used++]);
    });
  } else {
    out = formatValue(first);
  }

  const shown = Math.min(args.length, MAX_ARGS);
  for (; used < shown && out.length < MAX_RAW_CHARS; used++) {
    out += ` ${formatValue(args[used])}`;
  }
  if (args.length > shown) {
    out += ` …+${args.length - shown} args`;
  }
  return scrubText(out.slice(0, MAX_RAW_CHARS).replace(ANSI, ''));
}

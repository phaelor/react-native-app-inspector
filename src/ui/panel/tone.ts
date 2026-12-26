import type { ResolvedTheme } from '../theme';

export type Tone =
  'default' | 'secondary' | 'good' | 'warn' | 'bad' | 'link' | 'neutral';

/** Text colour of a tone. */
export function toneColor(theme: ResolvedTheme, tone: Tone): string {
  switch (tone) {
    case 'secondary':
      return theme.secondary;
    case 'good':
      return theme.goodText;
    case 'warn':
      return theme.warnText;
    case 'bad':
      return theme.badText;
    case 'link':
      return theme.link;
    case 'neutral':
      return theme.neutralDot;
    default:
      return theme.label;
  }
}

export function fpsTone(fps: number): Tone {
  return fps <= 0 ? 'secondary' : fps < 30 ? 'bad' : fps < 50 ? 'warn' : 'good';
}

export function scoreTone(score: number): Tone {
  return score >= 80 ? 'good' : score >= 50 ? 'warn' : 'bad';
}

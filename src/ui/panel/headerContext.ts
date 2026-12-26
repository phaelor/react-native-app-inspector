import { createContext } from 'react';
import type { NavAction } from './NavBar';

/**
 * A section that renders its own `LargeTitle` claims the header, and the shell
 * stops drawing the fallback title and search. Returns the release.
 */
export const HeaderClaimContext = createContext<(() => () => void) | null>(
  null,
);

/** The replay note of a claimed header; `LargeTitle` draws it under itself. */
export const HeaderNoteContext = createContext<string | null>(null);

/** Puts a section's own action in the nav bar; `null` outside the shell. */
export const HeaderActionContext = createContext<
  ((action: NavAction | null) => void) | null
>(null);

/** False while another screen covers this one: timers should stop. */
export const ScreenActiveContext = createContext(true);

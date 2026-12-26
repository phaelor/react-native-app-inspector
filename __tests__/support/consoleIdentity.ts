const METHODS = ['log', 'info', 'debug', 'warn', 'error'] as const;

/**
 * Remembers the `console` functions now in place. `expectUntouched` asserts
 * none was replaced since, which is what a disabled inspector must guarantee
 * for every capture point that hooks the console.
 */
export function rememberConsole(): { expectUntouched(): void } {
  const before = METHODS.map((method) => console[method]);
  return {
    expectUntouched() {
      METHODS.forEach((method, index) => {
        expect(console[method]).toBe(before[index]);
      });
    },
  };
}

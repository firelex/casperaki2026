// The producer's settings, all from the environment and all required: a missing one throws naming the variable.

export interface ProducerConfig {
  /** The brain that serves the Studio (PRODUCER_BRAIN_URL), e.g. http://localhost:16599. */
  readonly brainUrl: string;
  /** The Chromium binary puppeteer starts (PRODUCER_CHROME). */
  readonly chromePath: string;
  /** Where episode folders go (PRODUCER_OUT_DIR). */
  readonly outRoot: string;
}

export function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const v = env[name];
  if (v === undefined || v.trim() === '') throw new Error(`The producer needs ${name} to be set`);
  return v.trim();
}

export function loadConfig(env: Readonly<Record<string, string | undefined>> = process.env): ProducerConfig {
  return {
    brainUrl: required(env, 'PRODUCER_BRAIN_URL'),
    chromePath: required(env, 'PRODUCER_CHROME'),
    outRoot: required(env, 'PRODUCER_OUT_DIR'),
  };
}

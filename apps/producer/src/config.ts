// The producer's settings, all from the environment and all required: a missing one throws naming the variable.
import { existsSync, readFileSync } from 'node:fs';

/** The request header that carries the producer's secret to the brain's /api/producer routes. */
export const PRODUCER_SECRET_HEADER = 'x-producer-secret';
const SECRET_MIN_LENGTH = 16;

export interface ProducerConfig {
  /** The brain that serves the Studio (PRODUCER_BRAIN_URL), e.g. http://localhost:16599. */
  readonly brainUrl: string;
  /** The Chromium binary puppeteer starts (PRODUCER_CHROME). */
  readonly chromePath: string;
  /** Where episode folders go (PRODUCER_OUT_DIR). */
  readonly outRoot: string;
  /** The brain's producer secret, from the file PRODUCER_SECRET_FILE names (the same file the brain reads). */
  readonly producerSecret: string;
}

export function required(env: Readonly<Record<string, string | undefined>>, name: string): string {
  const v = env[name];
  if (v === undefined || v.trim() === '') throw new Error(`The producer needs ${name} to be set`);
  return v.trim();
}

/** The producer's secret from the file PRODUCER_SECRET_FILE names; throws naming the variable or the file. */
export function producerSecret(env: Readonly<Record<string, string | undefined>> = process.env): string {
  const file = required(env, 'PRODUCER_SECRET_FILE');
  if (!existsSync(file)) throw new Error(`PRODUCER_SECRET_FILE names ${file}, which is missing`);
  const secret = readFileSync(file, 'utf8').trim();
  if (secret.length < SECRET_MIN_LENGTH) throw new Error(`The producer secret in ${file} (PRODUCER_SECRET_FILE) must be at least ${SECRET_MIN_LENGTH} characters`);
  return secret;
}

export function loadConfig(env: Readonly<Record<string, string | undefined>> = process.env): ProducerConfig {
  return {
    brainUrl: required(env, 'PRODUCER_BRAIN_URL'),
    chromePath: required(env, 'PRODUCER_CHROME'),
    outRoot: required(env, 'PRODUCER_OUT_DIR'),
    producerSecret: producerSecret(env),
  };
}

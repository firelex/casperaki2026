/** Where Casperaki 64 and its other programs live, for this build: VITE_CASPERAKI64_URL (.env.development: the local
 *  Casperaki 64 on this computer; .env.production: datigator's gateway), so the links stay on the platform the app runs
 *  on. Casperaki 64's menu (<casperaki-menu>, in Casperaki64Bar) and its programs' list come from firelex/casperaki64
 *  packages/suite (@casperaki64/suite). */
export const CASPERAKI64: string = (() => {
  const url = import.meta.env.VITE_CASPERAKI64_URL as string | undefined;
  if (!url) throw new Error('VITE_CASPERAKI64_URL is not set: where Casperaki 64 runs (apps/web/.env.development, .env.production)');
  return url.replace(/\/$/u, '');
})();

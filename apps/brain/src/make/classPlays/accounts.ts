// Casperaki 64's accounts server (firelex/casperaki64 apps/schools), asked on this computer for MAKE's class plays: which
// class a school login is in (GET /internal/class-of/<login>) and who is in a class (GET /internal/class/<id>/pupils).
// Nothing is cached: a pupil moved, removed or archived is seen on their next request.

/** A pupil (p.<username>) or a teacher (t.<id>) as the accounts server knows them. */
export interface SchoolPerson {
  readonly kind: 'pupil' | 'teacher';
  readonly login: string;
  readonly name: string;
  readonly schoolId: string;
  /** A pupil's one class, or the classes a teacher runs (none while their account waits for approval). */
  readonly classes: readonly { readonly id: string; readonly name: string; readonly archived: boolean }[];
}

/** A class: its teacher's login and its pupils. */
export interface SchoolClass {
  readonly id: string;
  readonly name: string;
  readonly schoolId: string;
  readonly teacher: string;
  readonly archived: boolean;
  readonly pupils: readonly { readonly login: string; readonly name: string }[];
}

export interface Accounts {
  /** null: no such pupil or teacher. */
  personOf(login: string): Promise<SchoolPerson | null>;
  /** null: no such class (deleted). */
  classOf(classId: string): Promise<SchoolClass | null>;
}

/** The accounts server at `baseUrl`. It cannot be reached or answers wrongly: an error naming it (never "nobody"). */
export function accountsAt(baseUrl: string, fetchImpl: typeof fetch = fetch): Accounts {
  const base = baseUrl.replace(/\/$/u, '');
  const ask = async <T>(path: string): Promise<T | null> => {
    const url = `${base}${path}`;
    let r: Response;
    try {
      r = await fetchImpl(url, { headers: { accept: 'application/json' }, signal: AbortSignal.timeout(5000) });
    } catch (e) {
      throw new Error(`Casperaki 64's accounts server (${url}, BRAIN_C64_ACCOUNTS_URL) cannot be reached: ${(e as Error).message}`);
    }
    if (r.status === 404) return null;
    const text = await r.text();
    if (!r.ok) throw new Error(`Casperaki 64's accounts server (${url}) answered ${r.status}: ${text.slice(0, 200)}`);
    return JSON.parse(text) as T;
  };
  return {
    personOf: (login) => ask<SchoolPerson>(`/internal/class-of/${encodeURIComponent(login)}`),
    classOf: (classId) => ask<SchoolClass>(`/internal/class/${encodeURIComponent(classId)}/pupils`),
  };
}

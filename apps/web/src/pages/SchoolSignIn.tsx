import '@fontsource-variable/archivo/wdth.css';

import { useAuth } from '../auth/AuthContext';
import { SchoolHeader } from '../layout/SchoolHeader';

/** The schools for a signed-out visitor: signing in leads back to the page they opened. */
export function SchoolSignIn() {
  const { signIn } = useAuth();
  return (
    <div className="landing flex min-h-full flex-col">
      <SchoolHeader />
      <main className="flex flex-1 flex-col items-center justify-center gap-6 px-4 py-16 text-center">
        <h1 className="landing-heading">Sign in to start the lesson</h1>
        <button type="button" onClick={signIn} className="landing-btn landing-btn-primary">
          Sign in
        </button>
      </main>
    </div>
  );
}

'use client';

/** Any page that failed to render, including the app shell's own layout. */
export default function AppError({
  error,
  retry,
}: {
  error: Error & { digest?: string };
  retry: () => void;
}) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-sm flex-col items-start justify-center gap-4 px-6">
      <h1 className="text-2xl font-semibold">ActivityMap could not load</h1>
      <p role="alert" className="text-muted-foreground">
        Something went wrong on our side. Please try again in a moment.
      </p>
      <button
        type="button"
        className="rounded-md border px-4 py-2 hover:bg-muted"
        onClick={() => retry()}
      >
        Try again
      </button>
      {error.digest && (
        <p className="text-xs text-muted-foreground">Error {error.digest}</p>
      )}
    </main>
  );
}

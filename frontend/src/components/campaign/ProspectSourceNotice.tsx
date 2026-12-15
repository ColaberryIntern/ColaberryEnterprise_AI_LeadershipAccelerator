/** The status every prospect search response carries (backend prospectSourceStatus.ts). */
export interface ProspectSourceStatus {
  source_status?: 'ok' | 'unavailable';
  unavailable_message?: string | null;
}

const FALLBACK = 'Source unavailable';

/** The message to show when the search did not run, or null when it did. */
export function unavailableMessage(data: ProspectSourceStatus | null | undefined): string | null {
  if (data?.source_status !== 'unavailable') return null;
  return data.unavailable_message || FALLBACK;
}

/** Shown in place of a zero count, so "not searched" is never read as "no matches". */
function ProspectSourceNotice({ message }: { message: string }) {
  return (
    <div className="alert alert-warning small mb-0" role="status">
      <strong>{message}.</strong> This search did not finish, so the result is unknown. It does not mean
      nobody matches.
    </div>
  );
}

export default ProspectSourceNotice;

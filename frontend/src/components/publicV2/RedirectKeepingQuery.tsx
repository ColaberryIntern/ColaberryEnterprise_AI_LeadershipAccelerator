import React from 'react';
import { Navigate, useLocation } from 'react-router-dom';

/**
 * RedirectKeepingQuery - a client-side redirect that keeps the query string (W50).
 *
 * `<Navigate to="/demo-pilot" replace />` drops everything after the `?`, so a visitor who came
 * through /contact?segment=workforce or /lab?utm_source=linkedin arrived at /demo-pilot with the
 * tag gone, and the page URL saved on their intake no longer said where they came from. This keeps
 * the query (and the hash) and changes only the path.
 */
export function RedirectKeepingQuery({ to }: { to: string }): React.ReactElement {
  const { search, hash } = useLocation();
  return <Navigate to={`${to}${search}${hash}`} replace />;
}

export default RedirectKeepingQuery;

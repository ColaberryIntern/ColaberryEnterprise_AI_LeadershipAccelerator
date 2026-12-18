import axios from 'axios';

/** The Monday build session's public pair (BE7.2). Its own client, for the two reasons openHouseApi.ts gives. */
const publicApi = axios.create({
  baseURL: process.env.REACT_APP_API_URL || '',
  headers: { 'Content-Type': 'application/json' },
  timeout: 15000,
});

export interface MondaySession {
  event_id: string;
  title: string;
  starts_at: string;
  /** Finished strings, Central time. Shown as given. */
  date_label: string;
  time_label: string;
  registration_url: string | null;
}

export interface MondaySignupBody {
  name: string;
  email: string;
  phone: string;
  marketing_opt_in?: boolean;
  phone_consent?: boolean;
  utm_source?: string;
  utm_medium?: string;
  utm_campaign?: string;
  page_url?: string;
  heard_from?: string;
}

export interface MondaySignupResult {
  ok: true;
  created: boolean;
  session: MondaySession | null;
  /** A sign-in for an account this request just made. Null for an existing account, which signs in itself. */
  access: { jwt: string; next: string } | null;
}

/** Never throws. Null means "no date is known", which the page says instead of guessing. */
export async function fetchMondaySession(): Promise<MondaySession | null> {
  try {
    const { data } = await publicApi.get<{ session: MondaySession | null }>('/api/v1/monday-build/session');
    return data?.session ?? null;
  } catch {
    return null;
  }
}

export async function signUpForMonday(body: MondaySignupBody): Promise<MondaySignupResult> {
  const { data } = await publicApi.post<MondaySignupResult>('/api/v1/monday-build/signup', body);
  return data;
}

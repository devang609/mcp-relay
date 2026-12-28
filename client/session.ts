// This tab's key for the backend. It survives a reload and ends with the tab.
const STORAGE_KEY = 'mcprelay-key';

function createKey(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return 'mcpr_' + Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
}

export function relayKey(): string {
  let key = sessionStorage.getItem(STORAGE_KEY);
  if (!key) {
    key = createKey();
    sessionStorage.setItem(STORAGE_KEY, key);
  }
  return key;
}

export function apiFetch(url: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers);
  headers.set('Authorization', `Bearer ${relayKey()}`);
  return fetch(url, { ...init, headers });
}

// Keeps other websites (and DNS-rebinding pages) away from the API and relay.

const LOOPBACK = ['localhost', '127.0.0.1', '[::1]'];

export interface GuardConfig {
  origins: Set<string>;
  hostnames: Set<string>;
}

/** extraOrigins: comma-separated ALLOWED_ORIGINS, e.g. "https://relay.example.com" */
export function buildGuardConfig(port: number, extraOrigins = ''): GuardConfig {
  const origins = new Set<string>();
  const hostnames = new Set(LOOPBACK);
  for (const host of LOOPBACK) {
    origins.add(`http://${host}:${port}`);
    origins.add(`http://${host}:5173`); // Vite dev server
  }
  for (const entry of extraOrigins.split(',').map(s => s.trim()).filter(Boolean)) {
    const url = new URL(entry);
    origins.add(url.origin);
    hostnames.add(url.hostname);
  }
  return { origins, hostnames };
}

export function isAllowedRequest(
  headers: { host?: string; origin?: string; 'sec-fetch-site'?: string | string[] },
  config: GuardConfig,
): boolean {
  let hostname: string;
  try {
    hostname = new URL(`http://${headers.host}`).hostname;
  } catch {
    return false;
  }
  if (!config.hostnames.has(hostname)) return false;

  if (headers.origin !== undefined) return config.origins.has(headers.origin);

  // Browsers omit Origin on some cross-site GETs; non-browser agents send neither header.
  const site = headers['sec-fetch-site'];
  return site === undefined || site === 'same-origin' || site === 'none';
}

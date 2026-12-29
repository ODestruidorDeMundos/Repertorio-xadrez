const AUTH_BASE = 'https://lichess.org';
const TOKEN_KEY = 'repertorio.lichess.access-token.v1';
const STATE_KEY = 'repertorio.lichess.oauth-state';
const VERIFIER_KEY = 'repertorio.lichess.pkce-verifier';
const CLIENT_ID = 'repertorio-xadrez-v3-github-pages';

function base64Url(bytes) {
  let binary = '';
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/g, '');
}

function randomVerifier() {
  return base64Url(crypto.getRandomValues(new Uint8Array(32)));
}

function redirectUri() {
  return window.location.origin + window.location.pathname;
}

export function getLichessToken() {
  return localStorage.getItem(TOKEN_KEY);
}

export function isLichessConnected() {
  return Boolean(getLichessToken());
}

export async function beginLichessLogin() {
  if (!window.crypto?.subtle) throw new Error('Este navegador não oferece suporte à autenticação segura.');
  const verifier = randomVerifier();
  const state = randomVerifier();
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const challenge = base64Url(new Uint8Array(digest));
  sessionStorage.setItem(VERIFIER_KEY, verifier);
  sessionStorage.setItem(STATE_KEY, state);

  const authorization = new URL('/oauth', AUTH_BASE);
  authorization.search = new URLSearchParams({
    response_type: 'code',
    client_id: CLIENT_ID,
    redirect_uri: redirectUri(),
    code_challenge_method: 'S256',
    code_challenge: challenge,
    state
  }).toString();
  window.location.assign(authorization.toString());
}

export async function completeLichessLogin() {
  const params = new URLSearchParams(window.location.search);
  const code = params.get('code');
  const returnedState = params.get('state');
  const oauthError = params.get('error');
  if (!code && !oauthError) return false;

  const expectedState = sessionStorage.getItem(STATE_KEY);
  const verifier = sessionStorage.getItem(VERIFIER_KEY);
  sessionStorage.removeItem(STATE_KEY);
  sessionStorage.removeItem(VERIFIER_KEY);
  window.history.replaceState({}, document.title, redirectUri());

  if (oauthError) throw new Error('A autorização na Lichess não foi concluída: ' + (params.get('error_description') || oauthError));
  if (!expectedState || !returnedState || returnedState !== expectedState || !verifier) {
    throw new Error('Não foi possível validar o retorno seguro da Lichess. Tente entrar novamente.');
  }

  const body = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: redirectUri(),
    client_id: CLIENT_ID
  });
  const response = await fetch(AUTH_BASE + '/api/token', {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok || !payload.access_token) {
    throw new Error(payload.error_description || payload.error || 'A Lichess não confirmou a autorização.');
  }
  localStorage.setItem(TOKEN_KEY, payload.access_token);
  return true;
}

export async function signOutLichess() {
  const token = getLichessToken();
  if (!token) return;
  try {
    await fetch(AUTH_BASE + '/api/token', {
      method: 'DELETE',
      headers: { Authorization: 'Bearer ' + token }
    });
  } finally {
    localStorage.removeItem(TOKEN_KEY);
  }
}

// Opening Explorer requests are read-only. The token is kept out of IndexedDB,
// backups and Supabase synchronization.
async function fetchExplorerEndpoint(path, params) {
  const token = getLichessToken();
  if (!token) throw new Error('Conecte sua conta Lichess para consultar o banco de partidas.');
  const url = new URL('https://explorer.lichess.org' + path);
  for (const [key, value] of Object.entries(params)) if (value !== undefined && value !== null && value !== '') url.searchParams.set(key, String(value));
  const response = await fetch(url, { headers: { Authorization: 'Bearer ' + token } });
  if (response.status === 429) { const error = new Error('A Lichess limitou temporariamente as consultas. Aguarde um minuto antes de tentar novamente.'); error.status = 429; throw error; }
  if (!response.ok) throw new Error('Falha ao consultar o banco da Lichess (HTTP ' + response.status + ').');
  return response.json();
}

export async function fetchLichessOpeningStats(fen, { ratings = [2000, 2200, 2500], speeds = ['rapid', 'classical'] } = {}) {
  return fetchExplorerEndpoint('/lichess', {
    fen,
    ratings: ratings.join(','),
    speeds: speeds.join(',')
  });
}

export async function fetchLichessMastersStats(fen) {
  return fetchExplorerEndpoint('/masters', { fen });
}


/**
 * Export public standard games for any Lichess username without OAuth.
 * The response is processed in memory by the opponent scout.
 */
export async function fetchPublicLichessGames(username, { max = 100 } = {}) {
  const target = String(username ?? '').trim();
  if (!/^[a-zA-Z0-9_-]{2,30}$/.test(target)) {
    throw new Error('Username Lichess inválido. Use de 2 a 30 letras, números, _ ou -.');
  }
  const limit = [20, 50, 100, 200, 300].includes(Number(max)) ? Number(max) : 100;
  const url = new URL('/api/games/user/' + encodeURIComponent(target), AUTH_BASE);
  url.search = new URLSearchParams({
    max: String(limit),
    variant: 'standard',
    moves: 'true',
    tags: 'true',
    clocks: 'false',
    evals: 'false',
    opening: 'true',
    finished: 'true',
    sort: 'dateDesc'
  }).toString();
  const response = await fetch(url, { headers: { Accept: 'application/x-chess-pgn' } });
  if (response.status === 404) throw new Error('Usuário Lichess não encontrado ou perfil indisponível.');
  if (response.status === 429) throw new Error('A Lichess limitou temporariamente a consulta. Aguarde um minuto e tente novamente.');
  if (!response.ok) throw new Error('Não foi possível exportar partidas públicas da Lichess (HTTP ' + response.status + ').');
  return response.text();
}

/** Read the authenticated player's public account profile. */
export async function fetchLichessAccount() {
  const token = getLichessToken();
  if (!token) throw new Error('Conecte sua conta Lichess antes de analisar partidas.');
  const response = await fetch(AUTH_BASE + '/api/account', {
    headers: { Authorization: 'Bearer ' + token }
  });
  if (response.status === 429) throw new Error('A Lichess limitou temporariamente as consultas. Aguarde um minuto antes de tentar novamente.');
  if (!response.ok) throw new Error('Não foi possível identificar a conta Lichess (HTTP ' + response.status + ').');
  const account = await response.json();
  if (!account?.username) throw new Error('A Lichess não retornou o nome de usuário da conta conectada.');
  return account;
}

/** Export recent games as PGN without storing them in the local study database. */
export async function fetchLichessGames(username, { max = 50 } = {}) {
  const token = getLichessToken();
  if (!token) throw new Error('Conecte sua conta Lichess antes de analisar partidas.');
  const limit = [20, 50, 100].includes(Number(max)) ? Number(max) : 50;
  const url = new URL('/api/games/user/' + encodeURIComponent(username), AUTH_BASE);
  url.search = new URLSearchParams({
    max: String(limit),
    variant: 'standard',
    moves: 'true',
    tags: 'true',
    clocks: 'false',
    evals: 'false',
    opening: 'true',
    finished: 'true',
    sort: 'dateDesc'
  }).toString();
  const response = await fetch(url, {
    headers: {
      Authorization: 'Bearer ' + token,
      Accept: 'application/x-chess-pgn'
    }
  });
  if (response.status === 429) throw new Error('A Lichess limitou temporariamente a exportação. Aguarde um minuto antes de tentar novamente.');
  if (!response.ok) throw new Error('Não foi possível exportar suas partidas da Lichess (HTTP ' + response.status + ').');
  return response.text();
}

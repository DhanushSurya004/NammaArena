const SESSION_KEY = 'nammaarena-session'
const API_BASE_URL = (import.meta.env.VITE_API_URL || '').replace(/\/$/, '')

export function getSession() {
  try {
    const raw = localStorage.getItem(SESSION_KEY)
    return raw ? JSON.parse(raw) : null
  } catch {
    return null
  }
}

export function saveSession(session) {
  localStorage.setItem(SESSION_KEY, JSON.stringify(session))
}

export function clearSession() {
  localStorage.removeItem(SESSION_KEY)
}

export async function apiRequest(path, options = {}) {
  const session = getSession()
  let response
  try {
    response = await fetch(`${API_BASE_URL}/api${path}`, {
      ...options,
      headers: {
        'Content-Type': 'application/json',
        ...(session?.token ? { Authorization: `Bearer ${session.token}` } : {}),
        ...(session?.activeRole ? { 'X-Active-Role': session.activeRole } : {}),
        ...options.headers,
      },
    })
  } catch {
    throw new Error('Can’t reach the server. Make sure the API server is running, then try again.')
  }

  const data = await response.json().catch(() => ({}))
  if (!response.ok) {
    if (response.status === 401 && session?.token && !path.startsWith('/auth/login') && !path.startsWith('/auth/register')) {
      clearSession()
      window.dispatchEvent(new Event('nammaarena:session-expired'))
    }
    const error = new Error(data.message || 'Something went wrong. Please try again.')
    error.status = response.status
    throw error
  }
  return data
}

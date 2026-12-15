const key = 'aniwaffle.studio.session'
const token = location.hash.slice(1) || sessionStorage.getItem(key) || ''
if (location.hash) {
  sessionStorage.setItem(key, token)
  history.replaceState(null, '', location.pathname)
}
export async function request(route: string, data?: unknown, signal?: AbortSignal) {
  const response = await fetch('/api/' + route, {
    method: data ? 'POST' : 'GET',
    headers: {
      Authorization: 'Bearer ' + token,
      ...(data && !(data instanceof FormData) ? { 'Content-Type': 'application/json' } : {}),
    },
    body: data instanceof FormData ? data : data ? JSON.stringify(data) : undefined,
    signal,
    redirect: 'error',
  })
  if (!response.ok) throw new Error((await response.json()).error || response.statusText)
  return response
}
export async function post<T>(route: string, data: unknown): Promise<T> {
  return (await request(route, data)).json()
}

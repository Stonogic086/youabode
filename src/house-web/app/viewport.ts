import { useSyncExternalStore } from 'react'
import { HOUSE_API_ROUTES } from '../core/http-protocol.ts'

const desktopQuery = '(min-width: 768px)'

export function isReadOnlyViewport(): boolean {
  return !window.matchMedia(desktopQuery).matches
}

function subscribe(notify: () => void) {
  const media = window.matchMedia(desktopQuery)
  media.addEventListener('change', notify)
  return () => media.removeEventListener('change', notify)
}

export function useReadOnlyViewport(): boolean {
  return useSyncExternalStore(subscribe, isReadOnlyViewport)
}

// A file import can finish after resize. Check when the API client actually sends the request.
export function createHouseViewportFetch(request: typeof fetch): typeof fetch {
  return async (url, init) => {
    const profileWrite = url === HOUSE_API_ROUTES.saveAgentProfile.path && init?.method === 'PUT'
    if (init?.method !== 'GET' && url !== HOUSE_API_ROUTES.verifyPasscode.path && !profileWrite && isReadOnlyViewport()) {
      throw new Error('请在桌面端修改房屋或作息')
    }
    return request(url, init)
  }
}

export const houseViewportFetch = createHouseViewportFetch((url, init) => fetch(url, init))

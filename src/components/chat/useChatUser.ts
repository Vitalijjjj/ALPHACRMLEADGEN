'use client'
import { useEffect, useState } from 'react'

export interface ChatUser { me: { id: string; name: string; isAdmin: boolean }; users: { id: string; name: string }[] }
const EMPTY: ChatUser = { me: { id: '', name: '', isAdmin: false }, users: [] }
let request: Promise<ChatUser> | null = null

/** Поточний користувач для чату (/api/chat/me); власнику — ще й перелік людей для галочок «хто бачить акаунт» */
export function useChatUser() {
  const [u, setU] = useState(EMPTY)
  useEffect(() => {
    request ??= fetch('/api/chat/me').then(r => { if (!r.ok) throw new Error(); return r.json() }).catch(() => { request = null; return EMPTY })
    request.then(setU)
  }, [])
  return u
}

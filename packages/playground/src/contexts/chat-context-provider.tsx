import { useMemo } from 'react'
import { ChatReq, EventType } from '@tidbcloud/codemirror-extension-ai-widget'

import { cancelChat, chat2data, refineSql } from '@/api/tidbcloud/chat-api'
import { ChatContext } from './chat-context'
import { approveAiRequest } from '../../../../shared/ai-consent'

function chat(chatId: string, req: ChatReq) {
  const origin = import.meta.env.DEV
    ? import.meta.env.VITE_API_PROXY_ORIGIN
    : window.location.origin
  if (!approveAiRequest(origin)) {
    return Promise.resolve({
      status: 'error' as const,
      message: 'AI request cancelled; no editor data was sent.',
      extra: {}
    })
  }
  if (req.refContent === '') {
    return chat2data(chatId, {
      database: req.extra?.db ?? '',
      question: req.prompt
    })
  }
  return refineSql(chatId, {
    database: req.extra?.db ?? '',
    feedback: req.prompt,
    sql: req.refContent
  })
}

function onEvent(event: EventType, payload?: {}) {
  console.log('event:', event)
  console.log('payload:', payload)
}

export function ChatProvider(props: { children: React.ReactNode }) {
  const ctxValue = useMemo(
    () => ({
      chat,
      cancelChat,
      onEvent
    }),
    []
  )

  return (
    <ChatContext.Provider value={ctxValue}>
      {props.children}
    </ChatContext.Provider>
  )
}

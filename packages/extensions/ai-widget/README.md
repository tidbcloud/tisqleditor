# @tidbcloud/codemirror-extension-ai-widget

A codemirror extension provides a widget to chat with AI to help you write or refine SQL. (will support to work with other languages later)

https://github.com/tidbcloud/tisqleditor/assets/1284531/46684333-7efa-4925-bf58-9ab3fb45f692

## Features

- Show placeholder when doc is empty or starting write a new SQL statement
- Show tooltip hint when select content
- Easy to use prompt input widget to chat with AI
- Show diff view to compare the result and the original content

## Try it

- [Full Featured Playground](https://tisqleditor.vercel.app/playgroud)
- [Simple Example](https://tisqleditor.vercel.app/examples?ex=ai-widget)

## Installation

```shell
npm install @tidbcloud/codemirror-extension-ai-widget
```

You need to install its dependencies as well:

```shell
npm install @codemirror/view @codemirror/state @codemirror/merge @codemirror/lang-sql @tidbcloud/codemirror-extension-sql-parser @tidbcloud/codemirror-extension-cur-sql
```

## Usage

```ts
import { EditorView } from '@codemirror/view'
import { EditorState } from '@codemirror/state'
import { sql, MySQL } from '@codemirror/lang-sql'
import { sqlParser } from '@tidbcloud/codemirror-extension-sql-parser'
import { curSql } from '@tidbcloud/codemirror-extension-cur-sql'
import { aiWidget } from '@tidbcloud/codemirror-extension-ai-widget'

const editorView = new EditorView({
  state: EditorState.create({
    doc,
    extensions: [
      sql({ dialect: MySQL }),
      sqlParser(),
      curSql(),

      aiWidget({
        chat: async () => {
          // replace it by yourself chat to AI api in production
          await delay(2000)
          return { status: 'success', message: 'select * from test;' }
        },
        cancelChat: () => {},
        getDbList: () => {
          return ['test1', 'test2']
        }
      })
    ]
  })
})
```

## API

```ts
type ChatReq = {
  prompt: string
  refContent: string
  extra?: any
}

type ChatRes = {
  status: 'success' | 'error'
  message: string
  extra?: any
}

type AiWidgetOptions = {
  /* hotkey to trigger ai widget, default is 'Mod-i' */
  hotkey?: string

  /* Plain-text tips and placeholders; never HTML. */
  /* default: 'AI results may be incorrect' */
  promptInputTipsNormal?: string
  /* default: 'Fetching results...' */
  promptInputTipsRequesting?: string
  /* default: 'Ask AI to write anything...' */
  promptInputPlaceholderNormal?: string
  /* default: 'Error occurred. Please try to regenerate or input another instruction.' */
  promptInputPlaceholderError?: string

  /* Trusted HTML only: placeholder elements. */
  /* default: 'Press 'Command + I' or <span>click here</span> to use AI' */
  placeholderEmptyDocElement?: string
  /* default: 'Press 'Command + I' to use AI' */
  placeholderNormalElement?: string

  /* Trusted HTML only: tooltip hint element. */
  /* default: 'Press <code><b>Command</b> + <b>I</b></code> to rewrite SQL by AI' */
  tooltipHintElement?: string

  /* chat with AI */
  chat: (view: EditorView, chatId: string, req: ChatReq) => Promise<ChatRes>
  cancelChat: (chatId: string) => void

  /* event callback, for telemetry if you need */
  onEvent?: (view: EditorView, type: EventType, payload?: {}) => void

  /* for auto add `use {db};` statement if miss it */
  getDbList: () => string[]
}

function aiWidget(options: AiWidgetOptions): Extension

/* check whether prompt input widget is active */
function isPromptInputActive(state: EditorState): boolean

/* check whether diff view is active */
function isUnifiedMergeViewActive(state: EditorState): boolean

/* Show the prompt input; defPrompt is plain text, never HTML. */
function activePromptInput(
  view: EditorView,
  defPrompt?: string,
  immediate?: boolean,
  /* where is this method called from */
  /* the value maybe: 'hotkey', 'placeholder', 'fix_sql_button', ... */
  /* default value is 'hotkey' */
  source?: string,
  pos?: Pos
): void
```

`activePromptInput` treats `defPrompt` as plain text and assigns it through the
input's DOM `value` property before the widget automatically focuses. Pass the
original string directly; HTML escaping would change the visible prompt. This
also applies to prompt input tips and placeholder strings. In contrast,
`placeholderEmptyDocElement`, `placeholderNormalElement`, and `tooltipHintElement`
explicitly accept HTML: use only trusted, application-controlled HTML for those
options, and never pass raw database errors, backend messages or URL parameters.

## Security upgrade

A patch release is queued through the repository's Changesets release workflow
for DOM XSS in prompt initialization, including the plain-text placeholder and
tips options. Downstream applications that populate prompts from database errors,
AI messages, URL parameters or other runtime text should upgrade to the patched
release after publication. Until upgraded, avoid passing untrusted runtime text
as the default prompt, placeholder or tips; reject strings containing quotes or
angle brackets at those call sites as a temporary restriction. Do not apply that
restriction to the patched API: it safely displays the original text literally.
The repository call-site review found only internal calls using empty default
prompts; external integrations must be reviewed by their owners.

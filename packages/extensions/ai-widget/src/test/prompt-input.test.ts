import { EditorState } from '@codemirror/state'
import { EditorView } from '@codemirror/view'
import { activePromptInput, aiPromptInput } from '../prompt-input'

jest.mock('@tidbcloud/codemirror-extension-cur-sql', () => ({
  getCurDatabase: () => 'game',
  getFirstNonUseTypeStatement: () => undefined
}))

const payloads = [
  '"><img src=x onerror=window.__xss=1>',
  '" autofocus onfocus="window.__xss=1',
  `SELECT '& < > " test'`,
  ''
]

let view: EditorView
beforeEach(() => jest.useFakeTimers())
afterEach(() => {
  view?.destroy()
  jest.clearAllTimers()
  jest.useRealTimers()
  document.body.replaceChildren()
  jest.restoreAllMocks()
})

function open(prompt: string, placeholder?: string, tips?: string) {
  view = new EditorView({
    parent: document.body,
    state: EditorState.create({
      doc: '\nSELECT 1;',
      extensions: [
        aiPromptInput({
          chat: jest.fn(),
          cancelChat: jest.fn(),
          getDbList: () => ['game'],
          promptInputPlaceholderNormal: placeholder,
          promptInputTipsNormal: tips
        })
      ]
    })
  })
  activePromptInput(view, prompt, false, 'test', { from: 1, to: 10 })
  return view.dom.querySelector('.cm-ai-prompt-input-root') as HTMLElement
}

it.each(payloads)(
  'keeps default prompt as literal text before and after automatic focus: %s',
  (prompt) => {
    const root = open(prompt)
    const input = root.querySelector('input')!
    expect(input.value).toBe(prompt)
    const focus = jest.spyOn(input, 'focus')
    focus.mockImplementation(() => {
      expect(input.value).toBe(prompt)
    })
    jest.advanceTimersByTime(100)
    expect(focus).toHaveBeenCalled()
    expect(input.value).toBe(prompt)
    expect(
      root.querySelector('img, [onerror], [onfocus], [autofocus]')
    ).toBeNull()
    expect(input.hasAttribute('value')).toBe(false)
  }
)

it.each(payloads.slice(0, 3))(
  'keeps caller-provided placeholder and tips as text: %s',
  (text) => {
    const root = open('default prompt', text, text)
    const input = root.querySelector('input')!
    expect(input.placeholder).toBe(text)
    expect(root.querySelector('.cm-ai-prompt-input-tips')!.textContent).toBe(
      text
    )
    expect(
      root.querySelector('img, [onerror], [onfocus], [autofocus]')
    ).toBeNull()
  }
)

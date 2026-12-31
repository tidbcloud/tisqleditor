import { approveAiRequest } from '../ai-consent'

afterEach(() => jest.restoreAllMocks())

it('local requests need no prompt; public HTTP is refused', () => {
  const confirm = jest.spyOn(window, 'confirm')
  expect(approveAiRequest('http://127.0.0.1:8888')).toBe(true)
  expect(approveAiRequest('http://remote.test')).toBe(false)
  expect(confirm).not.toHaveBeenCalled()
})

it('denial is not cached; approval is scoped to a remote origin', () => {
  const confirm = jest
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
    .mockReturnValue(false)
  expect(approveAiRequest('https://backend.test')).toBe(false)
  expect(approveAiRequest('https://backend.test')).toBe(true)
  expect(approveAiRequest('https://backend.test')).toBe(true)
  expect(approveAiRequest('https://other.test')).toBe(false)
  expect(confirm).toHaveBeenCalledTimes(3)
  expect(confirm.mock.calls[0][0]).toMatch(/https:\/\/backend.test/)
  expect(confirm.mock.calls[0][0]).toMatch(
    /database and question.*SQL and feedback/
  )
})

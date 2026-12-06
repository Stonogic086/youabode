// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { DEFAULT_COMMAND_ALIASES, INVALID_COMMAND_ALIAS, type CommandAliases } from '../src/house/command-aliases.ts'
import { blueprintBootstrap } from '../src/house/core-blueprints.ts'
import { newHouseData } from '../src/house/storage.ts'
import { mountHouseConsole } from '../src/house-web/main.tsx'

it('loads, validates, saves and resets command aliases through the existing Settings view', async () => {
  let commands: CommandAliases = { status: '/看看', wake: '/叫醒' }
  const save = vi.fn()
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url === '/api/house/bootstrap') return Response.json(blueprintBootstrap(newHouseData()))
    if (url === '/api/house/settings') {
      if (init?.method === 'PUT') {
        const body = JSON.parse(String(init.body)) as { commands: CommandAliases }
        commands = body.commands
        save(commands)
      }
      return Response.json({ commands })
    }
    return new Response(null, { status: 404 })
  })
  vi.stubGlobal('matchMedia', () => ({ matches: true, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = document.body.appendChild(document.createElement('div'))
  let unmount: (() => void) | undefined
  onTestFinished(() => { act(() => unmount?.()); root.remove(); vi.unstubAllGlobals() })
  await act(async () => {
    unmount = mountHouseConsole(root, { fetch,
      eventSource: () => ({ onopen: null, onerror: null, addEventListener() {}, close() {} }) })
  })
  const button = (text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)!
  const click = async (text: string) => act(async () => button(text).click())
  await click('设置')
  await click('通用')
  const inputs = root.querySelectorAll('input')
  expect([...inputs].map(input => input.value)).toEqual(['/看看', '/叫醒'])
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(inputs[0], '/new')
    inputs[0]!.dispatchEvent(new Event('input', { bubbles: true }))
  })
  expect(root.textContent).toContain(INVALID_COMMAND_ALIAS)
  expect(button('保存设置').disabled).toBe(true)
  await click('恢复默认')
  await click('保存设置')
  expect(save).toHaveBeenCalledWith(DEFAULT_COMMAND_ALIASES)
  expect(root.textContent).toContain('命令设置已保存，新指令立即生效')
})

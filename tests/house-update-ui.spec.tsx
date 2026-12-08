// @vitest-environment jsdom
import { act } from 'react'
import { expect, it, onTestFinished, vi } from 'vitest'
import { blueprintBootstrap } from '../src/house/core-blueprints.ts'
import { newHouseData } from '../src/house/storage.ts'
import type { ManagedSidecarUpdateStatus, SidecarUpdateTransport } from '../src/house-web/core/sidecar-update.ts'
import { mountHouseConsole } from '../src/house-web/main.tsx'

function makeManagedStatus(overrides: Partial<ManagedSidecarUpdateStatus> = {}): ManagedSidecarUpdateStatus {
  return {
    contractVersion: 1,
    mode: 'managed',
    service: 'online',
    runningVersion: '0.2.1',
    lastHealthyVersion: '0.2.1',
    latestCompatibleVersion: '0.2.2',
    lastAttemptAt: 1_700_000_000_000,
    lastCheckedAt: 1_700_000_000_000,
    checkState: 'fresh',
    candidate: { id: '0.2.2:sha256:abc', version: '0.2.2', locallyVerified: false },
    notice: 'eligible',
    can: { check: true, apply: true, recover: false },
    operation: null,
    ...overrides,
  }
}

function setupConsoleFetch() {
  return vi.fn<typeof globalThis.fetch>(async url => {
    if (url === '/api/house/bootstrap') return Response.json(blueprintBootstrap(newHouseData()))
    if (url === '/api/house/logs') return Response.json({ entries: [], debug: { enabled: false, expiresAt: null } })
    if (url === '/api/house/settings') return Response.json({ commands: { status: '/状态', wake: '/强制唤醒' } })
    return new Response(null, { status: 404 })
  })
}

it('shows the update modal with three actions and renders the update row at the top of 日志与更新', async () => {
  let status = makeManagedStatus()
  let listener: (() => void) | undefined
  const dismiss = vi.fn(async () => { status = { ...status, notice: 'snoozed' } })
  const ignoreVersion = vi.fn(async () => { status = { ...status, notice: 'ignored' } })
  const apply = vi.fn(async () => {
    status = {
      ...status,
      operation: { id: 'op-apply', kind: 'apply', phase: 'downloading', progress: { bytesDone: 512, bytesTotal: 1024 } },
    }
    return { operationId: 'op-apply' }
  })
  const check = vi.fn(async () => {
    status = { ...status, operation: { id: 'op-check', kind: 'check', phase: 'succeeded' } }
    return { operationId: 'op-check' }
  })

  const sidecarUpdate: SidecarUpdateTransport = {
    getStatus: async () => status,
    check,
    apply,
    dismiss,
    ignoreVersion,
    subscribe(onChange) {
      listener = onChange
      return () => { listener = undefined }
    },
  }

  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const root = document.body.appendChild(document.createElement('div'))
  let unmount: (() => void) | undefined
  onTestFinished(() => { act(() => unmount?.()); root.remove(); vi.unstubAllGlobals() })

  const fetch = setupConsoleFetch()
  await act(async () => {
    unmount = mountHouseConsole(root, {
      fetch,
      eventSource: () => ({ onopen: null, onerror: null, addEventListener() {}, close() {} }),
      sidecarUpdate,
    })
  })

  const findBtn = (text: string) => [...root.querySelectorAll('button')].find(item => item.textContent?.trim() === text)
  expect(root.textContent).toContain('发现筑由新版本')
  expect(findBtn('我知道了')).toBeTruthy()
  expect(findBtn('更新')).toBeTruthy()
  expect(findBtn('此版本不再提示')).toBeTruthy()

  // 点击「我知道了」调用 dismiss 并关闭弹窗
  await act(async () => { findBtn('我知道了')!.click() })
  expect(dismiss).toHaveBeenCalledWith({ candidateId: '0.2.2:sha256:abc' })
  expect(root.textContent).not.toContain('发现筑由新版本')

  // 切换到 设置 -> 日志与更新，验证第一行为更新检测与下载
  await act(async () => { findBtn('设置')!.click() })
  expect(root.textContent).toContain('日志与更新')
  expect(root.textContent).toContain('更新检测与下载')
  expect(root.textContent).toContain('当前版本：v0.2.1')
  expect(root.textContent).toContain('最新兼容：v0.2.2')

  // 点击「下载并更新」，显示进度；切到 succeeded 后触发 bootstrap 重连
  await act(async () => { findBtn('下载并更新')!.click() })
  expect(apply).toHaveBeenCalledTimes(1)
  expect(root.textContent).toContain('正在下载更新（50%')

  status = makeManagedStatus({
    runningVersion: '0.2.2',
    lastHealthyVersion: '0.2.2',
    candidate: null,
    notice: 'none',
    can: { check: true, apply: false, recover: false },
    operation: { id: 'op-apply', kind: 'apply', phase: 'succeeded' },
  })
  const beforeBoots = fetch.mock.calls.filter(([u]) => u === '/api/house/bootstrap').length
  await act(async () => { listener?.() })
  expect(root.textContent).toContain('当前版本：v0.2.2')
  expect(fetch.mock.calls.filter(([u]) => u === '/api/house/bootstrap').length).toBeGreaterThan(beforeBoots)
})

it('hides update controls in external mode and supports offline recovery in managed mode', async () => {
  vi.stubGlobal('matchMedia', () => ({ matches: false, addEventListener() {}, removeEventListener() {} }))
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)

  // 1) external 模式隐藏弹窗与更新行
  const rootExt = document.body.appendChild(document.createElement('div'))
  let unmountExt: (() => void) | undefined
  onTestFinished(() => { act(() => unmountExt?.()); rootExt.remove(); vi.unstubAllGlobals() })
  await act(async () => {
    unmountExt = mountHouseConsole(rootExt, {
      fetch: setupConsoleFetch(),
      eventSource: () => ({ onopen: null, onerror: null, addEventListener() {}, close() {} }),
      sidecarUpdate: {
        getStatus: async () => ({ contractVersion: 1, mode: 'external' }),
        check: async () => ({ operationId: 'x' }),
        apply: async () => ({ operationId: 'x' }),
        dismiss: async () => {},
        ignoreVersion: async () => {},
      },
    })
  })
  const extBtn = (text: string) => [...rootExt.querySelectorAll('button')].find(item => item.textContent?.trim() === text)
  await act(async () => { extBtn('设置')!.click() })
  expect(rootExt.textContent).toContain('日志与更新')
  expect(rootExt.textContent).not.toContain('更新检测与下载')

  // 2) 主仓离线时，Managed 控制台直接落入 日志与更新 并可点击「重试启动当前版本」
  const recover = vi.fn(async () => ({ operationId: 'op-rec' }))
  const rootOff = document.body.appendChild(document.createElement('div'))
  let unmountOff: (() => void) | undefined
  onTestFinished(() => { act(() => unmountOff?.()); rootOff.remove() })
  await act(async () => {
    unmountOff = mountHouseConsole(rootOff, {
      fetch: vi.fn(async () => new Response(JSON.stringify({ message: '房屋服务暂时不可用' }), { status: 502 })),
      eventSource: () => ({ onopen: null, onerror: null, addEventListener() {}, close() {} }),
      sidecarUpdate: {
        getStatus: async () => makeManagedStatus({
          service: 'offline',
          runningVersion: null,
          candidate: null,
          notice: 'none',
          can: { check: true, apply: false, recover: true },
        }),
        check: async () => ({ operationId: 'x' }),
        apply: async () => ({ operationId: 'x' }),
        dismiss: async () => {},
        ignoreVersion: async () => {},
        recover,
      },
    })
  })
  const offBtn = [...rootOff.querySelectorAll('button')].find(item => item.textContent?.trim() === '重试启动当前版本')
  expect(offBtn).toBeTruthy()
  await act(async () => { offBtn!.click() })
  expect(recover).toHaveBeenCalledTimes(1)
})

// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot } from 'react-dom/client'
import { expect, it, onTestFinished, vi } from 'vitest'
import { publishBlueprint } from '../src/house/core-blueprints.ts'
import { HOUSE_TEXT_LIMITS } from '../src/house/house-text.ts'
import { newHouseData } from '../src/house/storage.ts'
import { starterTwoBedroom } from '../src/house/templates.ts'
import type { ScheduleSlot } from '../src/house/types.ts'
import { createHouseApiClient, HOUSE_API_ROUTES, type SaveScheduleRequest } from '../src/house-web/core/api-client.ts'
import { ScheduleView, type ScheduleDraft } from '../src/house-web/views/ScheduleView.tsx'

function mountSchedule(patch: Partial<ScheduleSlot> = {}, isMobile = false) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  // jsdom has no card layout to scroll when a new slot is selected.
  vi.stubGlobal('requestAnimationFrame', vi.fn())
  const data = newHouseData({ enabled: true })
  publishBlueprint(data, { blueprint: starterTwoBedroom(), expectedPublishedRevision: 0 }, Date.parse('2026-01-15T12:00:00Z'), () => {})
  const initial = data.schedule!
  const idle = initial.slots.find(slot => slot.deletable)!
  const sleep = initial.slots.find(slot => !slot.deletable)!
  Object.assign(idle, patch)
  const fetch = vi.fn<typeof globalThis.fetch>(async (url, init) => {
    if (url !== HOUSE_API_ROUTES.saveSchedule.path || init?.method !== 'PUT') throw new Error(`Unexpected ${init?.method} ${url}`)
    const { slots, timeZone } = JSON.parse(String(init.body)) as SaveScheduleRequest
    return Response.json({ schedule: { ...initial, slots, timeZone }, worldState: null })
  })
  const api = createHouseApiClient({ fetch })
  const host = document.body.appendChild(document.createElement('div'))
  const toolbar = document.body.appendChild(document.createElement('div'))
  const root = createRoot(host)
  onTestFinished(() => {
    act(() => root.unmount())
    host.remove()
    toolbar.remove()
    vi.unstubAllGlobals()
  })

  function Harness() {
    const [schedule, setSchedule] = useState(initial)
    const [draft, setDraft] = useState<ScheduleDraft | null>(null)
    return <ScheduleView schedule={schedule} blueprint={data.blueprint!} baked={data.baked!} actualDnd={false} enabled={false}
      isMobile={isMobile} api={api} draft={draft} setDraft={setDraft} toolbar={toolbar} onSaved={res => setSchedule(res.schedule)}
      onRefresh={async () => true} onNotify={() => {}} />
  }

  act(() => root.render(<Harness />))
  return { host, toolbar, fetch, idle, sleep }
}

const advanced = (host: HTMLElement) => host.querySelector<HTMLDetailsElement>('[aria-label="时段编辑"] details')!
const noteField = (host: HTMLElement) => host.querySelector<HTMLTextAreaElement>('textarea[aria-label="备注"]')!
const button = (host: HTMLElement, name: string) => [...host.querySelectorAll('button')].find(b => b.textContent?.trim() === name)!

async function enterNote(field: HTMLTextAreaElement, value: string) {
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value)
    field.dispatchEvent(new Event('input', { bubbles: true }))
  })
}

it.each([
  { anchorId: 'desk_wood_1', location: '次卧书房的书桌' },
  { anchorId: null, location: '次卧书房' },
])('shows only the current /状态 preview at $location', ({ anchorId, location }) => {
  const { host } = mountSchedule({ roomId: 'r_study', anchorId, activity: '玩电脑', note: '已有备注' })
  const details = advanced(host)
  expect(details.open).toBe(true)
  expect(details.textContent).not.toContain('有落脚点')
  const previews = [...details.querySelectorAll('div')].filter(el => !el.childElementCount && el.textContent?.startsWith('正在玩电脑\n位置：'))
  expect(previews.map(el => el.textContent)).toEqual([`正在玩电脑\n位置：${location}`])
})

it('puts the note last, blocks an oversized draft, and sends the corrected note in the schedule PUT', async () => {
  const { host, toolbar, fetch, idle } = mountSchedule()
  const details = advanced(host)
  expect(details.open).toBe(false)
  await act(async () => details.querySelector('summary')!.click())
  expect(details.open).toBe(true)
  const note = noteField(host)
  expect(note.closest('.hw-field')).toBe(details.lastElementChild?.lastElementChild)
  const save = button(toolbar, '保存并立即生效')
  const limit = HOUSE_TEXT_LIMITS.slotNote

  await enterNote(note, '🙂'.repeat(limit + 1))
  expect(note.getAttribute('aria-invalid')).toBe('true')
  expect(note.parentElement?.textContent).toContain(`${limit + 1}/${limit}`)
  expect([...host.querySelectorAll('[role="alert"]')].map(alert => alert.textContent)).toContain(`备注最多 ${limit} 字`)
  expect(save.disabled).toBe(true)
  expect(fetch).not.toHaveBeenCalled()

  const text = '整理桌面\n记得休息'
  await enterNote(note, text)
  expect(note.getAttribute('aria-invalid')).toBe('false')
  expect(host.querySelector('[role="alert"]')).toBeNull()
  expect(save.disabled).toBe(false)
  await act(async () => save.click())
  expect(fetch).toHaveBeenCalledTimes(1)
  const [url, init] = fetch.mock.calls[0]!
  expect(url).toBe(HOUSE_API_ROUTES.saveSchedule.path)
  expect(init?.method).toBe('PUT')
  expect(JSON.parse(String(init?.body))).toMatchObject({ slots: expect.arrayContaining([
    expect.objectContaining({ slotId: idle.slotId, note: text }),
  ]) })
})

it('shows only nonempty notes after the custom /状态 text in read-only mobile cards', () => {
  const { host, idle, sleep } = mountSchedule({ note: '记得休息' }, true)
  const withNote = host.querySelector(`[data-slot-id="${idle.slotId}"] details`)!
  expect(withNote.lastElementChild?.textContent).toBe('备注：记得休息')
  expect(withNote.lastElementChild?.previousElementSibling?.textContent).toContain('自定义 /状态：')
  expect(host.querySelector(`[data-slot-id="${sleep.slotId}"] details`)?.textContent).not.toContain('备注：')
  expect(noteField(host)).toBeNull()
})

it('keeps the default main sleep settings collapsed and saves a new slot with 0 / 0 and a null note', async () => {
  const { host, toolbar, fetch, sleep } = mountSchedule()
  act(() => host.querySelector<HTMLButtonElement>(`[data-slot-id="${sleep.slotId}"] button`)!.click())
  expect(advanced(host).open).toBe(false)
  act(() => button(host, '＋ 新增时段').click())
  expect(advanced(host).open).toBe(false)
  await act(async () => button(toolbar, '保存并立即生效').click())
  expect(fetch).toHaveBeenCalledTimes(1)
  const body = JSON.parse(String(fetch.mock.calls[0]![1]?.body)) as SaveScheduleRequest
  expect(body.slots.find(slot => slot.activity === '新活动')).toMatchObject({ idleEnterMinutes: 0, forceEnterMinutes: 0, note: null })
  expect(body.slots.find(slot => slot.slotId === sleep.slotId)).toMatchObject({ idleEnterMinutes: 5, forceEnterMinutes: 15 })
})

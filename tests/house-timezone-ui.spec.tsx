// @vitest-environment jsdom
import { act, useState } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { blueprintBootstrap, publishBlueprint } from '../src/house/core-blueprints.ts'
import { newHouseData } from '../src/house/storage.ts'
import { starterOneBedroom } from '../src/house/templates.ts'
import { createHouseApiClient, type SaveScheduleResult } from '../src/house-web/core/api-client.ts'
import { LiveView } from '../src/house-web/views/LiveView.tsx'
import { ScheduleRibbon, scheduleIntervals } from '../src/house-web/views/ScheduleRibbon.tsx'
import { ScheduleView, type ScheduleDraft } from '../src/house-web/views/ScheduleView.tsx'

let root: Root | undefined

function mountUi(ui: Parameters<Root['render']>[0]) {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true)
  const host = document.body.appendChild(document.createElement('div'))
  root = createRoot(host)
  act(() => { root!.render(ui) })
  return host
}

afterEach(() => {
  act(() => root?.unmount())
  root = undefined
  document.body.replaceChildren()
  vi.useRealTimers()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

function stubBrowserTimeZone(timeZone: string) {
  const original = Intl.DateTimeFormat.prototype.resolvedOptions
  return vi.spyOn(Intl.DateTimeFormat.prototype, 'resolvedOptions').mockImplementation(function (this: Intl.DateTimeFormat) {
    return { ...original.call(this), timeZone }
  })
}

async function setupScheduleSave(browserTz: string, initialScheduleTz?: string) {
  vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
  const data = newHouseData({ enabled: true })
  publishBlueprint(data, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, Date.parse('2026-01-15T12:00:00.000Z'), () => {})
  data.schedule = { ...data.schedule!, timeZone: initialScheduleTz }

  const saveSchedule = vi.fn(async (body: { slots: typeof data.schedule.slots; timeZone?: string; expectedUpdatedAt?: string | null }): Promise<SaveScheduleResult> => ({
    schedule: { ...data.schedule!, timeZone: body.timeZone, slots: body.slots },
    worldState: null,
  }))
  const api = { ...createHouseApiClient(), saveSchedule }

  stubBrowserTimeZone(browserTz)
  const toolbar = document.body.appendChild(document.createElement('div'))

  function Harness() {
    const [schedule, setSchedule] = useState(data.schedule!)
    const [draft, setDraft] = useState<ScheduleDraft | null>(null)
    return (
      <ScheduleView
        schedule={schedule}
        blueprint={data.blueprint!}
        baked={data.baked!}
        actualDnd={false}
        enabled={false}
        isMobile={false}
        api={api}
        draft={draft}
        setDraft={setDraft}
        toolbar={toolbar}
        onSaved={res => setSchedule(res.schedule)}
        onRefresh={async () => true}
        onNotify={() => {}}
      />
    )
  }

  mountUi(<Harness />)
  const activityInput = document.querySelector<HTMLInputElement>('input[aria-label="活动名"]')!
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(activityInput, '阅读')
    activityInput.dispatchEvent(new Event('input', { bubbles: true }))
  })
  const saveButton = [...toolbar.querySelectorAll('button')].find(button => button.textContent?.includes('保存并立即生效'))!
  expect(saveButton.disabled).toBe(false)
  await act(async () => { saveButton.click() })
  return { saveSchedule, toolbar }
}

describe('House web schedule timezone integration', () => {
  it('reads valid browser IANA timeZone on ScheduleView save and submits it in payload', async () => {
    const { saveSchedule } = await setupScheduleSave('America/New_York', 'Asia/Shanghai')
    expect(saveSchedule).toHaveBeenCalledTimes(1)
    expect(saveSchedule.mock.calls[0]![0]).toMatchObject({ timeZone: 'America/New_York' })
  })

  it('falls back to existing schedule timeZone or Asia/Shanghai when browser timeZone is empty or invalid', async () => {
    const preserved = await setupScheduleSave('', 'Asia/Tokyo')
    expect(preserved.saveSchedule.mock.calls[0]![0]).toMatchObject({ timeZone: 'Asia/Tokyo' })

    act(() => root?.unmount())
    root = undefined
    document.body.replaceChildren()
    vi.restoreAllMocks()

    const defaulted = await setupScheduleSave('Invalid/BrowserZone', undefined)
    expect(defaulted.saveSchedule.mock.calls[0]![0]).toMatchObject({ timeZone: 'Asia/Shanghai' })
  })

  it('renders ScheduleRibbon and LiveView times using schedule.timeZone independently of host TZ', () => {
    vi.useFakeTimers()
    // 12:30Z is 07:30 EST in America/New_York and 20:30 in Asia/Shanghai
    const nowMs = Date.parse('2026-01-15T12:30:00.000Z')
    vi.setSystemTime(nowMs)
    vi.stubGlobal('ResizeObserver', class { observe() {} disconnect() {} })
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null)

    const data = newHouseData({ enabled: true })
    publishBlueprint(data, { blueprint: starterOneBedroom(), expectedPublishedRevision: 0 }, nowMs, () => {})
    data.schedule = { ...data.schedule!, timeZone: 'America/New_York' }
    data.recent.entries.push({
      id: 'evt_tz',
      occurredAt: '2026-01-15T12:30:00.000Z',
      kind: 'schedule',
      roomName: '卧室',
      anchorName: '双人床',
      summary: '睡觉',
    })

    const ribbonHost = mountUi(
      <>
        <ScheduleRibbon intervals={scheduleIntervals(data.schedule.slots)} selected={undefined} onSelect={() => {}} timeZone="America/New_York" />
        <LiveView
          data={blueprintBootstrap(data)}
          isMobile={false}
          exportingL3={false}
          onEnterEdit={() => {}}
          onOpenL1={() => {}}
          onExportL3={() => {}}
          onExportJson={() => {}}
        />
      </>,
    )

    expect(ribbonHost.textContent).toContain('07:30')
    expect(ribbonHost.textContent).toContain('(America/New_York)')
    expect(ribbonHost.querySelector('[aria-label="当前时间 07:30"]')).toBeTruthy()
    expect(ribbonHost.textContent).toContain('23:30 – 08:00 · 睡觉')
    expect(ribbonHost.textContent).toContain('07:30 · [作息]')
  })
})

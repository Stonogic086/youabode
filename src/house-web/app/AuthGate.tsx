import { useState } from 'react'
import type { FormEvent } from 'react'
import { HouseApiError } from '../core/api-client.ts'
import { Button, Modal } from '../design/primitives.tsx'

export interface AuthGateProps {
  mode: 'page' | 'modal'
  open?: boolean
  onVerify: (passcode: string) => Promise<void>
  onUnlocked: () => void
}

interface PasscodeFormProps {
  formId: string
  submitLabel: string
  onVerify: (passcode: string) => Promise<void>
  onUnlocked: () => void
  hideSubmitButton?: boolean
}

function PasscodeForm({ formId, submitLabel, onVerify, onUnlocked, hideSubmitButton }: PasscodeFormProps) {
  const [passcode, setPasscode] = useState('')
  const [error, setError] = useState<string | null>(null)
  const [busy, setBusy] = useState(false)

  async function handleSubmit(event: FormEvent) {
    event.preventDefault()
    if (busy) return
    if (!passcode) {
      setError('请输入访问口令')
      return
    }
    setBusy(true)
    setError(null)
    try {
      await onVerify(passcode)
      setPasscode('')
      onUnlocked()
    } catch (err) {
      if (err instanceof HouseApiError && err.status === 401) {
        setError('访问口令错误，请重试')
      } else {
        setError(err instanceof Error ? err.message : '解锁失败，请稍后重试')
      }
    } finally {
      setBusy(false)
    }
  }

  return (
    <form id={formId} onSubmit={e => { void handleSubmit(e) }}
      style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
      <label style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)', fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
        <span>访问口令</span>
        <input
          type="password"
          autoFocus
          autoComplete="current-password"
          placeholder="请输入访问口令"
          value={passcode}
          disabled={busy}
          className="hw-input"
          onChange={e => {
            setPasscode(e.target.value)
            if (error) setError(null)
          }}
        />
      </label>
      {error ? (
        <div role="alert" style={{ color: 'var(--status-danger)', fontSize: 'var(--text-sm)' }}>
          {error}
        </div>
      ) : null}
      {!hideSubmitButton ? (
        <Button type="submit" variant="primary" disabled={busy} style={{ width: '100%' }}>
          {busy ? '正在验证…' : submitLabel}
        </Button>
      ) : null}
    </form>
  )
}

/** Passcode lock screen (initial 401) and non-destructive re-auth modal (mid-session 401). */
export function AuthGate({ mode, open = true, onVerify, onUnlocked }: AuthGateProps) {
  if (mode === 'modal') {
    return (
      <Modal
        open={open}
        title="会话已锁定，请重新输入口令"
        dismissible={false}
        footer={<Button type="submit" form="hw-reauth-form" variant="primary">解锁并继续</Button>}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-3)' }}>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)' }}>
            访问凭证已失效或口令已更新。验证通过后将原地继续，不会丢失当前页面状态或草稿。
          </p>
          <PasscodeForm
            formId="hw-reauth-form"
            submitLabel="解锁并继续"
            onVerify={onVerify}
            onUnlocked={onUnlocked}
            hideSubmitButton
          />
        </div>
      </Modal>
    )
  }

  return (
    <main className="hw-stage" style={{ display: 'grid', placeItems: 'center', padding: 'var(--space-6)' }}>
      <section className="hw-card-paper" style={{ width: 'min(380px, 100%)', padding: 'var(--space-6)' }}>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 'var(--space-1)' }}>
          <h1 style={{ margin: 0, fontSize: 'var(--text-xl)', fontWeight: 600 }}>房屋控制台已锁定</h1>
          <p style={{ margin: 0, fontSize: 'var(--text-sm)', color: 'var(--ink-secondary)' }}>
            请输入访问口令以查看房屋实况、图纸与作息安排。
          </p>
        </div>
        <PasscodeForm
          formId="hw-page-auth-form"
          submitLabel="解锁控制台"
          onVerify={onVerify}
          onUnlocked={onUnlocked}
        />
      </section>
    </main>
  )
}

import { useEffect, useRef, useState } from 'react'
import type { AccountStatus } from '../types'
import { request } from './api'
import { Icon } from './Icons'
import type { Translate } from './language'

type Action = 'check' | 'login' | 'install' | 'choose'
export function Account({ t, logo, ready }: { t: Translate; logo: string; ready: () => void }) {
  const [status, setStatus] = useState<AccountStatus>()
  const [pending, setPending] = useState<Action>()
  const requestRef = useRef<AbortController | undefined>(undefined)
  async function run(action: Action, workspace?: string) {
    if (requestRef.current) return
    const op = new AbortController()
    requestRef.current = op
    setPending(action)
    try {
      const result: AccountStatus = await (await request('account', { action, workspace }, op.signal)).json()
      if (op.signal.aborted) return
      if (result.state === 'ready') {
        ready()
        return
      }
      setStatus(result)
    } catch {
      if (!op.signal.aborted) setStatus({ state: 'error' })
    } finally {
      if (!op.signal.aborted) {
        setPending(undefined)
        requestRef.current = undefined
      }
    }
  }
  useEffect(() => {
    void run('check')
    return () => {
      requestRef.current?.abort()
      requestRef.current = undefined
    }
  }, [])
  const mode = status?.state
  useEffect(() => {
    if (mode === 'workspace' || pending || !mode) return
    const check = () => {
      if (!document.hidden) void run('check')
    }
    window.addEventListener('focus', check)
    return () => window.removeEventListener('focus', check)
  }, [pending, mode])
  return (
    <section className="account">
      <div className="accountBrand">
        <img src={logo} alt="" />
        Aniwaffle <span>Game Dubbing Studio</span>
      </div>
      {!pending && status && (
        <>
          {mode === 'workspace' && (
            <span className="sessionLabel">
              <Icon name="check" />
              {t('signedIn')}
            </span>
          )}
          <h2>{t(mode === 'workspace' ? 'pickWorkspace' : 'signIn')}</h2>
        </>
      )}
      {pending || !status ? (
        <p role="status" className="accountPending">
          <Icon name="reload" />
          {t(pending === 'login' ? 'approveLogin' : pending === 'install' ? 'installingCli' : 'checkingLogin')}
        </p>
      ) : status?.state === 'workspace' ? (
        <>
          <p>{t(status.workspaces.length ? 'chooseWorkspace' : 'emptyWorkspaces')}</p>
          <div className="workspaces">
            {status.workspaces.map((w) => (
              <button key={w.id} className="workspaceChoice" onClick={() => run('choose', w.id)}>
                <span>
                  <b>{w.name}</b>
                  {status.workspaces.some((other) => other.id !== w.id && other.name === w.name) && (
                    <small>{w.id}</small>
                  )}
                </span>
                <Icon name="next" />
              </button>
            ))}
          </div>
        </>
      ) : (
        <>
          <p>{t('loginAgent')}</p>
          {mode === 'missing' && <p className="installNote">{t('installNote')}</p>}
          {(mode === 'signedOut' || mode === 'invalidLogin') && (
            <button className="primary signIn" onClick={() => run('login')}>
              {t('signIn')}
              <Icon name="next" />
            </button>
          )}
          {mode === 'missing' && (
            <button className="primary installCli" onClick={() => run('install')}>
              {t('installLogin')}
              <Icon name="next" />
            </button>
          )}
          {(mode === 'error' || mode === 'unsupported' || mode === 'invalidLogin') && (
            <p role="alert">
              {t(mode === 'error' ? 'loginError' : mode === 'unsupported' ? 'updateCli' : 'expiredLogin')}
            </p>
          )}
        </>
      )}
      {!pending && status && !(status.state === 'workspace' && status.workspaces.length) && (
        <button className="link retryLogin" onClick={() => run('check')}>
          <Icon name="reload" />
          {t('checkLogin')}
        </button>
      )}
    </section>
  )
}

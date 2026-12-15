import { useEffect, useRef, useState, type FormEvent } from 'react'
import { useAuth } from './AuthContext'
import { describeError } from '../lib/backend'
import { Normas } from '../plano/Normas'
import { Privacidad } from '../legal/Privacidad'

type Mode = 'login' | 'signup'

// El enlace de recuperación solo sirve con el correo de la falla (SMTP)
// configurado. Mientras no lo esté no sale ningún mensaje, así que se avisa de
// quién puede cambiar la contraseña en lugar de ofrecer un botón que no llega a
// ninguna parte. Se enciende compilando con VITE_RECUPERACION_CORREO=si.
const recuperacionPorCorreo = import.meta.env.VITE_RECUPERACION_CORREO === 'si'

// Captcha de Cloudflare Turnstile. Sin clave pública el acceso sigue igual;
// con ella se enseña el widget y el testigo viaja a Supabase. El orden importa:
// primero se publica la web con el widget y después se activa la protección en
// Supabase (Authentication → Attack Protection).
type TurnstileApi = {
  render: (
    container: HTMLElement,
    options: {
      sitekey: string
      language?: string
      callback?: (token: string) => void
      'expired-callback'?: () => void
      'error-callback'?: () => void
    },
  ) => string
  reset: (widgetId?: string) => void
  remove?: (widgetId: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

export function LoginScreen({ onOpenManual }: { onOpenManual?: () => void }) {
  const { backend, user } = useAuth()
  const turnstileKey =
    (import.meta.env.VITE_TURNSTILE_SITE_KEY as string | undefined)?.trim() ?? ''
  const [captchaToken, setCaptchaToken] = useState('')
  const captchaRef = useRef<HTMLDivElement | null>(null)
  const captchaWidget = useRef<string | null>(null)
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [privacy, setPrivacy] = useState(false)
  // El tope de plazas y la norma de zona los fija la edición: se leen de la base
  // y, si no se puede, esas dos reglas no se enseñan antes de inventarlas.
  const [normas, setNormas] = useState<{ maxPerUser: number; sameZoneRule: boolean } | null>(null)

  useEffect(() => {
    if (!turnstileKey) return
    let vivo = true

    function montar() {
      if (!vivo || !captchaRef.current || !window.turnstile || captchaWidget.current) return
      captchaWidget.current = window.turnstile.render(captchaRef.current, {
        sitekey: turnstileKey,
        language: 'es',
        callback: (token) => setCaptchaToken(token),
        'expired-callback': () => setCaptchaToken(''),
        'error-callback': () => setCaptchaToken(''),
      })
    }

    const cargado = document.querySelector<HTMLScriptElement>('script[data-turnstile]')
    if (window.turnstile) {
      montar()
    } else if (cargado) {
      cargado.addEventListener('load', montar)
    } else {
      const script = document.createElement('script')
      script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
      script.async = true
      script.defer = true
      script.dataset.turnstile = 'true'
      script.addEventListener('load', montar)
      document.head.appendChild(script)
    }

    return () => {
      vivo = false
      cargado?.removeEventListener('load', montar)
      if (captchaWidget.current) {
        window.turnstile?.remove?.(captchaWidget.current)
        captchaWidget.current = null
      }
    }
  }, [turnstileKey])

  function reiniciarCaptcha() {
    setCaptchaToken('')
    if (captchaWidget.current) window.turnstile?.reset(captchaWidget.current)
  }

  // Si Google (o Supabase) devuelve un error, vuelve aquí con `?error=…`.
  // Sin esto el fallero aterrizaría en el formulario sin saber qué ha pasado.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('error')
    const description = params.get('error_description')
    if (!code && !description) return

    if (/access_denied/i.test(code ?? '')) {
      setError('Has cancelado el acceso con Google. Puedes intentarlo otra vez o entrar con tu contraseña.')
    } else {
      setError(description || 'No se ha podido completar el acceso con Google. Inténtalo de nuevo.')
    }

    for (const key of ['error', 'error_code', 'error_description']) params.delete(key)
    const rest = params.toString()
    window.history.replaceState(
      {},
      '',
      window.location.pathname + (rest ? `?${rest}` : '') + window.location.hash,
    )
  }, [])

  useEffect(() => {
    let vivo = true
    void backend
      .loadNormas()
      .then((datos) => {
        if (vivo) setNormas(datos)
      })
      .catch(() => {
        // Sin conexión se siguen viendo las normas que no dependen de la edición.
      })
    return () => {
      vivo = false
    }
  }, [backend])

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    if (turnstileKey && !captchaToken) {
      setError('Completa la verificación de seguridad.')
      return
    }
    setBusy(true)
    try {
      if (mode === 'login') {
        if (captchaToken) await backend.signIn(email.trim(), password, captchaToken)
        else await backend.signIn(email.trim(), password)
      } else {
        const result = captchaToken
          ? await backend.signUp(email.trim(), password, fullName.trim(), captchaToken)
          : await backend.signUp(email.trim(), password, fullName.trim())
        if (result.needsConfirmation) {
          setNotice('Te hemos enviado un correo para confirmar la cuenta. Ábrelo y vuelve aquí.')
          setMode('login')
        }
      }
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
      if (turnstileKey) reiniciarCaptcha()
    }
  }

  async function google() {
    setError('')
    try {
      await backend.signInWithGoogle()
    } catch (err) {
      setError(describeError(err))
    }
  }

  async function reset() {
    if (!email.trim()) {
      setError('Escribe primero tu email.')
      return
    }
    if (turnstileKey && !captchaToken) {
      setError('Completa la verificación de seguridad.')
      return
    }
    setError('')
    try {
      if (captchaToken) await backend.sendReset(email.trim(), captchaToken)
      else await backend.sendReset(email.trim())
      setNotice(
        'Si el email existe, te enviaremos un enlace para poner una contraseña nueva (si el correo de la falla está configurado; si no llega, avisa a la comisión).',
      )
    } catch (err) {
      setError(describeError(err))
    } finally {
      if (turnstileKey) reiniciarCaptcha()
    }
  }

  return (
    <div className="flex min-h-screen items-center justify-center px-4 py-10">
      <div className="w-full max-w-md">
        <header className="mb-8 text-center">
          <p className="text-xs font-semibold uppercase tracking-[0.3em] text-[#8a1c2b]">
            Falla Llibertat
          </p>
          <h1 className="mt-2 text-3xl font-bold text-stone-900">Ofrenda de Flores</h1>
          <p className="mt-2 text-sm text-stone-600">
            Elige tus plazas en el plano y confirma la inscripción de tu familia.
          </p>
        </header>

        <div className="rounded-2xl border border-stone-200 bg-white p-6 shadow-sm">
          <div className="mb-5 flex rounded-xl bg-stone-100 p-1 text-sm font-medium">
            <button
              type="button"
              onClick={() => setMode('login')}
              className={`flex-1 rounded-lg px-3 py-2 transition ${
                mode === 'login' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'
              }`}
            >
              Entrar
            </button>
            <button
              type="button"
              onClick={() => setMode('signup')}
              className={`flex-1 rounded-lg px-3 py-2 transition ${
                mode === 'signup' ? 'bg-white text-stone-900 shadow-sm' : 'text-stone-500'
              }`}
            >
              Crear cuenta
            </button>
          </div>

          <form onSubmit={submit} className="space-y-4">
            {mode === 'signup' && (
              <label className="block text-sm font-medium text-stone-700">
                Nombre y apellidos
                <input
                  value={fullName}
                  onChange={(e) => setFullName(e.target.value)}
                  required
                  autoComplete="name"
                  className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
                  placeholder="María Pérez Gomis"
                />
              </label>
            )}

            <label className="block text-sm font-medium text-stone-700">
              Email
              <input
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                required
                autoComplete="email"
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
                placeholder="maria@example.com"
              />
            </label>

            <label className="block text-sm font-medium text-stone-700">
              Contraseña
              <input
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={6}
                autoComplete={mode === 'login' ? 'current-password' : 'new-password'}
                className="mt-1 w-full rounded-lg border border-stone-300 px-3 py-2 outline-none focus:border-[#8a1c2b]"
                placeholder={mode === 'signup' ? 'Mínimo 6 caracteres' : 'Tu contraseña'}
              />
            </label>

            {turnstileKey && (
              <div ref={captchaRef} className="flex min-h-[65px] justify-center" />
            )}

            {error && (
              <p className="rounded-lg bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
            )}
            {notice && (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-sm text-emerald-800">
                {notice}
              </p>
            )}

            <button
              type="submit"
              disabled={busy}
              aria-label={mode === 'login' ? 'Entrar en mi cuenta' : 'Crear mi cuenta'}
              className="w-full rounded-lg bg-[#8a1c2b] px-4 py-2.5 font-semibold text-white transition hover:bg-[#6b1421] disabled:opacity-60"
            >
              {busy ? 'Un momento…' : mode === 'login' ? 'Entrar' : 'Crear cuenta'}
            </button>
          </form>

          <div className="my-5 flex items-center gap-3 text-xs uppercase tracking-wider text-stone-400">
            <span className="h-px flex-1 bg-stone-200" />o<span className="h-px flex-1 bg-stone-200" />
          </div>

          <button
            type="button"
            onClick={google}
            className="w-full rounded-lg border border-stone-300 bg-white px-4 py-2.5 font-medium text-stone-800 transition hover:bg-stone-50"
          >
            Continuar con Google
          </button>
          <p className="mt-2 text-center text-xs text-stone-500">
            Con Google entras con tu cuenta de Google; si es la primera vez, se crea sola.
          </p>

          {mode === 'login' &&
            (recuperacionPorCorreo ? (
              <button
                type="button"
                onClick={reset}
                className="mt-4 w-full text-center text-sm text-stone-500 underline-offset-2 hover:underline"
              >
                He olvidado mi contraseña
              </button>
            ) : (
              <p className="mt-4 rounded-lg bg-stone-50 px-3 py-2 text-center text-xs leading-relaxed text-stone-600">
                ¿Has olvidado la contraseña? Avísale a la comisión y te la restablece desde la
                organización. Todavía no enviamos correos automáticos.
              </p>
            ))}

        </div>

        {/* Las mismas normas que se ven dentro, también antes de tener cuenta. */}
        <Normas
          className="mt-6"
          datos={{
            isAdmin: false,
            maxPerUser: normas?.maxPerUser ?? null,
            sameZoneRule: normas?.sameZoneRule ?? null,
          }}
        />

        {backend.mode === 'demo' && (
          <div className="mt-6 rounded-xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
            <p className="font-semibold">Modo demostración</p>
            <p className="mt-1">
              No hay Supabase conectado: los datos se guardan solo en este navegador y no se
              comparten con otros dispositivos. Entra con cualquier email y contraseña; usa{' '}
              <code className="rounded bg-amber-100 px-1">admin@falla.test</code> para ver el
              panel de administración.
            </p>
            {user && <p className="mt-2 text-xs">Sesión abierta: {user.email}</p>}
          </div>
        )}

        {onOpenManual && (
          <button
            type="button"
            onClick={onOpenManual}
            className="mt-5 w-full rounded-lg border border-stone-300 bg-white px-4 py-2 text-sm font-medium text-stone-700"
          >
            Cómo funciona (manual de uso)
          </button>
        )}

        <p className="mt-6 text-center text-xs leading-relaxed text-stone-500">
          Al crear tu cuenta aceptas la{' '}
          <button
            type="button"
            onClick={() => setPrivacy(true)}
            className="underline underline-offset-2 hover:text-stone-700"
          >
            política de privacidad
          </button>
          . Solo guardamos nombre, apellidos y email para organizar la Ofrenda.
        </p>

        {privacy && <Privacidad onClose={() => setPrivacy(false)} />}
      </div>
    </div>
  )
}

import { useEffect, useState, type FormEvent } from 'react'
import { useAuth } from './AuthContext'
import { describeError } from '../lib/backend'
import { Privacidad } from '../legal/Privacidad'

type Mode = 'login' | 'signup'

export function LoginScreen() {
  const { backend, user } = useAuth()
  const [mode, setMode] = useState<Mode>('login')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [fullName, setFullName] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [privacy, setPrivacy] = useState(false)
  const [askOpen, setAskOpen] = useState(false)
  const [askEmail, setAskEmail] = useState('')
  const [askName, setAskName] = useState('')

  // Si Google (o Supabase) devuelve un error, vuelve aquí con `?error=…`.
  // Sin esto el fallero aterrizaría en el formulario sin saber qué ha pasado:
  // lo más habitual es que su correo de Google no esté en la lista.
  useEffect(() => {
    const params = new URLSearchParams(window.location.search)
    const code = params.get('error')
    const description = params.get('error_description')
    if (!code && !description) return

    const detail = `${code ?? ''} ${description ?? ''}`
    if (/access_denied/i.test(code ?? '')) {
      setError('Has cancelado el acceso con Google. Puedes intentarlo otra vez o entrar con tu contraseña.')
    } else if (/not allowed|email_not_allowed|database error saving new user/i.test(detail)) {
      setError(
        'Esa cuenta de Google no está en la lista de falleros de la comisión. Puedes pedir el alta aquí abajo y volver a intentarlo cuando la comisión la autorice.',
      )
      setAskOpen(true)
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

  async function submit(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      if (mode === 'login') {
        await backend.signIn(email.trim(), password)
      } else {
        const result = await backend.signUp(email.trim(), password, fullName.trim())
        if (result.needsConfirmation) {
          setNotice('Te hemos enviado un correo para confirmar la cuenta. Ábrelo y vuelve aquí.')
          setMode('login')
        }
      }
    } catch (err) {
      const message = describeError(err)
      setError(message)
      // El correo no está autorizado: además del aviso, se abre el formulario
      // para pedir el alta sin tener que buscarlo.
      if (/lista de falleros/i.test(message)) {
        setAskOpen(true)
        setAskEmail(email.trim())
        setAskName(mode === 'signup' ? fullName.trim() : '')
      }
    } finally {
      setBusy(false)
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
    setError('')
    try {
      await backend.sendReset(email.trim())
      setNotice('Si el email existe, recibirás un enlace para poner una contraseña nueva.')
    } catch (err) {
      setError(describeError(err))
    }
  }

  async function askAccess(event: FormEvent) {
    event.preventDefault()
    setError('')
    setNotice('')
    setBusy(true)
    try {
      const result = await backend.requestAccess(askEmail, askName, '')
      setNotice(
        result === 'already_allowed'
          ? 'Ese correo ya está autorizado. Vuelve a intentar el registro o entra con tu contraseña.'
          : result === 'pending'
            ? 'Tu solicitud ya estaba registrada. La comisión la revisará y te dará de alta.'
            : 'Solicitud enviada. La comisión dará de alta tu correo; en cuanto lo haga podrás crear tu cuenta o entrar con Google.',
      )
      setAskOpen(false)
    } catch (err) {
      setError(describeError(err))
    } finally {
      setBusy(false)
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
                placeholder="Mínimo 6 caracteres"
              />
            </label>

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
            Con Google solo entra el correo que la comisión tenga dado de alta, igual que con
            contraseña.
          </p>

          {mode === 'login' && (
            <button
              type="button"
              onClick={reset}
              className="mt-4 w-full text-center text-sm text-stone-500 underline-offset-2 hover:underline"
            >
              He olvidado mi contraseña
            </button>
          )}

          <div className="mt-5 border-t border-stone-200 pt-4">
            {askOpen ? (
              <form onSubmit={askAccess} className="space-y-3">
                <div>
                  <p className="text-sm font-semibold text-stone-800">
                    Pedir el alta a la comisión
                  </p>
                  <p className="mt-1 text-xs leading-relaxed text-stone-500">
                    Si tu correo no aparece en la lista de falleros, déjalo aquí. La comisión lo
                    autoriza y después podrás crear tu cuenta con él o entrar con Google.
                  </p>
                </div>
                <input
                  type="email"
                  required
                  value={askEmail}
                  onChange={(e) => setAskEmail(e.target.value)}
                  placeholder="Tu correo"
                  aria-label="Tu correo"
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm outline-none focus:border-[#8a1c2b]"
                />
                <input
                  value={askName}
                  onChange={(e) => setAskName(e.target.value)}
                  placeholder="Nombre y apellidos (opcional)"
                  aria-label="Nombre y apellidos"
                  className="w-full rounded-lg border border-stone-300 px-3 py-2 text-sm outline-none focus:border-[#8a1c2b]"
                />
                <div className="flex gap-2">
                  <button
                    type="submit"
                    disabled={busy}
                    className="flex-1 rounded-lg bg-stone-800 px-3 py-2 text-sm font-semibold text-white disabled:opacity-60"
                  >
                    Enviar solicitud
                  </button>
                  <button
                    type="button"
                    onClick={() => setAskOpen(false)}
                    className="rounded-lg border border-stone-300 px-3 py-2 text-sm font-medium text-stone-700"
                  >
                    Cancelar
                  </button>
                </div>
              </form>
            ) : (
              <button
                type="button"
                onClick={() => {
                  setAskOpen(true)
                  setAskEmail(email.trim())
                  setAskName(mode === 'signup' ? fullName.trim() : '')
                }}
                className="w-full text-center text-sm text-stone-500 underline-offset-2 hover:underline"
              >
                ¿Tu correo no está en la lista de la comisión? Pide el alta
              </button>
            )}
          </div>
        </div>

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

        <p className="mt-6 text-center text-xs leading-relaxed text-stone-500">
          Al crear tu cuenta aceptas la{' '}
          <button
            type="button"
            onClick={() => setPrivacy(true)}
            className="underline underline-offset-2 hover:text-stone-700"
          >
            política de privacidad
          </button>
          . Solo guardamos nombre, apellidos, email y teléfono opcional para organizar la
          Ofrenda.
        </p>

        {privacy && <Privacidad onClose={() => setPrivacy(false)} />}
      </div>
    </div>
  )
}

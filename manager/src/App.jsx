import { useCallback, useEffect, useRef, useState } from 'react'
import { Link, Navigate, Route, Routes, useNavigate, useParams } from 'react-router-dom'
import { io } from 'socket.io-client'
import { apiRequest, saveSession, getSession, clearSession } from './lib/api'

function ArenaMark({ size = 42 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" fill="none" aria-hidden="true">
      <rect x="2" y="2" width="44" height="44" rx="14" fill="#102B59" />
      <path d="M12 27.5 22.2 10h7.1l-6 10h10.8L17 38h-6.8l7.2-10.5H12Z" fill="#E7B84B" />
      <path d="M29.5 11h6.2l-7.4 12.2h-5.8L29.5 11Z" fill="#A78BFA" />
    </svg>
  )
}

function Brand({ compact = false, to = '/login' }) {
  return (
    <Link className={`brand ${compact ? 'brand-compact' : ''}`} to={to} aria-label="NammaArena home">
      <ArenaMark size={compact ? 36 : 42} />
      <span>Namma<span className="brand-gold">Arena</span></span>
    </Link>
  )
}

function gameGlyph(gameName, category = 'sport') {
  const game = (gameName || '').toLowerCase()
  if (game.includes('cricket')) return '🏏'
  if (game.includes('football') || game.includes('fc mobile') || game.includes('efootball')) return '⚽'
  if (game.includes('kabaddi')) return '🤼'
  if (game.includes('volleyball')) return '🏐'
  if (game.includes('badminton')) return '🏸'
  if (game.includes('chess')) return '♟'
  if (game.includes('carrom')) return '🎯'
  if (game.includes('basketball')) return '🏀'
  if (game.includes('hockey')) return '🏑'
  if (game.includes('tennis')) return '🎾'
  return category === 'esport' ? '🎮' : '🏆'
}

function GameLogo({ gameName, category, image, className = '' }) {
  return <span className={`game-logo ${className}`} aria-label={`${gameName} logo`}>
    {image ? <img src={image} alt="" /> : <span aria-hidden="true">{gameGlyph(gameName, category)}</span>}
  </span>
}

function RegisteredTeamList({ tournament }) {
  const teams = tournament.teams || []
  return <section className="registered-team-list"><div className="registered-team-list-heading"><h3>Approved teams</h3><span>{teams.length} registered</span></div>{teams.length ? teams.map((team) => <article className="registered-team-row" key={team.id}><GameLogo className="entry-team-logo" gameName={tournament.gameName} category={tournament.category} image={team.logoData} /><div className="registered-team-details"><strong>{team.name}</strong>{team.members?.length > 0 && <details><summary>View squad · {team.members.length} players</summary><ul>{team.members.map((member, index) => <li key={`${team.id}-${index}`}><span>{member.name}</span><small>{member.teamDesignation === 'captain' ? 'Captain' : member.teamDesignation === 'vice_captain' ? 'Vice-captain' : member.role || member.gamePlayerName || 'Player'}</small></li>)}</ul></details>}</div></article>) : <p>No approved teams yet.</p>}</section>
}

async function compressLogo(file) {
  if (!file?.type?.startsWith('image/')) throw new Error('Choose an image file.')
  const objectUrl = URL.createObjectURL(file)
  try {
    const image = new Image()
    image.src = objectUrl
    await image.decode()
    const scale = Math.min(1, 512 / Math.max(image.naturalWidth, image.naturalHeight))
    const canvas = document.createElement('canvas')
    canvas.width = Math.max(1, Math.round(image.naturalWidth * scale))
    canvas.height = Math.max(1, Math.round(image.naturalHeight * scale))
    canvas.getContext('2d').drawImage(image, 0, 0, canvas.width, canvas.height)
    return canvas.toDataURL('image/webp', 0.82)
  } finally {
    URL.revokeObjectURL(objectUrl)
  }
}

function LogoUpload({ label, value, gameName, category, onChange }) {
  const [error, setError] = useState('')
  async function chooseFile(event) {
    const file = event.target.files?.[0]
    if (!file) return
    try {
      const logoData = await compressLogo(file)
      onChange(logoData)
      setError('')
    } catch (uploadError) {
      setError(uploadError.message || 'Could not read that image.')
    } finally {
      event.target.value = ''
    }
  }

  return <div className="logo-upload-field"><span className="field-label">{label}</span><div className="logo-upload-controls"><GameLogo gameName={gameName} category={category} image={value} /><label className="secondary-button logo-upload-button">{value ? 'Change logo' : 'Upload logo'}<input type="file" accept="image/png,image/jpeg,image/webp" onChange={chooseFile} /></label>{value && <button type="button" className="text-action" onClick={() => { onChange(''); setError('') }}>Remove</button>}</div><span className="field-hint">Optional. If you skip it, NammaArena shows a {gameName} game mark.</span>{error && <span className="form-error">{error}</span>}</div>
}

function PresentCodeModal({ tournament, onClose }) {
  useEffect(() => {
    function handleKeyDown(event) {
      if (event.key === 'Escape') onClose()
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [onClose])

  return <div className="code-modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose() }}><section className="code-modal" role="dialog" aria-modal="true" aria-labelledby="present-code-title"><button className="code-modal-close" type="button" aria-label="Close code window" onClick={onClose}>×</button><span className="eyebrow"><span className="eyebrow-dot" /> PLAYER JOIN CODE</span><h2 id="present-code-title">{tournament.name}</h2><p>Share this code with players so they can find the tournament.</p><strong className="presented-code">{tournament.joinCode}</strong><button className="primary-button code-modal-done" type="button" onClick={onClose}>Done</button></section></div>
}

const emptyForm = { name: '', email: '', password: '', phone: '', whatsappOptIn: false }

function AuthPage({ mode }) {
  const isRegister = mode === 'register'
  const navigate = useNavigate()
  const savedSession = getSession()
  const [form, setForm] = useState(emptyForm)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [verificationEmail, setVerificationEmail] = useState('')
  const [verificationCode, setVerificationCode] = useState('')
  const googleButtonRef = useRef(null)
  const googleClientId = import.meta.env.VITE_GOOGLE_CLIENT_ID

  useEffect(() => {
    if (!googleClientId || verificationEmail) return
    let cancelled = false
    const setupGoogle = () => {
      if (cancelled || !window.google?.accounts?.id || !googleButtonRef.current) return
      window.google.accounts.id.initialize({
        client_id: googleClientId,
        callback: async ({ credential }) => {
          setError('')
          setBusy(true)
          try {
            const result = await apiRequest('/auth/google', { method: 'POST', body: JSON.stringify({ credential }) })
            saveSession(result)
            navigate('/dashboard')
          } catch (requestError) {
            setError(requestError.message)
          } finally {
            setBusy(false)
          }
        },
      })
      googleButtonRef.current.replaceChildren()
      window.google.accounts.id.renderButton(googleButtonRef.current, { theme: 'outline', size: 'large', shape: 'rectangular', text: 'continue_with', width: Math.min(360, googleButtonRef.current.clientWidth || 360) })
    }
    if (window.google?.accounts?.id) setupGoogle()
    else {
      let script = document.querySelector('script[data-google-identity]')
      if (!script) {
        script = document.createElement('script')
        script.src = 'https://accounts.google.com/gsi/client'
        script.async = true
        script.defer = true
        script.dataset.googleIdentity = 'true'
        document.head.appendChild(script)
      }
      script.addEventListener('load', setupGoogle)
    }
    return () => { cancelled = true }
  }, [googleClientId, navigate, verificationEmail])

  // A saved session should win over the login URL when the user reopens a bookmark.
  if (!isRegister && savedSession?.token && savedSession?.user) {
    return <Navigate to="/dashboard" replace />
  }

  async function handleSubmit(event) {
    event.preventDefault()
    setError('')
    if (isRegister && form.name.trim().length < 2) {
      setError('Name must be at least 2 characters.')
      return
    }
    if (isRegister && form.phone.trim() && !/^\+[1-9]\d{7,14}$/.test(form.phone.trim())) {
      setError('Enter a phone number with country code, such as +919876543210.')
      return
    }
    if (isRegister && form.whatsappOptIn && !form.phone.trim()) {
      setError('Add your phone number to receive WhatsApp updates.')
      return
    }
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(form.email.trim())) {
      setError('Enter a valid email address.')
      return
    }
    if (form.password.length < 8) {
      setError('Password must be at least 8 characters.')
      return
    }

    setBusy(true)
    try {
      const result = await apiRequest(`/auth/${isRegister ? 'register' : 'login'}`, {
        method: 'POST',
        body: JSON.stringify(isRegister ? form : { email: form.email, password: form.password }),
      })
      if (isRegister) {
        setVerificationEmail(form.email.trim().toLowerCase())
        return
      }
      saveSession(result)
      navigate('/dashboard')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  async function verifyEmail(event) {
    event.preventDefault()
    setError('')
    setBusy(true)
    try {
      const result = await apiRequest('/auth/verify-email', {
        method: 'POST',
        body: JSON.stringify({ email: verificationEmail, code: verificationCode }),
      })
      saveSession(result)
      navigate('/dashboard')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  async function resendCode() {
    setError('')
    setBusy(true)
    try {
      await apiRequest('/auth/resend-verification', {
        method: 'POST',
        body: JSON.stringify({ email: verificationEmail }),
      })
      setError('A new verification code was sent.')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <main className="auth-layout">
      <section className="auth-main">
        <header className="topbar"><Brand /></header>
        <div className="auth-card-wrap">
          <div className="auth-card">
            <div className="eyebrow"><span className="eyebrow-dot" /> YOUR ARENA STARTS HERE</div>
            <h1>{verificationEmail ? 'Verify your email' : isRegister ? 'Create your account' : 'Welcome back'}</h1>
            <p className="auth-subtitle">
              {verificationEmail ? `Enter the 6-digit code we sent to ${verificationEmail}.` : isRegister ? 'Create one account to play in tournaments and choose organizer mode whenever you need it.' : 'Sign in, then choose whether you want to play or organize today.'}
            </p>

            {verificationEmail ? <form onSubmit={verifyEmail} noValidate>
              <label className="field-label">Verification code
                <input inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" maxLength="6" required value={verificationCode} onChange={(event) => setVerificationCode(event.target.value.replace(/\D/g, '').slice(0, 6))} placeholder="6-digit code" />
              </label>
              {error && <p className={error.startsWith('A new verification') ? 'form-success' : 'form-error'} role="status">{error}</p>}
              <button className="primary-button" type="submit" disabled={busy || verificationCode.length !== 6}>{busy ? 'Please wait…' : 'Verify email'} {!busy && <span aria-hidden="true">↗</span>}</button>
              <p className="switch-auth"><button className="text-action" type="button" onClick={resendCode} disabled={busy}>Send another code</button></p>
            </form> : <form onSubmit={handleSubmit} noValidate>
              {isRegister && <label className="field-label">Full name
                <input autoComplete="name" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="Your name" />
              </label>}
              {isRegister && <label className="field-label">Phone number (optional)
                <input type="tel" autoComplete="tel" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} placeholder="+919876543210" />
                <span className="field-hint">Use the + country code format if you want WhatsApp updates.</span>
              </label>}
              {isRegister && <label className="consent-label"><input type="checkbox" checked={form.whatsappOptIn} onChange={(event) => setForm({ ...form, whatsappOptIn: event.target.checked })} /><span>I agree to receive tournament updates on WhatsApp.</span></label>}
              <label className="field-label">Email address
                <input type="email" autoComplete="email" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} placeholder="you@example.com" />
              </label>
              <label className="field-label">Password
                <input type="password" autoComplete={isRegister ? 'new-password' : 'current-password'} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} placeholder="At least 8 characters" />
              </label>
              {error && <p className="form-error" role="alert">{error}</p>}
              <button className="primary-button" type="submit" disabled={busy}>
                {busy ? 'Please wait…' : isRegister ? 'Create account' : 'Sign in'}
                {!busy && <span aria-hidden="true">↗</span>}
              </button>
            </form>}

            {!verificationEmail && googleClientId && <div className="google-signin">
              <div className="auth-divider"><span />or continue with<span /></div>
              <div ref={googleButtonRef} className="google-button-wrap" />
            </div>}

            <p className="switch-auth">
              {isRegister ? 'Already have an account?' : 'New to NammaArena?'}{' '}
              <Link to={isRegister ? '/login' : '/register'}>{isRegister ? 'Sign in' : 'Create an account'}</Link>
            </p>
            <p className="terms">By continuing, you agree to our <a href="#terms">Terms</a> and <a href="#privacy">Privacy Policy</a>.</p>
          </div>
        </div>
        <footer className="main-footer"><span>© 2026 NammaArena</span><span>Made for every kind of game.</span></footer>
      </section>

      <aside className="auth-aside">
        <div className="aside-glow" />
        <div className="aside-top"><span className="live-pill"><i /> BUILT FOR THE LOVE OF THE GAME</span><span className="aside-index">01 / 03</span></div>
        <div className="aside-content">
          <div className="orbit-art" aria-hidden="true">
            <div className="orbit orbit-one" /><div className="orbit orbit-two" />
            <div className="orbit-core"><ArenaMark size={72} /></div>
            <span className="sport-chip chip-cricket">🏏 <b>CRICKET</b></span>
            <span className="sport-chip chip-esports">⌁ <b>ESPORTS</b></span>
            <span className="sport-chip chip-football">⚽ <b>FOOTBALL</b></span>
          </div>
          <div className="aside-copy">
            <p className="aside-kicker">ONE PLACE. EVERY ARENA.</p>
            <h2>From local grounds<br />to <em>big screens.</em></h2>
            <p>Run tournaments, rally your teams and keep every score in play — whatever the game.</p>
          </div>
          <div className="aside-stats"><div><strong>ALL</strong><span>SPORTS</span></div><div><strong>LIVE</strong><span>UPDATES</span></div><div><strong>ONE</strong><span>COMMUNITY</span></div></div>
        </div>
        <div className="aside-footer"><span>SPORTS <b>·</b> ESPORTS <b>·</b> YOUR ARENA</span><span className="footer-star">✳</span></div>
      </aside>
    </main>
  )
}

const GAME_OPTIONS = {
  sport: ['Cricket', 'Football', 'Kabaddi', 'Volleyball', 'Badminton', 'Chess', 'Carrom', 'Basketball', 'Hockey', 'Tennis'],
  esport: ['BGMI', 'FC Mobile', 'Real Cricket', 'Free Fire', 'Valorant', 'eFootball'],
}

function sportRoles(gameName) {
  const game = (gameName || '').toLowerCase()
  if (game.includes('cricket')) return ['Batter', 'Bowler', 'All-rounder', 'Wicketkeeper']
  if (game.includes('football')) return ['Goalkeeper', 'Defender', 'Midfielder', 'Forward']
  if (game.includes('kabaddi')) return ['Raider', 'Defender', 'All-rounder']
  if (game.includes('volleyball')) return ['Setter', 'Outside hitter', 'Middle blocker', 'Opposite hitter', 'Libero']
  if (game.includes('badminton')) return ['Singles player', 'Doubles player']
  if (game.includes('basketball')) return ['Point guard', 'Shooting guard', 'Small forward', 'Power forward', 'Center']
  if (game.includes('hockey')) return ['Goalkeeper', 'Defender', 'Midfielder', 'Forward']
  if (game.includes('tennis')) return ['Singles player', 'Doubles player']
  return ['Player']
}

function createScoreDefaults(gameName) {
  const normalized = gameName.toLowerCase()
  if (normalized.includes('cricket')) return { unit: 'runs', fields: [{ key: 'runs', label: 'Runs', type: 'number' }, { key: 'wickets', label: 'Wickets', type: 'number' }, { key: 'overs', label: 'Overs', type: 'number' }] }
  if (normalized.includes('football') || normalized.includes('fc mobile') || normalized.includes('efootball')) return { unit: 'goals', fields: [{ key: 'goals', label: 'Goals', type: 'number' }] }
  if (normalized.includes('volleyball') || normalized.includes('badminton') || normalized.includes('tennis')) return { unit: 'sets', fields: [{ key: 'setsWon', label: 'Sets won', type: 'number' }, { key: 'points', label: 'Points', type: 'number' }] }
  if (normalized.includes('chess')) return { unit: 'points', fields: [{ key: 'resultPoints', label: 'Result points', type: 'number' }] }
  if (normalized.includes('bgmi') || normalized.includes('free fire') || normalized.includes('valorant')) return { unit: 'points', fields: [{ key: 'placement', label: 'Placement', type: 'number' }, { key: 'eliminations', label: 'Eliminations', type: 'number' }, { key: 'points', label: 'Match points', type: 'number' }] }
  if (normalized.includes('kabaddi') || normalized.includes('basketball') || normalized.includes('hockey')) return { unit: 'points', fields: [{ key: 'points', label: 'Points', type: 'number' }] }
  return { unit: 'points', fields: [{ key: 'points', label: 'Points', type: 'number' }] }
}

function scoreFieldLabel(field, gameName) {
  return gameName.toLowerCase().includes('bgmi') && ['kills', 'eliminations'].includes(field.key.toLowerCase())
    ? 'Eliminations'
    : field.label
}

function TournamentForm({ onCancel, onCreated }) {
  const [form, setForm] = useState({
    name: '', category: 'sport', gameName: 'Cricket', customGame: '', logoData: '', format: 'league',
    startDate: '', endDate: '', venue: '', maxEntries: 16,
    participationMode: 'team', playingTeamSize: 11, rosterSize: 15,
    scoringConfig: { ...createScoreDefaults('Cricket'), winPoints: 3, drawPoints: 1, lossPoints: 0, tieBreakers: ['points', 'scoreDifference', 'scoreFor'] },
  })
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isCustomGame = form.gameName === '__custom__'
  const gameOptions = GAME_OPTIONS[form.category]

  function updateGame(category, gameName) {
    const nextGame = gameName === '__custom__' ? '' : gameName
    setForm((current) => ({
      ...current,
      category,
      gameName: nextGame || '__custom__',
      customGame: '',
      scoringConfig: { ...createScoreDefaults(nextGame || ''), winPoints: 3, drawPoints: 1, lossPoints: 0, tieBreakers: ['points', 'scoreDifference', 'scoreFor'] },
    }))
  }

  function updateScoreField(index, key, value) {
    setForm((current) => ({
      ...current,
      scoringConfig: {
        ...current.scoringConfig,
        fields: current.scoringConfig.fields.map((field, fieldIndex) => fieldIndex === index ? { ...field, [key]: value, ...(key === 'label' ? { key: value.trim().replace(/[^a-zA-Z0-9]+/g, '_').replace(/^_|_$/g, '').toLowerCase() || `field_${fieldIndex + 1}` } : {}) } : field),
      },
    }))
  }

  async function submit(event) {
    event.preventDefault()
    setError('')
    const gameName = isCustomGame ? form.customGame.trim() : form.gameName
    if (!gameName) return setError('Enter a sport or game name.')
    if (form.endDate < form.startDate) return setError('End date must be on or after the start date.')
    setBusy(true)
    try {
      const result = await apiRequest('/tournaments', {
        method: 'POST',
        body: JSON.stringify({
          name: form.name,
          category: form.category,
          gameName,
          logoData: form.logoData,
          format: form.format,
          participationMode: form.participationMode,
          playingTeamSize: form.participationMode === 'solo' ? 1 : Number(form.playingTeamSize),
          rosterSize: form.participationMode === 'solo' ? 1 : Number(form.rosterSize),
          startDate: form.startDate,
          endDate: form.endDate,
          venue: form.venue,
          maxEntries: Number(form.maxEntries),
          scoringConfig: form.scoringConfig,
        }),
      })
      onCreated(result.tournament)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return <section className="create-panel">
    <button className="back-link" type="button" onClick={onCancel}>← Back to tournaments</button>
    <div className="create-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> NEW TOURNAMENT</span><h1>Set up your arena</h1><p>Choose your game and rules. You can open registration after creating it.</p></div><span className="step-marker">01 <i>/</i> 01</span></div>
    <form className="tournament-form" onSubmit={submit}>
      <div className="form-section"><div className="form-section-title"><span>01</span><div><h2>Basics</h2><p>Give your tournament a name and choose a game.</p></div></div>
        <div className="form-grid"><label className="field-label field-span-two">Tournament name<input required minLength="3" maxLength="100" value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} placeholder="e.g. Summer Arena Cup" /></label>
          <label className="field-label">Category<select value={form.category} onChange={(event) => updateGame(event.target.value, GAME_OPTIONS[event.target.value][0])}><option value="sport">Sport</option><option value="esport">Esport</option></select></label>
          <label className="field-label">Sport or game<select value={isCustomGame ? '__custom__' : form.gameName} onChange={(event) => updateGame(form.category, event.target.value)}>{gameOptions.map((game) => <option key={game} value={game}>{game}</option>)}<option value="__custom__">Other / add a game</option></select></label>
          {isCustomGame && <label className="field-label field-span-two">Custom sport or game name<input required minLength="2" maxLength="60" value={form.customGame} onChange={(event) => setForm({ ...form, customGame: event.target.value })} placeholder="Enter any sport or esports title" /></label>}
          <LogoUpload label="Tournament logo" value={form.logoData} gameName={isCustomGame ? form.customGame || 'Custom game' : form.gameName} category={form.category} onChange={(logoData) => setForm({ ...form, logoData })} />
          <label className="field-label">Tournament format<select value={form.format} onChange={(event) => setForm({ ...form, format: event.target.value })}><option value="league">League</option><option value="knockout">Knockout</option></select></label>
          <label className="field-label">Entry type<select value={form.participationMode} onChange={(event) => setForm({ ...form, participationMode: event.target.value })}><option value="team">Team tournament</option><option value="solo">Solo tournament</option></select><span className="field-hint">You choose whether players register as teams or individually.</span></label>
          {form.participationMode === 'team' && <>
            <label className="field-label">Playing team size<input type="number" min="2" max="30" required value={form.playingTeamSize} onChange={(event) => setForm({ ...form, playingTeamSize: event.target.value === '' ? '' : Number(event.target.value) })} placeholder="e.g. 11 for cricket, 5 for basketball" /><span className="field-hint">Players on the field at one time. Set the number you want for this game.</span></label>
            <label className="field-label">Full roster / squad size<input type="number" min={form.playingTeamSize || 2} max="50" required value={form.rosterSize} onChange={(event) => setForm({ ...form, rosterSize: event.target.value === '' ? '' : Number(event.target.value) })} placeholder="e.g. 15 for cricket" /><span className="field-hint">Includes the captain and substitutes. Must be at least the playing team size.</span></label>
          </>}
          <label className="field-label">Maximum {form.participationMode === 'team' ? 'teams' : 'players'}<input type="number" min="2" max="512" required value={form.maxEntries} onChange={(event) => setForm({ ...form, maxEntries: event.target.value })} /></label>
        </div>
      </div>
      <div className="form-section"><div className="form-section-title"><span>02</span><div><h2>When and where</h2><p>Set the dates and venue for your tournament.</p></div></div>
        <div className="form-grid"><label className="field-label">Start date<input type="date" required value={form.startDate} onChange={(event) => setForm({ ...form, startDate: event.target.value })} /></label><label className="field-label">End date<input type="date" required min={form.startDate || undefined} value={form.endDate} onChange={(event) => setForm({ ...form, endDate: event.target.value })} /></label><label className="field-label field-span-two">Venue<input required minLength="2" maxLength="120" value={form.venue} onChange={(event) => setForm({ ...form, venue: event.target.value })} placeholder="Venue name or online" /></label></div>
      </div>
      <div className="form-section"><div className="form-section-title"><span>03</span><div><h2>Scoring rules</h2><p>These settings make each sport or game configurable.</p></div></div>
        <div className="form-grid"><label className="field-label">Main score unit<input required minLength="2" maxLength="30" value={form.scoringConfig.unit} onChange={(event) => setForm({ ...form, scoringConfig: { ...form.scoringConfig, unit: event.target.value } })} placeholder="runs, goals, points, sets…" /></label><div className="field-label">Score fields<div className="score-fields">{form.scoringConfig.fields.map((field, index) => <div className="score-field-row" key={`${field.key}-${index}`}><input aria-label={`Score field ${index + 1}`} value={field.label} onChange={(event) => updateScoreField(index, 'label', event.target.value)} /><select aria-label="Score field type" value={field.type} onChange={(event) => updateScoreField(index, 'type', event.target.value)}><option value="number">Number</option><option value="text">Text</option></select><button type="button" className="remove-field" aria-label="Remove score field" disabled={form.scoringConfig.fields.length === 1} onClick={() => setForm({ ...form, scoringConfig: { ...form.scoringConfig, fields: form.scoringConfig.fields.filter((_, fieldIndex) => fieldIndex !== index) } })}>×</button></div>)}<button type="button" className="add-field" disabled={form.scoringConfig.fields.length >= 12} onClick={() => setForm({ ...form, scoringConfig: { ...form.scoringConfig, fields: [...form.scoringConfig.fields, { key: `field_${form.scoringConfig.fields.length + 1}`, label: '', type: 'number' }] } })}>+ Add score field</button></div></div>
          {form.format === 'league' && <><label className="field-label">Win points<input type="number" min="0" max="100" required value={form.scoringConfig.winPoints} onChange={(event) => setForm({ ...form, scoringConfig: { ...form.scoringConfig, winPoints: Number(event.target.value) } })} /></label><label className="field-label">Draw points<input type="number" min="0" max="100" required value={form.scoringConfig.drawPoints} onChange={(event) => setForm({ ...form, scoringConfig: { ...form.scoringConfig, drawPoints: Number(event.target.value) } })} /></label><label className="field-label">Loss points<input type="number" min="0" max="100" required value={form.scoringConfig.lossPoints} onChange={(event) => setForm({ ...form, scoringConfig: { ...form.scoringConfig, lossPoints: Number(event.target.value) } })} /></label><fieldset className="tie-breaker-field field-span-two"><legend>Tie-breakers</legend><div className="tie-breaker-options">{[['points', 'Points'], ['scoreDifference', 'Score difference'], ['scoreFor', 'Score for'], ['wins', 'Wins'], ['headToHead', 'Head-to-head']].map(([value, label]) => <label key={value}><input type="checkbox" checked={form.scoringConfig.tieBreakers.includes(value)} onChange={(event) => setForm({ ...form, scoringConfig: { ...form.scoringConfig, tieBreakers: event.target.checked ? [...form.scoringConfig.tieBreakers, value] : form.scoringConfig.tieBreakers.filter((item) => item !== value) } })} /><span>{label}</span></label>)}</div></fieldset></>}
        </div>
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="form-actions"><button className="secondary-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Create tournament'} {!busy && <span aria-hidden="true">↗</span>}</button></div>
    </form>
  </section>
}

function OrganizerWorkspace({ user, signOut, onSwitchMode }) {
  const [tournaments, setTournaments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [creating, setCreating] = useState(false)
  const [reviewing, setReviewing] = useState(null)
  const [viewingTournament, setViewingTournament] = useState(null)
  const [presentingCode, setPresentingCode] = useState(null)
  const [busyId, setBusyId] = useState('')

  useEffect(() => {
    apiRequest('/tournaments/mine').then((data) => setTournaments(data.tournaments)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [])

  function onCreated(tournament) {
    setTournaments((current) => [tournament, ...current])
    setCreating(false)
    setError('')
  }

  async function changeRegistration(tournament) {
    const nextStatus = tournament.status === 'registration_open' ? 'draft' : 'registration_open'
    setBusyId(tournament.id)
    setError('')
    try {
      const result = await apiRequest(`/tournaments/${tournament.id}/registration-status`, {
        method: 'PATCH',
        body: JSON.stringify({ status: nextStatus }),
      })
      setTournaments((current) => current.map((item) => item.id === tournament.id
        ? { ...result.tournament, joinCode: result.tournament.joinCode || item.joinCode }
        : item))
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  async function deleteTournament(tournament) {
    const confirmed = window.confirm(`Permanently delete “${tournament.name}”, all registrations, fixtures, and score history? This cannot be undone.`)
    if (!confirmed) return
    setBusyId(tournament.id)
    setError('')
    try {
      await apiRequest(`/tournaments/${tournament.id}`, { method: 'DELETE' })
      setTournaments((current) => current.filter((item) => item.id !== tournament.id))
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  async function generateFixtures(tournament) {
    setBusyId(tournament.id)
    setError('')
    try {
      await apiRequest(`/tournaments/${tournament.id}/fixtures/generate`, { method: 'POST', body: JSON.stringify({}) })
      const updated = { ...tournament, status: 'in_progress', fixturesGenerated: true }
      setTournaments((current) => current.map((item) => item.id === tournament.id ? updated : item))
      setViewingTournament(updated)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  return <main className="workspace-page">
    <header className="workspace-header"><Brand compact to="/dashboard" /><div className="workspace-user"><span className="user-avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="user-name">{user.name}<small>Organizer mode</small></span><button className="mode-switch-button" onClick={onSwitchMode}>Switch mode</button><button className="signout-button" onClick={signOut}>Sign out</button></div></header>
    <div className="workspace-content">
      {creating ? <TournamentForm onCancel={() => setCreating(false)} onCreated={onCreated} /> : reviewing ? <EntryReview tournament={reviewing} onBack={() => setReviewing(null)} /> : viewingTournament ? <TournamentMatchesPage tournamentId={viewingTournament.id} canScore onBack={() => setViewingTournament(null)} /> : <>
        <section className="workspace-intro"><div><span className="eyebrow"><span className="eyebrow-dot" /> ORGANIZER WORKSPACE</span><h1>Your tournaments</h1><p>Set up a tournament and bring every kind of game into the arena.</p></div><button className="primary-button create-button" onClick={() => setCreating(true)}><span className="button-plus">+</span> Create tournament</button></section>
        <div className="workspace-stats"><div><span>ALL TOURNAMENTS</span><strong>{tournaments.length}</strong></div><div><span>DRAFTS</span><strong>{tournaments.filter((item) => item.status === 'draft').length}</strong></div><div><span>SPORTS + ESPORTS</span><strong>{new Set(tournaments.map((item) => item.category)).size || 0}</strong></div></div>
        {error && <p className="form-error workspace-error" role="alert">{error}</p>}
        {loading ? <div className="empty-state"><span className="loading-ring" />Loading tournaments…</div> : tournaments.length ? <div className="tournament-grid">{tournaments.map((item) => <article className="tournament-card" key={item.id}><div className="tournament-card-heading"><GameLogo gameName={item.gameName} category={item.category} image={item.logoData} /><div className="tournament-card-top"><span className={`category-tag ${item.category}`}>{item.category === 'sport' ? 'SPORT' : 'ESPORT'}</span><span className={`status-tag ${item.status}`}>{item.status.replace('_', ' ')}</span></div></div><h2>{item.name}</h2><p className="tournament-game">{item.gameName} <span>·</span> {item.format}</p><div className="tournament-meta"><span>◷ {new Date(item.startDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</span><span>⌖ {item.venue}</span><span>{item.participationMode === 'solo' ? 'Solo tournament' : `Playing ${item.playingTeamSize} · Squad ${item.rosterSize}`}</span></div><div className="join-code-display"><div><span>PLAYER JOIN CODE</span><strong>{item.joinCode || 'Code unavailable'}</strong></div><button className="present-code-button" type="button" disabled={!item.joinCode} onClick={() => setPresentingCode(item)}>Present code</button></div><div className="tournament-card-bottom"><span>{item.reservedEntries || 0} / {item.maxEntries} entries</span><span>Score: {item.scoringConfig.unit}</span></div><div className="tournament-actions"><button className="text-action" onClick={() => setReviewing(item)}>Review entries</button><button className="delete-button" type="button" disabled={busyId === item.id} onClick={() => deleteTournament(item)}>{busyId === item.id ? 'Deleting…' : 'Delete tournament'}</button>{item.fixturesGenerated ? <button className="secondary-button" onClick={() => setViewingTournament(item)}>View matches</button> : <><button className="secondary-button" disabled={busyId === item.id || item.status === 'registration_open'} onClick={() => generateFixtures(item)}>{busyId === item.id ? 'Generating…' : 'Generate fixtures'}</button>{['draft', 'registration_open'].includes(item.status) && <button className="secondary-button" disabled={busyId === item.id} onClick={() => changeRegistration(item)}>{busyId === item.id ? 'Saving…' : item.status === 'registration_open' ? 'Close registration' : 'Open registration'}</button>}</>}</div></article>)}</div> : <section className="empty-state"><div className="empty-mark"><ArenaMark size={42} /></div><span className="eyebrow">YOUR NEXT CHAMPION STARTS HERE</span><h2>No tournaments yet</h2><p>Create your first sports or esports tournament. Set scoring rules that fit the game.</p><button className="secondary-button" onClick={() => setCreating(true)}>Create your first tournament <span>↗</span></button></section>}
      </>}
    </div>
    {presentingCode && <PresentCodeModal tournament={presentingCode} onClose={() => setPresentingCode(null)} />}
  </main>
}

function EntryReview({ tournament, onBack }) {
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [busyId, setBusyId] = useState('')
  const [editingEntryId, setEditingEntryId] = useState('')

  useEffect(() => {
    apiRequest(`/entries/tournament/${tournament.id}`).then((data) => setEntries(data.entries)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [tournament.id])

  async function review(entry, status) {
    setBusyId(entry.id)
    setError('')
    setNotice('')
    try {
      const result = await apiRequest(`/entries/${entry.id}/review`, { method: 'PATCH', body: JSON.stringify({ status }) })
      setEntries((current) => current.map((item) => item.id === entry.id ? result.entry : item))
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  async function resendNotification(entry) {
    setBusyId(entry.id)
    setError('')
    setNotice('')
    try {
      const result = await apiRequest(`/entries/${entry.id}/resend-notification`, { method: 'POST' })
      const acceptedChannels = (result.notifications || []).filter((item) => item.status === 'accepted').map((item) => item.channel)
      const recipient = entry.captain?.name || 'the captain'
      if (acceptedChannels.includes('email')) {
        setNotice(`Gmail accepted the notification for delivery to ${recipient}. Check Inbox, Spam, and Promotions; this does not confirm it reached the inbox.${acceptedChannels.includes('whatsapp') ? ' WhatsApp also accepted the notification.' : ''}`)
      } else if (acceptedChannels.includes('whatsapp')) {
        setNotice(`WhatsApp accepted the notification for ${recipient}.`)
      } else {
        setError('No notification was accepted for delivery. Please try again or check the recipient contact details.')
      }
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  async function removeApprovedEntry(entry) {
    const confirmed = window.confirm(`Remove “${entry.name}” from ${tournament.name}? Their approved registration will be deleted and the entry slot released.`)
    if (!confirmed) return
    setBusyId(entry.id)
    setError('')
    setNotice('')
    try {
      await apiRequest(`/entries/${entry.id}`, { method: 'DELETE' })
      setEntries((current) => current.filter((item) => item.id !== entry.id))
      setNotice(`${entry.name} was removed from the tournament.`)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  async function saveRoster(entry, members, teamLogoData) {
    setBusyId(entry.id)
    setError('')
    try {
      const result = await apiRequest(`/entries/${entry.id}/roster`, { method: 'PATCH', body: JSON.stringify({ members, teamLogoData }) })
      setEntries((current) => current.map((item) => item.id === entry.id ? result.entry : item))
      setEditingEntryId('')
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusyId('')
    }
  }

  return <section className="review-panel"><button className="back-link" type="button" onClick={onBack}>← Back to tournaments</button><div className="create-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> REGISTRATION REVIEW</span><h1>{tournament.name}</h1><p>Review team and solo player requests for {tournament.gameName}.</p></div><span className={`status-tag ${tournament.status}`}>{tournament.status.replace('_', ' ')}</span></div>{error && <p className="form-error workspace-error" role="alert">{error}</p>}{notice && <p className="form-success" role="status">{notice}</p>}{loading ? <div className="empty-state"><span className="loading-ring" />Loading entries…</div> : entries.length ? <div className="entry-list">{entries.map((entry) => <article className="entry-card" key={entry.id}><div className="entry-main">{entry.entryType === 'team' ? <GameLogo gameName={tournament.gameName} category={tournament.category} image={entry.teamLogoData} className="entry-team-logo" /> : <span className="entry-avatar">{entry.name.slice(0, 1).toUpperCase()}</span>}<div><h2>{entry.name}</h2><p>{entry.entryType === 'team' ? `Team · playing ${tournament.playingTeamSize}, squad ${tournament.rosterSize} · managed by ${entry.captain?.name || 'Player'}${entry.captain?.email ? ` (${entry.captain.email})` : ''}` : `Solo player · registered by ${entry.captain?.name || 'Player'}${entry.captain?.email ? ` (${entry.captain.email})` : ''}`}</p><small>{entry.entryType === 'team' ? `Team manager: ${entry.captain?.name || 'Player'} · Squad: ${entry.members.map((member) => `${member.name}${member.teamDesignation && member.teamDesignation !== 'player' ? ` (${member.teamDesignation === 'vice_captain' ? 'Vice-captain' : 'Captain'})` : ''}${member.role ? ` · ${member.role}` : ''}${member.gamePlayerName ? ` · ${member.gamePlayerName}` : ''}${member.gamePlayerId ? ` · ID ${member.gamePlayerId}` : ''}`).join(', ')}` : `${entry.playerRole || entry.gamePlayerName || 'Player'}${entry.gamePlayerId ? ` · ID ${entry.gamePlayerId}` : ''}`}</small></div></div><div className="entry-review-actions"><span className={`status-tag ${entry.status}`}>{entry.status}</span>{entry.status === 'pending' ? <><button className="approve-button" disabled={busyId === entry.id} onClick={() => review(entry, 'approved')}>Approve</button><button className="reject-button" disabled={busyId === entry.id} onClick={() => review(entry, 'rejected')}>Reject</button></> : <button className="secondary-button" disabled={busyId === entry.id} onClick={() => resendNotification(entry)}>{busyId === entry.id ? 'Sending…' : 'Resend notification'}</button>}{entry.status === 'approved' && !tournament.fixturesGenerated && <button className="remove-entry-button" type="button" disabled={busyId === entry.id} onClick={() => removeApprovedEntry(entry)}>{busyId === entry.id ? 'Removing…' : entry.entryType === 'team' ? 'Remove team' : 'Remove player'}</button>}{entry.entryType === 'team' && entry.status !== 'rejected' && tournament.status !== 'completed' && <button className="secondary-button" disabled={busyId === entry.id} onClick={() => { setError(''); setEditingEntryId(editingEntryId === entry.id ? '' : entry.id) }}>{editingEntryId === entry.id ? 'Close editor' : 'Edit roster'}</button>}</div>{editingEntryId === entry.id && <RosterEditor entry={entry} tournament={tournament} rosterSize={tournament.rosterSize} captainName={entry.captain?.name || 'Manager'} busy={busyId === entry.id} error={error} onCancel={() => setEditingEntryId('')} onSave={(members, teamLogoData) => saveRoster(entry, members, teamLogoData)} />}</article>)}</div> : <div className="empty-state entry-empty"><div className="empty-mark"><ArenaMark size={42} /></div><span className="eyebrow">NO REQUESTS YET</span><h2>Waiting for players</h2><p>New team and solo player registrations will show up here for review.</p></div>}</section>
}

function PlayerEntryForm({ tournament, captainName, onCancel, onSubmit, busy, error }) {
  const isTeamTournament = tournament.participationMode === 'team'
  const playingTeamSize = tournament.playingTeamSize || 1
  const rosterSize = tournament.rosterSize || playingTeamSize
  const isEsport = tournament.category === 'esport'
  const entryType = isTeamTournament ? 'team' : 'solo'
  const [teamLogoData, setTeamLogoData] = useState('')
  const [name, setName] = useState('')
  const [playerRole, setPlayerRole] = useState('')
  const [gamePlayerName, setGamePlayerName] = useState('')
  const [gamePlayerId, setGamePlayerId] = useState('')
  const [members, setMembers] = useState(() => Array.from({ length: isTeamTournament ? rosterSize : 0 }, () => ({ name: '', role: '', teamDesignation: 'player', gamePlayerName: '', gamePlayerId: '' })))
  const roles = sportRoles(tournament.gameName)
  const leadershipValid = members.filter((member) => member.teamDesignation === 'captain').length === 1 && members.filter((member) => member.teamDesignation === 'vice_captain').length === 1

  function submit(event) {
    event.preventDefault()
    const cleanMembers = members.map((member) => ({
      name: member.name.trim(),
      ...(member.role.trim() ? { role: member.role.trim() } : {}),
      ...(isTeamTournament ? { teamDesignation: member.teamDesignation } : {}),
      ...(member.gamePlayerName.trim() ? { gamePlayerName: member.gamePlayerName.trim() } : {}),
      ...(member.gamePlayerId.trim() ? { gamePlayerId: member.gamePlayerId.trim() } : {}),
    }))
    onSubmit({
      entryType,
      name,
      ...(isTeamTournament ? { teamLogoData } : {}),
      ...(!isTeamTournament && isEsport ? { gamePlayerName, gamePlayerId } : {}),
      ...(!isTeamTournament && !isEsport ? { playerRole } : {}),
      members: cleanMembers,
    })
  }

  return <section className="application-panel"><button type="button" className="back-link" onClick={onCancel}>← Back to tournament code</button><div className="create-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> JOIN TOURNAMENT</span><h1>{tournament.name}</h1><p>{tournament.gameName} · {tournament.format} · {tournament.venue}</p></div></div><form className="application-form" onSubmit={submit}>
    <p className="team-size-note">{isTeamTournament ? `${playingTeamSize} players play at once. Enter all ${rosterSize} players in the squad. Your account is the team manager.` : 'This tournament accepts solo player registrations.'}</p>
    <label className="field-label">{isTeamTournament ? 'Team name' : 'Player name'}<input required minLength="2" maxLength="80" value={name} onChange={(event) => setName(event.target.value)} placeholder={isTeamTournament ? 'Enter your team name' : 'Enter player name'} /></label>
    {isTeamTournament && <LogoUpload label="Team logo" value={teamLogoData} gameName={tournament.gameName} category={tournament.category} onChange={setTeamLogoData} />}
    {!isTeamTournament && <><div className="captain-roster-card"><span>PLAYER DETAILS</span><strong>{captainName}</strong></div>{isEsport ? <div className="player-game-id-fields"><label className="field-label">In-game name<input required minLength="2" maxLength="80" value={gamePlayerName} onChange={(event) => setGamePlayerName(event.target.value)} placeholder={`Your ${tournament.gameName} name`} /></label><label className="field-label">Game ID<input required minLength="1" maxLength="80" value={gamePlayerId} onChange={(event) => setGamePlayerId(event.target.value)} placeholder="Enter your game ID" /></label></div> : <label className="field-label">Your role<select required value={playerRole} onChange={(event) => setPlayerRole(event.target.value)}><option value="">Choose your role</option>{roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></label>}</>}
    {isTeamTournament && <><div className="captain-roster-card"><span>TEAM MANAGER</span><strong>{captainName}</strong><small>You manage this team registration. Add the full playing squad below.</small></div><div className="roster-player-list"><div className="roster-player-list-heading"><strong>Team squad</strong><span>{rosterSize} players · captain and vice-captain required</span></div>{members.map((member, index) => <div className="roster-player-fields" key={index}><strong>Player {index + 1}</strong><label className="field-label">Player name<input required minLength="2" maxLength="80" value={member.name} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} placeholder={`Team player ${index + 1}`} /></label><label className="field-label">Team position<select required value={member.teamDesignation} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, teamDesignation: event.target.value } : item))}><option value="player">Player</option><option value="captain">Captain</option><option value="vice_captain">Vice-captain</option></select></label>{isEsport ? <div className="player-game-id-fields"><label className="field-label">In-game name<input required minLength="2" maxLength="80" value={member.gamePlayerName} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, gamePlayerName: event.target.value } : item))} /></label><label className="field-label">Game ID<input required minLength="1" maxLength="80" value={member.gamePlayerId} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, gamePlayerId: event.target.value } : item))} /></label></div> : <label className="field-label">Sport role<select required value={member.role} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))}><option value="">Choose role</option>{roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></label>}</div>)}</div></>}
    {error && <p className="form-error" role="alert">{error}</p>}<div className="form-actions"><button className="secondary-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={busy || (isTeamTournament && !leadershipValid)}>{busy ? 'Submitting…' : 'Submit registration'} {!busy && <span aria-hidden="true">↗</span>}</button></div></form></section>
}

function RosterEditor({ entry, tournament, rosterSize, captainName, busy, error, onCancel, onSave }) {
  const isEsport = tournament?.category === 'esport'
  const isLegacyRoster = entry.members.length === rosterSize - 1
  const expectedMemberCount = isLegacyRoster ? rosterSize - 1 : rosterSize
  const roles = sportRoles(tournament?.gameName)
  const [teamLogoData, setTeamLogoData] = useState(entry.teamLogoData || '')
  const [members, setMembers] = useState(() => entry.members.map((member) => ({ role: '', teamDesignation: 'player', gamePlayerName: '', gamePlayerId: '', ...member })))

  function submit(event) {
    event.preventDefault()
    const leadership = members.map((member) => member.teamDesignation)
    const hasLeadership = isLegacyRoster || (leadership.filter((value) => value === 'captain').length === 1 && leadership.filter((value) => value === 'vice_captain').length === 1)
    if (members.length === expectedMemberCount && hasLeadership && members.every((member) => member.name.trim() && (isEsport ? member.gamePlayerName.trim() && member.gamePlayerId.trim() : member.role.trim()))) {
      onSave(members.map((member) => ({ name: member.name.trim(), ...(!isLegacyRoster ? { teamDesignation: member.teamDesignation } : {}), ...(isEsport ? { gamePlayerName: member.gamePlayerName.trim(), gamePlayerId: member.gamePlayerId.trim() } : { role: member.role.trim() }) })), teamLogoData)
    }
  }

  return <form className="roster-editor" onSubmit={submit}>
    <div className="captain-roster-card"><span>TEAM MANAGER</span><strong>{captainName}</strong><small>The manager can update this squad. {isLegacyRoster ? 'This older registration includes the manager as a player.' : 'Captain and vice-captain are selected from the player list.'}</small></div>
    <p className="field-hint">Exactly {expectedMemberCount} player names. Replace absent players and keep one captain and one vice-captain selected.</p>
    <LogoUpload label="Team logo" value={teamLogoData} gameName={tournament?.gameName} category={tournament?.category} onChange={setTeamLogoData} />
    <div className="roster-player-list">{members.map((member, index) => <div className="roster-player-fields" key={index}><strong>Player {index + 1}</strong><label className="field-label">Player name<input required minLength="2" maxLength="80" value={member.name} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, name: event.target.value } : item))} /></label>{!isLegacyRoster && <label className="field-label">Team position<select required value={member.teamDesignation} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, teamDesignation: event.target.value } : item))}><option value="player">Player</option><option value="captain">Captain</option><option value="vice_captain">Vice-captain</option></select></label>}{isEsport ? <div className="player-game-id-fields"><label className="field-label">In-game name<input required minLength="2" maxLength="80" value={member.gamePlayerName} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, gamePlayerName: event.target.value } : item))} /></label><label className="field-label">Game ID<input required minLength="1" maxLength="80" value={member.gamePlayerId} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, gamePlayerId: event.target.value } : item))} /></label></div> : <label className="field-label">Sport role<select required value={member.role} onChange={(event) => setMembers((current) => current.map((item, itemIndex) => itemIndex === index ? { ...item, role: event.target.value } : item))}><option value="">Choose role</option>{roles.map((role) => <option key={role} value={role}>{role}</option>)}</select></label>}</div>)}</div>
    {error && <p className="form-error" role="alert">{error}</p>}
    <div className="form-actions"><button className="secondary-button" type="button" onClick={onCancel}>Cancel</button><button className="primary-button" type="submit" disabled={busy || members.length !== expectedMemberCount || (!isLegacyRoster && (members.filter((member) => member.teamDesignation === 'captain').length !== 1 || members.filter((member) => member.teamDesignation === 'vice_captain').length !== 1)) || members.some((member) => !member.name.trim() || (isEsport ? !member.gamePlayerName.trim() || !member.gamePlayerId.trim() : !member.role.trim()))}>{busy ? 'Saving…' : 'Save roster'}</button></div>
  </form>
}

function formatCricketBall(payload) {
  const total = payload.runsOffBat + payload.extraRuns
  const extrasLabel = payload.extraType === 'none' ? '' : ` ${payload.extraRuns} ${payload.extraType.replace('_', ' ')}`
  const wicketLabel = payload.wicket ? ` · WICKET (${payload.wicketType.replace('_', ' ')})` : ''
  return `${payload.over}.${payload.ballInOver} · ${total} run${total === 1 ? '' : 's'}${extrasLabel}${wicketLabel}`
}

function MatchMonitor({ match, tournament, canScore, onUpdated, onRefresh }) {
  const [scoreA, setScoreA] = useState({})
  const [scoreB, setScoreB] = useState({})
  const [innings, setInnings] = useState(1)
  const [battingSide, setBattingSide] = useState('entryA')
  const [batter, setBatter] = useState('')
  const [bowler, setBowler] = useState('')
  const [runsOffBat, setRunsOffBat] = useState(0)
  const [extraType, setExtraType] = useState('none')
  const [extraRuns, setExtraRuns] = useState(0)
  const [wicket, setWicket] = useState(false)
  const [wicketType, setWicketType] = useState('bowled')
  const [dismissedPlayer, setDismissedPlayer] = useState('')
  const [winner, setWinner] = useState('entryA')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const isCricket = tournament.gameName.toLowerCase().includes('cricket')

  async function sendScore(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    const completeScoreA = Object.fromEntries(tournament.scoringConfig.fields.map((field) => [field.key, scoreA[field.key] ?? match.scoreA?.[field.key] ?? (field.type === 'number' ? 0 : '')]))
    const completeScoreB = Object.fromEntries(tournament.scoringConfig.fields.map((field) => [field.key, scoreB[field.key] ?? match.scoreB?.[field.key] ?? (field.type === 'number' ? 0 : '')]))
    const payload = isCricket
      ? { eventType: 'cricket_ball', expectedVersion: match.scoreVersion, innings, battingSide, batter, bowler, runsOffBat: Number(runsOffBat), extraType, extraRuns: Number(extraRuns), wicket, wicketType: wicket ? wicketType : null, dismissedPlayer: wicket ? dismissedPlayer : '' }
      : { eventType: 'score_update', expectedVersion: match.scoreVersion, scoreA: completeScoreA, scoreB: completeScoreB }
    try {
      const result = await apiRequest(`/matches/${match.id}/score-events`, { method: 'POST', body: JSON.stringify(payload) })
      onUpdated(result.match)
      if (isCricket) {
        setRunsOffBat(0)
        setExtraType('none')
        setExtraRuns(0)
        setWicket(false)
        setDismissedPlayer('')
      }
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  async function completeMatch(event) {
    event.preventDefault()
    setBusy(true)
    setError('')
    try {
      const isTieBreak = tournament.format === 'knockout' && match.status === 'completed' && match.resultOutcome === 'draw'
      const result = await apiRequest(`/matches/${match.id}/result`, { method: 'PATCH', body: JSON.stringify(isTieBreak ? { winner } : {}) })
      onUpdated(result.match)
      await onRefresh()
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const entryAInnings = match.cricketState?.find((item) => item.battingSide === 'entryA')
  const entryBInnings = match.cricketState?.find((item) => item.battingSide === 'entryB')

  return <section className="match-monitor"><div className="match-monitor-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> {match.status === 'live' ? 'LIVE MATCH' : match.status === 'completed' ? 'FINAL RESULT' : 'MATCH CENTRE'}</span><h2>Match {match.matchNumber} <small>· Round {match.roundNumber}</small></h2></div><span className={`status-tag ${match.status}`}>{match.status}</span></div><div className="live-scoreboard"><div className="score-side"><span>{match.entryA?.name || 'Bye'}</span>{isCricket ? <><strong>{entryAInnings ? `${entryAInnings.runs}/${entryAInnings.wickets}` : '—'}</strong><small>{entryAInnings ? `${entryAInnings.overs} overs` : 'Yet to bat'}</small></> : <strong>{Object.values(match.scoreA || {}).filter((value) => typeof value === 'number').at(-1) ?? '—'}</strong>}</div><span className="score-divider">VS</span><div className="score-side"><span>{match.entryB?.name || (match.resultOutcome === 'bye' ? 'BYE' : 'TBD')}</span>{isCricket ? <><strong>{entryBInnings ? `${entryBInnings.runs}/${entryBInnings.wickets}` : '—'}</strong><small>{entryBInnings ? `${entryBInnings.overs} overs` : 'Yet to bat'}</small></> : <strong>{Object.values(match.scoreB || {}).filter((value) => typeof value === 'number').at(-1) ?? '—'}</strong>}</div></div>
    {!isCricket && <div className="generic-score-details">{tournament.scoringConfig.fields.map((field) => <div key={field.key}><span>{scoreFieldLabel(field, tournament.gameName)}</span><strong>{String(match.scoreA?.[field.key] ?? '—')} <i>·</i> {String(match.scoreB?.[field.key] ?? '—')}</strong></div>)}</div>}
    {isCricket && match.cricketState?.length > 0 && <div className="innings-strip">{match.cricketState.map((state) => <button type="button" className={innings === state.innings ? 'active' : ''} key={state.innings} onClick={() => setInnings(state.innings)}>INNINGS {state.innings} <strong>{state.runs}/{state.wickets}</strong><span>{state.overs} overs</span></button>)}</div>}
    {canScore && match.status !== 'completed' && <form className="score-entry-form" onSubmit={sendScore}><div className="score-entry-title"><h3>{isCricket ? 'Add a delivery' : 'Update score'}</h3><span>Score version {match.scoreVersion}</span></div>{isCricket ? <><div className="score-input-grid"><label className="field-label">Innings<select value={innings} onChange={(event) => setInnings(Number(event.target.value))}><option value={1}>Innings 1</option><option value={2}>Innings 2</option></select></label><label className="field-label">Batting side<select value={battingSide} onChange={(event) => setBattingSide(event.target.value)}><option value="entryA">{match.entryA?.name || 'Side A'}</option><option value="entryB">{match.entryB?.name || 'Side B'}</option></select></label><label className="field-label">Batter<input required minLength="2" value={batter} onChange={(event) => setBatter(event.target.value)} placeholder="Striker" /></label><label className="field-label">Bowler<input required minLength="2" value={bowler} onChange={(event) => setBowler(event.target.value)} placeholder="Bowler" /></label><label className="field-label">Runs off bat<input type="number" min="0" max="6" value={runsOffBat} onChange={(event) => setRunsOffBat(event.target.value)} /></label><label className="field-label">Extras<select value={extraType} onChange={(event) => { setExtraType(event.target.value); setExtraRuns(event.target.value === 'wide' || event.target.value === 'no_ball' ? 1 : 0) }}><option value="none">None</option><option value="wide">Wide</option><option value="no_ball">No ball</option><option value="bye">Bye</option><option value="leg_bye">Leg bye</option><option value="penalty">Penalty</option></select></label><label className="field-label">Extra runs<input type="number" min="0" max="7" value={extraRuns} onChange={(event) => setExtraRuns(event.target.value)} /></label></div><label className="wicket-toggle"><input type="checkbox" checked={wicket} onChange={(event) => setWicket(event.target.checked)} /> Wicket on this delivery</label>{wicket && <div className="score-input-grid"><label className="field-label">Wicket type<select value={wicketType} onChange={(event) => setWicketType(event.target.value)}><option value="bowled">Bowled</option><option value="caught">Caught</option><option value="lbw">LBW</option><option value="run_out">Run out</option><option value="stumped">Stumped</option><option value="hit_wicket">Hit wicket</option><option value="other">Other</option></select></label><label className="field-label">Dismissed player<input required value={dismissedPlayer} onChange={(event) => setDismissedPlayer(event.target.value)} /></label></div>}</> : <div className="score-input-grid generic-score-grid">{tournament.scoringConfig.fields.map((field) => <label className="field-label" key={`a-${field.key}`}>{match.entryA?.name || 'Side A'} · {scoreFieldLabel(field, tournament.gameName)}<input type={field.type === 'number' ? 'number' : 'text'} min={field.type === 'number' ? 0 : undefined} value={scoreA[field.key] ?? match.scoreA?.[field.key] ?? ''} onChange={(event) => setScoreA({ ...scoreA, [field.key]: field.type === 'number' ? Number(event.target.value) : event.target.value })} /></label>)}{tournament.scoringConfig.fields.map((field) => <label className="field-label" key={`b-${field.key}`}>{match.entryB?.name || 'Side B'} · {scoreFieldLabel(field, tournament.gameName)}<input type={field.type === 'number' ? 'number' : 'text'} min={field.type === 'number' ? 0 : undefined} value={scoreB[field.key] ?? match.scoreB?.[field.key] ?? ''} onChange={(event) => setScoreB({ ...scoreB, [field.key]: field.type === 'number' ? Number(event.target.value) : event.target.value })} /></label>)}</div>}<button className="primary-button score-submit" type="submit" disabled={busy}>{busy ? 'Saving…' : isCricket ? 'Add ball to scorecard' : 'Publish score update'} {!busy && <span aria-hidden="true">↗</span>}</button></form>}
    {isCricket && match.events?.length > 0 && <section className="ball-timeline"><div className="score-entry-title"><h3>Ball-by-ball</h3><span>{match.events.filter((event) => event.eventType === 'cricket_ball').length} deliveries</span></div><div className="ball-list">{match.events.filter((event) => event.eventType === 'cricket_ball').slice().reverse().map((event) => <div className="ball-row" key={event.id}><span className="ball-number">{event.payload.over}.{event.payload.ballInOver}</span><div><strong>{formatCricketBall(event.payload)}</strong><small>{event.payload.batter} vs {event.payload.bowler}</small></div></div>)}</div></section>}
    {!isCricket && match.events?.length > 0 && <section className="ball-timeline"><div className="score-entry-title"><h3>Live updates</h3><span>{match.events.length} updates</span></div><div className="ball-list">{match.events.slice().reverse().map((event) => <div className="ball-row" key={event.id}><span className="ball-number">#{event.sequence}</span><div><strong>{match.entryA?.name}: {JSON.stringify(event.payload.scoreA)} · {match.entryB?.name}: {JSON.stringify(event.payload.scoreB)}</strong><small>{new Date(event.createdAt).toLocaleTimeString()}</small></div></div>)}</div></section>}
    {canScore && match.entryB && match.status !== 'completed' && <form className="finish-match-form auto-result-form" onSubmit={completeMatch}><p>{tournament.format === 'league' ? 'Winner, tie, and league points are calculated from the scores above.' : 'Winner or tie is calculated from the scores above. Knockout matches do not add league points.'}</p><button className="secondary-button" type="submit" disabled={busy}>{busy ? 'Calculating…' : 'Calculate result'}</button></form>}
    {canScore && match.entryB && tournament.format === 'knockout' && match.status === 'completed' && match.resultOutcome === 'draw' && <form className="finish-match-form" onSubmit={completeMatch}><label className="field-label">Tie-break winner<select value={winner} onChange={(event) => setWinner(event.target.value)}><option value="entryA">{match.entryA?.name} won</option><option value="entryB">{match.entryB?.name} won</option></select></label><button className="secondary-button" type="submit" disabled={busy}>{busy ? 'Saving…' : 'Save tie-break winner'}</button></form>}{error && <p className="form-error" role="alert">{error}</p>}</section>
}

function TournamentMatchesPage({ tournamentId, canScore = false, onBack }) {
  const [tournament, setTournament] = useState(null)
  const [matches, setMatches] = useState([])
  const [standings, setStandings] = useState([])
  const [bracketRounds, setBracketRounds] = useState([])
  const [selectedMatchId, setSelectedMatchId] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [copied, setCopied] = useState(false)

  const refresh = useCallback(async () => {
    const tournamentData = await apiRequest(`/tournaments/${tournamentId}`)
    const format = tournamentData.tournament.format
    const [matchData, summary] = await Promise.all([
      apiRequest(`/tournaments/${tournamentId}/matches`),
      apiRequest(`/tournaments/${tournamentId}/${format === 'league' ? 'standings' : 'bracket'}`),
    ])
    setTournament(tournamentData.tournament)
    setMatches(matchData.matches)
    setStandings(summary.standings || [])
    setBracketRounds(summary.rounds || [])
  }, [tournamentId])

  useEffect(() => {
    let active = true
    apiRequest(`/tournaments/${tournamentId}`)
      .then(async (tournamentData) => {
        const format = tournamentData.tournament.format
        const [matchData, summary] = await Promise.all([
          apiRequest(`/tournaments/${tournamentId}/matches`),
          apiRequest(`/tournaments/${tournamentId}/${format === 'league' ? 'standings' : 'bracket'}`),
        ])
        if (!active) return
        setTournament(tournamentData.tournament)
        setMatches(matchData.matches)
        setStandings(summary.standings || [])
        setBracketRounds(summary.rounds || [])
      })
      .catch((requestError) => { if (active) setError(requestError.message) })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [tournamentId])

  useEffect(() => {
    // Vercel serves HTTP API calls as separate Functions. Keep local Socket.IO
    // for development and refresh the public match snapshot while deployed.
    if (import.meta.env.VITE_API_URL) return undefined
    const socket = io({ path: '/socket.io' })
    socket.on('connect', () => {
      if (selectedMatchId) socket.emit('match:join', selectedMatchId)
    })
    socket.on('match:update', (updatedMatch) => {
      if (updatedMatch.tournamentId === tournamentId) setMatches((current) => {
        const existing = current.some((match) => match.id === updatedMatch.id)
        return existing ? current.map((match) => match.id === updatedMatch.id ? updatedMatch : match) : [...current, updatedMatch].sort((a, b) => a.roundNumber - b.roundNumber || a.matchNumber - b.matchNumber)
      })
    })
    if (selectedMatchId) socket.emit('match:join', selectedMatchId)
    return () => socket.disconnect()
  }, [tournamentId, selectedMatchId])

  useEffect(() => {
    if (!selectedMatchId) return undefined
    let active = true
    const loadMatch = () => apiRequest(`/matches/${selectedMatchId}`).then(({ match }) => {
      if (active) setMatches((current) => current.map((item) => item.id === match.id ? match : item))
    }).catch((requestError) => { if (active) setError(requestError.message) })
    loadMatch()
    const refreshTimer = import.meta.env.VITE_API_URL ? window.setInterval(loadMatch, 3000) : null
    return () => { active = false; if (refreshTimer) window.clearInterval(refreshTimer) }
  }, [selectedMatchId])

  async function refreshAfterResult() {
    try { await refresh() } catch (requestError) { setError(requestError.message) }
  }

  async function copyPublicLink() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}/tournaments/${tournamentId}/matches`)
      setCopied(true)
      window.setTimeout(() => setCopied(false), 1800)
    } catch {
      setError('Copy the public URL from your browser address bar.')
    }
  }

  const selectedMatch = matches.find((match) => match.id === selectedMatchId)
  const rounds = [...new Set(matches.map((match) => match.roundNumber))]

  return <section className="matches-page"><button className="back-link" type="button" onClick={onBack || (() => window.history.back())}>← Back</button>{loading ? <div className="empty-state"><span className="loading-ring" />Loading matches…</div> : error ? <p className="form-error workspace-error" role="alert">{error}</p> : <><div className="create-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> {tournament?.status === 'in_progress' ? 'MATCH CENTRE' : 'TOURNAMENT FIXTURES'}</span><h1>{tournament?.name}</h1><p>{tournament?.gameName} · {tournament?.format} · Live scores update automatically.</p></div><span className={`status-tag ${tournament?.status}`}>{tournament?.status?.replace('_', ' ')}</span></div><div className="match-centre-layout"><div className="fixture-rounds">{rounds.map((round) => <section className="fixture-round" key={round}><div className="fixture-round-title"><h2>{tournament?.format === 'league' ? `Round ${round}` : round === rounds.at(-1) && tournament?.status === 'completed' ? 'Final' : `Knockout · Round ${round}`}</h2><span>{matches.filter((match) => match.roundNumber === round).length} matches</span></div>{matches.filter((match) => match.roundNumber === round).map((match) => <article className={`fixture-card ${selectedMatchId === match.id ? 'selected' : ''}`} key={match.id}><div className="fixture-card-top"><span>Match {match.matchNumber}</span><span className={`status-tag ${match.status}`}>{match.status === 'completed' && match.resultOutcome === 'bye' ? 'bye' : match.status}</span></div><div className="fixture-sides"><strong>{match.entryA?.name || 'TBD'}</strong><span>{match.status === 'completed' ? match.resultOutcome === 'bye' ? 'BYE' : match.resultOutcome === 'draw' ? 'DRAW' : 'FT' : 'vs'}</span><strong>{match.entryB?.name || (match.resultOutcome === 'bye' ? 'Bye' : 'TBD')}</strong></div>{match.status === 'live' && <div className="fixture-live-score">{tournament?.gameName?.toLowerCase().includes('cricket') ? match.cricketState?.map((inningsState) => `${inningsState.runs}/${inningsState.wickets} (${inningsState.overs})`).join(' · ') || '0/0' : `${JSON.stringify(match.scoreA)} · ${JSON.stringify(match.scoreB)}`}</div>}<button className="text-action" onClick={() => setSelectedMatchId(match.id)}>{canScore ? 'Monitor / score match' : 'View live match'} →</button></article>)}</section>)}</div>{selectedMatch && tournament && <MatchMonitor key={selectedMatch.id} match={selectedMatch} tournament={tournament} canScore={canScore} onUpdated={(updated) => setMatches((current) => current.map((match) => match.id === updated.id ? updated : match))} onRefresh={refreshAfterResult} />}</div></>}
    {tournament?.format === 'league' && <section className="standings-panel"><div className="player-section-heading"><div><h2>Points table</h2><p>Ranked by the tournament’s configured tie-breakers.</p></div></div>{standings.length ? <div className="table-scroll"><table className="standings-table"><thead><tr><th>#</th><th>Team / Player</th><th>P</th><th>W</th><th>D</th><th>L</th><th>Score diff</th><th>Pts</th></tr></thead><tbody>{standings.map((row) => <tr key={row.entryId}><td>{row.rank}</td><td><strong>{row.name}</strong><small>{row.entryType === 'team' ? 'Team' : 'Solo'}</small></td><td>{row.played}</td><td>{row.wins}</td><td>{row.draws}</td><td>{row.losses}</td><td>{row.scoreDifference}</td><td><strong>{row.points}</strong></td></tr>)}</tbody></table></div> : <p className="standings-empty">Approved entries appear after registration closes and fixtures are generated.</p>}</section>}
    {tournament?.format === 'knockout' && bracketRounds.length > 0 && <section className="bracket-panel"><div className="player-section-heading"><div><h2>Knockout bracket</h2><p>Winners advance automatically when each round is complete.</p></div></div><div className="bracket-columns">{bracketRounds.map((round) => <div className="bracket-column" key={round.roundNumber}><h3>Round {round.roundNumber}</h3>{round.matches.map((match) => <div className="bracket-match" key={match.id}><span>{match.entryA?.name || 'TBD'} {match.winnerEntryId === match.entryA?.id ? '✓' : ''}</span><span>{match.entryB?.name || (match.resultOutcome === 'bye' ? 'BYE' : 'TBD')} {match.winnerEntryId === match.entryB?.id ? '✓' : ''}</span></div>)}</div>)}</div></section>}
    {tournament && <button className="share-match-button" type="button" onClick={copyPublicLink}>{copied ? 'Public match link copied' : 'Copy public match link'} ↗</button>}
    </section>
}

function PlayerWorkspace({ user, signOut, onSwitchMode }) {
  const [tournaments, setTournaments] = useState([])
  const [entries, setEntries] = useState([])
  const [loading, setLoading] = useState(true)
  const [lookupBusy, setLookupBusy] = useState(false)
  const [joinCode, setJoinCode] = useState('')
  const [error, setError] = useState('')
  const [selected, setSelected] = useState(null)
  const [busy, setBusy] = useState(false)
  const [editingEntry, setEditingEntry] = useState(null)

  useEffect(() => {
    apiRequest('/entries/mine').then((entryData) => setEntries(entryData.entries)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [])

  async function findTournament(event) {
    event.preventDefault()
    setError('')
    setLookupBusy(true)
    try {
      const result = await apiRequest('/tournaments/lookup', { method: 'POST', body: JSON.stringify({ joinCode: joinCode.trim().toUpperCase() }) })
      setTournaments((current) => [result.tournament, ...current.filter((item) => item.id !== result.tournament.id)])
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setLookupBusy(false)
    }
  }

  async function submitEntry(payload) {
    setError('')
    setBusy(true)
    try {
      const result = await apiRequest(`/tournaments/${selected.id}/entries`, { method: 'POST', body: JSON.stringify(payload) })
      setEntries((current) => [{ ...result.entry, tournament: selected }, ...current])
      setTournaments((current) => current.map((item) => item.id === selected.id ? {
        ...item,
        reservedEntries: (item.reservedEntries || 0) + 1,
      } : item))
      setSelected(null)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  async function saveRoster(entry, members, teamLogoData) {
    setError('')
    setBusy(true)
    try {
      const result = await apiRequest(`/entries/${entry.id}/roster`, { method: 'PATCH', body: JSON.stringify({ members, teamLogoData }) })
      setEntries((current) => current.map((item) => item.id === entry.id ? result.entry : item))
      setEditingEntry(null)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  const existingEntry = (tournamentId) => entries.find((entry) => entry.tournament?.id === tournamentId)

  return <main className="workspace-page">
    <header className="workspace-header"><Brand compact to="/tournaments" /><div className="workspace-user"><span className="user-avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="user-name">{user.name}<small>Player mode</small></span><button className="mode-switch-button" onClick={onSwitchMode}>Switch mode</button><button className="signout-button" onClick={signOut}>Sign out</button></div></header>
    <div className="workspace-content">
      {selected ? <PlayerEntryForm tournament={selected} captainName={user.name} onCancel={() => setSelected(null)} onSubmit={submitEntry} busy={busy} error={error} /> : editingEntry ? <section className="application-panel"><button type="button" className="back-link" onClick={() => setEditingEntry(null)}>← Back to my registrations</button><div className="create-heading"><div><span className="eyebrow"><span className="eyebrow-dot" /> EDIT TEAM ROSTER</span><h1>{editingEntry.name}</h1><p>{editingEntry.tournament?.name} · replace an absent teammate and save the updated squad.</p></div></div><RosterEditor entry={editingEntry} tournament={editingEntry.tournament} rosterSize={editingEntry.tournament?.rosterSize || editingEntry.members.length + 1} captainName={user.name} busy={busy} error={error} onCancel={() => setEditingEntry(null)} onSave={(members, teamLogoData) => saveRoster(editingEntry, members, teamLogoData)} /></section> : <>
        <section className="workspace-intro"><div><span className="eyebrow"><span className="eyebrow-dot" /> PLAYER WORKSPACE</span><h1>Find your next game</h1><p>Join a tournament as a team or solo player, then track your approval here.</p></div></section>
        {error && <p className="form-error workspace-error" role="alert">{error}</p>}
        <section className="player-section"><div className="player-section-heading"><div><h2>Join with a tournament code</h2><p>Ask the organizer for the code. The tournament appears here only after you enter it.</p></div></div><form className="join-code-form" onSubmit={findTournament}><label className="field-label" htmlFor="tournament-join-code">Tournament code</label><div><input id="tournament-join-code" required minLength="8" maxLength="8" value={joinCode} onChange={(event) => setJoinCode(event.target.value.toUpperCase())} placeholder="Enter 8-character code" autoCapitalize="characters" /><button className="primary-button" type="submit" disabled={lookupBusy || joinCode.trim().length !== 8}>{lookupBusy ? 'Searching…' : 'Find tournament'}</button></div></form>
          {loading ? <div className="empty-state"><span className="loading-ring" />Loading registrations…</div> : tournaments.length ? <div className="tournament-grid">{tournaments.map((item) => { const entry = existingEntry(item.id); return <article className="tournament-card" key={item.id}><div className="tournament-card-heading"><GameLogo gameName={item.gameName} category={item.category} image={item.logoData} /><div className="tournament-card-top"><span className={`category-tag ${item.category}`}>{item.category === 'sport' ? 'SPORT' : 'ESPORT'}</span><span className="status-tag registration_open">registration open</span></div></div><h2>{item.name}</h2><p className="tournament-game">{item.gameName} <span>·</span> {item.format}</p><div className="tournament-meta"><span>◷ {new Date(item.startDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</span><span>⌖ {item.venue}</span><span>{item.participationMode === 'solo' ? 'Solo tournament' : `Playing ${item.playingTeamSize} · Squad ${item.rosterSize}`}</span><span>{item.reservedEntries || 0} / {item.maxEntries} entries</span></div>{item.participationMode === 'team' && <RegisteredTeamList tournament={item} />}<div className="player-card-action">{entry ? <div className="registration-card-status"><span className={`status-tag ${entry.status}`}>Registration {entry.status}</span>{entry.entryType === 'team' && entry.status !== 'rejected' && item.status !== 'completed' && <button className="text-action" onClick={() => { setError(''); setEditingEntry(entry) }}>Edit roster</button>}</div> : <button className="secondary-button" onClick={() => { setError(''); setSelected(item) }}>Register {item.participationMode === 'team' ? 'team' : 'player'} <span>↗</span></button>}</div></article> })}</div> : <p className="no-entries-copy">No tournament selected yet. Enter a code to find one.</p>}
        </section>
        <section className="player-section my-entries-section"><div className="player-section-heading"><div><h2>My registrations</h2><p>See whether the organizer approved your entry.</p></div><span className="count-pill">{entries.length}</span></div>{entries.length ? <div className="my-entry-list">{entries.map((entry) => <article className="my-entry-card" key={entry.id}>{entry.entryType === 'team' && <GameLogo className="entry-team-logo" gameName={entry.tournament?.gameName} category={entry.tournament?.category} image={entry.teamLogoData} />}<div><strong>{entry.name}</strong><span>{entry.tournament?.name || 'Tournament'} · {entry.entryType === 'team' ? `Team · playing ${entry.tournament?.playingTeamSize}, squad ${entry.tournament?.rosterSize}` : 'Solo player'}</span></div><div className="my-entry-links"><span className={`status-tag ${entry.status}`}>{entry.status}</span>{entry.entryType === 'team' && entry.status !== 'rejected' && entry.tournament?.status !== 'completed' && <button type="button" className="text-action" onClick={() => { setError(''); setEditingEntry(entry) }}>Edit roster</button>}{['in_progress', 'completed'].includes(entry.tournament?.status) && <Link className="text-action" to={`/tournaments/${entry.tournament.id}/matches`}>View matches →</Link>}</div></article>)}</div> : <p className="no-entries-copy">You haven’t registered for a tournament yet.</p>}</section>
      </>}
    </div>
  </main>
}

function ModeChooser({ user, onChoose }) {
  const organizerEnabled = (user.roles || (user.role ? [user.role] : [])).includes('organizer')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  async function enableOrganizer() {
    setError('')
    setBusy(true)
    try {
      const result = await apiRequest('/auth/enable-organizer', {
        method: 'POST',
      })
      onChoose('organizer', result.user)
    } catch (requestError) {
      setError(requestError.message)
    } finally {
      setBusy(false)
    }
  }

  return <main className="workspace-page">
    <header className="workspace-header"><Brand compact to="/dashboard" /><div className="workspace-user"><span className="user-avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="user-name">{user.name}<small>Signed in</small></span><button className="signout-button" onClick={() => { clearSession(); window.location.assign('/login') }}>Sign out</button></div></header>
    <div className="workspace-content mode-picker-content">
      <section className="mode-picker-heading"><span className="eyebrow"><span className="eyebrow-dot" /> YOUR NAMMAARENA ACCOUNT</span><h1>What are you here to do?</h1><p>Choose a mode for today. You can switch modes any time without signing out.</p></section>
      <div className="mode-card-grid">
        <button className="mode-card" onClick={() => onChoose('captain')}>
          <span className="mode-card-icon">🏆</span><span className="mode-card-label">PLAYER MODE</span><strong>Join a tournament</strong><span className="mode-card-copy">Find open tournaments, register your team or play solo, and follow your matches.</span><span className="mode-card-link">Continue as player <b>↗</b></span>
        </button>
        <section className="mode-card organizer-mode-card">
          <span className="mode-card-icon">⚡</span><span className="mode-card-label">ORGANIZER MODE</span><strong>Run a tournament</strong><span className="mode-card-copy">Create events, review registrations, build fixtures, and update live scores.</span>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="mode-card-link mode-card-action" onClick={() => organizerEnabled ? onChoose('organizer') : enableOrganizer()} disabled={busy}>{busy ? 'Enabling organizer mode…' : organizerEnabled ? 'Continue as organizer' : 'Choose organizer mode'} <b>↗</b></button>
        </section>
        {(user.roles || []).includes('admin') && <button className="mode-card admin-mode-card" onClick={() => onChoose('admin')}>
          <span className="mode-card-icon">🛡️</span><span className="mode-card-label">ADMIN MODE</span><strong>Manage NammaArena</strong><span className="mode-card-copy">Review platform activity, users, tournaments, and registrations from one dashboard.</span><span className="mode-card-link">Open admin dashboard <b>↗</b></span>
        </button>}
      </div>
    </div>
  </main>
}

function AdminWorkspace({ user, signOut, onSwitchMode }) {
  const [overview, setOverview] = useState(null)
  const [access, setAccess] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [inviteEmail, setInviteEmail] = useState('')
  const [inviteBusy, setInviteBusy] = useState(false)
  const [inviteMessage, setInviteMessage] = useState('')

  useEffect(() => {
    Promise.all([apiRequest('/admin/overview'), apiRequest('/admin/access')])
      .then(([nextOverview, nextAccess]) => { setOverview(nextOverview); setAccess(nextAccess) })
      .catch((requestError) => setError(requestError.message))
      .finally(() => setLoading(false))
  }, [])

  async function inviteAdmin(event) {
    event.preventDefault()
    setInviteBusy(true)
    setInviteMessage('')
    try {
      const result = await apiRequest('/admin/access/invite', { method: 'POST', body: JSON.stringify({ email: inviteEmail }) })
      setInviteMessage(result.message)
      setInviteEmail('')
      setAccess(await apiRequest('/admin/access'))
    } catch (requestError) { setInviteMessage(requestError.message) }
    finally { setInviteBusy(false) }
  }

  async function removeAdmin(account) {
    if (!window.confirm(`Remove admin access from ${account.email}?`)) return
    try {
      await apiRequest(`/admin/access/admins/${account.id}`, { method: 'DELETE' })
      setAccess(await apiRequest('/admin/access'))
    } catch (requestError) { setInviteMessage(requestError.message) }
  }

  const stats = overview?.stats || {}
  return <main className="workspace-page">
    <header className="workspace-header"><Brand compact to="/dashboard" /><div className="workspace-user"><span className="user-avatar">{user.name.slice(0, 1).toUpperCase()}</span><span className="user-name">{user.name}<small>Platform admin</small></span><button className="mode-switch-button" onClick={onSwitchMode}>Switch mode</button><button className="signout-button" onClick={signOut}>Sign out</button></div></header>
    <div className="workspace-content admin-content">
      <section className="workspace-intro"><div><span className="eyebrow"><span className="eyebrow-dot" /> ADMIN WORKSPACE</span><h1>NammaArena overview</h1><p>Platform activity and recent account and tournament updates.</p></div></section>
      {error && <p className="form-error workspace-error" role="alert">{error}</p>}
      <section className="workspace-stats admin-stats"><div><span>REGISTERED USERS</span><strong>{loading ? '—' : stats.users ?? 0}</strong></div><div><span>ORGANIZERS</span><strong>{loading ? '—' : stats.organizers ?? 0}</strong></div><div><span>TOURNAMENTS</span><strong>{loading ? '—' : stats.tournaments ?? 0}</strong></div><div><span>LIVE MATCHES</span><strong>{loading ? '—' : stats.liveMatches ?? 0}</strong></div><div><span>ENTRIES TO REVIEW</span><strong>{loading ? '—' : stats.pendingEntries ?? 0}</strong></div></section>
      <div className="admin-panels">
        <section className="admin-panel"><div className="player-section-heading"><div><h2>Recent users</h2><p>Most recently created NammaArena accounts.</p></div></div>{loading ? <p className="no-entries-copy">Loading users…</p> : overview?.recentUsers?.length ? <div className="admin-table-scroll"><table className="admin-table"><thead><tr><th>User</th><th>Access</th><th>Email</th></tr></thead><tbody>{overview.recentUsers.map((account) => <tr key={account.id}><td><strong>{account.name}</strong><small>{new Date(account.createdAt).toLocaleDateString()}</small></td><td>{account.roles.includes('admin') ? 'Admin' : account.roles.includes('organizer') ? 'Organizer' : 'Player'}</td><td><span>{account.email}</span>{!account.emailVerified && <small>Unverified</small>}</td></tr>)}</tbody></table></div> : <p className="no-entries-copy">No user accounts yet.</p>}</section>
        <section className="admin-panel"><div className="player-section-heading"><div><h2>Recent tournaments</h2><p>Latest events across sports and esports.</p></div></div>{loading ? <p className="no-entries-copy">Loading tournaments…</p> : overview?.recentTournaments?.length ? <div className="admin-tournament-list">{overview.recentTournaments.map((tournament) => <article key={tournament.id}><div><strong>{tournament.name}</strong><span>{tournament.gameName} · {tournament.organizer?.name || 'Unknown organizer'}</span></div><span className={`status-tag ${tournament.status}`}>{tournament.status.replace('_', ' ')}</span></article>)}</div> : <p className="no-entries-copy">No tournaments created yet.</p>}</section>
      </div>
      <section className="admin-panel admin-access-panel"><div className="player-section-heading"><div><h2>Admin access</h2><p>Invite someone by email. They must sign in with that verified email to activate access.</p></div></div>
        {access?.canManage && <form className="admin-invite-form" onSubmit={inviteAdmin}><label htmlFor="adminInviteEmail">Email address</label><div><input id="adminInviteEmail" type="email" required maxLength="254" value={inviteEmail} onChange={(event) => setInviteEmail(event.target.value)} placeholder="person@example.com"/><button className="primary-button" disabled={inviteBusy}>{inviteBusy ? 'Sending…' : 'Invite admin'}</button></div></form>}
        {inviteMessage && <p className="admin-access-message" role="status">{inviteMessage}</p>}
        {loading ? <p className="no-entries-copy">Loading admin access…</p> : <div className="admin-access-list">{access?.admins?.map((account) => <article key={account.id}><div><strong>{account.name}{account.primary ? ' · Primary admin' : ''}</strong><span>{account.email}</span></div>{access.canManage && !account.primary && <button className="admin-revoke-button" onClick={() => removeAdmin(account)}>Remove access</button>}</article>)}{access?.pendingInvites?.map((invite) => <article key={invite.email}><div><strong>Invitation pending</strong><span>{invite.email} · expires {new Date(invite.expiresAt).toLocaleDateString()}</span></div></article>)}</div>}
      </section>
    </div>
  </main>
}

function Dashboard() {
  const navigate = useNavigate()
  const [session, setSession] = useState(() => getSession())
  const user = session?.user || null
  const allowedRoles = user?.roles || (user?.role ? ['captain', user.role] : ['captain'])
  const [activeRole, setActiveRole] = useState(() => allowedRoles.includes('admin') ? 'admin' : allowedRoles.includes(session?.activeRole) ? session.activeRole : null)

  useEffect(() => {
    const handleExpiredSession = () => { setSession(null); setActiveRole(null) }
    window.addEventListener('nammaarena:session-expired', handleExpiredSession)
    return () => window.removeEventListener('nammaarena:session-expired', handleExpiredSession)
  }, [])

  useEffect(() => {
    if (!session?.token) return
    apiRequest('/auth/me').then(({ user: refreshedUser }) => {
      setSession((current) => {
        if (!current) return current
        const nextSession = { ...current, user: refreshedUser }
        if (refreshedUser.roles.includes('admin')) nextSession.activeRole = 'admin'
        else if (nextSession.activeRole && !refreshedUser.roles.includes(nextSession.activeRole)) delete nextSession.activeRole
        saveSession(nextSession)
        return nextSession
      })
      if (refreshedUser.roles.includes('admin')) setActiveRole('admin')
    }).catch(() => {})
  }, [session?.token])

  function signOut() {
    clearSession()
    setSession(null)
    setActiveRole(null)
    navigate('/login')
  }

  if (!user) return <Navigate to="/login" replace />
  function chooseMode(role, updatedUser = user) {
    const nextSession = { ...getSession(), user: updatedUser, activeRole: role }
    saveSession(nextSession)
    setSession(nextSession)
    setActiveRole(role)
  }
  function switchMode() {
    const nextSession = { ...getSession() }
    delete nextSession.activeRole
    saveSession(nextSession)
    setSession(nextSession)
    setActiveRole(null)
  }
  if (!activeRole || !allowedRoles.includes(activeRole)) return <ModeChooser user={user} onChoose={chooseMode} />
  if (activeRole === 'admin') return <AdminWorkspace user={user} signOut={signOut} onSwitchMode={switchMode} />
  return activeRole === 'organizer'
    ? <OrganizerWorkspace user={user} signOut={signOut} onSwitchMode={switchMode} />
    : <PlayerWorkspace user={user} signOut={signOut} onSwitchMode={switchMode} />
}

function PublicMatchPage() {
  const { tournamentId } = useParams()
  const matchSession = getSession()
  const canScore = ['organizer', 'admin'].includes(matchSession?.activeRole) && (matchSession?.user?.roles || (matchSession?.user?.role ? [matchSession.user.role] : [])).some((role) => ['organizer', 'admin'].includes(role))
  return <main className="workspace-page"><header className="workspace-header"><Brand compact to="/dashboard" /><Link className="public-signin-link" to={canScore ? '/dashboard' : '/login'}>{canScore ? 'Organizer dashboard' : 'Sign in'}</Link></header><div className="workspace-content"><TournamentMatchesPage tournamentId={tournamentId} canScore={canScore} /></div></main>
}

function HomeRedirect() {
  const session = getSession()
  return <Navigate to={session?.token && session?.user ? '/dashboard' : '/tournaments'} replace />
}

function PublicTournamentsPage() {
  const [tournaments, setTournaments] = useState([])
  const [filter, setFilter] = useState('all')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    apiRequest('/tournaments/public').then((data) => setTournaments(data.tournaments)).catch((requestError) => setError(requestError.message)).finally(() => setLoading(false))
  }, [])

  const visible = filter === 'all' ? tournaments : tournaments.filter((item) => item.category === filter)
  return <main className="workspace-page"><header className="workspace-header"><Brand compact to="/tournaments" /><div className="public-nav"><Link to="/login">Sign in</Link><Link className="public-create-link" to="/register">Create account</Link></div></header><div className="workspace-content"><section className="workspace-intro public-intro"><div><span className="eyebrow"><span className="eyebrow-dot" /> OPEN TO EVERYONE</span><h1>Find your arena</h1><p>Follow tournaments, fixtures, and live scores across sports and esports.</p></div><div className="category-filter" role="group" aria-label="Filter tournaments by category"><button className={filter === 'all' ? 'active' : ''} onClick={() => setFilter('all')}>All</button><button className={filter === 'sport' ? 'active' : ''} onClick={() => setFilter('sport')}>Sports</button><button className={filter === 'esport' ? 'active' : ''} onClick={() => setFilter('esport')}>Esports</button></div></section>{error && <p className="form-error workspace-error" role="alert">{error}</p>}{loading ? <div className="empty-state"><span className="loading-ring" />Loading tournaments…</div> : visible.length ? <div className="tournament-grid">{visible.map((item) => <article className="tournament-card" key={item.id}><div className="tournament-card-heading"><GameLogo gameName={item.gameName} category={item.category} image={item.logoData} /><div className="tournament-card-top"><span className={`category-tag ${item.category}`}>{item.category === 'sport' ? 'SPORT' : 'ESPORT'}</span><span className={`status-tag ${item.status}`}>{item.status.replace('_', ' ')}</span></div></div><h2>{item.name}</h2><p className="tournament-game">{item.gameName} <span>·</span> {item.format}</p><div className="tournament-meta"><span>◷ {new Date(item.startDate).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric', timeZone: 'UTC' })}</span><span>⌖ {item.venue}</span></div>{item.participationMode === 'team' && <RegisteredTeamList tournament={item} />}<div className="public-card-action">{item.fixturesGenerated ? <Link className="secondary-button" to={`/tournaments/${item.id}/matches`}>View fixtures & live scores <span>↗</span></Link> : item.status === 'registration_open' ? <Link className="text-action" to="/register">Create an account to register →</Link> : <span className="public-waiting">Fixtures are coming soon</span>}</div></article>)}</div> : <div className="empty-state"><div className="empty-mark"><ArenaMark size={42} /></div><span className="eyebrow">NO TOURNAMENTS TO SHOW</span><h2>Check back soon</h2><p>When an organizer opens registration, tournaments will appear here.</p><Link className="secondary-button" to="/register">Join NammaArena <span>↗</span></Link></div>}</div></main>
}

function App() {
  return <Routes>
    <Route path="/" element={<HomeRedirect />} />
    <Route path="/tournaments" element={<PublicTournamentsPage />} />
    <Route path="/login" element={<AuthPage key="login" mode="login" />} />
    <Route path="/register" element={<AuthPage key="register" mode="register" />} />
    <Route path="/dashboard" element={<Dashboard />} />
    <Route path="/tournaments/:tournamentId/matches" element={<PublicMatchPage />} />
    <Route path="*" element={<Navigate to="/login" replace />} />
  </Routes>
}

export default App

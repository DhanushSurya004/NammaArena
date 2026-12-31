import express from 'express'
import cors from 'cors'
import helmet from 'helmet'
import { rateLimit } from 'express-rate-limit'
import authRoutes from './modules/auth/auth.routes.js'
import tournamentRoutes from './modules/tournaments/tournament.routes.js'
import entryRoutes from './modules/entries/entry.routes.js'
import matchRoutes from './modules/matches/match.routes.js'
import adminRoutes from './modules/admin/admin.routes.js'
import { connectDatabase } from './config/db.js'

const app = express()

app.disable('x-powered-by')
app.use(helmet())
app.use(cors({ origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' }))
app.use(express.json({ limit: '4mb' }))
app.use('/api/auth', rateLimit({
  windowMs: 15 * 60 * 1000,
  limit: 30,
  standardHeaders: 'draft-8',
  legacyHeaders: false,
  message: { message: 'Too many authentication attempts. Try again in a few minutes.' },
}))

// Vercel runs the exported Express app without server.js, so connect lazily
// and reuse one connection promise across requests in each warm function.
app.use(async (_req, _res, next) => {
  try {
    await connectDatabase()
    next()
  } catch (error) {
    next(error)
  }
})

app.get('/api/health', (_req, res) => res.json({ status: 'ok', app: 'NammaArena API' }))
app.use('/api/auth', authRoutes)
app.use('/api/tournaments', tournamentRoutes)
app.use('/api/entries', entryRoutes)
app.use('/api/matches', matchRoutes)
app.use('/api/admin', adminRoutes)
app.use((req, res) => res.status(404).json({ message: 'API route not found.' }))
app.use((error, _req, res, _next) => {
  console.error(error)
  res.status(500).json({ message: 'Something went wrong on the server.' })
})

export default app

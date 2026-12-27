import 'dotenv/config'
import { createServer } from 'node:http'
import mongoose from 'mongoose'
import { Server } from 'socket.io'
import app from './app.js'
import { connectDatabase } from './config/db.js'
import { Match } from './models/Match.js'

if (!process.env.JWT_SECRET || process.env.JWT_SECRET.length < 32) {
  throw new Error('JWT_SECRET must be set to a secret with at least 32 characters.')
}

const port = Number(process.env.PORT || 5000)
const httpServer = createServer(app)
const io = new Server(httpServer, { cors: { origin: process.env.CLIENT_ORIGIN || 'http://localhost:5173' } })
app.set('io', io)

io.on('connection', (socket) => {
  socket.on('match:join', async (matchId) => {
    if (typeof matchId !== 'string' || !mongoose.isValidObjectId(matchId)) return
    if (await Match.exists({ _id: matchId })) socket.join(`match:${matchId}`)
  })
  socket.on('match:leave', (matchId) => {
    if (typeof matchId === 'string' && mongoose.isValidObjectId(matchId)) socket.leave(`match:${matchId}`)
  })
})

await connectDatabase()
httpServer.listen(port, () => console.info(`NammaArena API listening on port ${port}`))

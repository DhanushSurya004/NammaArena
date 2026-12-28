import { Router } from 'express'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { Tournament } from '../../models/Tournament.js'
import { Entry } from '../../models/Entry.js'
import { Match } from '../../models/Match.js'
import { User } from '../../models/User.js'
import { emailHtml, sendEmail } from '../../services/email.js'
import { sendWhatsAppTemplate } from '../../services/whatsapp.js'
import mongoose from 'mongoose'

const router = Router()

const scoreFieldSchema = z.object({
  key: z.string().trim().min(1).max(40).regex(/^[a-zA-Z][a-zA-Z0-9_]*$/, 'Score field keys can contain letters, numbers, and underscores.'),
  label: z.string().trim().min(1).max(60),
  type: z.enum(['number', 'text']),
}).strict()

const createSchema = z.object({
  name: z.string().trim().min(3).max(100),
  category: z.enum(['sport', 'esport']),
  gameName: z.string().trim().min(2).max(60),
  format: z.enum(['league', 'knockout']),
  startDate: z.iso.date(),
  endDate: z.iso.date(),
  venue: z.string().trim().min(2).max(120),
  maxEntries: z.number().int().min(2).max(512),
  scoringConfig: z.object({
    unit: z.string().trim().min(2).max(30),
    fields: z.array(scoreFieldSchema).min(1).max(12),
    winPoints: z.number().min(0).max(100),
    drawPoints: z.number().min(0).max(100),
    lossPoints: z.number().min(0).max(100),
    tieBreakers: z.array(z.enum(['points', 'scoreDifference', 'scoreFor', 'wins', 'headToHead'])).max(5),
  }).strict(),
}).strict().superRefine((data, context) => {
  if (data.endDate < data.startDate) {
    context.addIssue({ code: 'custom', path: ['endDate'], message: 'End date must be on or after the start date.' })
  }
  const keys = data.scoringConfig.fields.map((field) => field.key.toLowerCase())
  if (new Set(keys).size !== keys.length) {
    context.addIssue({ code: 'custom', path: ['scoringConfig', 'fields'], message: 'Score field names must be unique.' })
  }
})

function safeTournament(tournament) {
  return {
    id: tournament.id,
    name: tournament.name,
    category: tournament.category,
    gameName: tournament.gameName,
    format: tournament.format,
    startDate: tournament.startDate,
    endDate: tournament.endDate,
    venue: tournament.venue,
    maxEntries: tournament.maxEntries,
    reservedEntries: tournament.reservedEntries,
    fixturesGenerated: tournament.fixturesGenerated,
    status: tournament.status,
    scoringConfig: tournament.scoringConfig,
    createdAt: tournament.createdAt,
  }
}

router.get('/mine', requireAuth, requireRole('organizer'), async (_req, res, next) => {
  try {
    const tournaments = await Tournament.find({ organizerId: _req.user.id }).sort({ createdAt: -1 }).limit(100)
    return res.json({ tournaments: tournaments.map(safeTournament) })
  } catch (error) {
    return next(error)
  }
})

router.get('/open', async (_req, res, next) => {
  try {
    const tournaments = await Tournament.find({ status: 'registration_open' }).sort({ startDate: 1 }).limit(100)
    return res.json({ tournaments: tournaments.map(safeTournament) })
  } catch (error) {
    return next(error)
  }
})

router.get('/public', async (_req, res, next) => {
  try {
    const tournaments = await Tournament.find({ status: { $in: ['registration_open', 'in_progress', 'completed'] } }).sort({ startDate: 1 }).limit(100)
    return res.json({ tournaments: tournaments.map(safeTournament) })
  } catch (error) {
    return next(error)
  }
})

function safeMatch(match) {
  const safeEntry = (entry) => entry?.name ? { id: entry.id, name: entry.name, entryType: entry.entryType } : null
  return {
    id: match.id,
    tournamentId: match.tournamentId,
    roundNumber: match.roundNumber,
    matchNumber: match.matchNumber,
    entryA: safeEntry(match.entryAId),
    entryB: safeEntry(match.entryBId),
    status: match.status,
    scheduledAt: match.scheduledAt,
    scoreA: match.scoreA,
    scoreB: match.scoreB,
    cricketState: match.cricketState,
    scoreVersion: match.scoreVersion,
    winnerEntryId: match.winnerEntryId,
    resultOutcome: match.resultOutcome,
    resultPointsA: match.resultPointsA,
    resultPointsB: match.resultPointsB,
  }
}

router.post('/:tournamentId/fixtures/generate', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const owned = await Tournament.findOne({ _id: req.params.tournamentId, organizerId: req.user.id })
    if (!owned) return res.status(404).json({ message: 'Tournament not found.' })
    if (owned.status === 'registration_open') return res.status(409).json({ message: 'Close registration before generating fixtures.' })

    const pendingCount = await Entry.countDocuments({ tournamentId: owned.id, status: 'pending' })
    if (pendingCount) return res.status(409).json({ message: 'Review or reject all pending entries before generating fixtures.' })
    const approvedEntries = await Entry.find({ tournamentId: owned.id, status: 'approved' }).sort({ createdAt: 1 })
    if (approvedEntries.length < 2) return res.status(400).json({ message: 'At least two approved teams or players are needed.' })

    const tournament = await Tournament.findOneAndUpdate(
      { _id: owned.id, organizerId: req.user.id, status: { $ne: 'registration_open' }, fixturesGenerated: { $ne: true } },
      { $set: { fixturesGenerated: true } },
      { new: true },
    )
    if (!tournament) return res.status(409).json({ message: 'Fixtures have already been generated.' })

    try {
      const entries = approvedEntries.map((entry) => entry.id)
      const fixtures = []
      const firstRoundDate = new Date(tournament.startDate)
      if (tournament.format === 'league') {
        const rotation = [...entries]
        if (rotation.length % 2 !== 0) rotation.push(null)
        const roundCount = rotation.length - 1
        const matchesPerRound = rotation.length / 2
        const tournamentDays = Math.max(1, Math.floor((tournament.endDate - tournament.startDate) / 86400000) + 1)
        for (let roundIndex = 0; roundIndex < roundCount; roundIndex += 1) {
          const roundDate = new Date(firstRoundDate.getTime() + (roundIndex % tournamentDays) * 86400000)
          for (let pairIndex = 0; pairIndex < matchesPerRound; pairIndex += 1) {
            const entryAId = rotation[pairIndex]
            const entryBId = rotation[rotation.length - 1 - pairIndex]
            const hasBye = !entryAId || !entryBId
            fixtures.push({
              tournamentId: tournament.id,
              roundNumber: roundIndex + 1,
              matchNumber: pairIndex + 1,
              entryAId: entryAId || entryBId,
              entryBId: entryAId && entryBId ? entryBId : undefined,
              status: hasBye ? 'completed' : 'scheduled',
              scheduledAt: hasBye ? undefined : roundDate,
              winnerEntryId: hasBye ? entryAId || entryBId : undefined,
              resultOutcome: hasBye ? 'bye' : undefined,
            })
          }
          rotation.splice(1, 0, rotation.pop())
        }
      } else {
        for (let index = 0; index < entries.length; index += 2) {
          const entryAId = entries[index]
          const entryBId = entries[index + 1]
          const hasBye = !entryBId
          fixtures.push({
            tournamentId: tournament.id,
            roundNumber: 1,
            matchNumber: Math.floor(index / 2) + 1,
            entryAId,
            entryBId,
            status: hasBye ? 'completed' : 'scheduled',
            scheduledAt: hasBye ? undefined : firstRoundDate,
            winnerEntryId: hasBye ? entryAId : undefined,
            resultOutcome: hasBye ? 'bye' : undefined,
          })
        }
      }

      await Match.insertMany(fixtures, { ordered: true })
      tournament.status = 'in_progress'
      await tournament.save()
      const matches = await Match.find({ tournamentId: tournament.id })
        .populate('entryAId', 'name entryType')
        .populate('entryBId', 'name entryType')
        .sort({ roundNumber: 1, matchNumber: 1 })
      const captains = await User.find({ _id: { $in: approvedEntries.map((entry) => entry.captainId) } }).select('name email phone whatsappOptIn')
      const matchUrl = `${(process.env.CLIENT_ORIGIN || '').replace(/\/$/, '')}/tournaments/${tournament.id}/matches`
      await Promise.allSettled(captains.flatMap((captain) => [
        sendEmail({
          to: captain.email,
          subject: `Fixtures are ready: ${tournament.name}`,
          text: `Fixtures for ${tournament.name} (${tournament.gameName}) are ready. View them at ${matchUrl}`,
          html: emailHtml('Fixtures are ready', [
            `Fixtures for ${tournament.name} (${tournament.gameName}) are ready.`,
          ], { label: 'View fixtures', url: matchUrl }),
        }).catch((emailError) => console.error('Fixture notification email failed:', emailError.message)),
        captain.whatsappOptIn && captain.phone ? sendWhatsAppTemplate({
          to: captain.phone,
          templateName: process.env.WHATSAPP_FIXTURES_TEMPLATE,
          parameters: [tournament.name, matchUrl],
        }).catch((messageError) => console.error('Fixture notification WhatsApp failed:', messageError.message)) : Promise.resolve(),
      ]))
      return res.status(201).json({ matches: matches.map(safeMatch) })
    } catch (error) {
      await Tournament.updateOne({ _id: tournament.id }, { $set: { fixturesGenerated: false } }).catch(() => {})
      return next(error)
    }
  } catch (error) {
    return next(error)
  }
})

router.get('/:tournamentId', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const tournament = await Tournament.findById(req.params.tournamentId)
    if (!tournament) return res.status(404).json({ message: 'Tournament not found.' })
    return res.json({ tournament: safeTournament(tournament) })
  } catch (error) {
    return next(error)
  }
})

router.get('/:tournamentId/matches', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const matches = await Match.find({ tournamentId: req.params.tournamentId })
      .populate('entryAId', 'name entryType')
      .populate('entryBId', 'name entryType')
      .sort({ roundNumber: 1, matchNumber: 1 })
    return res.json({ matches: matches.map(safeMatch) })
  } catch (error) {
    return next(error)
  }
})

router.get('/:tournamentId/standings', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const tournament = await Tournament.findById(req.params.tournamentId)
    if (!tournament) return res.status(404).json({ message: 'Tournament not found.' })
    if (tournament.format !== 'league') return res.status(400).json({ message: 'Standings are only available for league tournaments.' })

    const approvedEntries = await Entry.find({ tournamentId: tournament.id, status: 'approved' }).select('name entryType')
    const standings = new Map(approvedEntries.map((entry) => [entry.id, {
      entryId: entry.id, name: entry.name, entryType: entry.entryType,
      played: 0, wins: 0, draws: 0, losses: 0, points: 0, scoreFor: 0, scoreAgainst: 0, scoreDifference: 0,
    }]))
    const matches = await Match.find({ tournamentId: tournament.id, status: 'completed', resultOutcome: { $in: ['win', 'draw'] } }).sort({ roundNumber: 1, matchNumber: 1 })
    const mainField = tournament.scoringConfig.fields[0]?.key
    const numericScore = (match, side) => {
      if (tournament.gameName.toLowerCase().includes('cricket')) {
        const battingSide = match.cricketState?.find((innings) => innings.battingSide === side)
        return Number(battingSide?.runs || 0)
      }
      const value = (side === 'entryA' ? match.scoreA : match.scoreB)?.[mainField]
      const score = Number(value)
      return Number.isFinite(score) ? score : 0
    }

    for (const match of matches) {
      const first = standings.get(String(match.entryAId))
      const second = standings.get(String(match.entryBId))
      if (!first || !second) continue
      const scoreA = numericScore(match, 'entryA')
      const scoreB = numericScore(match, 'entryB')
      first.played += 1
      second.played += 1
      first.scoreFor += scoreA
      first.scoreAgainst += scoreB
      second.scoreFor += scoreB
      second.scoreAgainst += scoreA
      first.points += match.resultPointsA
      second.points += match.resultPointsB
      if (match.resultOutcome === 'draw') {
        first.draws += 1
        second.draws += 1
      } else if (String(match.winnerEntryId) === String(match.entryAId)) {
        first.wins += 1
        second.losses += 1
      } else {
        second.wins += 1
        first.losses += 1
      }
    }

    const rows = [...standings.values()].map((row) => ({ ...row, scoreDifference: row.scoreFor - row.scoreAgainst }))
    const tieBreakers = tournament.scoringConfig.tieBreakers.includes('points') ? tournament.scoringConfig.tieBreakers : ['points', ...tournament.scoringConfig.tieBreakers]
    rows.sort((first, second) => {
      for (const rule of tieBreakers) {
        if (rule === 'headToHead') {
          const direct = matches.find((match) => [String(match.entryAId), String(match.entryBId)].includes(first.entryId) && [String(match.entryAId), String(match.entryBId)].includes(second.entryId))
          if (direct?.winnerEntryId) return String(direct.winnerEntryId) === first.entryId ? -1 : 1
        } else {
          const difference = (second[rule] || 0) - (first[rule] || 0)
          if (difference) return difference
        }
      }
      return first.name.localeCompare(second.name)
    })
    return res.json({ standings: rows.map((row, index) => ({ rank: index + 1, ...row })), tieBreakers })
  } catch (error) {
    return next(error)
  }
})

router.get('/:tournamentId/bracket', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const tournament = await Tournament.findById(req.params.tournamentId)
    if (!tournament) return res.status(404).json({ message: 'Tournament not found.' })
    if (tournament.format !== 'knockout') return res.status(400).json({ message: 'Brackets are only available for knockout tournaments.' })
    const matches = await Match.find({ tournamentId: tournament.id })
      .populate('entryAId', 'name entryType')
      .populate('entryBId', 'name entryType')
      .sort({ roundNumber: 1, matchNumber: 1 })
    const rounds = [...new Set(matches.map((match) => match.roundNumber))].map((roundNumber) => ({
      roundNumber,
      matches: matches.filter((match) => match.roundNumber === roundNumber).map(safeMatch),
    }))
    return res.json({ rounds })
  } catch (error) {
    return next(error)
  }
})

router.patch('/:tournamentId/registration-status', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const body = z.object({ status: z.enum(['draft', 'registration_open']) }).strict().safeParse(req.body)
    if (!body.success) return res.status(400).json({ message: 'Choose draft or registration open.' })

    const tournament = await Tournament.findOne({ _id: req.params.tournamentId, organizerId: req.user.id })
    if (!tournament) return res.status(404).json({ message: 'Tournament not found.' })
    if (!['draft', 'registration_open'].includes(tournament.status)) {
      return res.status(409).json({ message: 'Registration cannot be changed after the tournament starts.' })
    }
    tournament.status = body.data.status
    await tournament.save()
    return res.json({ tournament: safeTournament(tournament) })
  } catch (error) {
    return next(error)
  }
})

const entrySchema = z.object({
  entryType: z.enum(['team', 'solo']),
  name: z.string().trim().min(2).max(80),
  members: z.array(z.string().trim().min(2).max(80)).max(30).default([]),
}).strict().superRefine((data, context) => {
  if (data.entryType === 'team' && data.members.length === 0) {
    context.addIssue({ code: 'custom', path: ['members'], message: 'Add at least one team member.' })
  }
})

router.post('/:tournamentId/entries', requireAuth, requireRole('captain'), async (req, res, next) => {
  let reservedTournamentId
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const result = entrySchema.safeParse(req.body)
    if (!result.success) return res.status(400).json({ message: result.error.issues.map((issue) => issue.message).join(' ') })

    const tournament = await Tournament.findOne({ _id: req.params.tournamentId, status: 'registration_open' })
    if (!tournament) return res.status(404).json({ message: 'This tournament is not open for registration.' })
    const isBgmi = tournament.gameName.toLowerCase().includes('bgmi')
    if (isBgmi && (result.data.entryType !== 'team' || result.data.members.length < 1 || result.data.members.length > 3)) {
      return res.status(400).json({ message: 'BGMI teams must have 2–4 players total, including the captain. Enter 1–3 teammates.' })
    }
    if (await Entry.exists({ tournamentId: tournament.id, captainId: req.user.id })) {
      return res.status(409).json({ message: 'You already have an entry for this tournament.' })
    }

    const reserved = await Tournament.findOneAndUpdate(
      {
        _id: tournament.id,
        status: 'registration_open',
        $or: [{ reservedEntries: { $lt: tournament.maxEntries } }, { reservedEntries: { $exists: false } }],
      },
      { $inc: { reservedEntries: 1 } },
      { new: true },
    )
    if (!reserved) return res.status(409).json({ message: 'This tournament has reached its entry limit or registration just closed.' })
    reservedTournamentId = reserved.id

    const entry = await Entry.create({
      ...result.data,
      members: result.data.members.map((name) => ({ name })),
      tournamentId: tournament.id,
      captainId: req.user.id,
    })
    return res.status(201).json({ entry: { id: entry.id, name: entry.name, entryType: entry.entryType, members: entry.members, status: entry.status } })
  } catch (error) {
    if (reservedTournamentId) await Tournament.updateOne({ _id: reservedTournamentId, reservedEntries: { $gt: 0 } }, { $inc: { reservedEntries: -1 } }).catch(() => {})
    if (error?.code === 11000) return res.status(409).json({ message: 'You already have an entry for this tournament.' })
    return next(error)
  }
})

router.post('/', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    const result = createSchema.safeParse(req.body)
    if (!result.success) {
      return res.status(400).json({ message: result.error.issues.map((issue) => issue.message).join(' ') })
    }

    const data = result.data
    const tournament = await Tournament.create({
      ...data,
      startDate: new Date(`${data.startDate}T00:00:00.000Z`),
      endDate: new Date(`${data.endDate}T23:59:59.999Z`),
      organizerId: req.user.id,
      status: 'draft',
    })
    return res.status(201).json({ tournament: safeTournament(tournament) })
  } catch (error) {
    return next(error)
  }
})

export default router

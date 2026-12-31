import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { isAdminUser, requireAuth, requireRole } from '../../middleware/auth.js'
import { Match } from '../../models/Match.js'
import { MatchEvent } from '../../models/MatchEvent.js'
import { Entry } from '../../models/Entry.js'
import { Tournament } from '../../models/Tournament.js'
import { emailHtml, sendEmail } from '../../services/email.js'

const router = Router()

function decideScoreOutcome(tournament, match) {
  const gameName = tournament.gameName.toLowerCase()
  if (gameName.includes('cricket')) {
    const entryAScore = match.cricketState?.find((innings) => innings.battingSide === 'entryA')?.runs
    const entryBScore = match.cricketState?.find((innings) => innings.battingSide === 'entryB')?.runs
    if (!Number.isFinite(entryAScore) || !Number.isFinite(entryBScore)) {
      return { error: 'Record an innings score for both sides before completing the match.' }
    }
    return { winner: entryAScore === entryBScore ? 'draw' : entryAScore > entryBScore ? 'entryA' : 'entryB' }
  }

  const fields = (tournament.scoringConfig.fields || []).filter((field) => field.type === 'number')
  if (!fields.length) return { error: 'Add at least one numeric score field to decide a match result.' }
  let hasComparableScore = false
  fields.sort((first, second) => {
    const rank = (field) => {
      const key = field.key.toLowerCase()
      if (key === 'points' || key === 'matchpoints') return 0
      if (/placement|rank/.test(key)) return 1
      if (/eliminations|kills/.test(key)) return 2
      return 3
    }
    return rank(first) - rank(second)
  })
  for (const field of fields) {
    const rawScoreA = match.scoreA?.[field.key]
    const rawScoreB = match.scoreB?.[field.key]
    if (rawScoreA === undefined || rawScoreA === null || rawScoreA === '' || rawScoreB === undefined || rawScoreB === null || rawScoreB === '') continue
    const scoreA = Number(rawScoreA)
    const scoreB = Number(rawScoreB)
    if (!Number.isFinite(scoreA) || !Number.isFinite(scoreB)) continue
    hasComparableScore = true
    if (scoreA === scoreB) continue
    const lowerWins = /placement|rank/.test(field.key.toLowerCase())
    return { winner: (lowerWins ? scoreA < scoreB : scoreA > scoreB) ? 'entryA' : 'entryB' }
  }
  if (!hasComparableScore) return { error: 'Enter numeric scores for both sides before completing this match.' }
  return { winner: 'draw' }
}

async function notifyMatchResult({ match, completed, tournament }) {
  try {
    const entries = await Entry.find({ _id: { $in: [match.entryAId, match.entryBId].filter(Boolean) } })
      .populate('captainId', 'name email')
      .lean()
    const entryA = entries.find((entry) => String(entry._id) === String(match.entryAId))
    const entryB = entries.find((entry) => String(entry._id) === String(match.entryBId))
    const winner = String(completed.winnerEntryId || '') === String(match.entryAId) ? entryA?.name
      : String(completed.winnerEntryId || '') === String(match.entryBId) ? entryB?.name : null
    const outcome = completed.resultOutcome === 'draw' ? 'The game ended in a tie.' : `Winner: ${winner || 'Match result recorded'}.`
    const formatScore = (name, values) => {
      const fields = tournament.scoringConfig?.fields || []
      const parts = fields.map((field) => {
        const isBgmiEliminations = tournament.gameName.toLowerCase().includes('bgmi') && ['kills', 'eliminations'].includes(field.key.toLowerCase())
        return `${isBgmiEliminations ? 'Eliminations' : field.label}: ${values?.[field.key] ?? '—'}`
      })
      return `${name}: ${parts.length ? parts.join(', ') : 'Score not recorded'}`
    }
    const score = completed.cricketState?.length
      ? completed.cricketState.map((innings) => {
        const name = innings.battingSide === 'entryA' ? entryA?.name : entryB?.name
        return `${name || 'Team'}: ${innings.runs}/${innings.wickets} (${innings.overs} overs)`
      }).join(' · ')
      : `${formatScore(entryA?.name || 'Entry A', completed.scoreA)} · ${formatScore(entryB?.name || 'Entry B', completed.scoreB)}`
    const recipients = [...new Set(entries.map((entry) => entry.captainId?.email).filter(Boolean))]
    const subject = `${tournament.name}: match result is available`
    const paragraphs = [
      `${entryA?.name || 'Entry A'} vs ${entryB?.name || 'Bye'} — Round ${match.roundNumber}, Match ${match.matchNumber}.`,
      score,
      outcome,
    ]
    const results = await Promise.allSettled(recipients.map((to) => sendEmail({ to, subject, html: emailHtml('Match result', paragraphs), text: paragraphs.join('\n\n') })))
    results.forEach((result, index) => {
      if (result.status === 'rejected') console.error(`Could not send match result email to captain ${index + 1}:`, result.reason?.message || result.reason)
    })
  } catch (error) {
    console.error('Could not prepare match result emails:', error.message)
  }
}

const scoreValueSchema = z.union([
  z.number().finite().min(0).max(1000000),
  z.string().max(100),
])

const eventSchema = z.discriminatedUnion('eventType', [
  z.object({
    eventType: z.literal('cricket_ball'),
    expectedVersion: z.number().int().min(0),
    innings: z.number().int().min(1).max(2),
    battingSide: z.enum(['entryA', 'entryB']),
    batter: z.string().trim().min(2).max(80),
    bowler: z.string().trim().min(2).max(80),
    runsOffBat: z.number().int().min(0).max(6),
    extraType: z.enum(['none', 'wide', 'no_ball', 'bye', 'leg_bye', 'penalty']),
    extraRuns: z.number().int().min(0).max(7),
    wicket: z.boolean(),
    wicketType: z.enum(['bowled', 'caught', 'lbw', 'run_out', 'stumped', 'hit_wicket', 'other']).nullable(),
    dismissedPlayer: z.string().trim().max(80).default(''),
  }).strict().superRefine((data, context) => {
    if (data.extraType === 'none' && data.extraRuns !== 0) context.addIssue({ code: 'custom', path: ['extraRuns'], message: 'Extra runs need an extras type.' })
    if (['wide', 'no_ball'].includes(data.extraType) && data.extraRuns < 1) context.addIssue({ code: 'custom', path: ['extraRuns'], message: 'A wide or no-ball must add at least one extra run.' })
    if (data.wicket && !data.wicketType) context.addIssue({ code: 'custom', path: ['wicketType'], message: 'Choose a wicket type.' })
    if (data.wicket && !data.dismissedPlayer) context.addIssue({ code: 'custom', path: ['dismissedPlayer'], message: 'Enter the dismissed player.' })
  }),
  z.object({
    eventType: z.literal('score_update'),
    expectedVersion: z.number().int().min(0),
    scoreA: z.record(z.string().min(1).max(40), scoreValueSchema),
    scoreB: z.record(z.string().min(1).max(40), scoreValueSchema),
  }).strict(),
])

function safeEntry(entry) {
  return entry?.name ? { id: entry.id, name: entry.name, entryType: entry.entryType } : null
}

function safeMatch(match, events = []) {
  return {
    id: match.id,
    tournamentId: match.tournamentId?.id || match.tournamentId,
    tournament: match.tournamentId?.name ? {
      id: match.tournamentId.id,
      name: match.tournamentId.name,
      gameName: match.tournamentId.gameName,
      format: match.tournamentId.format,
      scoringConfig: match.tournamentId.scoringConfig,
    } : undefined,
    roundNumber: match.roundNumber,
    matchNumber: match.matchNumber,
    entryA: safeEntry(match.entryAId),
    entryB: safeEntry(match.entryBId),
    status: match.status,
    scheduledAt: match.scheduledAt,
    scoreA: match.scoreA || {},
    scoreB: match.scoreB || {},
    cricketState: match.cricketState,
    scoreVersion: match.scoreVersion,
    winnerEntryId: match.winnerEntryId,
    resultOutcome: match.resultOutcome,
    resultPointsA: match.resultPointsA,
    resultPointsB: match.resultPointsB,
    events: events.map((event) => ({ id: event.id, sequence: event.sequence, eventType: event.eventType, payload: event.payload, createdAt: event.createdAt })),
  }
}

async function loadMatch(matchId) {
  const match = await Match.findById(matchId)
    .populate('tournamentId', 'name gameName format scoringConfig')
    .populate('entryAId', 'name entryType')
    .populate('entryBId', 'name entryType')
  if (!match) return null
  const events = await MatchEvent.find({ matchId }).sort({ sequence: -1 }).limit(200).lean()
  return safeMatch(match, events.reverse())
}

function makeCricketState(events) {
  const stateByInnings = new Map()
  for (const event of events) {
    const ball = event.payload
    if (!stateByInnings.has(ball.innings)) {
      stateByInnings.set(ball.innings, { innings: ball.innings, battingSide: ball.battingSide, runs: 0, wickets: 0, legalBalls: 0, overs: '0.0', extras: { wide: 0, no_ball: 0, bye: 0, leg_bye: 0, penalty: 0 } })
    }
    const innings = stateByInnings.get(ball.innings)
    innings.runs += ball.runsOffBat + ball.extraRuns
    if (ball.wicket) innings.wickets += 1
    if (ball.extraType !== 'none') innings.extras[ball.extraType] += ball.extraRuns
    if (!['wide', 'no_ball'].includes(ball.extraType)) innings.legalBalls += 1
    innings.overs = `${Math.floor(innings.legalBalls / 6)}.${innings.legalBalls % 6}`
    innings.lastBall = { over: ball.over, ballInOver: ball.ballInOver, batter: ball.batter, bowler: ball.bowler, runsOffBat: ball.runsOffBat, extraType: ball.extraType, extraRuns: ball.extraRuns, wicket: ball.wicket, wicketType: ball.wicketType, dismissedPlayer: ball.dismissedPlayer }
  }
  return [...stateByInnings.values()].sort((first, second) => first.innings - second.innings)
}

router.get('/:matchId', async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.matchId)) return res.status(400).json({ message: 'Match ID is invalid.' })
    const match = await loadMatch(req.params.matchId)
    if (!match) return res.status(404).json({ message: 'Match not found.' })
    return res.json({ match })
  } catch (error) {
    return next(error)
  }
})

router.post('/:matchId/score-events', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.matchId)) return res.status(400).json({ message: 'Match ID is invalid.' })
    const result = eventSchema.safeParse(req.body)
    if (!result.success) return res.status(400).json({ message: result.error.issues.map((issue) => issue.message).join(' ') })
    const data = result.data
    const match = await Match.findById(req.params.matchId).populate('tournamentId', 'organizerId gameName scoringConfig')
    if (!match || (!isAdminUser(req.user) && String(match.tournamentId.organizerId) !== req.user.id)) return res.status(404).json({ message: 'Match not found.' })
    if (match.status === 'completed') return res.status(409).json({ message: 'This match is already complete.' })

    const isCricket = match.tournamentId.gameName.toLowerCase().includes('cricket')
    if (isCricket !== (data.eventType === 'cricket_ball')) {
      return res.status(400).json({ message: isCricket ? 'Use a ball-by-ball event for cricket.' : 'Use a score update for this game.' })
    }
    if (data.eventType === 'score_update') {
      const fieldDefinitions = new Map(match.tournamentId.scoringConfig.fields.map((field) => [field.key, field]))
      const allowedFields = [...fieldDefinitions.keys()]
      const unknownFields = [...Object.keys(data.scoreA), ...Object.keys(data.scoreB)].filter((key) => !allowedFields.includes(key))
      if (unknownFields.length) return res.status(400).json({ message: `Unknown score field: ${unknownFields[0]}.` })
      for (const [side, scores] of [['Side A', data.scoreA], ['Side B', data.scoreB]]) {
        for (const [key, value] of Object.entries(scores)) {
          if ((fieldDefinitions.get(key).type === 'number' && typeof value !== 'number') || (fieldDefinitions.get(key).type === 'text' && typeof value !== 'string')) {
            return res.status(400).json({ message: `${side} ${fieldDefinitions.get(key).label} has the wrong value type.` })
          }
        }
      }
    }
    let previousBalls = []
    if (data.eventType === 'cricket_ball') {
      previousBalls = await MatchEvent.find({ matchId: match.id, eventType: 'cricket_ball', 'payload.innings': data.innings }).select('payload').lean()
      if (previousBalls.length && previousBalls[0].payload.battingSide !== data.battingSide) {
        return res.status(400).json({ message: 'The batting side cannot change during an innings.' })
      }
    }
    const scoreUpdate = { $inc: { scoreVersion: 1 }, $set: { status: 'live' } }
    if (data.eventType === 'score_update') {
      scoreUpdate.$set.scoreA = data.scoreA
      scoreUpdate.$set.scoreB = data.scoreB
    }
    const updated = await Match.findOneAndUpdate(
      { _id: match.id, scoreVersion: data.expectedVersion, status: { $in: ['scheduled', 'live'] } },
      scoreUpdate,
      { new: true },
    )
    if (!updated) return res.status(409).json({ message: 'This match score changed. Refresh the scorecard and try again.' })

    let payload
    if (data.eventType === 'cricket_ball') {
      const legalBalls = previousBalls.reduce((total, event) => total + (['wide', 'no_ball'].includes(event.payload.extraType) ? 0 : 1), 0)
      payload = { ...data, over: Math.floor(legalBalls / 6), ballInOver: legalBalls % 6 + 1 }
    } else {
      payload = { scoreA: data.scoreA, scoreB: data.scoreB }
    }

    const event = await MatchEvent.create({ matchId: match.id, sequence: updated.scoreVersion, eventType: data.eventType, payload, createdBy: req.user.id })
    if (data.eventType === 'cricket_ball') {
      const events = await MatchEvent.find({ matchId: match.id, eventType: 'cricket_ball' }).sort({ sequence: 1 }).lean()
      await Match.updateOne({ _id: match.id, scoreVersion: updated.scoreVersion }, { $set: { cricketState: makeCricketState(events) } })
    }
    const snapshot = await loadMatch(match.id)
    req.app.get('io')?.to(`match:${match.id}`).emit('match:update', snapshot)
    req.app.get('io')?.to(`tournament:${match.tournamentId.id}`).emit('match:update', snapshot)
    return res.status(201).json({ match: snapshot, event: { id: event.id, sequence: event.sequence, eventType: event.eventType, payload: event.payload, createdAt: event.createdAt } })
  } catch (error) {
    return next(error)
  }
})

router.patch('/:matchId/result', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.matchId)) return res.status(400).json({ message: 'Match ID is invalid.' })
    const body = z.object({ winner: z.enum(['entryA', 'entryB']).optional() }).strict().safeParse(req.body ?? {})
    if (!body.success) return res.status(400).json({ message: 'A tie-break winner must be one of the two match sides.' })
    const match = await Match.findById(req.params.matchId).populate('tournamentId', 'name organizerId format scoringConfig')
    if (!match || (!isAdminUser(req.user) && String(match.tournamentId.organizerId) !== req.user.id)) return res.status(404).json({ message: 'Match not found.' })
    const resolvingKnockoutTie = match.status === 'completed'
      && match.resultOutcome === 'draw'
      && match.tournamentId.format === 'knockout'
      && Boolean(body.data.winner)
    if (match.status === 'completed' && !resolvingKnockoutTie) return res.status(409).json({ message: 'This match is already complete.' })
    if (!match.entryBId) return res.status(400).json({ message: 'A bye match already has its winner.' })
    if (!resolvingKnockoutTie && body.data.winner) return res.status(400).json({ message: 'Match results are calculated automatically from the recorded scores.' })

    if (!resolvingKnockoutTie && match.scoreVersion < 1) return res.status(400).json({ message: 'Record both sides’ scores before completing this match.' })
    const outcome = resolvingKnockoutTie ? { winner: body.data.winner } : decideScoreOutcome(match.tournamentId, match)
    if (outcome.error) return res.status(400).json({ message: outcome.error })
    const winnerEntryId = outcome.winner === 'entryA' ? match.entryAId : outcome.winner === 'entryB' ? match.entryBId : undefined
    const resultOutcome = outcome.winner === 'draw' ? 'draw' : 'win'
    const isLeague = match.tournamentId.format === 'league'
    const resultPointsA = isLeague ? outcome.winner === 'draw' ? match.tournamentId.scoringConfig.drawPoints : outcome.winner === 'entryA' ? match.tournamentId.scoringConfig.winPoints : match.tournamentId.scoringConfig.lossPoints : 0
    const resultPointsB = isLeague ? outcome.winner === 'draw' ? match.tournamentId.scoringConfig.drawPoints : outcome.winner === 'entryB' ? match.tournamentId.scoringConfig.winPoints : match.tournamentId.scoringConfig.lossPoints : 0
    const completed = await Match.findOneAndUpdate(
      { _id: match.id, ...(resolvingKnockoutTie ? { status: 'completed', resultOutcome: 'draw' } : { status: { $in: ['scheduled', 'live'] } }) },
      { $set: { status: 'completed', winnerEntryId, resultOutcome, resultPointsA, resultPointsB } },
      { new: true },
    )
    if (!completed) return res.status(409).json({ message: 'This match was updated by someone else. Refresh and try again.' })

    if (match.tournamentId.format === 'knockout') {
      const roundMatches = await Match.find({ tournamentId: match.tournamentId.id, roundNumber: match.roundNumber }).sort({ matchNumber: 1 })
      if (roundMatches.length && roundMatches.every((roundMatch) => roundMatch.status === 'completed')
        && roundMatches.every((roundMatch) => roundMatch.resultOutcome !== 'draw')) {
        const winners = roundMatches.map((roundMatch) => roundMatch.winnerEntryId).filter(Boolean)
        if (winners.length === 1) {
          await Tournament.updateOne({ _id: match.tournamentId.id }, { $set: { status: 'completed' } })
        } else if (winners.length > 1 && !(await Match.exists({ tournamentId: match.tournamentId.id, roundNumber: match.roundNumber + 1 }))) {
          const nextRound = []
          for (let index = 0; index < winners.length; index += 2) {
            const entryAId = winners[index]
            const entryBId = winners[index + 1]
            const hasBye = !entryBId
            nextRound.push({ tournamentId: match.tournamentId.id, roundNumber: match.roundNumber + 1, matchNumber: Math.floor(index / 2) + 1, entryAId, entryBId, status: hasBye ? 'completed' : 'scheduled', winnerEntryId: hasBye ? entryAId : undefined, resultOutcome: hasBye ? 'bye' : undefined })
          }
          await Match.insertMany(nextRound, { ordered: true })
        }
      }
    } else if (!(await Match.exists({ tournamentId: match.tournamentId.id, status: { $ne: 'completed' } }))) {
      await Tournament.updateOne({ _id: match.tournamentId.id }, { $set: { status: 'completed' } })
    }

    await notifyMatchResult({ match, completed, tournament: match.tournamentId })

    const snapshot = await loadMatch(match.id)
    req.app.get('io')?.to(`match:${match.id}`).emit('match:update', snapshot)
    req.app.get('io')?.to(`tournament:${match.tournamentId.id}`).emit('match:update', snapshot)
    return res.json({ match: snapshot })
  } catch (error) {
    return next(error)
  }
})

export default router

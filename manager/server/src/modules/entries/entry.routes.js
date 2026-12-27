import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { requireAuth, requireRole } from '../../middleware/auth.js'
import { Entry } from '../../models/Entry.js'
import { Tournament } from '../../models/Tournament.js'

const router = Router()

function safeEntry(entry) {
  return {
    id: entry.id,
    name: entry.name,
    entryType: entry.entryType,
    members: entry.members.map((member) => member.name),
    status: entry.status,
    createdAt: entry.createdAt,
    captain: entry.captainId?.name
      ? { id: entry.captainId.id, name: entry.captainId.name, email: entry.captainId.email }
      : undefined,
    tournament: entry.tournamentId?.name
      ? { id: entry.tournamentId.id, name: entry.tournamentId.name, gameName: entry.tournamentId.gameName, status: entry.tournamentId.status }
      : undefined,
  }
}

router.get('/mine', requireAuth, requireRole('captain'), async (req, res, next) => {
  try {
    const entries = await Entry.find({ captainId: req.user.id })
      .populate('tournamentId', 'name gameName status')
      .sort({ createdAt: -1 }).limit(100)
    return res.json({ entries: entries.map(safeEntry) })
  } catch (error) {
    return next(error)
  }
})

router.get('/tournament/:tournamentId', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const ownsTournament = await Tournament.exists({ _id: req.params.tournamentId, organizerId: req.user.id })
    if (!ownsTournament) return res.status(404).json({ message: 'Tournament not found.' })
    const entries = await Entry.find({ tournamentId: req.params.tournamentId })
      .populate('captainId', 'name email')
      .sort({ status: 1, createdAt: 1 }).limit(512)
    return res.json({ entries: entries.map(safeEntry) })
  } catch (error) {
    return next(error)
  }
})

router.patch('/:entryId/review', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.entryId)) return res.status(400).json({ message: 'Entry ID is invalid.' })
    const body = z.object({ status: z.enum(['approved', 'rejected']) }).strict().safeParse(req.body)
    if (!body.success) return res.status(400).json({ message: 'Review status must be approved or rejected.' })

    const entry = await Entry.findById(req.params.entryId).populate('tournamentId', 'organizerId')
    if (!entry || String(entry.tournamentId.organizerId) !== req.user.id) {
      return res.status(404).json({ message: 'Entry not found.' })
    }
    if (entry.status !== 'pending') return res.status(409).json({ message: 'This entry has already been reviewed.' })

    const reviewed = await Entry.findOneAndUpdate(
      { _id: entry.id, status: 'pending' },
      { $set: { status: body.data.status, reviewedBy: req.user.id, reviewedAt: new Date() } },
      { new: true },
    ).populate('captainId', 'name email')
    if (!reviewed) return res.status(409).json({ message: 'This entry has already been reviewed.' })

    if (body.data.status === 'rejected') {
      await Tournament.updateOne({ _id: entry.tournamentId.id, reservedEntries: { $gt: 0 } }, { $inc: { reservedEntries: -1 } })
    }
    return res.json({ entry: safeEntry(reviewed) })
  } catch (error) {
    return next(error)
  }
})

export default router

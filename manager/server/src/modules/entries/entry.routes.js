import { Router } from 'express'
import mongoose from 'mongoose'
import { z } from 'zod'
import { isAdminUser, requireAuth, requireRole } from '../../middleware/auth.js'
import { Entry } from '../../models/Entry.js'
import { Tournament } from '../../models/Tournament.js'
import { emailHtml, sendEmail } from '../../services/email.js'
import { sendWhatsAppTemplate } from '../../services/whatsapp.js'

const router = Router()

const logoDataSchema = z.union([
  z.literal(''),
  z.string().max(1500000).regex(/^data:image\/(?:png|jpeg|webp);base64,/i, 'Upload a PNG, JPG, or WebP image.'),
])

function safeEntry(entry) {
  return {
    id: entry.id,
    name: entry.name,
    entryType: entry.entryType,
    teamLogoData: entry.teamLogoData || '',
    playerRole: entry.playerRole || '',
    gamePlayerName: entry.gamePlayerName || '',
    gamePlayerId: entry.gamePlayerId || '',
    members: entry.members.map((member) => ({
      name: member.name,
      role: member.role || '',
      teamDesignation: member.teamDesignation || 'player',
      gamePlayerName: member.gamePlayerName || '',
      gamePlayerId: member.gamePlayerId || '',
    })),
    status: entry.status,
    createdAt: entry.createdAt,
    captain: entry.captainId?.name
      ? { id: entry.captainId.id, name: entry.captainId.name, email: entry.captainId.email }
      : undefined,
    tournament: entry.tournamentId?.name
      ? {
          id: entry.tournamentId.id,
          name: entry.tournamentId.name,
          gameName: entry.tournamentId.gameName,
          category: entry.tournamentId.category,
          status: entry.tournamentId.status,
          participationMode: entry.tournamentId.participationMode || (entry.tournamentId.playersPerTeam > 1 ? 'team' : 'solo'),
          playingTeamSize: entry.tournamentId.playingTeamSize ?? entry.tournamentId.playersPerTeam ?? 1,
          rosterSize: entry.tournamentId.rosterSize ?? entry.tournamentId.playersPerTeam ?? 1,
        }
      : undefined,
  }
}

async function sendReviewNotifications(entry) {
  const approved = entry.status === 'approved'
  const title = approved ? 'Your tournament entry is approved' : 'Your tournament entry was not approved'
  const paragraph = approved
    ? `Your entry “${entry.name}” for ${entry.tournamentId?.name || 'the tournament'} has been approved.`
    : `Your entry “${entry.name}” for ${entry.tournamentId?.name || 'the tournament'} was not approved.`
  const tasks = []

  if (entry.captainId?.email) {
    tasks.push(sendEmail({
      to: entry.captainId.email,
      subject: `${title}: ${entry.tournamentId?.name || 'NammaArena'}`,
      text: paragraph,
      html: emailHtml(title, [paragraph]),
    }).then(() => ({ channel: 'email', status: 'accepted' })).catch((error) => {
      console.error('Entry review email failed:', error.message)
      return { channel: 'email', status: 'failed', message: error.message }
    }))
  } else {
    tasks.push(Promise.resolve({ channel: 'email', status: 'skipped', message: 'Captain email is unavailable.' }))
  }

  if (entry.captainId?.whatsappOptIn && entry.captainId?.phone) {
    tasks.push(sendWhatsAppTemplate({
      to: entry.captainId.phone,
      templateName: process.env.WHATSAPP_APPROVAL_TEMPLATE,
      parameters: [entry.name, entry.tournamentId?.name || 'the tournament', entry.status],
    }).then((result) => ({ channel: 'whatsapp', status: result?.skipped ? 'skipped' : 'accepted' })).catch((error) => {
      console.error('Entry review WhatsApp failed:', error.message)
      return { channel: 'whatsapp', status: 'failed', message: error.message }
    }))
  } else {
    tasks.push(Promise.resolve({ channel: 'whatsapp', status: 'skipped', message: 'No opted-in WhatsApp number is available.' }))
  }

  return Promise.all(tasks)
}

router.get('/mine', requireAuth, requireRole('captain'), async (req, res, next) => {
  try {
    const entries = await Entry.find({ captainId: req.user.id })
      .populate('tournamentId', 'name gameName category status participationMode playingTeamSize rosterSize playersPerTeam')
      .sort({ createdAt: -1 }).limit(100)
    return res.json({ entries: entries.map(safeEntry) })
  } catch (error) {
    return next(error)
  }
})

router.get('/tournament/:tournamentId', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.tournamentId)) return res.status(400).json({ message: 'Tournament ID is invalid.' })
    const ownsTournament = isAdminUser(req.user) || await Tournament.exists({ _id: req.params.tournamentId, organizerId: req.user.id })
    if (!ownsTournament) return res.status(404).json({ message: 'Tournament not found.' })
    const entries = await Entry.find({ tournamentId: req.params.tournamentId })
      .populate('captainId', 'name email')
      .sort({ status: 1, createdAt: 1 }).limit(512)
    return res.json({ entries: entries.map(safeEntry) })
  } catch (error) {
    return next(error)
  }
})

router.patch('/:entryId/roster', requireAuth, async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.entryId)) return res.status(400).json({ message: 'Entry ID is invalid.' })
    const activeRole = req.get('x-active-role')
    if (!['captain', 'organizer'].includes(activeRole) || !req.user.roles.includes(activeRole)) {
      return res.status(403).json({ message: 'Switch to player or organizer mode to edit this roster.' })
    }
    const body = z.object({
      teamLogoData: logoDataSchema.optional(),
      members: z.array(z.object({
        name: z.string().trim().min(2).max(80),
        role: z.string().trim().min(2).max(40).optional(),
        teamDesignation: z.enum(['player', 'captain', 'vice_captain']).optional(),
        gamePlayerName: z.string().trim().min(2).max(80).optional(),
        gamePlayerId: z.string().trim().min(1).max(80).optional(),
      }).strict()).max(49),
    }).strict().safeParse(req.body)
    if (!body.success) return res.status(400).json({ message: 'Enter valid names for the team roster.' })

    const entry = await Entry.findById(req.params.entryId)
      .populate('captainId', 'name email')
      .populate('tournamentId', 'name gameName category organizerId status participationMode playingTeamSize rosterSize playersPerTeam')
    if (!entry?.tournamentId) return res.status(404).json({ message: 'Registration not found.' })
    const isCaptain = activeRole === 'captain' && String(entry.captainId?._id) === req.user.id
    const isOrganizer = isAdminUser(req.user) || (activeRole === 'organizer' && String(entry.tournamentId.organizerId) === req.user.id)
    if (!isCaptain && !isOrganizer) return res.status(404).json({ message: 'Registration not found.' })
    if (entry.entryType !== 'team' || entry.status === 'rejected' || entry.tournamentId.status === 'completed') {
      return res.status(409).json({ message: 'This team roster can no longer be edited.' })
    }

    const rosterSize = entry.tournamentId.rosterSize ?? entry.tournamentId.playersPerTeam ?? 1
    const isLegacyRoster = body.data.members.length === rosterSize - 1
    if (body.data.members.length !== rosterSize && !isLegacyRoster) {
      return res.status(400).json({ message: `Enter exactly ${rosterSize} team player names. The team manager is separate from the playing squad.` })
    }
    const allNames = body.data.members.map((member) => member.name.trim().toLowerCase())
    if (new Set(allNames).size !== allNames.length) return res.status(400).json({ message: 'Each team player name must be unique.' })
    if (!isLegacyRoster) {
      const designations = body.data.members.map((member) => member.teamDesignation)
      if (designations.filter((designation) => designation === 'captain').length !== 1 || designations.filter((designation) => designation === 'vice_captain').length !== 1) {
        return res.status(400).json({ message: 'Choose exactly one team captain and one vice-captain from the roster.' })
      }
    }
    if (entry.tournamentId.category === 'sport' && body.data.members.some((member) => !member.role)) {
      return res.status(400).json({ message: 'Select a sport role for every squad member.' })
    }
    if (entry.tournamentId.category === 'esport' && body.data.members.some((member) => !member.gamePlayerName || !member.gamePlayerId)) {
      return res.status(400).json({ message: 'Enter the in-game name and game ID for every squad member.' })
    }

    entry.members = body.data.members
    if (body.data.teamLogoData !== undefined) entry.teamLogoData = body.data.teamLogoData
    await entry.save()
    return res.json({ entry: safeEntry(entry) })
  } catch (error) {
    return next(error)
  }
})

router.patch('/:entryId/review', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.entryId)) return res.status(400).json({ message: 'Entry ID is invalid.' })
    const body = z.object({ status: z.enum(['approved', 'rejected']) }).strict().safeParse(req.body)
    if (!body.success) return res.status(400).json({ message: 'Review status must be approved or rejected.' })

    const entry = await Entry.findById(req.params.entryId).populate('tournamentId', 'organizerId name gameName')
    if (!entry || (!isAdminUser(req.user) && String(entry.tournamentId.organizerId) !== req.user.id)) {
      return res.status(404).json({ message: 'Entry not found.' })
    }
    if (entry.status !== 'pending') return res.status(409).json({ message: 'This entry has already been reviewed.' })

    const reviewed = await Entry.findOneAndUpdate(
      { _id: entry.id, status: 'pending' },
      { $set: { status: body.data.status, reviewedBy: req.user.id, reviewedAt: new Date() } },
      { new: true },
    ).populate('captainId', 'name email phone whatsappOptIn').populate('tournamentId', 'name gameName')
    if (!reviewed) return res.status(409).json({ message: 'This entry has already been reviewed.' })

    if (body.data.status === 'rejected') {
      await Tournament.updateOne({ _id: entry.tournamentId.id, reservedEntries: { $gt: 0 } }, { $inc: { reservedEntries: -1 } })
    }
    const notifications = await sendReviewNotifications(reviewed)
    return res.json({ entry: safeEntry(reviewed), notifications })
  } catch (error) {
    return next(error)
  }
})

router.post('/:entryId/resend-notification', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.entryId)) return res.status(400).json({ message: 'Entry ID is invalid.' })
    const entry = await Entry.findById(req.params.entryId)
      .populate('captainId', 'name email phone whatsappOptIn')
      .populate('tournamentId', 'organizerId name gameName')
    if (!entry || (!isAdminUser(req.user) && String(entry.tournamentId?.organizerId) !== req.user.id)) {
      return res.status(404).json({ message: 'Entry not found.' })
    }
    if (entry.status === 'pending') return res.status(409).json({ message: 'Review this entry before sending its decision notification.' })

    const notifications = await sendReviewNotifications(entry)
    if (!notifications.some((notification) => notification.status === 'accepted')) {
      const emailIssue = notifications.find((notification) => notification.channel === 'email' && notification.status === 'failed')
      return res.status(503).json({
        message: emailIssue?.message || 'No notification was sent. The captain needs an email address or an opted-in WhatsApp number with messaging configured.',
        notifications,
      })
    }
    return res.json({ notifications })
  } catch (error) {
    return next(error)
  }
})

router.delete('/:entryId', requireAuth, requireRole('organizer'), async (req, res, next) => {
  try {
    if (!mongoose.isValidObjectId(req.params.entryId)) return res.status(400).json({ message: 'Entry ID is invalid.' })
    const entry = await Entry.findById(req.params.entryId)
      .populate('tournamentId', 'organizerId status fixturesGenerated')
    if (!entry?.tournamentId || (!isAdminUser(req.user) && String(entry.tournamentId.organizerId) !== req.user.id)) {
      return res.status(404).json({ message: 'Entry not found.' })
    }
    if (entry.status !== 'approved') return res.status(409).json({ message: 'Only approved entries can be removed here.' })
    if (entry.tournamentId.fixturesGenerated || ['in_progress', 'completed'].includes(entry.tournamentId.status)) {
      return res.status(409).json({ message: 'This entry cannot be removed after fixtures have been generated.' })
    }

    const removed = await Entry.findOneAndDelete({ _id: entry.id, status: 'approved' })
    if (!removed) return res.status(409).json({ message: 'This entry was already removed or changed.' })
    await Tournament.updateOne({ _id: entry.tournamentId.id, reservedEntries: { $gt: 0 } }, { $inc: { reservedEntries: -1 } })
    return res.json({ removed: true, entryId: entry.id })
  } catch (error) {
    return next(error)
  }
})

export default router

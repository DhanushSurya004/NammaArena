import { Router } from 'express'
import { isConfiguredAdmin, requireAuth, requireRole } from '../../middleware/auth.js'
import { User } from '../../models/User.js'
import { Tournament } from '../../models/Tournament.js'
import { Entry } from '../../models/Entry.js'
import { Match } from '../../models/Match.js'
import { AdminInvite } from '../../models/AdminInvite.js'
import { emailHtml, sendEmail } from '../../services/email.js'
import mongoose from 'mongoose'
import { z } from 'zod'

const router = Router()

router.get('/access', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    const [admins, pendingInvites] = await Promise.all([
      User.find({ roles: 'admin' }).select('name email createdAt').sort({ createdAt: 1 }).lean(),
      AdminInvite.find({ expiresAt: { $gt: new Date() } }).select('email expiresAt createdAt').sort({ createdAt: -1 }).lean(),
    ])
    const adminRows = admins.map((account) => ({ id: String(account._id), name: account.name, email: account.email, primary: isConfiguredAdmin(account.email) }))
    if (!adminRows.some((account) => account.primary) && isConfiguredAdmin(req.user.email)) {
      adminRows.unshift({ id: String(req.user._id), name: req.user.name, email: req.user.email, primary: true })
    }
    return res.json({ admins: adminRows, pendingInvites: pendingInvites.map((invite) => ({ email: invite.email, expiresAt: invite.expiresAt, createdAt: invite.createdAt })), canManage: isConfiguredAdmin(req.user.email) })
  } catch (error) { return next(error) }
})

router.post('/access/invite', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (!isConfiguredAdmin(req.user.email)) return res.status(403).json({ message: 'Only the primary NammaArena admin can grant admin access.' })
    const parsed = z.object({ email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()) }).strict().safeParse(req.body)
    if (!parsed.success) return res.status(400).json({ message: parsed.error.issues[0]?.message || 'Enter a valid email address.' })
    const { email } = parsed.data
    const existingAdmin = await User.exists({ email, roles: 'admin' })
    if (existingAdmin || isConfiguredAdmin(email)) return res.status(409).json({ message: 'This email already has admin access.' })
    const expiresAt = new Date(Date.now() + 7 * 24 * 60 * 60 * 1000)
    await AdminInvite.findOneAndUpdate({ email }, { $set: { invitedBy: req.user._id, expiresAt } }, { upsert: true, new: true, setDefaultsOnInsert: true })
    const signInUrl = `${(process.env.CLIENT_ORIGIN || 'http://localhost:5173').replace(/\/$/, '')}/login`
    try {
      await sendEmail({
        to: email,
        subject: 'You have been invited to NammaArena admin access',
        text: `The NammaArena primary admin invited this email to become a platform admin. Sign in or create an account with this exact email within 7 days: ${signInUrl}`,
        html: emailHtml('Admin access invitation', ['The NammaArena primary admin invited this email to manage the platform.', 'Sign in or create an account using this exact email address within 7 days. Admin access activates after you sign in with a verified email.'], { label: 'Open NammaArena', url: signInUrl }),
      })
    } catch (mailError) {
      await AdminInvite.deleteOne({ email })
      console.error('Admin invitation email failed:', mailError.message)
      return res.status(503).json({ message: 'Could not send the invitation email. Check the Gmail sender setup and try again.' })
    }
    return res.status(201).json({ message: `Admin invitation sent to ${email}.`, email })
  } catch (error) { return next(error) }
})

router.delete('/access/admins/:userId', requireAuth, requireRole('admin'), async (req, res, next) => {
  try {
    if (!isConfiguredAdmin(req.user.email)) return res.status(403).json({ message: 'Only the primary NammaArena admin can remove admin access.' })
    if (!mongoose.isValidObjectId(req.params.userId)) return res.status(400).json({ message: 'Admin account was not found.' })
    const target = await User.findById(req.params.userId).select('email roles')
    if (!target) return res.status(404).json({ message: 'Admin account was not found.' })
    if (isConfiguredAdmin(target.email)) return res.status(403).json({ message: 'The primary NammaArena admin cannot be removed.' })
    target.roles = (target.roles || []).filter((role) => role !== 'admin')
    await target.save()
    return res.json({ message: `Admin access removed from ${target.email}.` })
  } catch (error) { return next(error) }
})

router.get('/overview', requireAuth, requireRole('admin'), async (_req, res, next) => {
  try {
    const [users, organizers, tournaments, liveMatches, pendingEntries, recentUsers, recentTournaments] = await Promise.all([
      User.countDocuments(),
      User.countDocuments({ $or: [{ roles: 'organizer' }, { role: 'organizer' }] }),
      Tournament.countDocuments(),
      Match.countDocuments({ status: 'live' }),
      Entry.countDocuments({ status: 'pending' }),
      User.find().select('name email roles createdAt emailVerified').sort({ createdAt: -1 }).limit(12).lean(),
      Tournament.find().select('name gameName category status startDate createdAt organizerId').populate('organizerId', 'name email').sort({ createdAt: -1 }).limit(8).lean(),
    ])

    return res.json({
      stats: { users, organizers, tournaments, liveMatches, pendingEntries },
      recentUsers: recentUsers.map((user) => ({
        id: user._id,
        name: user.name,
        email: user.email,
        roles: [...new Set(['captain', ...(user.roles || []), ...(isConfiguredAdmin(user.email) ? ['admin'] : [])])],
        emailVerified: Boolean(user.emailVerified),
        createdAt: user.createdAt,
      })),
      recentTournaments: recentTournaments.map((tournament) => ({
        id: tournament._id,
        name: tournament.name,
        gameName: tournament.gameName,
        category: tournament.category,
        status: tournament.status,
        startDate: tournament.startDate,
        organizer: tournament.organizerId ? { name: tournament.organizerId.name, email: tournament.organizerId.email } : null,
      })),
    })
  } catch (error) {
    return next(error)
  }
})

export default router

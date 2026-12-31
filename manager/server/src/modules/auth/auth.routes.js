import { Router } from 'express'
import bcrypt from 'bcryptjs'
import { createHash, randomInt } from 'node:crypto'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { User } from '../../models/User.js'
import { AdminInvite } from '../../models/AdminInvite.js'
import { isConfiguredAdmin, requireAuth, requireRole } from '../../middleware/auth.js'
import { emailHtml, sendEmail } from '../../services/email.js'
import { verifyGoogleCredential } from '../../services/google-token.js'

const router = Router()
const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80, 'Name is too long.'),
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  phone: z.preprocess((value) => value === '' ? undefined : value, z.string().trim().regex(/^\+[1-9]\d{7,14}$/, 'Enter a phone number with country code, such as +919876543210.').optional()),
  whatsappOptIn: z.boolean().default(false),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(72, 'Password is too long.')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password cannot exceed 72 bytes.'),
}).strict().superRefine((data, context) => {
  if (data.whatsappOptIn && !data.phone) {
    context.addIssue({ code: 'custom', path: ['phone'], message: 'Add your phone number to receive WhatsApp updates.' })
  }
})
const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1, 'Password is required.').max(72),
}).strict()
const verifyEmailSchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
  code: z.string().regex(/^\d{6}$/, 'Enter the 6-digit code from your email.'),
}).strict()
const emailOnlySchema = z.object({
  email: z.string().trim().email().max(254).transform((value) => value.toLowerCase()),
}).strict()

const hashVerificationCode = (code) => createHash('sha256').update(code).digest('hex')

async function sendVerificationCode(email, code) {
  await sendEmail({
    to: email,
    subject: 'Verify your NammaArena account',
    text: `Your NammaArena verification code is ${code}. It expires in 10 minutes.`,
    html: emailHtml('Verify your email', [`Your NammaArena verification code is ${code}.`, 'This code expires in 10 minutes. If you did not request this, you can ignore this email.']),
  })
}

function validate(schema, body) {
  const result = schema.safeParse(body)
  if (!result.success) {
    return { error: result.error.issues.map((issue) => issue.message).join(' ') }
  }
  return { data: result.data }
}

function createToken(user) {
  return jwt.sign({ role: user.role }, process.env.JWT_SECRET, {
    subject: user.id,
    expiresIn: process.env.JWT_EXPIRES_IN || '30d',
  })
}

function publicUser(user) {
  const roles = [...new Set(['captain', ...(user.roles || []), ...(user.role ? [user.role] : []), ...(isConfiguredAdmin(user.email) ? ['admin', 'organizer'] : [])])]
  if (roles.includes('admin')) roles.push('organizer')
  return { id: user.id, name: user.name, email: user.email, roles }
}

async function applyPendingAdminInvite(user) {
  const invite = await AdminInvite.findOne({ email: user.email, expiresAt: { $gt: new Date() } })
  if (!invite) return user
  if (!user.roles?.includes('admin')) {
    user.roles = [...new Set([...(user.roles || []), 'admin'])]
    await user.save()
  }
  await AdminInvite.deleteOne({ _id: invite._id })
  return user
}

router.post('/register', async (req, res, next) => {
  try {
    const { data, error } = validate(registerSchema, req.body)
    if (error) return res.status(400).json({ message: error })
    const existingUser = await User.exists({ email: data.email })
    if (existingUser) return res.status(409).json({ message: 'An account with this email already exists.' })

    const passwordHash = await bcrypt.hash(data.password, 12)
    const code = String(randomInt(100000, 1000000))
    const user = await User.create({
      name: data.name,
      email: data.email,
      phone: data.phone,
      whatsappOptIn: data.whatsappOptIn,
      passwordHash,
      roles: ['captain'],
      emailVerified: false,
      emailVerificationCodeHash: hashVerificationCode(code),
      emailVerificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
    })
    try {
      await sendVerificationCode(user.email, code)
    } catch (emailError) {
      await User.deleteOne({ _id: user.id, emailVerified: false })
      console.error('Registration verification email failed:', emailError.message)
      return res.status(503).json({ message: 'We could not send a verification email. Please try again later.' })
    }
    return res.status(201).json({ message: 'Check your email for a 6-digit verification code.' })
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: 'An account with this email already exists.' })
    return next(error)
  }
})

router.post('/login', async (req, res, next) => {
  try {
    const { data, error } = validate(loginSchema, req.body)
    if (error) return res.status(400).json({ message: error })

    const user = await User.findOne({ email: data.email }).select('+passwordHash +role')
    const passwordMatches = user?.passwordHash && await bcrypt.compare(data.password, user.passwordHash)
    if (!passwordMatches) return res.status(401).json({ message: 'Email or password is incorrect.' })
    if (!user.emailVerified) return res.status(403).json({ message: 'Verify your email before signing in.' })
    await applyPendingAdminInvite(user)
    return res.json({ token: createToken(user), user: publicUser(user) })
  } catch (error) {
    return next(error)
  }
})

router.post('/google', async (req, res, next) => {
  try {
    const credential = z.string().min(20).max(8192).safeParse(req.body?.credential)
    if (!credential.success) return res.status(400).json({ message: 'Google sign-in response is missing or invalid.' })
    const clientId = process.env.GOOGLE_CLIENT_ID
    if (!clientId) return res.status(503).json({ message: 'Google sign-in is not configured yet.' })

    let profile
    try {
      profile = await verifyGoogleCredential(credential.data, clientId)
    } catch (verifyError) {
      if (verifyError.message === 'Could not retrieve Google signing keys.') return res.status(503).json({ message: 'Google sign-in is temporarily unavailable. Please try again.' })
      return res.status(401).json({ message: 'Google sign-in could not be verified. Please try again.' })
    }
    if (!profile?.sub || !profile.email || profile.email_verified !== true) {
      return res.status(401).json({ message: 'Google did not provide a verified email address.' })
    }
    const email = profile.email.trim().toLowerCase()
    let user = await User.findOne({ $or: [{ googleId: profile.sub }, { email }] }).select('+googleId +role')
    if (user) {
      if (user.googleId && user.googleId !== profile.sub) return res.status(409).json({ message: 'This email is linked to another Google account.' })
      user.googleId = profile.sub
      user.emailVerified = true
      if (!user.name && profile.name) user.name = profile.name.slice(0, 80)
      await user.save()
    } else {
      user = await User.create({
        name: (profile.name || email.split('@')[0]).slice(0, 80),
        email,
        googleId: profile.sub,
        emailVerified: true,
        roles: ['captain'],
      })
    }
    await applyPendingAdminInvite(user)
    return res.json({ token: createToken(user), user: publicUser(user) })
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: 'An account with this Google email already exists. Sign in with its linked method.' })
    if (error?.name === 'Error' && /token|audience|issuer/i.test(error.message)) return res.status(401).json({ message: 'Google sign-in could not be verified. Please try again.' })
    return next(error)
  }
})

router.post('/verify-email', async (req, res, next) => {
  try {
    const { data, error } = validate(verifyEmailSchema, req.body)
    if (error) return res.status(400).json({ message: error })

    const user = await User.findOneAndUpdate({
      email: data.email,
      emailVerified: false,
      emailVerificationCodeHash: hashVerificationCode(data.code),
      emailVerificationExpiresAt: { $gt: new Date() },
    }, {
      $set: { emailVerified: true },
      $unset: { emailVerificationCodeHash: 1, emailVerificationExpiresAt: 1 },
    }, { new: true })
    if (!user) return res.status(400).json({ message: 'That code is invalid or expired. Request a new one and try again.' })
    await applyPendingAdminInvite(user)
    return res.json({ token: createToken(user), user: publicUser(user) })
  } catch (error) {
    return next(error)
  }
})

router.post('/resend-verification', async (req, res, next) => {
  try {
    const { data, error } = validate(emailOnlySchema, req.body)
    if (error) return res.status(400).json({ message: error })
    const user = await User.findOne({ email: data.email, emailVerified: false })
    if (user) {
      const code = String(randomInt(100000, 1000000))
      await User.updateOne({ _id: user.id, emailVerified: false }, {
        $set: {
          emailVerificationCodeHash: hashVerificationCode(code),
          emailVerificationExpiresAt: new Date(Date.now() + 10 * 60 * 1000),
        },
      })
      try {
        await sendVerificationCode(user.email, code)
      } catch (emailError) {
        console.error('Verification resend failed:', emailError.message)
        return res.status(503).json({ message: 'We could not send a verification email. Please try again later.' })
      }
    }
    return res.json({ message: 'If that account needs verification, a new code has been sent.' })
  } catch (error) {
    return next(error)
  }
})

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) })
})

router.post('/enable-organizer', requireAuth, async (req, res, next) => {
  try {
    const user = await User.findByIdAndUpdate(req.user.id, { $addToSet: { roles: 'organizer' } }, { new: true }).select('_id name email roles +role')
    if (!user) return res.status(401).json({ message: 'This account no longer exists. Sign in again.' })
    return res.json({ user: publicUser(user) })
  } catch (error) {
    return next(error)
  }
})

// Example organizer-only route to demonstrate the role guard for future features.
router.get('/organizer-check', requireAuth, requireRole('organizer'), (req, res) => {
  res.json({ message: 'Organizer access confirmed.' })
})

export default router

import { Router } from 'express'
import bcrypt from 'bcryptjs'
import jwt from 'jsonwebtoken'
import { z } from 'zod'
import { User } from '../../models/User.js'
import { requireAuth, requireRole } from '../../middleware/auth.js'

const router = Router()
const registerSchema = z.object({
  name: z.string().trim().min(2, 'Name must be at least 2 characters.').max(80, 'Name is too long.'),
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(8, 'Password must be at least 8 characters.').max(72, 'Password is too long.')
    .refine((value) => Buffer.byteLength(value, 'utf8') <= 72, 'Password cannot exceed 72 bytes.'),
  role: z.enum(['organizer', 'captain']).default('captain'),
  inviteCode: z.string().max(128).optional(),
}).strict()
const loginSchema = z.object({
  email: z.string().trim().email('Enter a valid email address.').max(254).transform((value) => value.toLowerCase()),
  password: z.string().min(1, 'Password is required.').max(72),
}).strict()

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
  return { id: user.id, name: user.name, email: user.email, role: user.role }
}

router.post('/register', async (req, res, next) => {
  try {
    const { data, error } = validate(registerSchema, req.body)
    if (error) return res.status(400).json({ message: error })
    if (data.role === 'organizer' && (!process.env.ORGANIZER_SIGNUP_CODE || data.inviteCode !== process.env.ORGANIZER_SIGNUP_CODE)) {
      return res.status(403).json({ message: 'A valid organizer invite code is required.' })
    }

    const existingUser = await User.exists({ email: data.email })
    if (existingUser) return res.status(409).json({ message: 'An account with this email already exists.' })

    const passwordHash = await bcrypt.hash(data.password, 12)
    const user = await User.create({ name: data.name, email: data.email, passwordHash, role: data.role })
    return res.status(201).json({ token: createToken(user), user: publicUser(user) })
  } catch (error) {
    if (error?.code === 11000) return res.status(409).json({ message: 'An account with this email already exists.' })
    return next(error)
  }
})

router.post('/login', async (req, res, next) => {
  try {
    const { data, error } = validate(loginSchema, req.body)
    if (error) return res.status(400).json({ message: error })

    const user = await User.findOne({ email: data.email }).select('+passwordHash')
    const passwordMatches = user && await bcrypt.compare(data.password, user.passwordHash)
    if (!passwordMatches) return res.status(401).json({ message: 'Email or password is incorrect.' })
    return res.json({ token: createToken(user), user: publicUser(user) })
  } catch (error) {
    return next(error)
  }
})

router.get('/me', requireAuth, (req, res) => {
  res.json({ user: publicUser(req.user) })
})

// Example organizer-only route to demonstrate the role guard for future features.
router.get('/organizer-check', requireAuth, requireRole('organizer'), (req, res) => {
  res.json({ message: 'Organizer access confirmed.' })
})

export default router

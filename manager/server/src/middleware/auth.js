import jwt from 'jsonwebtoken'
import { User } from '../models/User.js'

export async function requireAuth(req, res, next) {
  const header = req.get('authorization') || ''
  const [scheme, token] = header.split(' ')
  if (scheme !== 'Bearer' || !token) {
    return res.status(401).json({ message: 'Sign in to continue.' })
  }

  try {
    const payload = jwt.verify(token, process.env.JWT_SECRET)
    const user = await User.findById(payload.sub).select('_id name email roles +role')
    if (!user) return res.status(401).json({ message: 'This account no longer exists. Sign in again.' })
    user.roles = [...new Set(['captain', ...(user.roles || []), ...(user.role ? [user.role] : [])])]
    req.user = user
    return next()
  } catch {
    return res.status(401).json({ message: 'Your session is invalid or expired. Sign in again.' })
  }
}

export function requireRole(...allowedRoles) {
  return (req, res, next) => {
    if (!req.user) return res.status(401).json({ message: 'Sign in to continue.' })
    const activeRole = req.get('x-active-role')
    const roles = req.user.roles || []
    if (!activeRole || !allowedRoles.includes(activeRole) || !roles.includes(activeRole)) {
      return res.status(403).json({ message: 'You do not have permission to do that.' })
    }
    return next()
  }
}

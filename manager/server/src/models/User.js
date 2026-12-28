import mongoose from 'mongoose'

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, unique: true, index: true },
  phone: { type: String, trim: true, match: /^\+[1-9]\d{7,14}$/ },
  whatsappOptIn: { type: Boolean, default: false },
  emailVerified: { type: Boolean, default: true, index: true },
  emailVerificationCodeHash: { type: String, select: false },
  emailVerificationExpiresAt: { type: Date, select: false },
  passwordHash: { type: String, select: false },
  googleId: { type: String, unique: true, sparse: true, select: false },
  role: { type: String, required: true, enum: ['organizer', 'captain'], default: 'captain' },
}, { timestamps: true })

export const User = mongoose.model('User', userSchema)

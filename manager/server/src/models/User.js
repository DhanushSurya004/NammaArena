import mongoose from 'mongoose'

const userSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, unique: true, index: true },
  passwordHash: { type: String, required: true, select: false },
  role: { type: String, required: true, enum: ['organizer', 'captain'], default: 'captain' },
}, { timestamps: true })

export const User = mongoose.model('User', userSchema)

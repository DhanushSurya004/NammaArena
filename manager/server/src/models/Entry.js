import mongoose from 'mongoose'

const memberSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
}, { _id: false })

const entrySchema = new mongoose.Schema({
  tournamentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', required: true, index: true },
  captainId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  entryType: { type: String, required: true, enum: ['team', 'solo'] },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  members: { type: [memberSchema], default: [] },
  status: { type: String, required: true, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
}, { timestamps: true })

entrySchema.index({ tournamentId: 1, captainId: 1 }, { unique: true })
entrySchema.index({ tournamentId: 1, status: 1, createdAt: 1 })

export const Entry = mongoose.model('Entry', entrySchema)

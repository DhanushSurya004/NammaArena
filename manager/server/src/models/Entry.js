import mongoose from 'mongoose'

const memberSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  role: { type: String, trim: true, maxlength: 40, default: '' },
  teamDesignation: { type: String, enum: ['player', 'captain', 'vice_captain'], default: 'player' },
  gamePlayerName: { type: String, trim: true, maxlength: 80, default: '' },
  gamePlayerId: { type: String, trim: true, maxlength: 80, default: '' },
}, { _id: false })

const entrySchema = new mongoose.Schema({
  tournamentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', required: true, index: true },
  captainId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  entryType: { type: String, required: true, enum: ['team', 'solo'] },
  name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
  teamLogoData: { type: String, maxlength: 1500000, default: '' },
  playerRole: { type: String, trim: true, maxlength: 40, default: '' },
  gamePlayerName: { type: String, trim: true, maxlength: 80, default: '' },
  gamePlayerId: { type: String, trim: true, maxlength: 80, default: '' },
  // captainId is the signed-in team manager (kept named this way for old records).
  // Team players, including their captain and vice-captain, are stored in members.
  members: { type: [memberSchema], default: [] },
  status: { type: String, required: true, enum: ['pending', 'approved', 'rejected'], default: 'pending' },
  reviewedBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User' },
  reviewedAt: Date,
}, { timestamps: true })

entrySchema.index({ tournamentId: 1, captainId: 1 }, { unique: true })
entrySchema.index({ tournamentId: 1, status: 1, createdAt: 1 })

export const Entry = mongoose.model('Entry', entrySchema)

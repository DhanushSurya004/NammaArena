import mongoose from 'mongoose'

const matchEventSchema = new mongoose.Schema({
  matchId: { type: mongoose.Schema.Types.ObjectId, ref: 'Match', required: true, index: true },
  sequence: { type: Number, required: true, min: 1 },
  eventType: { type: String, required: true, enum: ['cricket_ball', 'score_update'] },
  payload: { type: mongoose.Schema.Types.Mixed, required: true },
  createdBy: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true },
}, { timestamps: { createdAt: true, updatedAt: false } })

matchEventSchema.index({ matchId: 1, sequence: 1 }, { unique: true })

export const MatchEvent = mongoose.model('MatchEvent', matchEventSchema)

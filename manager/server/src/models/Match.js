import mongoose from 'mongoose'

const matchSchema = new mongoose.Schema({
  tournamentId: { type: mongoose.Schema.Types.ObjectId, ref: 'Tournament', required: true, index: true },
  roundNumber: { type: Number, required: true, min: 1 },
  matchNumber: { type: Number, required: true, min: 1 },
  entryAId: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry' },
  entryBId: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry' },
  status: { type: String, required: true, enum: ['scheduled', 'live', 'completed'], default: 'scheduled' },
  scheduledAt: Date,
  scoreA: { type: mongoose.Schema.Types.Mixed, default: {} },
  scoreB: { type: mongoose.Schema.Types.Mixed, default: {} },
  cricketState: { type: mongoose.Schema.Types.Mixed, default: null },
  scoreVersion: { type: Number, default: 0 },
  winnerEntryId: { type: mongoose.Schema.Types.ObjectId, ref: 'Entry' },
  resultOutcome: { type: String, enum: ['win', 'draw', 'bye'] },
  resultPointsA: { type: Number, default: 0 },
  resultPointsB: { type: Number, default: 0 },
}, { timestamps: true })

matchSchema.index({ tournamentId: 1, roundNumber: 1, matchNumber: 1 }, { unique: true })

export const Match = mongoose.model('Match', matchSchema)

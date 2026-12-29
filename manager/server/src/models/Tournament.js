import mongoose from 'mongoose'

const scoreFieldSchema = new mongoose.Schema({
  key: { type: String, required: true, trim: true, maxlength: 40 },
  label: { type: String, required: true, trim: true, maxlength: 60 },
  type: { type: String, enum: ['number', 'text'], default: 'number' },
}, { _id: false })

const tournamentSchema = new mongoose.Schema({
  name: { type: String, required: true, trim: true, minlength: 3, maxlength: 100 },
  category: { type: String, required: true, enum: ['sport', 'esport'] },
  gameName: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
  logoData: { type: String, maxlength: 1500000, default: '' },
  format: { type: String, required: true, enum: ['league', 'knockout'] },
  joinCode: { type: String, required: true, unique: true, uppercase: true, trim: true, minlength: 8, maxlength: 8, index: true },
  participationMode: { type: String, required: true, enum: ['solo', 'team'] },
  playingTeamSize: { type: Number, required: true, min: 1, max: 30 },
  rosterSize: { type: Number, required: true, min: 1, max: 50 },
  // Retained so older Atlas records can be read and upgraded safely.
  playersPerTeam: { type: Number, min: 1, max: 30 },
  organizerId: { type: mongoose.Schema.Types.ObjectId, ref: 'User', required: true, index: true },
  startDate: { type: Date, required: true },
  endDate: { type: Date, required: true },
  venue: { type: String, required: true, trim: true, minlength: 2, maxlength: 120 },
  maxEntries: { type: Number, required: true, min: 2, max: 512, default: 16 },
  reservedEntries: { type: Number, required: true, min: 0, default: 0 },
  fixturesGenerated: { type: Boolean, required: true, default: false },
  status: { type: String, enum: ['draft', 'registration_open', 'in_progress', 'completed'], default: 'draft' },
  scoringConfig: {
    unit: { type: String, required: true, trim: true, minlength: 2, maxlength: 30 },
    fields: { type: [scoreFieldSchema], required: true, validate: [(fields) => fields.length > 0 && fields.length <= 12, 'Add between 1 and 12 score fields.'] },
    winPoints: { type: Number, required: true, min: 0, max: 100 },
    drawPoints: { type: Number, required: true, min: 0, max: 100 },
    lossPoints: { type: Number, required: true, min: 0, max: 100 },
    tieBreakers: { type: [String], default: [] },
  },
}, { timestamps: true })

tournamentSchema.index({ organizerId: 1, createdAt: -1 })

export const Tournament = mongoose.model('Tournament', tournamentSchema)

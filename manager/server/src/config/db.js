import mongoose from 'mongoose'

let connectionPromise

export async function connectDatabase() {
  if (mongoose.connection.readyState === 1) return mongoose.connection

  const uri = process.env.MONGODB_URI
  if (!uri) throw new Error('MONGODB_URI is missing. Add it to server/.env.')

  if (!connectionPromise) {
    connectionPromise = mongoose.connect(uri).then((connection) => {
      console.info('MongoDB connected')
      return connection
    }).catch((error) => {
      connectionPromise = undefined
      throw error
    })
  }

  return connectionPromise
}

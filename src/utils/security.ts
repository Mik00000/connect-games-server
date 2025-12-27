import crypto from "crypto"
import type { GameState } from "../types/index.js"

export class SecurityManager {
  private static readonly HASH_ALGORITHM = "sha256"
  private static readonly SECRET_KEY = process.env.SECRET_KEY || "default-secret-key-change-in-production"

  static hashPassword(password: string): string {
    return crypto
      .createHash(this.HASH_ALGORITHM)
      .update(password + this.SECRET_KEY)
      .digest("hex")
  }

  static verifyPassword(password: string, hash: string): boolean {
    return this.hashPassword(password) === hash
  }

  static generateRoomId(): string {
    return crypto.randomBytes(4).toString("hex").toUpperCase()
  }

  static generatePlayerId(): string {
    return crypto.randomBytes(8).toString("hex")
  }

  static generateMessageId(): string {
    return crypto.randomBytes(8).toString("hex")
  }

  static validateGameStateIntegrity(state: GameState, expectedHash?: string): boolean {
    if (!expectedHash) return true

    const stateString = JSON.stringify(state, Object.keys(state).sort())
    const hash = crypto
      .createHash(this.HASH_ALGORITHM)
      .update(stateString + this.SECRET_KEY)
      .digest("hex")

    return hash === expectedHash
  }

  static generateGameStateHash(state: GameState): string {
    const stateString = JSON.stringify(state, Object.keys(state).sort())
    return crypto
      .createHash(this.HASH_ALGORITHM)
      .update(stateString + this.SECRET_KEY)
      .digest("hex")
  }

  static isValidSocketId(socketId: string): boolean {
    return /^[a-zA-Z0-9_-]{10,30}$/.test(socketId)
  }

  static sanitizeRoomName(name: string): string {
    return name.replace(/[<>"'&]/g, "").trim()
  }

  static sanitizeUsername(username: string): string {
    return username.replace(/[<>"'&]/g, "").trim()
  }
}

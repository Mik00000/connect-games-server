import type { CreateRoomData, JoinRoomData, GameState } from "../types/index.js"

export class ValidationError extends Error {
  constructor(
    public code: string,
    message: string,
    public details?: any,
  ) {
    super(message)
    this.name = "ValidationError"
  }
}

export const validateCreateRoom = (data: CreateRoomData): void => {
  if (!data.name || typeof data.name !== "string" || data.name.trim().length === 0) {
    throw new ValidationError("INVALID_ROOM_NAME", "Room name is required and must be a non-empty string")
  }

  if (data.name.length > 50) {
    throw new ValidationError("ROOM_NAME_TOO_LONG", "Room name must be 50 characters or less")
  }

  if (!data.gameType || typeof data.gameType !== "string") {
    throw new ValidationError("INVALID_GAME_TYPE", "Game type is required and must be a string")
  }

  if (!data.username || typeof data.username !== "string" || data.username.trim().length === 0) {
    throw new ValidationError("INVALID_USERNAME", "Username is required and must be a non-empty string")
  }

  if (data.username.length > 20) {
    throw new ValidationError("USERNAME_TOO_LONG", "Username must be 20 characters or less")
  }

  if (!Number.isInteger(data.maxPlayers) || data.maxPlayers < 1 || data.maxPlayers > 10) {
    throw new ValidationError("INVALID_MAX_PLAYERS", "Max players must be an integer between 1 and 10")
  }

  if (
    data.maxSpectators !== undefined &&
    (!Number.isInteger(data.maxSpectators) || data.maxSpectators < 0 || data.maxSpectators > 50)
  ) {
    throw new ValidationError("INVALID_MAX_SPECTATORS", "Max spectators must be an integer between 0 and 50")
  }

  if (data.password && (typeof data.password !== "string" || data.password.length > 50)) {
    throw new ValidationError("INVALID_PASSWORD", "Password must be a string with 50 characters or less")
  }

  if (!data.initialState || typeof data.initialState !== "object") {
    throw new ValidationError("INVALID_INITIAL_STATE", "Initial state is required and must be an object")
  }
}

export const validateJoinRoom = (data: JoinRoomData): void => {
  if (!data.roomId || typeof data.roomId !== "string" || data.roomId.trim().length === 0) {
    throw new ValidationError("INVALID_ROOM_ID", "Room ID is required and must be a non-empty string")
  }

  if (!data.username || typeof data.username !== "string" || data.username.trim().length === 0) {
    throw new ValidationError("INVALID_USERNAME", "Username is required and must be a non-empty string")
  }

  if (data.username.length > 20) {
    throw new ValidationError("USERNAME_TOO_LONG", "Username must be 20 characters or less")
  }

  if (data.password && (typeof data.password !== "string" || data.password.length > 50)) {
    throw new ValidationError("INVALID_PASSWORD", "Password must be a string with 50 characters or less")
  }
}

export const validateGameState = (state: GameState): void => {
  if (!state || typeof state !== "object") {
    throw new ValidationError("INVALID_GAME_STATE", "Game state must be an object")
  }

  // Перевіряємо розмір стану (максимум 1MB в JSON)
  const stateSize = JSON.stringify(state).length
  if (stateSize > 1024 * 1024) {
    throw new ValidationError("GAME_STATE_TOO_LARGE", "Game state is too large (max 1MB)")
  }
}

export const validateChatMessage = (text: string): void => {
  if (!text || typeof text !== "string" || text.trim().length === 0) {
    throw new ValidationError("INVALID_MESSAGE", "Message text is required and must be a non-empty string")
  }

  if (text.length > 500) {
    throw new ValidationError("MESSAGE_TOO_LONG", "Message must be 500 characters or less")
  }
}

export const sanitizeInput = (input: string): string => {
  return input.trim().replace(/[<>]/g, "")
}

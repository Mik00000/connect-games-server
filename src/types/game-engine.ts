// src/types/game-engine.ts

export interface PlayerProfile {
  id: string;
  username: string;
  isOnline: boolean;
}

// Універсальна відповідь від логіки гри
export interface MoveResult<State> {
  newState: State;
  isGameFinished: boolean;
  winnerId?: string | null; // null якщо нічия
  message?: string;
}

// Інтерфейс, який має реалізувати кожна гра (Сапер, Морський бій і т.д.)
// S = State (тип стану гри), M = Move (тип ходу)
export interface IGameLogic<State, Move> {
  // Початкові налаштування
  getInitialState(config: any, players: PlayerProfile[]): State;

  // Додавання гравця в СТАН гри (новий метод)
  addPlayer(state: State, player: PlayerProfile): State;

  // Видалення гравця (опціонально, для обробки виходу)
  removePlayer(state: State, playerId: string): State;

  // Перевірка та виконання ходу
  applyMove(state: State, move: Move, playerId: string): MoveResult<State>;

  // Туман війни
  getPlayerView(state: State, playerId: string): any;
  getSpectatorView(state: State): any;

  handleTurnTimeout?(state: State, playerId: string): MoveResult<State>;
}

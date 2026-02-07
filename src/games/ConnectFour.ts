import { IGameLogic, MoveResult, PlayerProfile } from "../types/game-engine.js";

const MAX_ROWS = 7;
const MAX_COLS = 7;
const PLAYER_MAX_GAME_TIME = 4 * 60 * 1000; // 4 хвилини
const CIRCLE_TIMER_DURATION = 25 * 1000; // 25 секунди (в мс)

const START_ANIMATION_DELAY = 4000;

export interface C4State {
  field: number[][];
  currentTurn: string;
  players: string[];
  winner: string | null;
  isFinished: boolean;
  lastChecker: [number, number] | null;
  timers: Record<string, { totalTime: number; lastMoveTimestamp: number }>;
  gameStartTime: number;
}

export class ConnectFourLogic
  implements IGameLogic<C4State, { column: number }>
{
  getInitialState(config: any, players: PlayerProfile[]): C4State {
    const now = Date.now();

    const gameStartTime = now + START_ANIMATION_DELAY;

    let startPlayerId = players[0].id;
    if (players.length >= 2) {
      const randomIndex = Math.floor(Math.random() * players.length);
      startPlayerId = players[randomIndex].id;
    }

    const timers: Record<string, any> = {};
    // Ініціалізуємо таймери для всіх
    players.forEach((p) => {
      timers[p.id] = {
        totalTime: PLAYER_MAX_GAME_TIME,
        lastMoveTimestamp: gameStartTime,
      };
    });
    return {
      field: Array.from({ length: MAX_ROWS }, () => Array(MAX_COLS).fill(0)),
      currentTurn: startPlayerId,
      players: players.map((p) => p.id),
      winner: null,
      isFinished: false,
      lastChecker: null,
      timers: timers,
      gameStartTime: gameStartTime,
    };
  }

  addPlayer(state: C4State, player: PlayerProfile): C4State {
    if (state.players.length < 2 && !state.players.includes(player.id)) {
      state.players.push(player.id);
      // Ініціалізуємо таймер нового гравця
      state.timers[player.id] = {
        totalTime: PLAYER_MAX_GAME_TIME,
        lastMoveTimestamp: Date.now(),
      };
    }
    return state;
  }

  removePlayer(state: C4State, playerId: string): C4State {
    return state;
  }

  applyMove(
    state: C4State,
    move: { column: number },
    playerId: string
  ): MoveResult<C4State> {
    if (state.players.length < 2) throw new Error("Waiting for second player");
    if (state.isFinished) throw new Error("Game is finished");
    if (state.currentTurn !== playerId) throw new Error("Not your turn");

    if (Date.now() < state.gameStartTime) 
        throw new Error("Game is starting, please wait...");

    if (move.column < 0 || move.column >= MAX_COLS)
      throw new Error("Invalid column");

    const row = this.getLastEmptyRow(state.field, move.column);
    if (row === null) throw new Error("Column is full");

    const now = Date.now();
    const newState = structuredClone(state);

    // --- ЛОГІКА ЧАСУ ---
   const timer = newState.timers[playerId];
    if (timer) {
      // Захист від від'ємного часу (якщо клієнт схитрив і надіслав хід рівно в 0.001мс старту)
      const timeStart = Math.max(timer.lastMoveTimestamp, newState.gameStartTime);
      const timeSpent = Math.max(0, now - timeStart);

      if (timeSpent > CIRCLE_TIMER_DURATION + 1000) {
        newState.isFinished = true;
        newState.winner =
          newState.players.find((id) => id !== playerId) || null;
        return { newState, isGameFinished: true, winnerId: newState.winner };
      }

      timer.totalTime -= timeSpent;
      if (timer.totalTime <= 0) {
        timer.totalTime = 0;
        newState.isFinished = true;
        const winnerId = newState.players.find((id) => id !== playerId);
        newState.winner = winnerId || null;
        return { newState, isGameFinished: true, winnerId: newState.winner };
      }
    }
    const playerNum = newState.players[0] === playerId ? 1 : 2;

    newState.field[row][move.column] = playerNum;
    newState.lastChecker = [row, move.column];

    if (this.checkVictory(newState.field, row, move.column, playerNum)) {
      newState.winner = playerId;
      newState.isFinished = true;
    } else if (this.isBoardFull(newState.field)) {
      newState.winner = null;
      newState.isFinished = true;
    } else {
      const nextPlayerId = newState.players.find((id) => id !== playerId);
      if (nextPlayerId) {
        newState.currentTurn = nextPlayerId;
        if (newState.timers[nextPlayerId]) {
          newState.timers[nextPlayerId].lastMoveTimestamp = now;
        }
      }
    }

    return {
      newState,
      isGameFinished: newState.isFinished,
      winnerId: newState.winner,
    };
  }

  getPlayerView(state: C4State, playerId: string): C4State {
    return state;
  }

  getSpectatorView(state: C4State): C4State {
    return state;
  }

  // --- Helpers ---

  private getLastEmptyRow(field: number[][], colIndex: number): number | null {
    // Безпечна перевірка
    for (let row = MAX_ROWS - 1; row >= 0; row--) {
      if (field[row] && field[row][colIndex] === 0) return row;
    }
    return null;
  }

  private isBoardFull(field: number[][]): boolean {
    return field.every((row) => row.every((cell) => cell !== 0));
  }

  private checkVictory(
    field: number[][],
    row: number,
    col: number,
    player: number
  ): boolean {
    const directions = [
      { dr: 0, dc: 1 },
      { dr: 1, dc: 0 },
      { dr: 1, dc: 1 },
      { dr: 1, dc: -1 },
    ];

    for (const { dr, dc } of directions) {
      let count = 1;
      for (let i = 1; i < 4; i++) {
        const r = row + i * dr;
        const c = col + i * dc;
        if (
          r < 0 ||
          r >= MAX_ROWS ||
          c < 0 ||
          c >= MAX_COLS ||
          field[r][c] !== player
        )
          break;
        count++;
      }
      for (let i = 1; i < 4; i++) {
        const r = row - i * dr;
        const c = col - i * dc;
        if (
          r < 0 ||
          r >= MAX_ROWS ||
          c < 0 ||
          c >= MAX_COLS ||
          field[r][c] !== player
        )
          break;
        count++;
      }
      if (count >= 4) return true;
    }
    return false;
  }
  handleTurnTimeout(state: C4State, playerId: string): MoveResult<C4State> {

    if (Date.now() < state.gameStartTime) {
         return { newState: state, isGameFinished: false };
    }
    
    const newState = structuredClone(state);
    const now = Date.now();

    // 1. Віднімаємо витрачений час (максимум) від загального банку
    const timer = newState.timers[playerId];
    if (timer) {
      // Оскільки час вийшов, значить гравець витратив весь ліміт ходу
      // Але ми не хочемо знімати більше, ніж CIRCLE_TIMER_DURATION
      const turnDuration = 25 * 1000;
      timer.totalTime -= turnDuration;

      // Якщо загальний час теж закінчився - тоді вже програш
      if (timer.totalTime <= 0) {
        timer.totalTime = 0;
        newState.isFinished = true;
        newState.winner =
          newState.players.find((id) => id !== playerId) || null;
        return {
          newState,
          isGameFinished: true,
          winnerId: newState.winner,
          message: "Game over: Total time expired",
        };
      }
    }
    const nextPlayerId = newState.players.find((id) => id !== playerId);
    if (nextPlayerId) {
      newState.currentTurn = nextPlayerId;

      // Скидаємо таймер для наступного гравця
      if (newState.timers[nextPlayerId]) {
        newState.timers[nextPlayerId].lastMoveTimestamp = now;
      }

      // Оновлюємо таймстемп поточного гравця (щоб його наступний хід рахувався коректно)
      if (newState.timers[playerId]) {
        newState.timers[playerId].lastMoveTimestamp = now;
      }
    }

    return {
      newState,
      isGameFinished: false,
      winnerId: null,
      message: "Skipped turn due to timeout", // Системне повідомлення
    };
  }
}
